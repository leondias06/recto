// Recto service worker: lets the app open and work with no internet.
// The build fills in CACHE (new for every release) and PRECACHE (every file the app needs).
// Pages: network first, so updates arrive, falling back to the saved copy when offline.
// Built files have hashed names and never change, so they come from the saved copy first.
const CACHE = 'recto-dev';
const PRECACHE = [/* PRECACHE */];
const FONTS =
  'https://fonts.googleapis.com/css2?family=Literata:ital,opsz,wght@0,7..72,400;0,7..72,600;1,7..72,400&family=Inter:wght@400;500;600&family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&family=Lexend:wght@400;600&display=swap';

/** Save the reading fonts (their Latin files) too, so books look right offline. */
async function saveFonts(cache) {
  try {
    const res = await fetch(FONTS);
    if (!res.ok) return;
    const css = await res.clone().text();
    await cache.put(FONTS, res);
    const files = [...css.matchAll(/\/\* latin \*\/[^}]*?url\((https:[^)]+)\)/g)].map((m) => m[1]);
    await Promise.all(files.map((f) => cache.add(f).catch(() => {})));
  } catch {
    // Offline during install: the fonts are saved the first time they load instead.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all([c.addAll(PRECACHE.length ? PRECACHE : ['./']), saveFonts(c)]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('recto-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  // Never touch sync, AI model downloads or anything else.
  if (!sameOrigin && !isFont) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./', copy));
          }
          return res;
        })
        .catch(() => caches.match('./')),
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: sameOrigin }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok || res.type === 'opaque') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
