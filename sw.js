// Rad bez interneta. Cijela verzija se preuzme odjednom, pa se datoteke nikad ne miješaju.
// VERSION i FILES upisuje tools/build-sw.mjs
const VERSION = 'cx30-09c22882e281';
const FILES = {
  "index.html": "342da176999b",
  "styles.css": "cbcfb1fb8e4c",
  "manifest.webmanifest": "951b60db94ef",
  "js/alerts.js": "75626b8866f3",
  "js/app.js": "899d9c2904ec",
  "js/chart.js": "234386829941",
  "js/decode.js": "792912b5b392",
  "js/demo.js": "7a0e551df255",
  "js/dtc-hr.js": "970cee7e247b",
  "js/elm.js": "c16d26512a3a",
  "js/fuel.js": "60bc16fc71af",
  "js/live.js": "e4fc3784ff02",
  "js/mazda.js": "5fc7bd75aa44",
  "js/pids.js": "990636720194",
  "js/session.js": "bae82b9266fd",
  "js/store.js": "fd00b44da2dd",
  "js/transports.js": "c28a5397ba55",
  "js/ui.js": "3332a704f186",
  "js/views/data.js": "5a0329da5511",
  "js/views/diag.js": "f4e0b24c0718",
  "js/views/drive.js": "edb2e8f7c516",
  "js/views/settings.js": "e01b503b8bbc",
  "js/views/status.js": "6c88d47585d0",
  "js/views/trips.js": "db8f5214aa4d",
  "fonts/barlow-semi-condensed-latin-400-normal.woff2": "9730f4df8810",
  "fonts/barlow-semi-condensed-latin-500-normal.woff2": "8f2a870811f1",
  "fonts/barlow-semi-condensed-latin-600-normal.woff2": "45e423d6c56a",
  "fonts/barlow-semi-condensed-latin-ext-400-normal.woff2": "5ef0cc56329a",
  "fonts/barlow-semi-condensed-latin-ext-500-normal.woff2": "a9f3bf2a7ebc",
  "fonts/barlow-semi-condensed-latin-ext-600-normal.woff2": "d33dde0c505c",
  "icons/icon-192.png": "bf3e90c1e9fe",
  "icons/icon-512.png": "12a07c840d53",
  "./": "342da176999b"
};

// Datoteka koja ne odgovara ovoj verziji (npr. stara kopija na poslužitelju) ruši instalaciju; preglednik je kasnije ponovi
async function install() {
  const cache = await caches.open(VERSION);
  await Promise.all(Object.entries(FILES).map(async ([file, hash]) => {
    const res = await fetch(file, { cache: 'reload' });
    const sum = await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer());
    if (!res.ok || [...new Uint8Array(sum)].slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join('') !== hash) throw new Error('Kriva verzija: ' + file);
    await cache.put(file, res);
  }));
  await self.skipWaiting();
}
self.addEventListener('install', e => {
  e.waitUntil(install());
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r ?? fetch(e.request)));
});
