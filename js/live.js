// Stanje aplikacije: veza, petlja očitavanja, vožnja, upozorenja i status auta.
import { Elm } from './session.js';
import { SerialTransport, BleTransport } from './transports.js';
import { DemoTransport } from './demo.js';
import { PIDS, STATIC, plan, signal } from './pids.js';
import { FACTORY } from './mazda.js';
import { derive, Trip, fuelSource } from './fuel.js';
import { Alerts, armSound, beep } from './alerts.js';
import * as store from './store.js';

const TRANSPORTS = { serial: SerialTransport, ble: BleTransport, demo: DemoTransport };
const KEEP = 15 * 60 * 1000;       // graf uživo pamti 15 minuta
const ROW = 500;                   // red u snimci svakih 0,5 s
const RESUME = 5 * 60 * 1000;      // kraći prekid nastavlja istu vožnju
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const settings = { factor: 1, tank: 48, sound: true, theme: 'auto', limits: {}, charts: [0x0D, 0x0C, 'lph', 0x44], ...store.load('settings', {}) };
export const saveSettings = () => store.save('settings', settings);

export const state = {
  conn: 'off',            // off | connecting | on | reconnecting
  message: '', error: '', name: '', info: null, kind: null,
  v: {}, min: {}, max: {}, hist: {}, rate: 0, silent: false, busy: '', tickAt: 0,
  trip: new Trip(), alerts: [],
  status: store.load('status', null),
  modules: store.load('modules', null),
  factory: store.load('factory', null),
  log: [],
};

const listeners = {};
export const on = (event, fn) => { (listeners[event] ??= new Set()).add(fn); return () => listeners[event].delete(fn); };
const emit = (event, data) => listeners[event]?.forEach(fn => fn(data));

let elm = null, transport = null, attempt = 0, alerts = new Alerts(), schedule, wakeLock;
let tripId = null, pendingRows = [], lastRow = {}, lastRowAt = 0, lastFlush = 0;
export const session = () => elm;
export const liveSignals = () => [...(state.info?.pids ?? []).filter(p => PIDS[p] && !STATIC.includes(p)), 'lph', 'l100',
  ...(state.v.kw !== undefined ? ['kw'] : []), 'volt', ...(state.factory?.ids ?? []).filter(id => FACTORY[id]?.every)];

function log(line) {
  state.log.push(line);
  if (state.log.length > 3000) state.log.splice(0, 500);
}

function set(patch) { Object.assign(state, patch); emit('conn'); }

export async function connect(kind, { known, pick } = {}) {
  if (kind !== 'demo') armSound(); else if (settings.sound) armSound();
  const mine = ++attempt;
  set({ conn: known ? 'reconnecting' : 'connecting', kind, error: '', message: 'Otvaram vezu s adapterom' });
  const link = new TRANSPORTS[kind]({ known, pick });
  transport = link;
  try {
    const name = await link.connect();
    if (mine !== attempt) { await link.disconnect().catch(() => {}); return false; }
    log('# spojeno: ' + name);
    const s = new Elm(link);
    s.log = log;
    link.onClose = () => { if (elm === s || mine === attempt) lost(s, 'Veza s adapterom je prekinuta.'); };
    elm = s;
    set({ message: 'Tražim auto' });
    const info = await s.init();
    if (mine !== attempt) return false;
    await start(s, info, name);
    return true;
  } catch (e) {
    if (mine !== attempt) { await link.disconnect().catch(() => {}); return false; }
    await disconnect(e.name === 'NotFoundError' ? '' : e.message);
    return false;
  }
}

async function start(s, info, name) {
  schedule = plan(info.pids, info.batch, boosted());
  Object.assign(state, { info, name, v: {}, min: {}, max: {}, silent: false, rate: 0 });
  if (!state.trip.running) state.hist = {};
  alerts = new Alerts();
  state.alerts = [];
  await resumeTrip();
  if (elm !== s) return;
  set({ conn: 'on', message: '' });
  keepAwake();
  poll(s);
  refreshStatus().catch(() => {});
}

const boosted = () => settings.charts.filter(id => PIDS[id]);
export function setCharts(ids) {
  settings.charts = ids;
  saveSettings();
  if (state.info) schedule = plan(state.info.pids, state.info.batch, boosted());
  emit('charts');
}

export async function disconnect(error = '') {
  attempt++;
  const t = transport;
  transport = null;
  elm?.close();
  elm = null;
  await flush();
  await t?.disconnect().catch(() => {});
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  state.alerts = [];
  set({ conn: 'off', message: '', busy: '', error, rate: 0, silent: false });
}

// Prekid koji nije tražio korisnik: pokušaj ponovno s istim adapterom
async function lost(s, message) {
  if (elm !== s) return;
  const { handle } = transport ?? {};
  const { kind } = state;
  log('# ' + message);
  await disconnect(message);
  if (!handle || kind === 'demo') return;
  for (let i = 1; i <= 6; i++) {
    const mine = attempt;
    set({ conn: 'reconnecting', kind, error: '', message: `Veza je pukla, ponovno spajanje (${i}/6)` });
    await sleep(i === 1 ? 1500 : 5000);
    if (attempt !== mine) return;          // korisnik je odustao ili se spojio sam
    if (await connect(kind, { known: handle })) return;
    if (attempt !== mine + 2) return;      // connect + disconnect; sve drugo je korisnikova radnja
  }
  set({ conn: 'off', message: '', error: message });
}

async function poll(s) {
  let round = 0, empty = 0, silentSince = 0, last = performance.now();
  const read = {};
  while (elm === s) {
    try {
      const jobs = [...schedule.fast];
      if (round % 2 === 0 && schedule.mid.length) jobs.push(schedule.mid[(round / 2) % schedule.mid.length]);
      if (round % 6 === 1 && schedule.slow.length) jobs.push(schedule.slow[((round - 1) / 6) % schedule.slow.length]);
      let got = 0;
      for (const pids of jobs) {
        const values = await s.readBatch(pids);
        if (elm !== s) return;
        got += Object.keys(values).length;
        apply(values);
      }
      if (round % 12 === 5) {
        const volt = parseFloat(await s.voltage());
        if (!Number.isNaN(volt)) apply({ volt });
      }
      if (!state.silent) await pollFactory(s, read);
      if (elm !== s) return;

      empty = got ? 0 : empty + 1;
      const silent = empty >= 3;
      if (silent && !state.silent) { silentSince = Date.now(); state.v = {}; state.alerts = []; await flush(); }
      if (silent !== state.silent) { state.silent = silent; emit('conn'); }
      if (silent) {
        if (state.trip.running && Date.now() - silentSince > RESUME) newTrip();
        await sleep(1500);
      } else if (got) tick();
    } catch (e) {
      if (elm === s) lost(s, e.message);
      return;
    }
    round++;
    const now = performance.now();
    state.rate = state.rate * 0.9 + 1000 / Math.max(1, now - last) * 0.1 || 0;
    last = now;
    await sleep(5);
  }
}

// Tvornički podaci: najviše jedan modul po krugu, svaki podatak u svom ritmu
async function pollFactory(s, read) {
  const now = Date.now();
  const due = (state.factory?.ids ?? []).filter(id => FACTORY[id]?.every && now - (read[id] ?? 0) >= FACTORY[id].every * 1000);
  if (!due.length) return;
  const { req } = FACTORY[due[0]];
  const ids = due.filter(id => FACTORY[id].req === req);
  ids.forEach(id => { read[id] = now; });
  apply(await s.readFactory(ids));
}

function apply(values) {
  const t = Date.now();
  for (const [id, v] of Object.entries(values)) {
    if (v === undefined || Number.isNaN(v)) continue;
    state.v[id] = v;
    if (!(state.min[id] <= v)) state.min[id] = v;
    if (!(state.max[id] >= v)) state.max[id] = v;
    const h = state.hist[id] ??= { t: [], v: [] };
    if (t - (h.t.at(-1) ?? 0) < 100) continue;
    h.t.push(t);
    h.v.push(v);
    if (h.t[0] < t - KEEP - 60000) {
      const cut = h.t.findIndex(x => x >= t - KEEP);
      h.t.splice(0, cut);
      h.v.splice(0, cut);
    }
  }
}

function tick() {
  const t = Date.now();
  const d = derive(state.v, settings.factor, state.v[0x63]);
  apply(d);
  if (d.l100 === undefined) delete state.v.l100;
  state.trip.update(t, state.v, d.lph);
  record(t);
  const fresh = alerts.check(t, state.v, settings.limits);
  if (settings.sound) fresh.forEach(a => beep(a.level));
  if (fresh.length || alerts.active.length !== state.alerts.length) { state.alerts = alerts.active; emit('alerts'); }
  state.tickAt = t;
  emit('tick');
}

/* ---------- snimanje vožnje ---------- */

function record(t) {
  if (!state.trip.running) return;
  tripId ??= state.trip.start;
  if (t - lastRowAt < ROW) return;
  lastRowAt = t;
  // sprema se samo ono što se promijenilo; store.expand vraća pune redove
  const v = {};
  for (const id of liveSignals()) {
    const now = state.v[id] === undefined ? null : Number(state.v[id].toFixed(signal(id).d + 1));
    if (now !== (lastRow[id] ?? null)) { v[id] = now; lastRow[id] = now; }
  }
  pendingRows.push({ t, v });
  state.trip.rows++;
  if (t - lastFlush > 10000) flush();
}

export async function flush() {
  if (!state.trip.running || !pendingRows.length || state.trip.seconds < 20) return;
  const rows = pendingRows;
  pendingRows = [];
  lastFlush = Date.now();
  try {
    await store.saveTrip({ ...state.trip.toJSON(), id: tripId }, rows);
  } catch (e) {
    pendingRows = rows.concat(pendingRows);
    set({ error: 'Vožnja se ne može spremiti u preglednik: ' + (e?.message ?? 'nema prostora') });
  }
}

export async function newTrip() {
  await flush();
  state.trip = new Trip({ demo: state.kind === 'demo' });
  tripId = null;
  pendingRows = [];
  lastRow = {};
  emit('tick');
}

async function resumeTrip() {
  const demo = state.kind === 'demo';
  if (state.trip.running && state.trip.demo === demo && Date.now() - state.trip.end < RESUME) { lastRow = {}; return; }
  await newTrip();
  const [last] = await store.listTrips().catch(() => []);
  if (last && !last.legacy && !last.demo && !demo && Date.now() - last.end < RESUME) {
    const { id, ...rec } = last;
    state.trip = new Trip(rec);
    tripId = id;
  }
}

/* ---------- status auta ---------- */

export async function refreshStatus() {
  const s = elm;
  if (!s || state.busy) return;
  const st = { at: Date.now(), demo: state.kind === 'demo', values: {} };
  const step = async (name, fn) => {
    if (elm !== s) throw new Error('Veza je prekinuta');
    set({ busy: name });
    try { return await fn(); }
    catch (e) { if (s.closed) throw e; log('# ' + name + ': ' + e.message); (st.errors ??= {})[name] = e.message; return null; }
  };
  try {
    st.monitors = await step('Lampica i monitori', () => s.readiness(1));
    st.cycle = state.info.pids.includes(0x41) ? await step('Monitori ovog ciklusa', () => s.readiness(0x41)) : null;
    await step('Brojači', async () => {
      const ids = STATIC.filter(p => state.info.pids.includes(p));
      for (let i = 0; i < ids.length; i += s.batch) Object.assign(st.values, await s.readBatch(ids.slice(i, i + s.batch)));
      if (st.values[0x63]) state.v[0x63] = st.values[0x63];
    });
    st.dtcs = await step('Greške', () => s.readDtcs());
    if (st.dtcs) st.freeze = await step('Freeze frame', () => s.freezeFrame());
    st.identity = await step('Identifikacija', () => s.identity());
    await step('Tvornički podaci', () => readFactoryStatus(s, st));
    state.status = st;
    store.save('status', st);
    emit('status');
  } finally {
    if (elm === s) set({ busy: '' });
  }
}

// Prvi put ispita cijeli katalog; poslije čita samo ono na što je auto odgovorio
async function readFactoryStatus(s, st) {
  const demo = state.kind === 'demo';
  const vin = st.identity?.vin ?? null;
  const known = state.factory && state.factory.demo === demo && (!vin || state.factory.vin === vin) ? state.factory.ids : null;
  const ids = known ?? Object.keys(FACTORY);
  const found = {};
  for (const req of new Set(ids.map(id => FACTORY[id]?.req))) {
    if (req === undefined) continue;
    Object.assign(found, await s.readFactory(ids.filter(id => FACTORY[id]?.req === req)));
  }
  st.factory = found;
  if (!known) {
    state.factory = { ids: Object.keys(found), at: Date.now(), demo, vin };
    if (!demo) store.save('factory', state.factory);
  }
  apply(found);
}
export async function probeFactory() { state.factory = null; await refreshStatus(); }

export async function clearDtcs() {
  const r = await elm.clearDtcs();
  if (r.ok) await refreshStatus();
  return r;
}

export function saveModules(list) {
  state.modules = { at: Date.now(), demo: state.kind === 'demo', list };
  store.save('modules', state.modules);
  emit('status');
}

/* ---------- ekran i zatvaranje ---------- */

async function keepAwake() {
  if (elm && !document.hidden) wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
}
export { fuelSource };

export async function boot() {
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else keepAwake(); });
  addEventListener('pagehide', () => { flush(); });
  addEventListener('beforeunload', e => { if (state.conn === 'on' && state.kind !== 'demo') e.preventDefault(); });
  navigator.storage?.persist?.().catch(() => {});
  try {
    await store.importLegacy();
    // demo vožnje ne ostaju u povijesti
    for (const t of await store.listTrips()) if (t.demo) await store.deleteTrip(t.id);
  } catch (e) { state.error = 'Povijest vožnji nije dostupna u ovom pregledniku: ' + (e?.message ?? ''); }
  if (state.status?.demo) state.status = null;
  if (state.modules?.demo) state.modules = null;
}
