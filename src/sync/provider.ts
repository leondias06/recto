/**
 * Where encrypted files are kept. Recto only ever hands a provider ciphertext,
 * so a provider is a dumb box of bytes.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SyncProvider {
  get(name: string): Promise<Uint8Array | null>;
  put(name: string, bytes: Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
  /** Largest single file the provider accepts, in bytes. */
  maxFileSize: number;
}

/** In-memory provider, used by tests. */
export class MemoryProvider implements SyncProvider {
  files = new Map<string, Uint8Array>();
  maxFileSize = 50 * 1024 * 1024;
  async get(name: string) {
    return this.files.get(name) ?? null;
  }
  async put(name: string, bytes: Uint8Array) {
    this.files.set(name, bytes.slice());
  }
  async remove(name: string) {
    this.files.delete(name);
  }
}

export interface SupabaseSettings {
  url: string;
  anonKey: string;
}

export const BUCKET = 'recto';

let client: SupabaseClient | null = null;
let clientFor = '';

export function supabaseClient(s: SupabaseSettings): SupabaseClient {
  const key = `${s.url}|${s.anonKey}`;
  if (!client || clientFor !== key) {
    client = createClient(s.url, s.anonKey, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } });
    clientFor = key;
  }
  return client;
}

/**
 * Supabase Storage, free plan: 1 GB in total and 50 MB per file.
 * Files live under a folder named after your user id; the bucket's row-level
 * security policy (docs/supabase-setup.sql) stops anyone else reading them.
 */
export class SupabaseProvider implements SyncProvider {
  maxFileSize = 50 * 1024 * 1024;
  constructor(
    private sb: SupabaseClient,
    private userId: string,
  ) {}

  private path(name: string) {
    return `${this.userId}/${name}`;
  }

  async get(name: string): Promise<Uint8Array | null> {
    const { data, error } = await this.sb.storage.from(BUCKET).download(this.path(name));
    if (error) {
      const status = (error as { status?: number; statusCode?: string }).status ?? Number((error as { statusCode?: string }).statusCode);
      if (status === 404 || /not.?found/i.test(error.message)) return null;
      throw error;
    }
    return new Uint8Array(await data.arrayBuffer());
  }

  async put(name: string, bytes: Uint8Array) {
    const { error } = await this.sb.storage
      .from(BUCKET)
      .upload(this.path(name), new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), { upsert: true, contentType: 'application/octet-stream' });
    if (error) throw error;
  }

  async remove(name: string) {
    const { error } = await this.sb.storage.from(BUCKET).remove([this.path(name)]);
    if (error) throw error;
  }
}
