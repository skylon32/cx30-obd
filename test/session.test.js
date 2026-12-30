import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../session.js';
import { DemoTransport } from '../transports.js';

// lažni adapter: odgovori iz mape, ostalo šuti
function fake(map) {
  const t = {
    sent: [],
    async connect() {},
    async write(s) {
      const cmd = s.replace('\r', '').trim();
      t.sent.push(s);
      const r = map[cmd];
      // prekid (razmak): adapter vraća prompt
      if (s === ' ' && !t.deaf) queueMicrotask(() => t.onData('STOPPED\r\r>'));
      else if (r === undefined && cmd.startsWith('AT') && !t.deaf) queueMicrotask(() => t.onData('OK\r\r>'));
      else if (r !== undefined) queueMicrotask(() => t.onData(r + '\r\r>'));
    },
    async disconnect() {},
  };
  return t;
}

test('init i očitanje na demo adapteru', async () => {
  const t = new DemoTransport();
  const elm = new Elm(t);
  await t.connect();
  const info = await elm.init();
  assert.ok(info.pids.includes(0x0C));
  assert.ok((await elm.readPid(0x0C)) > 0);
  assert.match(await elm.voltage(), /V$/);
  const d = await elm.readDtcs();
  assert.deepEqual(d.stored, [{ ecu: '7E8', code: 'P0420' }]);
  assert.equal((await elm.freezeFrame()).code, 'P0420');
  assert.equal((await elm.clearDtcs()).ok, true);
  assert.deepEqual((await elm.readDtcs()).stored, []);
});

test('isključen kontakt daje jasnu grešku', async () => {
  const elm = new Elm(fake({ ATZ: 'ELM327 v2.1', ATE0: 'OK', ATL0: 'OK', ATS1: 'OK', ATH1: 'OK', ATSP0: 'OK', '0100': 'SEARCHING...\rUNABLE TO CONNECT' }));
  await assert.rejects(elm.init(), /kontakt/);
});

test('brisanje odbijeno (7F 04 22) nije uspjeh', async () => {
  const r = await new Elm(fake({ '04': '7E8 03 7F 04 22' })).clearDtcs();
  assert.equal(r.ok, false);
  assert.match(r.message, /motor/);
});

test('brisanje: response pending pa potvrda', async () => {
  const r = await new Elm(fake({ '04': '7E8 03 7F 04 78\r7E8 01 44' })).clearDtcs();
  assert.equal(r.ok, true);
});

test('brisanje: jedan modul odbije, rezultat nije uspjeh', async () => {
  const r = await new Elm(fake({ '04': '7E8 01 44\r7E9 03 7F 04 22' })).clearDtcs();
  assert.equal(r.ok, false);
});

test('greška sabirnice nije "nema grešaka"', async () => {
  await assert.rejects(new Elm(fake({ '03': 'CAN ERROR' })).readDtcs(), /CAN ERROR/);
  const silent = new Elm(fake({}));
  silent.timeouts.dtc = 20;
  await assert.rejects(silent.readDtcs(), /odgovara/);
});

test('zakašnjeli odgovor ne pripada sljedećoj naredbi', async () => {
  const t = fake({ '010D': '7E8 03 41 0D 32' });
  const elm = new Elm(t);
  elm.timeouts.pid = 30;
  assert.equal(await elm.readPid(0x0C), undefined);
  assert.equal(await elm.readPid(0x0D), 50);
});

test('tri timeouta zaredom = veza izgubljena', async () => {
  const elm = new Elm(fake({}));
  elm.timeouts.pid = 10;
  await elm.readPid(0x0C);
  await elm.readPid(0x0C);
  await assert.rejects(elm.readPid(0x0C), /odgovara/);
});

test('NO DATA na PID daje undefined; ECU motora ima prednost', async () => {
  const elm = new Elm(fake({ '010C': 'NO DATA', '010D': '7E9 03 41 0D 01\r7E8 03 41 0D 32' }));
  assert.equal(await elm.readPid(0x0C), undefined);
  assert.equal(await elm.readPid(0x0D), 50);
});

test('paralelni pozivi idu redom', async () => {
  const elm = new Elm(fake({ '010D': '7E8 03 41 0D 32', '0105': '7E8 03 41 05 7B' }));
  assert.deepEqual(await Promise.all([elm.readPid(0x0D), elm.readPid(0x05)]), [50, 83]);
});

test('prekid veze ruši naredbu u tijeku', async () => {
  const t = fake({});
  const elm = new Elm(t);
  const p = elm.readPid(0x0C);
  setTimeout(() => t.onClose(), 5);
  await assert.rejects(p, /prekinuta/);
});

test('bez prompta nakon prekida ne šalje se više ništa', async () => {
  const t = fake({});
  t.deaf = true;
  const elm = new Elm(t);
  elm.timeouts.pid = 10;
  elm.timeouts.resync = 20;
  await assert.rejects(elm.readPid(0x04), /odgovara/);
  const sent = t.sent.length;
  await assert.rejects(elm.readPid(0x0D), /prekinuta/);
  assert.equal(t.sent.length, sent);
});

test('sljedeća naredba čeka prompt, i kad kasni', async () => {
  const t = fake({ '010D': '7E8 03 41 0D 32' });
  t.deaf = true;
  const elm = new Elm(t);
  elm.timeouts.pid = 10;
  const a = elm.readPid(0x04);
  const b = elm.readPid(0x0D);
  await new Promise(r => setTimeout(r, 500));
  assert.ok(!t.sent.includes('010D\r'));
  t.onData('7E8 03 41 04 80\r\r>');
  assert.equal(await a, undefined);
  assert.equal(await b, 50);
});

test('write koji visi ne blokira red', async () => {
  const t = fake({});
  t.write = () => new Promise(() => {});
  const elm = new Elm(t);
  elm.timeouts.pid = 20;
  await assert.rejects(elm.readPid(0x0C), /odgovara/);
});

const ok = { '03': '7E8 02 43 00', '07': '7E8 02 47 00', '0A': '7E8 02 4A 00' };

test('NO DATA ili samo 7F na 03 nije "nema kodova"', async () => {
  for (const r of ['NO DATA', '7E8 03 7F 03 78']) {
    await assert.rejects(new Elm(fake({ ...ok, '03': r })).readDtcs(), /nije uspjelo/);
  }
});

test('odsječen odgovor motora uz ispravan 7E9 je greška', async () => {
  const r = '7E8 10 0A 43 04 01 33 03 00\r7E9 02 43 00';
  await assert.rejects(new Elm(fake({ ...ok, '03': r })).readDtcs(), /nije uspjelo/);
});

test('pending/permanent bez odgovora su null, ne prazna lista', async () => {
  const d = await new Elm(fake({ ...ok, '07': 'NO DATA', '0A': '7E8 03 7F 0A 11' })).readDtcs();
  assert.deepEqual(d, { stored: [], pending: null, permanent: null });
});

test('modul koji ne odgovori na 0A se prijavi (stvarni CX-30 log)', async () => {
  const t = fake({ '03': '7E9 02 43 00\r7E8 02 43 00', '07': '7E8 02 47 00\r7E9 02 47 00', '0A': '7E9 02 4A 00' });
  const d = await new Elm(t).readDtcs();
  assert.deepEqual(d.missing, { permanent: ['7E8'] });
  // dulji timeout adaptera tijekom čitanja, zatim povratak na zadano
  const sent = t.sent.map(s => s.trim());
  assert.ok(sent.indexOf('ATSTFF') < sent.indexOf('03'));
  assert.ok(sent.lastIndexOf('ATST32') > sent.indexOf('0A'));
});
