import { Elm } from './session.js';
import { SerialTransport, BleTransport, DemoTransport } from './transports.js';
import { PIDS, csv } from './elm.js';

const $ = s => document.querySelector(s);
const transports = { serial: SerialTransport, ble: BleTransport, demo: DemoTransport };
const VOLT = 'volt';
const log = [];
let elm, transport, tiles, recording = false, wakeLock, attempt = 0;
// snimka preživljava prekid veze i ponovno učitavanje stranice
const STORE = 'cx30-rec';
let rows = [], cols = [], exported = true, savedAt = 0;
try {
  const s = JSON.parse(localStorage.getItem(STORE));
  if (s) ({ cols, exported } = s, rows = s.rows.map(r => ({ t: new Date(r.t), v: r.v })));
} catch { /* nema spremljene snimke */ }

function save() {
  savedAt = Date.now();
  try { localStorage.setItem(STORE, JSON.stringify({ rows, cols, exported })); }
  catch { showError('Snimka je prevelika za spremanje u pregledniku. Izvezi CSV.'); }
}

const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls ?? '' });
const fmt = (v, d) => v.toLocaleString('hr-HR', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false });

function addLog(line) {
  log.push(line);
  if (log.length > 500) log.shift();
  if (!$('#log').hidden) $('#logtext').textContent = log.join('\n');
}

function showError(message) {
  $('#error').textContent = message;
  $('#error').hidden = !message;
}

function showTab(name) {
  for (const s of document.querySelectorAll('main section')) s.hidden = s.id !== name;
  for (const b of document.querySelectorAll('nav [data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === name);
  if (name === 'log') $('#logtext').textContent = log.join('\n');
}

async function connect(kind) {
  showError('');
  setConnectDisabled(true);
  const mine = ++attempt;
  const link = new transports[kind]();
  try {
    transport = link;
    $('#status').textContent = 'Spajanje…';
    const name = await link.connect();
    // korisnik je u međuvremenu odustao
    if (mine !== attempt) { await link.disconnect().catch(() => {}); return; }
    addLog('# spojeno: ' + name);
    const session = new Elm(link);
    session.log = addLog;
    // prekid s druge strane: zaustavi sesiju i prikaži spajanje
    link.onClose = () => drop('Veza s adapterom je prekinuta.');
    elm = session;
    $('nav').hidden = false;
    $('#connect').hidden = true;
    showTab('log');
    const info = await session.init();
    $('#status').textContent = `${name} · ${info.version} · protokol ${info.protocol}`;
    buildTiles(info.pids);
    $('#dtcs').replaceChildren();
    $('#clear').disabled = true;
    showTab('live');
    poll(session);
  } catch (e) {
    if (mine !== attempt) await link.disconnect().catch(() => {});
    else await drop(e.name === 'NotFoundError' ? '' : e.message);   // NotFoundError = zatvoren izbornik
  } finally {
    setConnectDisabled(false);
  }
}

const setConnectDisabled = v => document.querySelectorAll('#connect button').forEach(b => { b.disabled = v; });

// Kraj sesije. Snimljeni podaci ostaju za izvoz.
async function drop(message) {
  attempt++;
  const t = transport;
  transport = null;
  elm?.close();
  elm = null;
  setRecording(false);
  save();
  await t?.disconnect().catch(() => {});
  $('#status').textContent = 'Nije spojeno';
  $('#connect').hidden = false;
  $('nav').hidden = !log.length;
  $('#read').disabled = false;
  $('#clear').disabled = true;
  if (message) showError(message);
}

function buildTiles(supported) {
  const ids = Object.keys(PIDS).map(Number).filter(p => supported.includes(p))
    .sort((a, b) => order(a) - order(b));
  tiles = [...ids, VOLT].map(id => {
    const p = id === VOLT ? { label: 'Napon na OBD priključku', unit: 'V', d: 1 } : PIDS[id];
    const node = el('button', '', 'tile');
    const value = el('span', '–');
    const big = el('span', '', 'value');
    big.append(value, el('small', p.unit));
    const range = el('span', ' ', 'range');
    node.append(el('span', p.label, 'name'), big, range);
    const tile = { id, ...p, node, value, range, on: true };
    node.onclick = () => { tile.on = !tile.on; node.classList.toggle('off', !tile.on); };
    return tile;
  });
  $('#tiles').replaceChildren(...tiles.map(t => t.node));
}

// redoslijed iz PIDS (ključevi objekta se inače sortiraju numerički)
const ORDER = [0x0C, 0x0D, 0x05, 0x5C, 0x04, 0x49, 0x11, 0x42, 0x06, 0x07, 0x0B, 0x10, 0x0F];
const order = p => (ORDER.indexOf(p) + 1) || 100 + p;

const NO_CAR = 'Auto ne odgovara. Provjeri kontakt.';

async function poll(session) {
  while (elm === session) {
    const row = { t: new Date(), v: {} };
    let asked = 0, answered = 0;
    try {
      for (const tile of tiles) {
        if (elm !== session) break;
        if (!tile.on || $('#live').hidden && !recording) continue;
        const v = tile.id === VOLT ? parseFloat(await session.voltage()) : await session.readPid(tile.id);
        if (tile.id !== VOLT) { asked++; if (v !== undefined) answered++; }
        if (v === undefined || Number.isNaN(v)) { tile.value.textContent = '–'; continue; }
        const rounded = Number(v.toFixed(tile.d));
        tile.min = Math.min(tile.min ?? rounded, rounded);
        tile.max = Math.max(tile.max ?? rounded, rounded);
        tile.value.textContent = fmt(rounded, tile.d);
        tile.range.textContent = `${fmt(tile.min, tile.d)} – ${fmt(tile.max, tile.d)}`;
        row.v[tile.id] = rounded;
      }
    } catch (e) {
      if (elm === session) await drop(e.message);
      return;
    }
    if (elm !== session) return;
    const silent = asked > 0 && !answered;
    if (silent) showError(NO_CAR);
    else if ($('#error').textContent === NO_CAR) showError('');
    if (recording && !silent && Object.keys(row.v).length) {
      rows.push(row);
      exported = false;
      updateRecordUi();
      if (Date.now() - savedAt > 5000) save();
    }
    await new Promise(r => setTimeout(r, 100));
  }
}

function updateRecordUi() {
  $('#record').textContent = recording ? 'Zaustavi snimanje' : 'Snimaj';
  $('#count').textContent = rows.length ? `${rows.length} zapisa` : '';
  $('#export').hidden = !rows.length;
}

async function setRecording(on) {
  if (on) {
    if (!exported && rows.length && !confirm('Postoji neizvezena snimka. Obrisati je i početi novu?')) return;
    rows = [];
    cols = tiles.map(({ id, label, unit }) => ({ id, label, unit }));
    exported = true;
  }
  recording = on;
  updateRecordUi();
  save();
  // ekran se ne gasi tijekom snimanja
  if (on) await keepAwake();
  else { await wakeLock?.release().catch(() => {}); wakeLock = null; }
}

async function keepAwake() {
  wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
}

async function exportCsv() {
  const used = cols.filter(c => rows.some(r => r.v[c.id] !== undefined));
  const name = `cx30_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
  const file = new File([csv(used, rows)], name, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); exported = true; save(); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  a.click();
  exported = true;
  save();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function table(data) {
  const t = el('table');
  for (const cells of data) {
    const tr = el('tr');
    tr.append(...cells.map(c => el('td', c)));
    t.append(tr);
  }
  return t;
}

async function readDtcs() {
  const session = elm;
  if (!session) return;
  showError('');
  $('#read').disabled = true;
  $('#clear').disabled = true;
  $('#dtcs').replaceChildren(el('p', 'Čitanje…'));
  try {
    const d = await session.readDtcs();
    const out = [];
    for (const [key, title] of [['stored', 'Pohranjene'], ['pending', 'Na čekanju (pending)'], ['permanent', 'Trajne (permanent)']]) {
      out.push(el('h2', title));
      if (!d[key]) out.push(el('p', 'Modul nije odgovorio ili ne podržava upit'));
      else out.push(d[key].length ? table(d[key].map(x => [x.code, 'modul ' + x.ecu])) : el('p', 'Nema kodova'));
      for (const ecu of d.missing?.[key] ?? []) out.push(el('p', `Modul ${ecu} nije odgovorio, za njega se ne zna`, 'hint'));
    }
    $('#dtcs').replaceChildren(...out);
    // greška u freeze frameu ne smije sakriti već pročitane kodove
    // brisanje tek kad je freeze frame pročitan (brisanjem se gubi)
    try {
      const freeze = await session.freezeFrame();
      if (freeze) {
        $('#dtcs').append(el('h2', 'Freeze frame za ' + freeze.code),
          table(freeze.values.map(v => [PIDS[v.pid].label, `${fmt(v.value, PIDS[v.pid].d)} ${PIDS[v.pid].unit}`])));
      }
    } finally {
      $('#clear').disabled = !d.stored.length && !d.pending?.length;
    }
  } catch (e) {
    if (!$('#dtcs').querySelector('h2')) $('#dtcs').replaceChildren();
    showError(e.message);
  } finally {
    $('#read').disabled = false;
  }
}

async function clearDtcs() {
  if (!elm || !confirm('Obrisati greške? Brišu se i freeze frame te status readiness monitora. Motor mora biti ugašen, kontakt uključen.')) return;
  const session = elm;
  $('#clear').disabled = true;
  try {
    const r = await session.clearDtcs();
    if (r.ok) await readDtcs();
    else { showError(r.message); $('#clear').disabled = false; }
  } catch (e) {
    showError(e.message);
  }
}

document.querySelectorAll('[data-t]').forEach(b => { b.onclick = () => connect(b.dataset.t); });
document.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
$('#disconnect').onclick = () => drop('');
$('#record').onclick = () => elm && setRecording(!recording);
$('#export').onclick = exportCsv;
$('#read').onclick = readDtcs;
$('#clear').onclick = clearDtcs;
document.addEventListener('visibilitychange', () => { if (recording && !document.hidden) keepAwake(); });
addEventListener('pagehide', save);
addEventListener('beforeunload', e => { if (recording) e.preventDefault(); });
updateRecordUi();
$('#copy').onclick = () => navigator.clipboard.writeText(log.join('\n')).catch(() => showError('Kopiranje nije uspjelo'));
