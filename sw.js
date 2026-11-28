/* إيفرست — Service Worker: يخلي الصفحات تتفتح كتطبيق وبسرعة. البيانات دايماً من النت (Firebase) */
const V = 'everest-v4';
const SHELL = ['index.html', 'track.html', 'admin.html', 'delivery.html', 'config.js', 'local.js', 'pwa.js', 'assets/logo-dark.png', 'assets/logo-light.png', 'assets/icon-192.png', 'assets/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return; // API جوجل وأي حاجة برا: من النت على طول
  if (r.mode === 'navigate' || /\.(html|js)$/.test(u.pathname)) {
    e.respondWith(fetch(r).then(res => { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); return res; }).catch(() => caches.match(r, { ignoreSearch: true })));
  } else {
    e.respondWith(caches.match(r).then(h => h || fetch(r).then(res => { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); return res; })));
  }
});
