// Keeps the calendar's own files on the phone so the last schedule still opens with no signal.
// It never stores answers from the server; the page keeps its own copy and clears it on sign-out.
// Other tools on the same site keep their own saved files, so this only ever removes its own.
const NAME = 'duty-13', FILES = ['./', 'config.js', 'app.js', 'chief.js', 'style.css', 'chief.css', 'barlow-400.woff2', 'barlow-500.woff2', 'barlow-600.woff2', 'barlow-semi-600.woff2', 'icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('duty-') && x !== NAME).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), p = u.pathname;
  if (e.request.method !== 'GET' || u.origin !== location.origin || p.startsWith('/api/') || p.startsWith('/ics/')) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(NAME).then(x => x.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, {ignoreSearch: true})));
});
