import { useCallback, useEffect, useState } from 'react';
import { loadPrefs, savePrefs, type Prefs } from './prefs';
import { refresh, syncIfReady } from './sync/service';
import { Library } from './ui/Library';
import { PageReader } from './ui/PageReader';
import { Reader } from './ui/Reader';
import { Settings } from './ui/Settings';
import { Stats } from './ui/Stats';

type Route = { name: 'library' } | { name: 'read'; id: string } | { name: 'settings' } | { name: 'stats' };

function parse(hash: string): Route {
  const m = hash.match(/^#\/read\/([a-f0-9]{64})/);
  if (m) return { name: 'read', id: m[1] };
  if (hash.startsWith('#/settings')) return { name: 'settings' };
  if (hash.startsWith('#/stats')) return { name: 'stats' };
  return { name: 'library' };
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parse(location.hash));
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(parse(location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
  }, [prefs.theme]);

  // Sign-in links land here with a session in the URL; pick it up, then sync.
  useEffect(() => {
    void refresh().then(() => syncIfReady());
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const setPrefs = useCallback((p: Prefs) => {
    setPrefsState(p);
    savePrefs(p);
  }, []);
  const open = useCallback((id: string) => {
    location.hash = `#/read/${id}`;
  }, []);
  const close = useCallback(() => {
    location.hash = '#/';
  }, []);

  return (
    <>
      {route.name === 'read' ? (
        prefs.layout === 'original' ? (
          <PageReader key={route.id} bookId={route.id} prefs={prefs} setPrefs={setPrefs} close={close} />
        ) : (
          <Reader key={route.id} bookId={route.id} prefs={prefs} setPrefs={setPrefs} close={close} />
        )
      ) : route.name === 'stats' ? (
        <Stats />
      ) : route.name === 'settings' ? (
        <Settings prefs={prefs} setPrefs={setPrefs} toast={setToast} />
      ) : (
        <Library prefs={prefs} open={open} toast={setToast} />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
