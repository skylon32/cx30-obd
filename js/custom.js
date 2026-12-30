// Vlastiti senzori: korisnik zada modul, oznaku (DID) i formulu. Samo čitanje (servis 22).
import { FACTORY } from './mazda.js';
import * as store from './store.js';

const FUNCTIONS = {
  S8: x => (x + 0x80) % 0x100 - 0x80,
  S16: x => (x + 0x8000) % 0x10000 - 0x8000,
};

// Formula nad bajtovima odgovora: A, B, C... do H, brojevi, + - * / ( ), S8(), S16().
// Namjerno bez eval(), da upisani tekst ne može izvršiti ništa drugo.
export function compile(text) {
  const tokens = text.toUpperCase().match(/S16|S8|[A-H]|\d+(?:[.,]\d+)?|[-+*/()]|\S/g) ?? [];
  let i = 0, n = 0;
  const fail = () => { throw new Error(tokens[i] === undefined ? 'Formula nije dovršena' : `Neočekivano u formuli: ${tokens[i]}`); };
  const expect = t => { if (tokens[i] !== t) fail(); i++; };
  function atom() {
    const t = tokens[i];
    if (t === '-') { i++; const a = atom(); return b => -a(b); }
    if (t === '(') { i++; const a = sum(); expect(')'); return a; }
    if (FUNCTIONS[t]) { i++; expect('('); const a = sum(); expect(')'); return b => FUNCTIONS[t](a(b)); }
    if (/^[A-H]$/.test(t ?? '')) { i++; const at = t.charCodeAt(0) - 65; n = Math.max(n, at + 1); return b => b[at]; }
    if (/^\d/.test(t ?? '')) { i++; const v = Number(t.replace(',', '.')); return () => v; }
    return fail();
  }
  function product() {
    let a = atom();
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op = tokens[i++], l = a, r = atom();
      a = op === '*' ? b => l(b) * r(b) : b => l(b) / r(b);
    }
    return a;
  }
  function sum() {
    let a = product();
    while (tokens[i] === '+' || tokens[i] === '-') {
      const op = tokens[i++], l = a, r = product();
      a = op === '+' ? b => l(b) + r(b) : b => l(b) - r(b);
    }
    return a;
  }
  const run = sum();
  if (i < tokens.length) fail();
  if (!n) throw new Error('Formula mora koristiti barem jedan bajt (A, B, C…)');
  return { n, f: b => { const v = run(b); return Number.isFinite(v) ? v : undefined; } };
}

let list = store.load('custom', []);

function register(c) {
  const { n, f } = compile(c.formula);
  FACTORY[c.id] = { req: c.req, did: c.did, n, g: 'vlastiti', label: c.label, unit: c.unit, d: c.d, f, every: c.off ? 0 : c.every, custom: true };
}
for (const c of list) try { register(c); } catch { /* oštećen zapis se preskače */ }

export const customs = () => list.filter(c => !c.off);
export const activeIds = () => customs().map(c => c.id).filter(id => FACTORY[id]);

export function addCustom({ label, unit = '', req, did, formula, d = 1, every = 5 }) {
  label = label.trim();
  if (!label) throw new Error('Upiši naziv senzora');
  if (did === 0xF190) throw new Error('Broj šasije se ne prikazuje kao senzor');
  const c = { id: `c${req.toString(16)}${did.toString(16).padStart(4, '0')}n${list.length}`, label, unit: unit.trim(), req, did, formula, d, every };
  register(c);
  list = [...list, c];
  store.save('custom', list);
  return c.id;
}

// Definicija ostaje zbog starih vožnji u kojima je senzor snimljen, samo se više ne čita
export function removeCustom(id) {
  list = list.map(c => c.id === id ? { ...c, off: true } : c);
  if (FACTORY[id]) FACTORY[id].every = 0;
  store.save('custom', list);
}
