// Rad bez interneta. Cijela verzija se preuzme odjednom, pa se datoteke nikad ne miješaju.
// VERSION i FILES upisuje tools/build-sw.mjs
const VERSION = 'cx30-3fd6123cbcd7';
const FILES = {
  "index.html": "342da176999b",
  "styles.css": "23c47825134c",
  "manifest.webmanifest": "951b60db94ef",
  "js/alerts.js": "75626b8866f3",
  "js/app.js": "6a4dc7081971",
  "js/chart.js": "234386829941",
  "js/checks.js": "9ee690a46b7a",
  "js/custom.js": "ce4e66bb08c7",
  "js/decode.js": "792912b5b392",
  "js/demo.js": "bf8e153dc5a6",
  "js/dtc-hr.js": "d5c1472ae2ea",
  "js/elm.js": "9944581c50ed",
  "js/fuel.js": "60bc16fc71af",
  "js/live.js": "ff0ca59490f2",
  "js/mazda.js": "7e8d5dda9831",
  "js/pids.js": "b2feb5a8887e",
  "js/report.js": "ec8d8663907f",
  "js/session.js": "6641c9df03d0",
  "js/store.js": "42cb2754a8d2",
  "js/transports.js": "c28a5397ba55",
  "js/triplog.js": "5fd6aaac33cb",
  "js/ui.js": "63e315143b63",
  "js/views/checks.js": "44305a3a28ac",
  "js/views/data.js": "5a0329da5511",
  "js/views/diag.js": "cf3e4bd05c76",
  "js/views/drive.js": "1bed15ab03d4",
  "js/views/hud.js": "f269c42bd2ec",
  "js/views/settings.js": "ec2698bb8ff1",
  "js/views/status.js": "62faa314f013",
  "js/views/trips.js": "a9dd5055a665",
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
