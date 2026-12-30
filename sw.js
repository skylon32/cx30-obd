// Rad bez interneta. Cijela verzija se preuzme odjednom, pa se datoteke nikad ne miješaju.
// VERSION i FILES upisuje tools/build-sw.mjs
const VERSION = 'cx30-1b0824750f92';
const FILES = ["./","index.html","styles.css","manifest.webmanifest","js/alerts.js","js/app.js","js/chart.js","js/decode.js","js/demo.js","js/dtc-hr.js","js/elm.js","js/fuel.js","js/live.js","js/mazda.js","js/pids.js","js/session.js","js/store.js","js/transports.js","js/ui.js","js/views/data.js","js/views/diag.js","js/views/drive.js","js/views/settings.js","js/views/status.js","js/views/trips.js","fonts/barlow-semi-condensed-latin-400-normal.woff2","fonts/barlow-semi-condensed-latin-500-normal.woff2","fonts/barlow-semi-condensed-latin-600-normal.woff2","fonts/barlow-semi-condensed-latin-ext-400-normal.woff2","fonts/barlow-semi-condensed-latin-ext-500-normal.woff2","fonts/barlow-semi-condensed-latin-ext-600-normal.woff2","icons/icon-192.png","icons/icon-512.png"];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r ?? fetch(e.request)));
});
