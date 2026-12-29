/* Service worker — cache للأصول الثابتة بس. الصفحات و/api من الشبكة دايمًا. */
const CACHE = 'rv-static-v1';
const ASSETS = [
  '/styles.css',
  '/app.js',
  '/orders.js',
  '/extras.js',
  '/admin-extras.js',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/leaflet.js',
  '/icon-192.png',
  '/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // خطوط جوجل وبلاطات الخريطة
  if (url.pathname.startsWith('/api/')) return;             // داتا لايف
  const isAsset = ASSETS.includes(url.pathname);
  if (!isAsset) return;                                     // HTML وأي حاجة تانية: شبكة عادي
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const cached = await c.match(req);
      const net = fetch(req)
        .then((res) => { if (res && res.ok) c.put(req, res.clone()); return res; })
        .catch(() => cached);
      return cached || net;                                 // stale-while-revalidate
    })
  );
});
