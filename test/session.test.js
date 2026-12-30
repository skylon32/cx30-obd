import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../js/session.js';
import { DemoTransport } from '../js/demo.js';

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

test('auto šuti, a adapter vraća prompt: veza nije izgubljena', async () => {
  const elm = new Elm(fake({}));
  elm.timeouts.pid = 10;
  for (let i = 0; i < 4; i++) assert.equal(await elm.readPid(0x0C), undefined);
  assert.equal(elm.timedOut, true);
  assert.equal(elm.closed, false);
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

test('skupno čitanje: prepoznaje podršku i daje iste vrijednosti', async () => {
  const t = new DemoTransport({ delay: 0 });
  const elm = new Elm(t);
  const info = await elm.init();
  assert.equal(info.batch, 6);
  const v = await elm.readBatch([0x42, 0x0F, 0x33]);
  assert.equal(v[0x0F], 23);
  assert.equal(v[0x33], 101);
});

test('skupno čitanje: adapter bez podrške pada na jedan po jedan', async () => {
  const t = fake({ '0100': '7E8 06 41 00 18 18 00 00', '010C': '7E8 04 41 0C 0A EB' });
  const elm = new Elm(t);
  elm.timeouts.pid = 10;
  const send = t.write;
  t.write = async s => /^01....+/.test(s) && s.length > 5 ? void queueMicrotask(() => t.onData('?\r\r>')) : send(s);
  assert.equal((await elm.init()).batch, 1);
});

test('dopušteno je samo čitanje', async () => {
  const t = fake({});
  const elm = new Elm(t);
  for (const cmd of ['04', '2E0001FF', '1101', '14FFFFFF', '3101FF00', '27 01', '1003', 'ATPP2CSV81', '0104\r04', '2F000103']) {
    await assert.rejects(elm.send(cmd), /nije dopuštena/, cmd);
  }
  assert.deepEqual(t.sent, []);
  // brisanje samo kroz clearDtcs, i odmah zatim opet zabranjeno
  t.write = async s => { t.sent.push(s); queueMicrotask(() => t.onData('7E8 01 44\r\r>')); };
  assert.equal((await elm.clearDtcs()).ok, true);
  await assert.rejects(elm.send('04'), /nije dopuštena/);
});

test('VIN ne ide u log', async () => {
  const elm = new Elm(new DemoTransport({ delay: 0 }));
  const lines = [];
  elm.log = l => lines.push(l);
  const id = await elm.identity();
  assert.equal(id.vin, 'JMZDEMO0000000000');
  assert.equal(id.ecus['7E8'].name, 'ECM-EngineControl');
  assert.ok(id.fuel.l100 > 5 && id.fuel.l100 < 9);
  assert.ok(!lines.join('\n').includes('4A 4D 5A'));
});

test('moduli: pronalazak, greške i povratak na zadani header', async () => {
  const t = new DemoTransport({ delay: 0 });
  const elm = new Elm(t);
  await elm.init();
  const found = await elm.scanModules();
  assert.deepEqual(found, [0x720, 0x723, 0x726, 0x760, 0x7E0, 0x7E1]);
  const bcm = await elm.moduleInfo(0x726);
  assert.equal(bcm.ids['Sustav'], 'BCM');
  assert.deepEqual(bcm.dtcs, [{ code: 'B1310', sub: '11', active: false, pending: false, confirmed: true }]);
  assert.equal((await elm.moduleInfo(0x720)).dtcs, null);
  assert.equal(t.target, 0x7DF);
});

test('modul koji ne odgovara na TesterPresent nađe se čitanjem softvera', async () => {
  const t = new DemoTransport({ delay: 0 });
  const elm = new Elm(t);
  await elm.init();
  const write = t.write.bind(t);
  t.write = s => { if (s.startsWith('3E00') && [0x723, 0x7E0].includes(t.target)) { t.onData('NO DATA\r\r>'); return Promise.resolve(); } return write(s); };
  assert.deepEqual(await elm.scanModules(), [0x720, 0x723, 0x726, 0x760, 0x7E0, 0x7E1]);
  assert.equal(t.target, 0x7DF);
});

test('moduli se ne pretražuju u vožnji', async () => {
  const elm = new Elm(fake({ '010D': '7E8 03 41 0D 32' }));
  elm.can11 = true;
  await assert.rejects(elm.scanModules(), /auto stoji/);
});

test('čitanje uživo ne upada dok je postavljen header modula', async () => {
  const t = new DemoTransport({ delay: 0 });
  const elm = new Elm(t);
  await elm.init();
  const [mod, live] = await Promise.all([elm.moduleInfo(0x7E1), elm.readBatch([0x0C, 0x0F])]);
  assert.equal(mod.ids['Sustav'], 'TCM');
  assert.equal(live[0x0F], 23);
});

test('tvornički podaci: samo oni koji odgovore', async () => {
  const t = new DemoTransport({ delay: 0 });
  const elm = new Elm(t);
  await elm.init();
  const v = await elm.readFactory(['x726d922', 'x726d926', 'x726dd01']);
  assert.equal(v.x726d922.toFixed(2), '2.40');
  assert.equal(v.x726d926, 18);
  assert.equal(v.x726dd01, 43200);
  assert.deepEqual(await elm.readFactory(['x7e00522']), {});
  assert.equal(t.target, 0x7DF);
});

const BASE = { ATZ: 'ELM327 v2.1', '0100': '7E8 06 41 00 18 00 00 00\r7E9 06 41 00 18 00 00 00', ATDPN: 'A6', '0104': '7E8 03 41 04 80', '0105': '7E8 03 41 05 80', '010405': '7E8 05 41 04 80 05 80' };

test('motor ne odgovori na 03, mjenjač odgovori: motor je naveden kao nepročitan', async () => {
  for (const r of ['7E9 02 43 00', '7E8 03 7F 03 22\r7E9 02 43 00', '7E8 02 43 00<RX ERROR\r7E9 02 43 00']) {
    const elm = new Elm(fake({ ...BASE, '03': r, '07': '7E8 02 47 00\r7E9 02 47 00', '0A': '7E9 02 4A 00' }));
    await elm.init();
    const d = await elm.readDtcs().catch(e => e);
    assert.ok(d instanceof Error || d.missing.stored.includes('7E8'), r);
  }
});

test('odsječen kod nije "nema grešaka"', async () => {
  for (const r of ['7E8 04 43 01', '7E8 02 43 01', '7E8 21 33 03 00 00\r7E9 02 43 00']) {
    await assert.rejects(new Elm(fake({ ...ok, '03': r })).readDtcs(), /nije uspjelo/, r);
  }
});

test('brisanje: motor nije potvrdio', async () => {
  const elm = new Elm(fake({ ...BASE, '04': '7E9 01 44' }));
  await elm.init();
  const r = await elm.clearDtcs();
  assert.equal(r.ok, false);
  assert.match(r.message, /7E8/);
});

test('adapter se sam resetirao: postavke se ponovno pošalju', async () => {
  const map = { ...BASE };
  const t = fake(map), elm = new Elm(t);
  await elm.init();
  t.sent.length = 0;
  map['0105'] = '0105\r41 05 80';
  assert.equal(await elm.readPid(0x05), undefined);
  map['0105'] = '7E8 03 41 05 80';
  assert.equal(await elm.readPid(0x05), 88);
  assert.ok(t.sent.includes('ATH1\r'));
});

test('filter koji ATAR ne makne ne ostavlja auto nijemim', async () => {
  let stuck = false;
  const map = { ...BASE };
  const t = fake(map), write = t.write;
  t.write = async s => {
    const cmd = s.trim();
    if (/^ATCRA./.test(cmd)) stuck = true;
    if (cmd === 'ATZ') stuck = false;
    if (stuck && cmd.startsWith('01')) { t.sent.push(s); queueMicrotask(() => t.onData('NO DATA\r\r>')); return; }
    return write(s);
  };
  const elm = new Elm(t);
  elm.timeouts.pid = 20;
  await elm.init();
  await elm.readFactory(['x726d922']);
  assert.equal(await elm.readPid(0x05), 88);
  t.sent.length = 0;
  await elm.readFactory(['x726d922']);
  assert.deepEqual(t.sent, []);
});

test('pretraga modula ne kreće ako se brzina ne može očitati', async () => {
  const elm = new Elm(fake({ ...BASE, '010D': 'NO DATA' }));
  await elm.init();
  await assert.rejects(elm.scanModules(), /Brzina/);
});

test('mode 06 navodi oznake koje nije pročitao', async () => {
  const elm = new Elm(fake({ ...BASE, '010D': '7E8 03 41 0D 00', '0600': '7E8 06 46 00 C0 00 00 00', '0601': '7E8 10 0A 46 01 05 0B 01 90\r7E8 21 00 00 02 BC', '0602': 'CAN ERROR' }));
  await elm.init();
  const r = await elm.testResults();
  assert.equal(r.tests.length, 1);
  assert.deepEqual(r.unread, [2]);
  await assert.rejects(new Elm(fake({ '010D': '7E8 03 41 0D 00', '0600': 'CAN ERROR' })).testResults(), /popis/);
});
