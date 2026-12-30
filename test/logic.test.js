import test from 'node:test';
import assert from 'node:assert/strict';
import { readiness, testResults, udsDtcs, lifetimeFuel } from '../js/decode.js';
import { fuelRate, Trip, derive } from '../js/fuel.js';
import { Alerts } from '../js/alerts.js';
import { FACTORY } from '../js/mazda.js';
import { dtcText } from '../js/dtc-hr.js';

test('readiness: lampica, broj grešaka, monitori', () => {
  const r = readiness([0x82, 0x07, 0x61, 0x20]);
  assert.equal(r.mil, true);
  assert.equal(r.count, 2);
  assert.deepEqual(r.monitors.map(m => [m.name, m.done]), [
    ['Izostanci paljenja', true], ['Sustav goriva', true], ['Komponente', true],
    ['Katalizator', true], ['Lambda sonde', false], ['Grijači lambda sondi', true]]);
});

test('mode 06: skaliranje, predznak, pad testa', () => {
  const [a, b] = testResults([0x46, 0x01, 0x05, 0x0B, 0x01, 0x90, 0, 0, 0x02, 0xBC, 0x21, 0x80, 0x9C, 0xFF, 0x00, 0xFF, 0x80, 0, 0]);
  assert.deepEqual([a.value, a.min, a.max, a.unit, a.ok], [0.4, 0, 0.7, 'V', true]);
  assert.deepEqual([b.value, b.min, b.max, b.ok], [-2.56, -1.28, 0, false]);
});

test('UDS greške', () => {
  assert.deepEqual(udsDtcs([0x59, 2, 0xFF, 0xC1, 0x00, 0x87, 0x09]), [{ code: 'U0100', sub: '87', active: true, pending: false, confirmed: true }]);
});

test('OBFCM: nerealne vrijednosti se odbacuju', () => {
  assert.equal(lifetimeFuel([0x49, 0x17, 1, ...Array(16).fill(0xFF)]), null);
  assert.equal(lifetimeFuel([0x49, 0x17, 1, ...Array(16).fill(0)]), null);
});

test('potrošnja: ECU ima prednost, MAF s lambdom, prekid goriva, ugašen motor', () => {
  assert.equal(fuelRate({ 0x0C: 0, 0x10: 3 }), 0);
  assert.equal(fuelRate({ 0x0C: 700, 0x9D: 0.2 }).toFixed(3), '0.966');
  assert.equal(fuelRate({ 0x0C: 650, 0x10: 1.8, 0x44: 1 }).toFixed(2), '0.59');
  assert.equal(fuelRate({ 0x0C: 2000, 0x10: 20, 0x44: 2 }), fuelRate({ 0x0C: 2000, 0x10: 10, 0x44: 1 }));
  assert.equal(fuelRate({ 0x0C: 2000, 0x0D: 60, 0x10: 5, 0x03: 4, 0x04: 15 }), 0);
  assert.equal(fuelRate({}), undefined);
  assert.equal(derive({ 0x0C: 2000, 0x0D: 100, 0x9D: 1.0348 }, 1).l100.toFixed(1), '5.0');
});

test('vožnja: zbroj, rupa u podacima i nastavak iz spremljenog zapisa', () => {
  const t = new Trip();
  t.update(0, { 0x0C: 0, 0x0D: 0 }, 0);
  assert.equal(t.running, false);
  for (let s = 0; s <= 360; s++) t.update(s * 1000, { 0x0C: 2000, 0x0D: 100, 0x44: 1.8 }, 6);
  assert.equal(t.km.toFixed(2), '10.00');
  assert.equal(t.average.toFixed(2), '6.00');
  assert.equal(t.lean, 360);
  t.update(960000, { 0x0C: 2000, 0x0D: 100 }, 6);
  assert.equal(t.km.toFixed(2), '10.00');
  const again = new Trip(JSON.parse(JSON.stringify(t)));
  again.update(961000, { 0x0C: 2000, 0x0D: 100 }, 6);
  assert.equal(again.running, true);
  assert.equal(again.km.toFixed(2), '10.00');
});

test('upozorenje tek nakon zadrške, jednom, i gasi se', () => {
  const a = new Alerts();
  assert.equal(a.check(0, { 0x05: 115 }).length, 0);
  assert.equal(a.check(3000, { 0x05: 115 })[0].id, 'coolant');
  assert.equal(a.check(4000, { 0x05: 115 }).length, 0);
  assert.equal(a.active.length, 1);
  a.check(5000, { 0x05: 90 });
  assert.equal(a.active.length, 0);
  assert.equal(a.check(9000, { 0x05: 200 }, { coolant: null }).length, 0);
});

test('tvorničke formule', () => {
  assert.equal(FACTORY.x7e01310.f([0x2E, 0xE0]), 80);
  assert.equal(FACTORY.x7e11e1c.f([0x05, 0x00]), 80);
  assert.equal(FACTORY.x7e11e12.text(70), 'P');
  assert.equal(FACTORY.x726d922.f([255]), undefined);
});

test('opisi grešaka', () => {
  assert.match(dtcText('P0420'), /katalizator/i);
  assert.match(dtcText('P1234'), /Mazda/);
});

test('sw.js odgovara trenutnim datotekama (node tools/build-sw.mjs)', async () => {
  const { spawnSync } = await import('node:child_process');
  assert.equal(spawnSync(process.execPath, ['tools/build-sw.mjs', '--check'], { cwd: new URL('..', import.meta.url) }).status, 0);
});
