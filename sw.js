// Offline support: cache the app shell, serve it cache-first and refresh it in the background.
// Bump VERSION whenever you deploy changes so phones pick up the new files.
const VERSION = 'v20';
const CACHE = 'pickle-pae-' + VERSION;
const ASSETS = [
  './',
  './index.html',
  './demo.html',
  './styles.css',
  './pae.js',
  './app.js',
  './firebase-auth.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pickle-pae-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // Only the app's own URL ("/" or "/index.html", any query string) maps to the cached shell.
      const path = new URL(req.url).pathname;
      const isShell = req.mode === 'navigate' && (path.endsWith('/') || path.endsWith('/index.html'));
      const key = isShell ? './index.html' : req;
      const cached = await cache.match(key, { ignoreSearch: isShell });
      const network = fetch(req.url, { cache: 'no-cache' })
        .then((res) => {
          if (res.ok && res.type === 'basic' && !res.redirected) cache.put(key, res.clone());
          return res;
        })
        .catch(() => cached || Response.error());
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      return network;
    })
  );
});
