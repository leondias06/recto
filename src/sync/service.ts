/** Glue between the app, the local database and the encrypted sync engine. */
import * as store from '../store/db';
import { syncNow, type LocalStore, type SyncReport } from './engine';
import { SupabaseProvider, supabaseClient, type SupabaseSettings } from './provider';
import { Vault, type VaultHeader } from './vault';

export type SyncStatus =
  | { kind: 'off' }
  | { kind: 'signed-out' }
  | { kind: 'locked'; email: string }
  | { kind: 'ready'; email: string; last?: SyncReport }
  | { kind: 'syncing'; email: string }
  | { kind: 'error'; email: string; message: string };

const listeners = new Set<(s: SyncStatus) => void>();
let status: SyncStatus = { kind: 'off' };
function setStatus(s: SyncStatus) {
  status = s;
  listeners.forEach((l) => l(s));
}
export function onStatus(l: (s: SyncStatus) => void): () => void {
  listeners.add(l);
  l(status);
  return () => listeners.delete(l);
}

export async function getSupabaseSettings(): Promise<SupabaseSettings | null> {
  const saved = await store.getMeta<SupabaseSettings>('supabase');
  if (saved?.url && saved.anonKey) return saved;
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  return url && anonKey ? { url, anonKey } : null;
}

export async function saveSupabaseSettings(s: SupabaseSettings) {
  await store.setMeta('supabase', { url: s.url.trim().replace(/\/$/, ''), anonKey: s.anonKey.trim() });
  await refresh();
}

async function client() {
  const s = await getSupabaseSettings();
  return s ? supabaseClient(s) : null;
}

async function currentUser() {
  const sb = await client();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session?.user ?? null;
}

async function loadVault(): Promise<{ vault: Vault; header: VaultHeader } | null> {
  const key = await store.getMeta<CryptoKey>('vaultKey');
  const header = await store.getMeta<VaultHeader>('vaultHeader');
  return key && header ? { vault: Vault.fromKey(key), header } : null;
}

/** Work out where sync stands right now. */
export async function refresh(): Promise<SyncStatus> {
  const sb = await client();
  if (!sb) {
    setStatus({ kind: 'off' });
    return status;
  }
  const user = await currentUser();
  if (!user) setStatus({ kind: 'signed-out' });
  else if (!(await loadVault())) setStatus({ kind: 'locked', email: user.email ?? '' });
  else setStatus({ kind: 'ready', email: user.email ?? '', last: await store.getMeta<SyncReport>('lastSync') });
  return status;
}

export async function sendMagicLink(email: string) {
  const sb = await client();
  if (!sb) throw new Error('Add your Supabase project first.');
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) throw error;
}

export async function signOut() {
  const sb = await client();
  await sb?.auth.signOut();
  await lock();
}

/**
 * Unlock with your passphrase. The first device to do this creates the vault;
 * later devices must use the same passphrase.
 */
export async function unlock(passphrase: string): Promise<'created' | 'opened'> {
  const sb = await client();
  const user = await currentUser();
  if (!sb || !user) throw new Error('Sign in first.');
  const provider = new SupabaseProvider(sb, user.id);
  const existing = await provider.get('vault.json');
  let result: 'created' | 'opened';
  let vault: Vault;
  let header: VaultHeader;
  if (existing) {
    header = JSON.parse(new TextDecoder().decode(existing)) as VaultHeader;
    vault = await Vault.open(passphrase, header);
    result = 'opened';
  } else {
    ({ vault, header } = await Vault.create(passphrase));
    await provider.put('vault.json', new TextEncoder().encode(JSON.stringify(header)));
    result = 'created';
  }
  await store.setMeta('vaultKey', vault.cryptoKey);
  await store.setMeta('vaultHeader', header);
  await refresh();
  return result;
}

/** Forget the key on this device. Your data stays encrypted on the server. */
export async function lock() {
  await store.setMeta('vaultKey', undefined);
  await store.setMeta('vaultHeader', undefined);
  await refresh();
}

export async function recordDelete(id: string) {
  const deleted = (await store.getMeta<Record<string, number>>('deleted')) ?? {};
  deleted[id] = Date.now();
  await store.setMeta('deleted', deleted);
}

const localStore: LocalStore = {
  listBooks: store.listBooks,
  saveBook: store.saveBook,
  getFile: store.getFile,
  hasFile: store.hasFile,
  deleteBook: store.deleteBook,
  listPositions: store.listPositions,
  savePosition: store.savePosition,
  getDeleted: async () => (await store.getMeta<Record<string, number>>('deleted')) ?? {},
  listAnnotations: store.listAllAnnotations,
  saveAnnotation: store.saveAnnotation,
};

let running: Promise<SyncReport | null> | null = null;

/** Sync if everything is set up. Safe to call often: overlapping calls share one run. */
export function syncIfReady(): Promise<SyncReport | null> {
  running ??= (async () => {
    try {
      const sb = await client();
      const user = await currentUser();
      const v = await loadVault();
      if (!sb || !user || !v) return null;
      setStatus({ kind: 'syncing', email: user.email ?? '' });
      try {
        const report = await syncNow(localStore, new SupabaseProvider(sb, user.id), v.vault, v.header);
        await store.setMeta('lastSync', report);
        setStatus({ kind: 'ready', email: user.email ?? '', last: report });
        window.dispatchEvent(new CustomEvent('recto:synced'));
        return report;
      } catch (err) {
        setStatus({ kind: 'error', email: user.email ?? '', message: (err as Error).message ?? String(err) });
        return null;
      }
    } finally {
      running = null;
    }
  })();
  return running;
}
