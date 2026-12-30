// Trajna pohrana: vožnje u IndexedDB, postavke i zadnji status u localStorage.
const open = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('cx30', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('trips', { keyPath: 'id' });
    r.result.createObjectStore('chunks', { autoIncrement: true }).createIndex('trip', 'trip');
  };
  r.onsuccess = () => { r.result.onclose = () => { db = undefined; }; resolve(r.result); };
  r.onerror = () => reject(r.error);
});
let db;
// Preglednik može sam zatvoriti bazu; jednom pokušaj ponovno s novom vezom
async function tx(stores, mode, fn) {
  try { return await once(stores, mode, fn); }
  catch { db = undefined; return once(stores, mode, fn); }
}
async function once(stores, mode, fn) {
  const d = await (db ??= open());
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode);
    const out = fn(...stores.map(s => t.objectStore(s)));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

// Sažetak, novi redovi i novi dio loga u istoj transakciji
export const saveTrip = (trip, rows = [], log = []) => tx(['trips', 'chunks'], 'readwrite', (trips, chunks) => {
  trips.put(trip);
  if (rows.length || log.length) chunks.add({ trip: trip.id, rows, log });
});
export const listTrips = async () => (await tx(['trips'], 'readonly', s => s.getAll())).sort((a, b) => b.id - a.id);
const chunksOf = id => tx(['chunks'], 'readonly', s => s.index('trip').getAll(id));
export const loadRows = async id => (await chunksOf(id)).flatMap(c => c.rows);
export const loadLog = async id => (await chunksOf(id)).flatMap(c => c.log ?? []);
// Redovi sadrže samo promjene; ovdje se dopune na pune vrijednosti (null = podatak nestao)
export function expand(rows) {
  const now = {};
  return rows.map(r => {
    for (const [id, v] of Object.entries(r.v)) if (v === null) delete now[id]; else now[id] = v;
    return { t: r.t, v: { ...now } };
  });
}
export const deleteTrip = id => tx(['trips', 'chunks'], 'readwrite', (trips, chunks) => {
  trips.delete(id);
  chunks.index('trip').openCursor(id).onsuccess = e => {
    const c = e.target.result;
    if (c) { c.delete(); c.continue(); }
  };
});

export function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem('cx30-' + key)) ?? fallback; } catch { return fallback; }
}
export function save(key, value) {
  try { localStorage.setItem('cx30-' + key, JSON.stringify(value)); return true; } catch { return false; }
}

// Snimka iz prve verzije dashboarda prelazi u povijest vožnji
export async function importLegacy() {
  const old = load('rec', null);
  if (!old) return;
  if (old.rows?.length) {
    const rows = old.rows.map(r => ({ t: +new Date(r.t), v: r.v }));
    await saveTrip({ id: rows[0].t, start: rows[0].t, end: rows.at(-1).t, rows: rows.length, cols: old.cols, legacy: true }, rows);
  }
  localStorage.removeItem('cx30-rec');
}
