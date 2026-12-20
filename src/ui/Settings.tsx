import { useEffect, useState } from 'react';
import { formatAgo } from '../book/progress';
import type { Prefs } from '../prefs';
import { getSupabaseSettings, lock, onStatus, refresh, saveSupabaseSettings, sendMagicLink, signOut, syncIfReady, unlock, type SyncStatus } from '../sync/service';
import { AiSettings } from './AiSettings';
import { TopBar } from './TopBar';

export function Settings({ prefs, setPrefs, toast }: { prefs: Prefs; setPrefs: (p: Prefs) => void; toast: (m: string) => void }) {
  const [status, setStatus] = useState<SyncStatus>({ kind: 'off' });
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => onStatus(setStatus), []);
  useEffect(() => {
    void getSupabaseSettings().then((s) => {
      if (s) {
        setUrl(s.url);
        setKey(s.anonKey);
      }
    });
    void refresh();
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const connected = status.kind !== 'off';
  const signedIn = status.kind === 'locked' || status.kind === 'ready' || status.kind === 'syncing' || status.kind === 'error';
  const unlocked = status.kind === 'ready' || status.kind === 'syncing' || status.kind === 'error';

  return (
    <div>
      <TopBar active="settings" />
      <main className="settings">
        <h1>Settings</h1>

        <section className="card" aria-labelledby="sync-h">
          <h2 id="sync-h">Encrypted sync</h2>
          <p>
            Keep your books, your place and your reading time in step across your devices. Everything is encrypted on this device with your passphrase before it is
            uploaded, so the storage service only ever sees scrambled data. If you forget the passphrase, nobody can recover it, not even you.
          </p>

          <div className={`step ${connected ? 'done' : ''}`}>
            <span className="num">1</span>
            <div>
              <b>Connect your free Supabase project</b>
              <p style={{ fontSize: 14 }}>
                Create a free project at supabase.com, run the setup script from <code>docs/supabase-setup.sql</code>, then paste the project URL and the public
                (anon) key from Project Settings, API.
              </p>
              <label className="field">
                Project URL
                <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://abcdefgh.supabase.co" autoComplete="off" />
              </label>
              <label className="field">
                Public anon key
                <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="eyJhbGciOi…" autoComplete="off" />
              </label>
              <div className="row">
                <button className="btn" disabled={busy || !url || !key} onClick={() => void run(() => saveSupabaseSettings({ url, anonKey: key }))}>
                  {connected ? 'Update' : 'Connect'}
                </button>
              </div>
            </div>
          </div>

          <div className={`step ${signedIn ? 'done' : ''}`}>
            <span className="num">2</span>
            <div>
              <b>Sign in</b>
              {signedIn ? (
                <div className="row">
                  <span className="ok">Signed in as {'email' in status ? status.email : ''}</span>
                  <button className="btn" onClick={() => void run(signOut)}>
                    Sign out
                  </button>
                </div>
              ) : (
                <>
                  <p style={{ fontSize: 14 }}>We’ll email you a sign-in link. No password to remember for this step.</p>
                  <div className="row">
                    <label className="field" style={{ flex: 1, minWidth: 220 }}>
                      Email
                      <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" disabled={!connected} />
                    </label>
                  </div>
                  <div className="row">
                    <button
                      className="btn"
                      disabled={busy || !connected || !email.includes('@')}
                      onClick={() =>
                        void run(async () => {
                          await sendMagicLink(email);
                          toast('Check your email for the sign-in link.');
                        })
                      }
                    >
                      Email me a sign-in link
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className={`step ${unlocked ? 'done' : ''}`}>
            <span className="num">3</span>
            <div>
              <b>Your encryption passphrase</b>
              {unlocked ? (
                <div className="row">
                  <span className="ok">Unlocked on this device</span>
                  <button className="btn" onClick={() => void run(lock)}>
                    Lock this device
                  </button>
                </div>
              ) : (
                <>
                  <p style={{ fontSize: 14 }}>
                    The first time, choose a long passphrase (a short sentence works well). On your other devices, enter the same one. It is never sent anywhere.
                  </p>
                  <label className="field">
                    Passphrase
                    <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" disabled={!signedIn} minLength={8} />
                  </label>
                  <div className="row">
                    <button
                      className="btn primary"
                      disabled={busy || !signedIn || pass.length < 8}
                      onClick={() =>
                        void run(async () => {
                          const r = await unlock(pass);
                          setPass('');
                          toast(r === 'created' ? 'Encryption set up. Syncing your library…' : 'Unlocked. Syncing your library…');
                          await syncIfReady();
                        })
                      }
                    >
                      Unlock and sync
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {unlocked && (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--soft)', fontSize: 14 }}>
                {status.kind === 'syncing'
                  ? 'Syncing…'
                  : status.kind === 'error'
                    ? `Last sync failed: ${status.message}`
                    : status.kind === 'ready' && status.last
                      ? `Last synced ${formatAgo(status.last.at)}${status.last.skippedLargeFiles.length ? `. Original PDFs over 50 MB stay on this device: ${status.last.skippedLargeFiles.join(', ')}` : ''}`
                      : 'Not synced yet'}
              </span>
              <button className="btn" disabled={status.kind === 'syncing'} onClick={() => void syncIfReady()}>
                Sync now
              </button>
            </div>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
        </section>

        <section className="card" aria-labelledby="goal-h">
          <h2 id="goal-h">Daily reading goal</h2>
          <div className="seg" style={{ maxWidth: 420 }}>
            {[10, 20, 30, 45, 60].map((m) => (
              <button key={m} aria-pressed={prefs.dailyGoal === m} onClick={() => setPrefs({ ...prefs, dailyGoal: m })}>
                {m} min
              </button>
            ))}
          </div>
        </section>

        <AiSettings />
        <section className="card" aria-labelledby="privacy-h">
          <h2 id="privacy-h">Privacy</h2>
          <p>
            PDFs are converted inside your browser and never sent to a server for reading. With sync off, nothing leaves this device. With sync on, only encrypted
            files are uploaded, under names that don’t reveal which document they are. The AI runs on this laptop too, so your questions and documents are
            never sent to an AI company.
          </p>
        </section>
      </main>
    </div>
  );
}
