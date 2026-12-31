const CACHE_NAME = 'posterix-v39';
const ASSETS = [
  './',
  './posterix.html',
  './index.html',
  './styles.css',
  './app.js',
  './results.js',
  './results.css',
  './tour.js',
  './tour.css',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './logo.png',
  './icon.svg',
  './favicon-32.png',
  './posty/face.webp',
  './posty/wave.webp',
  './posty/peek.webp',
  './posty/thinking.webp',
  './posty/cheer.webp',
  './posty/sleeping.webp',
  './posty/phone.webp',
  './posty/thumbs.webp',
  './posty/megaphone.webp',
  './posty/rig.js',
  './posty/parts/wave.webp',
  './posty/parts/peek.webp',
  './posty/parts/thinking.webp',
  './posty/parts/cheer.webp',
  './posty/parts/phone.webp',
  './posty/parts/thumbs.webp',
  './posty/parts/megaphone.webp'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // Never cache the sync/sender API. Cached API responses would break syncing.
  if (url.pathname.startsWith('/api/')) return;
  // Pages: try the network first so updates show up on the next open,
  // and fall back to the saved copy when offline.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match(event.request).then((cached) => cached || caches.match('./posterix.html')))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
          return response;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
