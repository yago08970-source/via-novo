// Service worker v5 (Via) — rede primeiro, cache só se offline. Shell do PWA pré-cacheado.
// Apps separados (/passageiro, /motorista, /admin) têm SW próprio por escopo servido pelo backend;
// este é o genérico da raiz /.
const CACHE = 'via-v22';
const SHELL = ['/', '/index.html', '/styles.css?v=23', '/app.js?v=23', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener('fetch', e => {
  if (e.request.url.includes('/api/')) return; // API nunca vai pro cache (inclui SSE /api/events)
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(cache => cache.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
