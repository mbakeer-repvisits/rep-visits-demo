/* Service worker v2 — network-first لكل حاجة من نفس الأصل، والكاش fallback بس لو الشبكة وقعت.
   الهدف: أي نشر جديد يظهر فورًا، ومفيش خلط بين نسخة HTML جديدة وملفات JS قديمة. */
const CACHE = 'rv-static-v2';
const PRECACHE = [
  '/icon-192.png',
  '/icon-512.png',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/leaflet.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(PRECACHE).catch(() => {}))
      .then(() => self.skipWaiting())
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
  if (url.origin !== self.location.origin) return;   // خطوط/خرايط برّه
  if (url.pathname.startsWith('/api/')) return;      // داتا لايف دايمًا من الشبكة
  if (url.pathname.startsWith('/data/photos/')) return;

  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || Response.error()))
  );
});
