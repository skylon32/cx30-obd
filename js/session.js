// ELM327 sesija: red naredbi (jedna po jedna, do prompta ">") i OBD-II servisi.
import { parseFrames, supportedPids, decodeDtcs, dtcName, splitBatch } from './elm.js';
import { PIDS } from './pids.js';
import { FACTORY, MODULE_NAMES } from './mazda.js';
import { hex, ascii, readiness, infoTexts, lifetimeFuel, testResults, udsDtcs } from './decode.js';

// Popis dopuštenog: samo čitanje. Brisanje grešaka (04) ide isključivo kroz clearDtcs().
const READ_ONLY = /^(AT(Z|E0|L0|S1|H1|SP0|DPN|RV|AT[01]|ST[0-9A-F]{2}|SH[0-9A-F]{3}|CRA(?:[0-9A-F]{3})?|AR|FCSH[0-9A-F]{3}|FCSD300000|FCSM[01])|0[123679A][0-9A-F]{0,12}|22[0-9A-F]{4}|1902[0-9A-F]{2}|3E00)$/;
// odgovori koji sadrže broj šasije ne idu u log
const PRIVATE = /^(0902|22F190)$/;
const BUS_ERROR = /UNABLE TO CONNECT|CAN ERROR|BUS INIT|BUS ERROR|STOPPED|BUFFER FULL|FB ERROR|DATA ERROR|RX ERROR|LV RESET|ACT ALERT|^\?/m;
const NEGATIVE = { 0x22: 'uvjeti nisu ispunjeni (ugasi motor, ostavi kontakt)', 0x31: 'zahtjev nije podržan', 0x11: 'servis nije podržan' };

// motorni ECU (7E8 / 18DAF110) ima prednost
const engineFirst = frames => frames.sort((a, b) => (b.ecu === '7E8' || b.ecu === '18DAF110') - (a.ecu === '7E8' || a.ecu === '18DAF110'));

export class Elm {
  timeouts = { at: 4000, search: 20000, pid: 2500, dtc: 8000, resync: 3000 };
  log = () => {};
  #buf = '';
  #waiting = null;
  #chain = Promise.resolve();
  #timedOut = false;     // zadnja naredba nije dobila odgovor na vrijeme
  #reset = false;        // adapter se sam ponovno pokrenuo i zaboravio postavke
  #filterOk = false;     // potvrđeno da se filter adrese može maknuti
  #filterStuck = false;
  ecus = [];             // moduli koji su odgovorili pri spajanju
  #closed = false;
  #turn = Promise.resolve();
  #clearing = false;
  batch = 1;

  constructor(transport) {
    this.transport = transport;
    transport.onData = s => this.#receive(s);
    transport.onClose = () => this.close();
  }

  close() {
    this.#closed = true;
    this.#waiting?.reject(new Error('Veza je prekinuta'));
  }

  #receive(chunk) {
    this.#buf += chunk.replace(/\0/g, '');
    const end = this.#buf.indexOf('>');
    if (end < 0) return;
    const text = this.#buf.slice(0, end);
    this.#buf = '';
    this.#waiting?.resolve(text);
  }

  // Vraća tekst odgovora ili null ako adapter ne odgovori na vrijeme
  send(cmd, timeout = this.timeouts.at) {
    const run = () => this.#exchange(cmd, timeout);
    const result = this.#chain.then(run);
    this.#chain = result.catch(() => {});
    return result;
  }

  // Skup naredbi koji se ne smije ispreplesti s drugima (npr. dok je postavljen header modula)
  exclusive(fn) {
    const result = this.#turn.then(async () => {
      if (this.#reset && !this.#closed) await this.#setup();
      return fn();
    });
    this.#turn = result.catch(() => {});
    return result;
  }

  get closed() { return this.#closed; }
  get timedOut() { return this.#timedOut; }

  async #exchange(cmd, timeout) {
    if (this.#closed) throw new Error('Veza je prekinuta');
    if (!READ_ONLY.test(cmd) && !(cmd === '04' && this.#clearing)) throw new Error('Naredba nije dopuštena: ' + cmd);
    this.#buf = '';
    let timer;
    const reply = new Promise((resolve, reject) => {
      this.#waiting = { resolve, reject };
      timer = setTimeout(() => resolve(null), timeout);
    });
    reply.catch(() => {});
    this.log('> ' + cmd);
    try {
      if (!await this.#write(cmd + '\r', timeout)) this.#lost();
      let text = await reply;
      if (text === null) {
        this.log('  (nema odgovora)');
        // Prekini naredbu i ČEKAJ prompt. Slanje dok je adapter zauzet gubi znakove
        // (npr. "0104" može stići kao "04" = brisanje grešaka).
        const prompt = new Promise((resolve, reject) => {
          this.#waiting = { resolve, reject };
          clearTimeout(timer);
          timer = setTimeout(() => resolve(null), this.timeouts.resync);
        });
        prompt.catch(() => {});
        if (!await this.#write(' ', this.timeouts.resync) || await prompt === null) this.#lost();
        // prompt je stigao: adapter radi, samo auto šuti
        this.#timedOut = true;
        return null;
      }
      this.#timedOut = false;
      text = text.trim();
      // eho ili pozdravna poruka usred rada = adapter je ostao bez napona (npr. pri pokretanju motora)
      if (cmd !== 'ATZ' && (/ELM327|LV RESET/.test(text) || (!cmd.startsWith('AT') && text.startsWith(cmd)))) this.#reset = true;
      this.log(PRIVATE.test(cmd) ? '  (sadrži VIN, skriveno)' : '  ' + text.replace(/[\r\n]+/g, '\n  '));
      return text;
    } finally {
      clearTimeout(timer);
      this.#waiting = null;
    }
  }

  // false ako zapisivanje visi (Bluetooth veza stala bez dojave)
  async #write(s, timeout) {
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(() => resolve(false), timeout); });
    try {
      return await Promise.race([this.transport.write(s).then(() => true), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  #lost() {
    this.#closed = true;
    throw new Error('Adapter ne odgovara. Odspoji ga i spoji ponovno.');
  }

  async init() {
    // prvi ATZ može samo prekinuti ono što je adapter još radio
    let version;
    for (let i = 0; i < 3 && !/ELM/.test(version ?? ''); i++) {
      if (i) await new Promise(r => setTimeout(r, 500));   // pričekaj da završi ostatak prekinute naredbe
      version = await this.send('ATZ');
    }
    if (version === null) throw new Error('Adapter ne odgovara na ATZ');
    const first = await this.#setup();
    this.ecus = [...new Set(parseFrames(first ?? '').filter(f => f.data[0] === 0x41).map(f => f.ecu))];
    if (!this.ecus.length) {
      throw new Error('Auto ne odgovara. Uključi kontakt (START bez kočnice dvaput) i pokušaj ponovno.');
    }
    const pids = new Set();
    for (let base = 0; base <= 0xC0; base += 0x20) {
      if (base && !pids.has(base)) break;
      const text = base ? await this.send('01' + hex(base), this.timeouts.pid) : first;
      for (const f of parseFrames(text ?? '')) {
        if (f.data[0] === 0x41 && f.data[1] === base) supportedPids(base, f.data.slice(2)).forEach(p => pids.add(p));
      }
    }
    const protocol = await this.send('ATDPN');
    this.can11 = /6$/.test(protocol ?? '');
    await this.#detectBatch([...pids].filter(p => PIDS[p]));
    return { version: version.split(/[\r\n]+/).pop(), protocol, pids: [...pids], batch: this.batch };
  }

  async #setup() {
    this.#reset = false;
    for (const c of ['ATE0', 'ATL0', 'ATS1', 'ATH1', 'ATSP0']) await this.send(c);
    return this.send('0100', this.timeouts.search);
  }

  // Odgovara li auto; dok je kontakt isključen adapter zna dugo tražiti protokol
  alive() { return this.exclusive(() => this.#alive()); }
  async #alive() {
    return parseFrames(await this.send('0100', this.timeouts.search) ?? '').some(f => f.data[0] === 0x41);
  }

  // Makni filter i vrati opću adresu. Prvi put provjeri je li filter stvarno maknut,
  // jer bi inače svi podaci uživo utihnuli.
  async #release(filter) {
    if (filter) await this.send('ATAR');
    await this.send('ATSH7DF');
    if (!filter || this.#filterOk) return;
    if (await this.#alive()) { this.#filterOk = true; return; }
    await this.send('ATCRA');
    if (await this.#alive()) { this.#filterStuck = true; return; }
    await this.send('ATZ');
    await this.#setup();
    if (await this.#alive()) this.#filterStuck = true;
  }

  // Koliko PID-ova adapter i auto podnose u jednom upitu (CAN: najviše 6)
  async #detectBatch(pids) {
    for (const size of [6, 3]) {
      const probe = pids.slice(0, size);
      if (probe.length < 2) continue;
      for (let i = 0; i < 2; i++) {
        const got = await this.#batch(probe);
        if (this.#timedOut) { this.batch = 1; return; }   // dugi upit ga zaustavi: ostani na jednom
        // vrijednost smije nedostajati samo ako formula kaže da nije podržana
        if (Object.keys(got).length >= probe.length - (probe.includes(0xA4) ? 1 : 0)) { this.batch = size; return; }
      }
    }
    this.batch = 1;
  }

  // Više PID-ova jednim upitom -> {pid: vrijednost}; motorni ECU ima prednost
  readBatch(pids) { return this.exclusive(() => this.#batch(pids)); }

  async #batch(pids) {
    const out = {};
    const text = await this.send('01' + pids.map(p => hex(p)).join(''), this.timeouts.pid);
    for (const f of engineFirst(parseFrames(text ?? ''))) {
      if (f.data[0] !== 0x41) continue;
      for (const [pid, v] of Object.entries(splitBatch(f.data.slice(1)))) {
        if (pids.includes(Number(pid))) out[pid] ??= v;
      }
    }
    return out;
  }

  readPid(pid, mode = 1) { return this.exclusive(() => this.#pid(pid, mode)); }

  async #pid(pid, mode) {
    const text = await this.send(hex(mode) + hex(pid) + (mode === 2 ? '00' : ''), this.timeouts.pid);
    const at = mode === 2 ? 3 : 2;
    const f = engineFirst(parseFrames(text ?? '')).find(x =>
      x.data[0] === 0x40 + mode && x.data[1] === pid && x.data.length >= at + PIDS[pid].n);
    return f && PIDS[pid].f(...f.data.slice(at));
  }

  voltage() {
    return this.exclusive(async () => (await this.send('ATRV')) ?? '');
  }

  // Vraća {stored, pending, permanent}; null = modul nije dao odgovor (nije isto što i "nema kodova")
  readDtcs() { return this.exclusive(() => this.#patient(() => this.#readDtcs())); }

  // sporiji modul ne smije ispasti: fiksni, najdulji timeout adaptera
  async #patient(fn, st = 'FF') {
    for (const c of ['ATAT0', 'ATST' + st]) await this.send(c);
    try {
      return await fn();
    } finally {
      if (!this.#closed) for (const c of ['ATAT1', 'ATST32']) await this.send(c);
    }
  }

  async #readDtcs() {
    const out = {};
    const answered = {};
    for (const [key, mode] of [['stored', 3], ['pending', 7], ['permanent', 0x0A]]) {
      const text = await this.send(hex(mode), this.timeouts.dtc);
      const frames = parseFrames(text ?? '');
      const good = frames.filter(f => f.data[0] === 0x40 + mode);
      // na CAN-u modul bez grešaka odgovara s brojem 0, pa NO DATA nije "čisto"
      const broken = text === null || BUS_ERROR.test(text) || frames.incomplete;
      if (broken || (key === 'stored' && !good.length)) {
        throw new Error('Čitanje grešaka nije uspjelo: ' + (text ?? 'adapter ne odgovara'));
      }
      if (good.some(f => decodeDtcs(f.data).length !== f.data[1])) throw new Error('Čitanje grešaka nije uspjelo: odgovor je nepotpun');
      out[key] = good.length ? good.flatMap(f => decodeDtcs(f.data).map(code => ({ ecu: f.ecu, code }))) : null;
      answered[key] = good.map(f => f.ecu);
    }
    // moduli za koje se zna da postoje, a na pojedini upit nisu odgovorili
    const all = new Set([...this.ecus, ...Object.values(answered).flat()]);
    for (const [key, list] of Object.entries(answered)) {
      const absent = [...all].filter(ecu => !list.includes(ecu));
      if (list.length && absent.length) (out.missing ??= {})[key] = absent;
    }
    return out;
  }

  // Freeze frame: kod koji ga je okinuo i vrijednosti u tom trenutku
  freezeFrame(pids) { return this.exclusive(() => this.#freezeFrame(pids)); }

  async #freezeFrame(pids = [0x0C, 0x0D, 0x05, 0x04, 0x0B, 0x0F, 0x06, 0x07]) {
    const text = await this.send('020200', this.timeouts.dtc);
    const f = engineFirst(parseFrames(text ?? '')).find(x => x.data[0] === 0x42 && x.data[1] === 2 && (x.data[3] || x.data[4]));
    if (!f) return null;
    const values = [];
    for (const pid of pids) {
      const value = await this.#pid(pid, 2);
      if (value !== undefined) values.push({ pid, value });
    }
    return { code: dtcName(f.data[3], f.data[4]), values };
  }

  clearDtcs() { return this.exclusive(() => this.#clearDtcs()); }

  async #clearDtcs() {
    this.#clearing = true;
    let text;
    try { text = await this.send('04', this.timeouts.dtc); }
    finally { this.#clearing = false; }
    // 7F 04 78 = "čekaj", nije konačan odgovor
    const frames = parseFrames(text ?? '').filter(f => !(f.data[0] === 0x7F && f.data[2] === 0x78));
    const refused = frames.find(f => f.data[0] === 0x7F);
    if (refused) return { ok: false, message: `Modul ${refused.ecu} odbio brisanje: ${NEGATIVE[refused.data[2]] ?? 'kod ' + hex(refused.data[2])}` };
    const done = frames.filter(f => f.data[0] === 0x44).map(f => f.ecu);
    const silent = this.ecus.filter(ecu => !done.includes(ecu));
    if (done.length && silent.length) return { ok: false, partial: true, message: `Modul ${silent.join(', ')} nije potvrdio brisanje. Provjeri popis grešaka.` };
    if (done.length) return { ok: true, message: 'Greške obrisane' };
    return { ok: false, message: 'Nema potvrde brisanja: ' + (text ?? 'adapter ne odgovara') };
  }

  // Lampica motora i readiness monitori; pid 01 = od brisanja, 41 = ovaj ciklus vožnje
  readiness(pid = 1) {
    return this.exclusive(async () => {
      const text = await this.send('01' + hex(pid), this.timeouts.pid);
      const f = engineFirst(parseFrames(text ?? '')).find(x => x.data[0] === 0x41 && x.data[1] === pid && x.data.length >= 6);
      return f ? readiness(f.data.slice(2)) : null;
    });
  }

  // Mode 09: VIN, kalibracije i nazivi upravljačkih jedinica
  identity() {
    return this.exclusive(() => this.#patient(async () => {
      const read = async type => parseFrames(await this.send('09' + hex(type), this.timeouts.dtc) ?? '')
        .filter(f => f.data[0] === 0x49 && f.data[1] === type);
      const ecus = {};
      const vin = (await read(2)).map(f => infoTexts(f.data, 17)[0]).find(Boolean) ?? null;
      for (const f of await read(0x0A)) (ecus[f.ecu] ??= {}).name = ascii(f.data.slice(3));
      for (const f of await read(4)) (ecus[f.ecu] ??= {}).cal = infoTexts(f.data, 16);
      const fuel = (await read(0x17)).map(f => lifetimeFuel(f.data)).find(Boolean) ?? null;
      return { vin, ecus, fuel };
    }, '64'));
  }

  // Mode 06: rezultati ugrađenih testova s granicama -> {tests, unread}
  testResults(onProgress = () => {}) {
    return this.exclusive(async () => { await this.#mustStand(); return this.#patient(async () => {
      const unread = [];
      const read = async mid => {
        const text = await this.send('06' + hex(mid), this.timeouts.dtc);
        const frames = parseFrames(text ?? '');
        const good = frames.filter(f => f.data[0] === 0x46 && f.data[1] === mid && (mid % 0x20 === 0 || (f.data.length - 1) % 9 === 0));
        if (text === null || frames.incomplete || BUS_ERROR.test(text) || !good.length) unread.push(mid);
        return good;
      };
      const mids = new Set();
      for (let base = 0; base <= 0xE0; base += 0x20) {
        if (base && !mids.has(base)) break;
        for (const f of await read(base)) supportedPids(base, f.data.slice(2)).forEach(m => mids.add(m));
        if (!base && unread.length) throw new Error('Auto nije dao popis testova. Pokušaj ponovno.');
      }
      const list = [...mids].filter(m => m % 0x20);
      const out = [];
      for (const [i, mid] of list.entries()) {
        onProgress(i / list.length);
        for (const f of await read(mid)) out.push(...testResults(f.data).map(t => ({ ...t, ecu: f.ecu })));
      }
      return { tests: out, unread };
    }, '32'); });
  }

  // Poznati tvornički podaci jednog modula -> {id: vrijednost}. Kratki odgovori, smije i u vožnji.
  readFactory(ids) {
    return this.exclusive(async () => {
      const out = {};
      if (!this.can11 || !ids.length) return out;
      const req = FACTORY[ids[0]].req;
      let flow = false;
      const filter = req < 0x7E0;      // odgovore 7E8-7EF adapter prima i bez filtra
      if (filter && this.#filterStuck) return out;
      try {
        await this.send('ATSH' + hex(req, 3));
        if (filter && !/OK/.test(await this.send('ATCRA' + hex(req + 8, 3)) ?? '')) return out;
        // vlastiti senzor može imati dug odgovor, a drugi moduli traže adresiran flow control
        flow = filter && ids.some(id => FACTORY[id].custom);
        if (flow) for (const c of ['ATFCSH' + hex(req, 3), 'ATFCSD300000', 'ATFCSM1']) await this.send(c);
        for (const id of ids) {
          const { did, n, f } = FACTORY[id];
          const text = await this.send('22' + hex(did, 4), this.timeouts.pid);
          const r = parseFrames(text ?? '').find(x => x.data[0] === 0x62 && x.data[1] * 256 + x.data[2] === did && x.data.length >= 3 + n);
          const v = r && f(r.data.slice(3));
          if (v !== undefined) out[id] = v;
        }
      } finally {
        if (!this.#closed) { if (flow) await this.send('ATFCSM0'); await this.#release(filter); }
      }
      return out;
    });
  }

  async #mustStand() {
    const v = await this.#pid(0x0D, 1);
    if (v === undefined) throw new Error('Brzina se ne može očitati, pa se ne zna stoji li auto. Pokušaj ponovno.');
    if (v > 0) throw new Error('Ovo se pokreće samo dok auto stoji.');
  }

  // Obrati se jednom modulu na fizičkoj adresi i na kraju vrati zadano stanje
  async #module(req, fn) {
    for (const c of ['ATSH' + hex(req, 3), 'ATCRA' + hex(req + 8, 3), 'ATFCSH' + hex(req, 3), 'ATFCSD300000', 'ATFCSM1']) {
      const r = await this.send(c);
      if (r !== null && !/OK/.test(r)) throw new Error(`Adapter ne podržava naredbu ${c}, pa ne može čitati pojedine module.`);
    }
    return fn(async cmd => {
      const text = await this.send(cmd, this.timeouts.dtc);
      const sid = parseInt(cmd.slice(0, 2), 16);
      const frames = parseFrames(text ?? '').filter(f => !(f.data[0] === 0x7F && f.data[2] === 0x78));
      return {
        data: frames.find(f => f.data[0] === sid + 0x40)?.data ?? null,
        refused: frames.find(f => f.data[0] === 0x7F && f.data[1] === sid)?.data[2] ?? null,
        broken: !!frames.incomplete || BUS_ERROR.test(text ?? ''),
      };
    });
  }

  #modules(fn, st) {
    return this.exclusive(async () => {
      if (!this.can11) throw new Error('Čitanje modula radi samo na CAN 11-bitnom protokolu.');
      if (this.#filterStuck) throw new Error('Ovaj adapter ne zna maknuti filter adrese, pa čitanje modula nije moguće.');
      await this.#mustStand();
      return this.#patient(async () => {
        try { return await fn(); }
        finally { if (!this.#closed) { await this.send('ATFCSM0'); await this.#release(true); } }
      }, st);
    });
  }

  // Koji moduli odgovaraju (UDS TesterPresent, ne mijenja ništa u autu)
  scanModules(onProgress = () => {}, signal) {
    return this.#modules(async () => {
      const found = [];
      const all = Array.from({ length: 0xE8 }, (_, i) => 0x700 + i).filter(a => !(a & 8));
      for (const [i, req] of all.entries()) {
        if (signal?.aborted) break;
        onProgress(i / all.length, found);
        const r = await this.#module(req, ask => ask('3E00'));
        if (r.data || r.refused !== null) found.push(req);
      }
      // motor i hibridni modul ne odgovaraju na TesterPresent: poznate adrese pitaj i za softver, uz dulje čekanje
      await this.send('ATST32');
      for (const req of Object.keys(MODULE_NAMES).map(Number)) {
        if (signal?.aborted) break;
        if (found.includes(req)) continue;
        const r = await this.#module(req, ask => ask('22F188'));
        if (r.data || r.refused !== null) found.push(req);
      }
      return found.sort((a, b) => a - b);
    }, '19');
  }

  // Identifikacija modula i njegove greške
  moduleInfo(req) {
    return this.#modules(() => this.#module(req, async ask => {
      const ids = {};
      for (const [did, label] of [['F197', 'Sustav'], ['F188', 'Softver'], ['F187', 'Broj dijela'], ['F111', 'Hardver'], ['F113', 'Sklop'], ['F124', 'Kalibracija']]) {
        const r = await ask('22' + did);
        const t = r.data && ascii(r.data.slice(3));
        if (t) ids[label] = t;
      }
      const r = await ask('19020D');
      return { ids, dtcs: r.data && !r.broken ? udsDtcs(r.data) : null };
    }), 'FF');
  }

  // Čitanje raspona DID-ova (servis 22). Samo čitanje, za istraživanje nepoznatih vrijednosti.
  readDids(req, dids, onProgress = () => {}, signal) {
    return this.#modules(() => this.#module(req, async ask => {
      const out = {};
      for (const [i, did] of dids.entries()) {
        if (signal?.aborted) break;
        onProgress(i / dids.length, out);
        const r = await ask('22' + hex(did, 4));
        if (r.data && !r.broken && r.data[1] * 256 + r.data[2] === did) out[did] = did === 0xF190 ? 'broj šasije, skriveno' : r.data.slice(3).map(b => hex(b)).join(' ');
      }
      return out;
    }), '19');
  }
}
