const CACHE_NAME = 'ashiato-v8.4.29';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=8.4.29',
  './app.js?v=8.4.29',
  './manifest.json?v=8.4.29',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './favicon-64.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then((c) => Promise.all(ASSETS.map((u) => fetch(u, { cache: 'no-store' }).then((r) => {
        if (r && r.ok) return c.put(u, r);
      }).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || e.request.url.includes('script.google.com') || e.request.url.includes('api.github.com')) return;
  const isDoc = e.request.mode === 'navigate' || e.request.destination === 'document' || e.request.url.endsWith('/index.html');
  const netReq = isDoc ? new Request(e.request, { cache: 'no-store' }) : e.request;
  e.respondWith(
    fetch(netReq)
      .then((res) => {
        // 正常レスポンスのみキャッシュ保存（404/500/Wi-Fi認証画面で正常キャッシュを汚染しない）
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || caches.match(e.request, { ignoreSearch: isDoc })))
  );
});
