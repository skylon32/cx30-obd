// Mode 01 parametri: broj bajtova (n), formula, prikaz i grupa.
import { FACTORY } from './mazda.js';

const pct = a => a * 100 / 255;
const temp = a => a - 40;
const trim = a => (a - 128) * 100 / 128;
const word = (a, b) => a * 256 + b;
const signed = (a, b) => (word(a, b) + 0x8000) % 0x10000 - 0x8000;

export const GROUPS = {
  motor: 'Motor', smjesa: 'Gorivo i smjesa', temp: 'Temperature',
  voznja: 'Vožnja', struja: 'Elektrika', gume: 'Gume', klima: 'Klima i hlađenje', servis: 'Servis', emisije: 'Emisije i brojači', vlastiti: 'Vlastiti senzori',
};

const FUEL_SYSTEM = { 0: 'motor ugašen', 1: 'otvorena petlja (hladan)', 2: 'zatvorena petlja', 4: 'otvorena petlja (opterećenje / prekid goriva)', 8: 'otvorena petlja (kvar)', 16: 'zatvorena petlja, kvar senzora' };
const FUEL_TYPE = { 1: 'benzin', 2: 'metanol', 3: 'etanol', 4: 'dizel', 5: 'LPG', 6: 'CNG', 17: 'hibrid, benzin', 19: 'hibrid, dizel' };
const OBD_STD = { 1: 'OBD-II (CARB)', 6: 'EOBD', 7: 'EOBD i OBD-II', 9: 'EOBD, OBD i OBD-II', 17: 'EMD' };

const p = (g, label, unit, n, d, f, extra) => ({ g, label, unit, n, d, f, ...extra });

export const PIDS = {
  0x0C: p('motor', 'Okretaji', 'o/min', 2, 0, (a, b) => word(a, b) / 4),
  0x04: p('motor', 'Opterećenje motora', '%', 1, 0, pct),
  0x43: p('motor', 'Apsolutno opterećenje', '%', 2, 0, (a, b) => word(a, b) * 100 / 255),
  0x0E: p('motor', 'Predpaljenje', '°', 1, 1, a => a / 2 - 64),
  0x0A: p('smjesa', 'Tlak goriva, niska strana', 'kPa', 1, 0, a => a * 3),
  0x0B: p('motor', 'Tlak u usisu (MAP)', 'kPa', 1, 0, a => a),
  0x10: p('motor', 'Protok zraka (MAF)', 'g/s', 2, 1, (a, b) => word(a, b) / 100),
  0x11: p('motor', 'Zaklopka gasa', '%', 1, 0, pct),
  0x4C: p('motor', 'Zadana zaklopka', '%', 1, 0, pct),
  0x2C: p('motor', 'Zadani EGR', '%', 1, 0, pct),
  0x2D: p('motor', 'Odstupanje EGR-a', '%', 1, 1, trim),
  0x61: p('motor', 'Traženi moment', '%', 1, 0, a => a - 125),
  0x62: p('motor', 'Ostvareni moment', '%', 1, 0, a => a - 125),
  0x63: p('motor', 'Referentni moment', 'Nm', 2, 0, word),
  0x8E: p('motor', 'Moment trenja', '%', 1, 0, a => a - 125),
  0x1F: p('motor', 'Vrijeme od pokretanja', 's', 2, 0, word),

  0x44: p('smjesa', 'Zadana lambda', 'λ', 2, 2, (a, b) => word(a, b) * 2 / 65536),
  0x34: p('smjesa', 'Izmjerena lambda', 'λ', 4, 2, (a, b) => word(a, b) * 2 / 65536),
  0x06: p('smjesa', 'Fuel trim kratkoročni', '%', 1, 1, trim),
  0x07: p('smjesa', 'Fuel trim dugoročni', '%', 1, 1, trim),
  0x15: p('smjesa', 'Lambda sonda iza katalizatora', 'V', 2, 2, a => a / 200),
  0x23: p('smjesa', 'Tlak goriva (rail)', 'bar', 2, 0, (a, b) => word(a, b) / 10),
  0x59: p('smjesa', 'Tlak goriva (rail, apsolutni)', 'bar', 2, 0, (a, b) => word(a, b) / 10),
  0x5E: p('smjesa', 'Potrošnja (ECU)', 'L/h', 2, 2, (a, b) => word(a, b) / 20),
  0x9D: p('smjesa', 'Protok goriva (ECU)', 'g/s', 4, 2, (a, b) => word(a, b) / 50),
  0x03: p('smjesa', 'Regulacija smjese', '', 2, 0, a => a, { text: v => FUEL_SYSTEM[v] ?? 'nepoznato (' + v + ')' }),
  0x2F: p('smjesa', 'Razina goriva', '%', 1, 0, pct),
  0x52: p('smjesa', 'Udio etanola', '%', 1, 0, pct),
  0x51: p('smjesa', 'Vrsta goriva', '', 1, 0, a => a, { text: v => FUEL_TYPE[v] ?? 'oznaka ' + v }),

  0x05: p('temp', 'Rashladna tekućina', '°C', 1, 0, temp),
  0x5C: p('temp', 'Motorno ulje', '°C', 1, 0, temp),
  0x0F: p('temp', 'Usisni zrak', '°C', 1, 0, temp),
  0x46: p('temp', 'Vanjska temperatura', '°C', 1, 0, temp),
  0x3C: p('temp', 'Katalizator', '°C', 2, 0, (a, b) => word(a, b) / 10 - 40),
  0x3E: p('temp', 'Katalizator, senzor 2', '°C', 2, 0, (a, b) => word(a, b) / 10 - 40),

  0x0D: p('voznja', 'Brzina', 'km/h', 1, 0, a => a),
  0x49: p('voznja', 'Papučica gasa', '%', 1, 0, pct),
  0x5A: p('voznja', 'Relativna papučica gasa', '%', 1, 0, pct),
  0xA4: p('voznja', 'Stupanj prijenosa', '', 4, 0, (a, b) => a & 1 ? b >> 4 : undefined),
  0xA6: p('voznja', 'Stanje kilometara', 'km', 4, 0, (a, b, c, d) => (word(a, b) * 65536 + word(c, d)) / 10),

  0x42: p('struja', 'Napon upravljačke jedinice', 'V', 2, 2, (a, b) => word(a, b) / 1000),
  0x5B: p('struja', 'Stanje hibridne baterije', '%', 1, 0, pct),

  0x33: p('emisije', 'Atmosferski tlak', 'kPa', 1, 0, a => a),
  0x2E: p('emisije', 'Ispiranje EVAP-a', '%', 1, 0, pct),
  0x32: p('emisije', 'Tlak u EVAP sustavu', 'Pa', 2, 0, (a, b) => signed(a, b) / 4),
  0x21: p('emisije', 'Prijeđeno s upaljenom lampicom', 'km', 2, 0, word),
  0x4D: p('emisije', 'Vrijeme s upaljenom lampicom', 'min', 2, 0, word),
  0x30: p('emisije', 'Zagrijavanja od brisanja grešaka', '', 1, 0, a => a),
  0x31: p('emisije', 'Prijeđeno od brisanja grešaka', 'km', 2, 0, word),
  0x4E: p('emisije', 'Vrijeme rada od brisanja grešaka', 'min', 2, 0, word),
  0x1C: p('emisije', 'OBD norma', '', 1, 0, a => a, { text: v => OBD_STD[v] ?? 'oznaka ' + v }),
};

// Izračunate veličine i napon s adaptera; id je tekst
export const DERIVED = {
  volt: { g: 'struja', label: 'Napon na OBD priključku', unit: 'V', d: 1 },
  lph: { g: 'smjesa', label: 'Potrošnja', unit: 'L/h', d: 1 },
  l100: { g: 'smjesa', label: 'Potrošnja na 100 km', unit: 'L/100 km', d: 1 },
  kw: { g: 'motor', label: 'Snaga (iz momenta)', unit: 'kW', d: 0 },
};

export const signal = id => PIDS[id] ?? DERIVED[id] ?? FACTORY[id];

export function format(id, v) {
  const s = signal(id);
  if (v === undefined || v === null) return '–';
  if (s.text) return s.text(v);
  return v.toLocaleString('hr-HR', { minimumFractionDigits: s.d, maximumFractionDigits: s.d, useGrouping: Math.abs(v) >= 10000 });
}
export const withUnit = (id, v) => v === undefined || v === null ? '–' : `${format(id, v)} ${signal(id).unit}`.trim();

// Vrijednosti koje se ne mijenjaju tijekom vožnje: čitaju se uz status, ne u petlji
export const STATIC = [0x1C, 0x51, 0x63, 0x21, 0x4D, 0x30, 0x31, 0x4E, 0xA6];
const FAST = [0x0C, 0x0D, 0x10, 0x9D, 0x0B, 0x49, 0x04, 0x11];
const MID = [0x44, 0x03, 0x34, 0x06, 0x0E, 0x23, 0x59, 0x11, 0x04, 0x62, 0xA4, 0x43, 0x4C, 0x61, 0x2C, 0x15, 0x5E];

// Raspored čitanja: brze veličine u svakom krugu, ostale rjeđe.
// boost = veličine na grafu, čitaju se jednako često kao brze.
export function plan(supported, size, boost = []) {
  const has = p => supported.includes(p) && PIDS[p];
  const cut = list => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
  const live = Object.keys(PIDS).map(Number).filter(p => has(p) && !STATIC.includes(p));
  const fast = FAST.filter(has).slice(0, 6);
  for (const b of boost) if (has(b) && live.includes(b) && !fast.includes(b)) fast.push(b);
  const mid = MID.filter(p => has(p) && !fast.includes(p));
  const slow = live.filter(p => !fast.includes(p) && !mid.includes(p));
  return { fast: cut(fast), mid: cut(mid), slow: cut(slow) };
}
