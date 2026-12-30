import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, addCustom, removeCustom, activeIds } from '../js/custom.js';
import { batteryReport, SpeedCheck, compareTrips } from '../js/checks.js';
import { csv } from '../js/elm.js';
import { FACTORY } from '../js/mazda.js';
import { signal, withUnit } from '../js/pids.js';
import { TripLog } from '../js/triplog.js';
import { reportText, modulesText, tripFile } from '../js/report.js';
import { Trip } from '../js/fuel.js';

test('formula senzora: prednost, zagrade, predznak, decimalni zarez', () => {
  assert.equal(compile('(A*256+B)/100-40').f([0x2E, 0xE0]), 80);
  assert.equal(compile('A+B*2').f([1, 3]), 7);
  assert.equal(compile('10-4-3+A').f([0]), 3);
  assert.equal(compile('-A*0,5').f([10]), -5);
  assert.equal(compile('s16(a*256+b)/16').f([0xFF, 0xF0]), -1);
  assert.equal(compile('S8(C)').f([0, 0, 0x80]), -128);
  assert.equal(compile('A+D').n, 4);
  assert.equal(compile('A/B').f([1, 0]), undefined);
});

test('neispravna formula daje poruku, ne izvršava ništa', () => {
  for (const bad of ['', 'A+', '(A', 'A)', '12', 'alert(1)', 'A;B', 'A**B', 'I+1', 'constructor']) assert.throws(() => compile(bad), Error, bad);
});

test('vlastiti senzor: dodavanje i uklanjanje', () => {
  assert.throws(() => addCustom({ label: 'VIN', req: 0x7E0, did: 0xF190, formula: 'A' }), /šasije/);
  assert.throws(() => addCustom({ label: ' ', req: 0x7E0, did: 1, formula: 'A' }), /naziv/);
  const id = addCustom({ label: 'Proba', unit: '°C', req: 0x7E0, did: 0x1310, formula: '(A*256+B)/100-40' });
  assert.ok(activeIds().includes(id));
  assert.equal(withUnit(id, 80), '80,0 °C');
  removeCustom(id);
  assert.ok(!activeIds().includes(id));
  assert.equal(signal(id).label, 'Proba');     // stare snimke i dalje znaju naziv
  assert.equal(FACTORY[id].every, 0);
});

test('nove Mazdine formule na poznatim bajtovima', () => {
  assert.ok(Math.abs(FACTORY.x7e00304.f([0x70, 0x1C]) - 14.006) < 0.01);
  assert.equal(FACTORY.x7e016e9.f([0, 113]), 14.125);
  assert.equal(FACTORY.x7e003ec.f([0xFF, 0x00]), -0.5);
  assert.ok(Math.abs(FACTORY.x7e00393.f([0x02, 0x6C]) - 12.4) < 0.05);
});

test('akumulator: granice', () => {
  assert.deepEqual(batteryReport({ rest: [12.6, 12.6, 9], crank: [12, 10.1, 11], run: [14.2] }).map(r => r.level), ['ok', 'ok', 'ok']);
  assert.deepEqual(batteryReport({ rest: [11.8], crank: [9.1], run: [12.7] }).map(r => r.level), ['bad', 'warn', 'warn']);
  assert.deepEqual(batteryReport({}), []);
});

test('akumulator: neuhvaćen pad i napon punjenja nisu prolaz', () => {
  assert.deepEqual(batteryReport({ rest: [12.6], crank: [12.6, 12.5], run: [14.2] }).map(r => r.level), ['ok', 'none', 'ok']);
  assert.equal(batteryReport({ rest: [14.1] })[0].level, 'none');
});

test('CSV: točka-zarez u nazivu senzora ne pomiče stupce', () => {
  const head = csv([{ id: 'a', label: 'Tlak; "ulje"', unit: 'x' }], []).split('\r\n')[0];
  assert.equal(head, '\ufeffVrijeme;"Tlak; ""ulje"" [x]"');
});

test('izvoz modula: nazivi, greške i neodgovoreni upiti', () => {
  const text = modulesText({ at: 0, list: [{ req: 0x7C1, ids: { Softver: 'ABC-1' }, dtcs: [{ code: 'U0100', sub: '00', confirmed: true }] }, { req: 0x726, ids: {}, dtcs: null }] }, { ids: ['x7e01310'] });
  assert.match(text, /7C1 Nepoznat modul\n- Softver: ABC-1\n- Greške: U0100-00 \(potvrđena\)/);
  assert.match(text, /726 Karoserija \(BCM\)\n- Greške: modul ne daje popis/);
  assert.match(text, /koji odgovaraju\n7E0\/1310 Motorno ulje\n\nMazdini podaci bez odgovora/);
});

test('log uz vožnju: početak cijeli, poslije samo greške i neredovite naredbe', () => {
  const log = new TripLog(), now = new Date(2026, 0, 1, 8, 5, 9);
  log.start();
  for (let i = 0; i < 1000; i++) { log.add('> 010C', now); log.add('  7E8 04 41 0C 0C 80', now); }
  assert.equal(log.take().length, 2000);
  log.add('> 010C', now); log.add('  7E8 04 41 0C 0C 80', now);
  log.add('> 010D', now); log.add('  CAN ERROR', now);
  log.add('> 03', now); log.add('  7E8 02 43 00', now);
  log.add('# veza prekinuta', now);
  assert.deepEqual(log.take(), ['08:05:09 > 010D', '  CAN ERROR', '08:05:09 > 03', '  7E8 02 43 00', '08:05:09 # veza prekinuta']);
  assert.deepEqual(log.take(), []);
});

test('datoteka za analizu ima sve dijelove i bez njih', () => {
  const text = tripFile({ trip: { start: 0, end: 1 }, status: null, modules: 'M', log: ['a', 'b'], csv: '\ufeffVrijeme' });
  assert.match(text, /STATUSI =====\nnema podataka/);
  assert.match(text, /LOG =====\na\nb\n/);
  assert.match(text, /CSV\) =====\nVrijeme/);
});

test('GPS: broji se samo mirna vožnja', () => {
  const c = new SpeedCheck();
  for (let i = 0; i < 10; i++) c.add(i * 1000, 40 + i * 5, 11, 5);
  assert.equal(c.count, 0);
  for (let i = 10; i < 40; i++) c.add(i * 1000, 103, 100, 5);
  assert.ok(Math.abs(c.result.percent - 3) < 1e-9);
  const n = c.count;
  c.add(41000, 103, 100, 80);
  assert.equal(c.count, n);
});

test('usporedba vožnji i izvještaj bez broja šasije', () => {
  const t = new Trip({ start: 1, end: 2, km: 10, liters: 0.6, fuelKm: 10, seconds: 900, moving: 800, idle: 100, off: 45, lean: 400 });
  const [avg, , , , lean, idle, off] = compareTrips(t, new Trip());
  assert.equal(avg.a, 6);
  assert.equal(avg.b, undefined);
  assert.equal(lean.a, 50);
  assert.equal(off.a, 5);
  assert.ok(idle.a > 11);
  const text = reportText([['Vozilo i servis', [{ label: 'VIN', value: 'JMZ123' }, { label: 'Lampica motora', value: 'upaljena', level: 'bad', note: 'x' }]]], { at: 0 });
  assert.ok(!text.includes('JMZ123'));
  assert.match(text, /Lampica motora: upaljena \[problem\] \(x\)/);
});
