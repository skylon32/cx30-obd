// ELM327 sesija: red naredbi (jedna po jedna, do prompta ">") i OBD-II servisi.
import { parseFrames, supportedPids, decodeDtcs, dtcName, PIDS } from './elm.js';

const hex = n => n.toString(16).padStart(2, '0').toUpperCase();
const BUS_ERROR = /UNABLE TO CONNECT|CAN ERROR|BUS INIT|BUS ERROR|STOPPED|BUFFER FULL|FB ERROR|DATA ERROR|^\?/m;
const NEGATIVE = { 0x22: 'uvjeti nisu ispunjeni (ugasi motor, ostavi kontakt)', 0x31: 'zahtjev nije podržan', 0x11: 'servis nije podržan' };

// motorni ECU (7E8 / 18DAF110) ima prednost
const engineFirst = frames => frames.sort((a, b) => (b.ecu === '7E8' || b.ecu === '18DAF110') - (a.ecu === '7E8' || a.ecu === '18DAF110'));

export class Elm {
  timeouts = { at: 4000, search: 20000, pid: 2500, dtc: 8000, resync: 3000 };
  log = () => {};
  #buf = '';
  #waiting = null;
  #chain = Promise.resolve();
  #missed = 0;
  #closed = false;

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

  async #exchange(cmd, timeout) {
    if (this.#closed) throw new Error('Veza je prekinuta');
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
        if (++this.#missed >= 3) this.#lost();
        return null;
      }
      this.#missed = 0;
      text = text.trim();
      this.log('  ' + text.replace(/[\r\n]+/g, '\n  '));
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
    const version = await this.send('ATZ');
    if (version === null) throw new Error('Adapter ne odgovara na ATZ');
    for (const c of ['ATE0', 'ATL0', 'ATS1', 'ATH1', 'ATSP0']) await this.send(c);
    const first = await this.send('0100', this.timeouts.search);
    if (!parseFrames(first ?? '').some(f => f.data[0] === 0x41)) {
      throw new Error('Auto ne odgovara. Uključi kontakt (START bez kočnice dvaput) i pokušaj ponovno.');
    }
    const pids = new Set();
    for (let base = 0; base <= 0x60; base += 0x20) {
      if (base && !pids.has(base)) break;
      const text = base ? await this.send('01' + hex(base), this.timeouts.pid) : first;
      for (const f of parseFrames(text ?? '')) {
        if (f.data[0] === 0x41 && f.data[1] === base) supportedPids(base, f.data.slice(2)).forEach(p => pids.add(p));
      }
    }
    const protocol = await this.send('ATDPN');
    return { version: version.split(/[\r\n]+/).pop(), protocol, pids: [...pids] };
  }

  async readPid(pid, mode = 1) {
    const text = await this.send(hex(mode) + hex(pid) + (mode === 2 ? '00' : ''), this.timeouts.pid);
    const at = mode === 2 ? 3 : 2;
    const f = engineFirst(parseFrames(text ?? '')).find(x =>
      x.data[0] === 0x40 + mode && x.data[1] === pid && x.data.length >= at + PIDS[pid].n);
    return f && PIDS[pid].f(...f.data.slice(at));
  }

  async voltage() {
    return (await this.send('ATRV')) ?? '';
  }

  // Vraća {stored, pending, permanent}; null = modul nije dao odgovor (nije isto što i "nema kodova")
  async readDtcs() {
    // sporiji modul ne smije ispasti: fiksni, najdulji timeout adaptera
    for (const c of ['ATAT0', 'ATSTFF']) await this.send(c);
    try {
      return await this.#readDtcs();
    } finally {
      if (!this.#closed) for (const c of ['ATAT1', 'ATST32']) await this.send(c);
    }
  }

  async #readDtcs() {
    const out = {};
    const seen = new Set();
    for (const [key, mode] of [['stored', 3], ['pending', 7], ['permanent', 0x0A]]) {
      const text = await this.send(hex(mode), this.timeouts.dtc);
      const frames = parseFrames(text ?? '');
      const good = frames.filter(f => f.data[0] === 0x40 + mode);
      // na CAN-u modul bez grešaka odgovara s brojem 0, pa NO DATA nije "čisto"
      const broken = text === null || BUS_ERROR.test(text) || frames.incomplete;
      if (broken || (key === 'stored' && !good.length)) {
        throw new Error('Čitanje grešaka nije uspjelo: ' + (text ?? 'adapter ne odgovara'));
      }
      out[key] = good.length ? good.flatMap(f => decodeDtcs(f.data).map(code => ({ ecu: f.ecu, code }))) : null;
      // moduli koji su odgovorili na prethodne upite, a na ovaj nisu
      const absent = [...seen].filter(ecu => !good.some(f => f.ecu === ecu));
      if (good.length && absent.length) (out.missing ??= {})[key] = absent;
      good.forEach(f => seen.add(f.ecu));
    }
    return out;
  }

  // Freeze frame: kod koji ga je okinuo i vrijednosti u tom trenutku
  async freezeFrame(pids = [0x0C, 0x0D, 0x05, 0x04, 0x0B, 0x0F, 0x06, 0x07]) {
    const text = await this.send('020200', this.timeouts.dtc);
    const f = engineFirst(parseFrames(text ?? '')).find(x => x.data[0] === 0x42 && x.data[1] === 2 && (x.data[3] || x.data[4]));
    if (!f) return null;
    const values = [];
    for (const pid of pids) {
      const value = await this.readPid(pid, 2);
      if (value !== undefined) values.push({ pid, value });
    }
    return { code: dtcName(f.data[3], f.data[4]), values };
  }

  async clearDtcs() {
    const text = await this.send('04', this.timeouts.dtc);
    // 7F 04 78 = "čekaj", nije konačan odgovor
    const frames = parseFrames(text ?? '').filter(f => !(f.data[0] === 0x7F && f.data[2] === 0x78));
    const refused = frames.find(f => f.data[0] === 0x7F);
    if (refused) return { ok: false, message: `Modul ${refused.ecu} odbio brisanje: ${NEGATIVE[refused.data[2]] ?? 'kod ' + hex(refused.data[2])}` };
    if (frames.some(f => f.data[0] === 0x44)) return { ok: true, message: 'Greške obrisane' };
    return { ok: false, message: 'Nema potvrde brisanja: ' + (text ?? 'adapter ne odgovara') };
  }
}
