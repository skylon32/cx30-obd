// Čiste funkcije: parsiranje ELM327 odgovora (CAN, ATH1, ATS1) i dekodiranje OBD-II.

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
      done.push({ ecu, data: b.slice(1, 1 + (b[0] & 15)) });
    } else if (type === 1) {
      open.set(ecu, { len: ((b[0] & 15) << 8) | b[1], data: b.slice(2), seq: 1 });
    } else if (type === 2) {
      const m = open.get(ecu);
      if (!m) continue;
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

const pct = a => a * 100 / 255;
const temp = a => a - 40;
const trim = a => (a - 128) * 100 / 128;
const word = (a, b) => a * 256 + b;

// n = broj bajtova, d = broj decimala za prikaz
export const PIDS = {
  0x0C: { label: 'Okretaji', unit: 'o/min', n: 2, d: 0, f: (a, b) => word(a, b) / 4 },
  0x0D: { label: 'Brzina', unit: 'km/h', n: 1, d: 0, f: a => a },
  0x05: { label: 'Rashladna tekućina', unit: '°C', n: 1, d: 0, f: temp },
  0x5C: { label: 'Temperatura ulja', unit: '°C', n: 1, d: 0, f: temp },
  0x0F: { label: 'Usisni zrak', unit: '°C', n: 1, d: 0, f: temp },
  0x46: { label: 'Vanjska temperatura', unit: '°C', n: 1, d: 0, f: temp },
  0x3C: { label: 'Temperatura katalizatora', unit: '°C', n: 2, d: 0, f: (a, b) => word(a, b) / 10 - 40 },
  0x04: { label: 'Opterećenje motora', unit: '%', n: 1, d: 0, f: pct },
  0x49: { label: 'Papučica gasa', unit: '%', n: 1, d: 0, f: pct },
  0x11: { label: 'Zaklopka gasa', unit: '%', n: 1, d: 0, f: pct },
  0x0B: { label: 'Tlak u usisu (MAP)', unit: 'kPa', n: 1, d: 0, f: a => a },
  0x33: { label: 'Atmosferski tlak', unit: 'kPa', n: 1, d: 0, f: a => a },
  0x10: { label: 'Protok zraka (MAF)', unit: 'g/s', n: 2, d: 1, f: (a, b) => word(a, b) / 100 },
  0x06: { label: 'Fuel trim kratkoročni', unit: '%', n: 1, d: 1, f: trim },
  0x07: { label: 'Fuel trim dugoročni', unit: '%', n: 1, d: 1, f: trim },
  0x44: { label: 'Zadana lambda', unit: 'λ', n: 2, d: 2, f: (a, b) => word(a, b) * 2 / 65536 },
  0x0E: { label: 'Predpaljenje', unit: '°', n: 1, d: 1, f: a => a / 2 - 64 },
  0x23: { label: 'Tlak goriva (rail)', unit: 'kPa', n: 2, d: 0, f: (a, b) => word(a, b) * 10 },
  0x5E: { label: 'Potrošnja', unit: 'L/h', n: 2, d: 2, f: (a, b) => word(a, b) / 20 },
  0x2F: { label: 'Razina goriva', unit: '%', n: 1, d: 0, f: pct },
  0x42: { label: 'Napon upravljačke jedinice', unit: 'V', n: 2, d: 2, f: (a, b) => word(a, b) / 1000 },
  0x1F: { label: 'Vrijeme od pokretanja', unit: 's', n: 2, d: 0, f: word },
};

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
  const head = ['Vrijeme', ...cols.map(c => `${c.label} [${c.unit}]`)];
  const body = rows.map(r => [time(r.t),
    ...cols.map(c => r.v[c.id] === undefined ? '' : String(r.v[c.id]).replace('.', ','))]);
  return '\ufeff' + [head, ...body].map(x => x.join(';')).join('\r\n') + '\r\n';
}
