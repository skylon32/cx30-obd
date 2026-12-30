// Čiste funkcije: parsiranje ELM327 odgovora (CAN, ATH1, ATS1) i dekodiranje OBD-II.

import { PIDS } from './pids.js';

// Vraća [{ecu, data}] sa sastavljenim ISO-TP porukama. Nepotpune poruke se odbacuju.
export function parseFrames(text) {
  const done = [];
  const open = new Map();
  for (const line of text.split(/[\r\n]+/)) {
    let t = line.trim().split(/\s+/);
    let ecu;
    if (/^[0-9A-F]{3}$/.test(t[0])) { ecu = t[0]; t = t.slice(1); }
    else if (t[0] === '18' && t[1] === 'DA') { ecu = t.slice(0, 4).join(''); t = t.slice(4); }
    else continue;
    if (!t.length || !t.every(x => /^[0-9A-F]{2}$/.test(x))) continue;
    const b = t.map(x => parseInt(x, 16));
    const type = b[0] >> 4;
    if (type === 0) {
      const len = b[0] & 15;
      if (b.length <= len) done.incomplete = true;
      else if (len) done.push({ ecu, data: b.slice(1, 1 + len) });
    } else if (type === 1) {
      open.set(ecu, { len: ((b[0] & 15) << 8) | b[1], data: b.slice(2), seq: 1 });
    } else if (type === 2) {
      const m = open.get(ecu);
      if (!m) { done.incomplete = true; continue; }   // prvi okvir je izgubljen
      if ((b[0] & 15) !== m.seq) { open.delete(ecu); done.incomplete = true; continue; }
      m.seq = (m.seq + 1) & 15;
      m.data.push(...b.slice(1));
    }
    const m = open.get(ecu);
    if (m && m.data.length >= m.len) {
      done.push({ ecu, data: m.data.slice(0, m.len) });
      open.delete(ecu);
    }
  }
  if (open.size) done.incomplete = true;
  return done;
}

// Bitmapa iz PID-a 00/20/40/60 -> popis podržanih PID-ova
export function supportedPids(base, bytes) {
  const out = [];
  bytes.slice(0, 4).forEach((byte, i) => {
    for (let bit = 0; bit < 8; bit++) if (byte & (0x80 >> bit)) out.push(base + i * 8 + bit + 1);
  });
  return out;
}

// Odgovor na više PID-ova odjednom: [pid, bajtovi, pid, bajtovi...] -> {pid: vrijednost}
export function splitBatch(bytes) {
  const out = {};
  for (let i = 0; i < bytes.length;) {
    const def = PIDS[bytes[i]];
    if (!def || i + 1 + def.n > bytes.length) break;
    const v = def.f(...bytes.slice(i + 1, i + 1 + def.n));
    if (v !== undefined) out[bytes[i]] = v;
    i += 1 + def.n;
  }
  return out;
}

export function dtcName(a, b) {
  return 'PCBU'[a >> 6] + ((a >> 4) & 3) + (a & 15).toString(16).toUpperCase()
    + b.toString(16).padStart(2, '0').toUpperCase();
}

// data = [43|47|4A, broj, a, b, a, b, ...]
export function decodeDtcs(data) {
  const out = [];
  for (let i = 0; i < data[1] && 3 + i * 2 < data.length; i++) {
    out.push(dtcName(data[2 + i * 2], data[3 + i * 2]));
  }
  return out;
}

// CSV s ; i decimalnim zarezom (hrvatski Excel)
export function csv(cols, rows) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const time = d => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `
    + `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  const cell = x => /[;"\r\n]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x;
  const head = ['Vrijeme', ...cols.map(c => cell(`${c.label} [${c.unit}]`))];
  const body = rows.map(r => [time(r.t),
    ...cols.map(c => r.v[c.id] === undefined ? '' : String(r.v[c.id]).replace('.', ','))]);
  return '\ufeff' + [head, ...body].map(x => x.join(';')).join('\r\n') + '\r\n';
}
