import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrames, supportedPids, splitBatch, decodeDtcs, csv } from '../js/elm.js';
import { PIDS, plan } from '../js/pids.js';

test('jedan okvir, dva ECU-a', () => {
  const f = parseFrames('SEARCHING...\r7E8 06 41 00 BE 3F A8 13 \r7E9 06 41 00 98 18 00 01 \r');
  assert.equal(f.length, 2);
  assert.deepEqual(f[0], { ecu: '7E8', data: [0x41, 0, 0xBE, 0x3F, 0xA8, 0x13] });
});

test('višeokvirni ISO-TP, isprepleteni ECU-ovi', () => {
  const f = parseFrames(['7E8 10 0A 43 04 01 33 03 00', '7E9 04 43 01 07 00 AA AA AA',
    '7E8 21 04 20 C1 00 AA AA AA'].join('\r'));
  const e = f.find(x => x.ecu === '7E8');
  assert.deepEqual(decodeDtcs(e.data), ['P0133', 'P0300', 'P0420', 'U0100']);
  assert.deepEqual(decodeDtcs(f.find(x => x.ecu === '7E9').data), ['P0700']);
});

test('nepotpun višeokvirni odgovor se odbacuje', () => {
  const f = parseFrames('7E8 10 0A 43 04 01 33 03 00');
  assert.equal(f.length, 0);
  assert.equal(f.incomplete, true);
});

test('29-bitni header', () => {
  const f = parseFrames('18 DA F1 10 03 41 0D 32');
  assert.deepEqual(f, [{ ecu: '18DAF110', data: [0x41, 0x0D, 0x32] }]);
});

test('NO DATA i tekst daju praznu listu', () => {
  assert.equal(parseFrames('NO DATA').length, 0);
  assert.equal(parseFrames('UNABLE TO CONNECT').length, 0);
});

test('bitmapa podržanih PID-ova', () => {
  assert.deepEqual(supportedPids(0x00, [0x80, 0x18, 0, 1]), [0x01, 0x0C, 0x0D, 0x20]);
});

test('formule', () => {
  const v = (pid, ...b) => PIDS[pid].f(...b);
  assert.equal(v(0x0C, 0x1A, 0xF8), 1726);
  assert.equal(v(0x05, 0x7B), 83);
  assert.equal(v(0x06, 0x80), 0);
  assert.equal(v(0x42, 0x37, 0x78), 14.2);
  assert.equal(v(0x10, 0x01, 0xF4), 5);
});

test('CSV za hrvatski Excel', () => {
  const out = csv([{ id: 'a', label: 'Napon', unit: 'V' }],
    [{ t: new Date(2026, 11, 30, 15, 0, 5, 7), v: { a: 14.25 } }, { t: new Date(2026, 11, 30, 15, 0, 6), v: {} }]);
  assert.equal(out, '\ufeffVrijeme;Napon [V]\r\n2026-12-30 15:00:05.007;14,25\r\n2026-12-30 15:00:06.000;\r\n');
});

test('više PID-ova u jednom odgovoru (višeokvirno)', () => {
  const [f] = parseFrames('7E8 10 0E 41 0C 0A EB 0D 00 \r7E8 21 05 76 04 3F 0B 1D 11 \r7E8 22 1F AA AA AA AA AA AA');
  const v = splitBatch(f.data.slice(1));
  assert.deepEqual(Object.keys(v).map(Number), [0x04, 0x05, 0x0B, 0x0C, 0x0D, 0x11]);
  assert.equal(v[0x0C], 698.75);
  assert.equal(v[0x05], 78);
  assert.equal(v[0x0B], 29);
});

test('raspored: brze veličine, boost i bez statičnih', () => {
  const p = plan([0x0C, 0x0D, 0x10, 0x0B, 0x49, 0x04, 0x05, 0x44, 0x31, 0x2F], 6, [0x05]);
  assert.deepEqual(p.fast, [[0x0C, 0x0D, 0x10, 0x0B, 0x49, 0x04], [0x05]]);
  assert.deepEqual(p.mid, [[0x44]]);
  assert.deepEqual(p.slow, [[0x2F]]);
});
