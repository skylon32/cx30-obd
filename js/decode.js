// Dekodiranje statusa: readiness, mode 06, mode 09, UDS.
import { dtcName } from './elm.js';

export const hex = (n, w = 2) => n.toString(16).padStart(w, '0').toUpperCase();
export const ascii = bytes => String.fromCharCode(...bytes.filter(b => b >= 32 && b < 127)).trim();

const SPARK = ['Katalizator', 'Zagrijavani katalizator', 'EVAP (pare goriva)', 'Sekundarni zrak', 'Filter čestica (GPF)', 'Lambda sonde', 'Grijači lambda sondi', 'EGR / VVT'];
const DIESEL = ['NMHC katalizator', 'NOx / SCR', null, 'Tlak punjenja', null, 'Senzori ispušnih plinova', 'Filter čestica (DPF)', 'EGR / VVT'];

// PID 01 i 41: četiri bajta -> lampica, broj grešaka i monitori
export function readiness([a, b, c, d]) {
  const monitors = [];
  ['Izostanci paljenja', 'Sustav goriva', 'Komponente'].forEach((name, i) => {
    if (b >> i & 1) monitors.push({ name, done: !(b >> (i + 4) & 1) });
  });
  (b & 8 ? DIESEL : SPARK).forEach((name, i) => {
    if (name && c >> i & 1) monitors.push({ name, done: !(d >> i & 1) });
  });
  return { mil: !!(a & 0x80), count: a & 0x7F, monitors };
}

// Mode 09: [49, tip, broj, podaci...] -> tekstovi duljine len
export function infoTexts(data, len) {
  const out = [];
  for (let i = 3; i < data.length; i += len) {
    const t = ascii(data.slice(i, i + len));
    if (t) out.push(t);
  }
  return out;
}

// Mode 09 tip 17: potrošnja od proizvodnje (OBFCM). Raspored bajtova nije potvrđen za Mazdu,
// zato se nerealne vrijednosti odbacuju.
export function lifetimeFuel(data) {
  if (data.length < 19) return null;
  const u32 = i => data.slice(i, i + 4).reduce((a, b) => a * 256 + b, 0);
  const km = u32(7) / 10, liters = u32(15) / 100;
  const l100 = liters / km * 100;
  return km < 2e6 && l100 > 2 && l100 < 30 ? { km, liters, l100 } : null;
}

// Mode 06: jedinice i skaliranje (UASID). Predznak imaju oznake >= 80h.
const UAS = {
  0x01: [1, ''], 0x02: [0.1, ''], 0x03: [0.01, ''], 0x04: [0.001, ''], 0x05: [0.0000305, ''], 0x06: [0.000305, ''],
  0x07: [0.25, 'o/min'], 0x08: [0.01, 'km/h'], 0x09: [1, 'km/h'], 0x0A: [0.122, 'mV'], 0x0B: [0.001, 'V'], 0x0C: [0.01, 'V'],
  0x0D: [0.00390625, 'mA'], 0x0E: [0.001, 'A'], 0x0F: [0.01, 'A'], 0x10: [1, 'ms'], 0x11: [100, 'ms'], 0x12: [1, 's'],
  0x13: [0.001, 'Ω'], 0x14: [1, 'Ω'], 0x15: [1, 'kΩ'], 0x16: [0.1, '°C', -40], 0x17: [0.01, 'kPa'], 0x18: [0.0117, 'kPa'],
  0x19: [0.079, 'kPa'], 0x1A: [1, 'kPa'], 0x1B: [10, 'kPa'], 0x1C: [0.01, '°'], 0x1D: [0.5, '°'], 0x1E: [0.0000305, 'λ'],
  0x20: [0.00390625, ''], 0x21: [0.001, 'Hz'], 0x22: [1, 'Hz'], 0x23: [1, 'kHz'], 0x24: [1, 'puta'], 0x25: [1, 'km'],
  0x27: [0.01, 'g/s'], 0x28: [1, 'g/s'], 0x29: [0.25, 'Pa/s'], 0x2F: [0.01, '%'], 0x30: [0.001526, '%'], 0x34: [1, 'min'], 0x35: [10, 'ms'],
  0x81: [1, ''], 0x82: [0.1, ''], 0x83: [0.01, ''], 0x84: [0.001, ''], 0x85: [0.0000305, ''], 0x86: [0.000305, ''],
  0x8A: [0.122, 'mV'], 0x8B: [0.001, 'V'], 0x8C: [0.01, 'V'], 0x8D: [0.00390625, 'mA'], 0x8E: [0.001, 'A'], 0x90: [1, 'ms'],
  0x96: [0.1, '°C'], 0x99: [0.1, 'kPa'], 0x9C: [0.01, '°'], 0x9D: [0.5, '°'], 0xA8: [1, 'g/s'], 0xA9: [0.25, 'Pa/s'],
  0xAF: [0.01, '%'], 0xB0: [0.003052, '%'], 0xFC: [0.01, 'kPa'], 0xFD: [0.001, 'kPa'], 0xFE: [0.25, 'Pa'],
};

export function monitorName(mid) {
  const bank = base => `red ${((mid - base) >> 2) + 1}, senzor ${((mid - base) & 3) + 1}`;
  if (mid >= 0x01 && mid <= 0x10) return 'Lambda sonda, ' + bank(0x01);
  if (mid >= 0x21 && mid <= 0x24) return 'Katalizator, red ' + (mid - 0x20);
  if (mid >= 0x31 && mid <= 0x34) return 'EGR, red ' + (mid - 0x30);
  if (mid >= 0x35 && mid <= 0x38) return 'VVT, red ' + (mid - 0x34);
  if (mid >= 0x39 && mid <= 0x3D) return 'EVAP sustav';
  if (mid >= 0x41 && mid <= 0x50) return 'Grijač lambda sonde, ' + bank(0x41);
  if (mid >= 0x61 && mid <= 0x64) return 'Zagrijavani katalizator, red ' + (mid - 0x60);
  if (mid >= 0x71 && mid <= 0x74) return 'Sekundarni zrak';
  if (mid >= 0x81 && mid <= 0x84) return 'Sustav goriva, red ' + (mid - 0x80);
  if (mid === 0xA1) return 'Izostanci paljenja, ukupno';
  if (mid >= 0xA2 && mid <= 0xAD) return 'Izostanci paljenja, cilindar ' + (mid - 0xA1);
  if (mid >= 0xB2 && mid <= 0xB3) return 'Filter čestica, red ' + (mid - 0xB1);
  return 'Monitor ' + hex(mid) + 'h';
}

// data = [46, (MID, TID, jedinica, vrijednost, min, max) * n]
export function testResults(data) {
  const out = [];
  for (let i = 1; i + 9 <= data.length; i += 9) {
    const [mid, tid, uas, ...w] = data.slice(i, i + 9);
    const raw = [w[0] * 256 + w[1], w[2] * 256 + w[3], w[4] * 256 + w[5]]
      .map(v => uas >= 0x80 && v >= 0x8000 ? v - 0x10000 : v);
    const [k, unit, off = 0] = UAS[uas] ?? [1, 'sirovo'];
    const [value, min, max] = raw.map(v => Number((v * k + off).toPrecision(5)));
    // sve nule = test još nije izveden od zadnjeg brisanja
    const ran = raw.some(v => v !== 0);
    out.push({ mid, tid, name: monitorName(mid), value, min, max, unit, ran, ok: raw[0] >= raw[1] && raw[0] <= raw[2] });
  }
  return out;
}

// UDS 19 02: [59, 02, maska, (3 bajta koda, status) * n]
export function udsDtcs(data) {
  const out = [];
  for (let i = 3; i + 4 <= data.length; i += 4) {
    const [a, b, c, s] = data.slice(i, i + 4);
    if (!a && !b && !c) continue;
    out.push({ code: dtcName(a, b), sub: hex(c), active: !!(s & 1), pending: !!(s & 4), confirmed: !!(s & 8) });
  }
  return out;
}
