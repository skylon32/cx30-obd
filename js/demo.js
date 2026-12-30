// Demo adapter: glumi ELM327 i vožnju, za probu sučelja bez auta.
import { hex } from './decode.js';

const word = v => { const n = Math.max(0, Math.min(65535, Math.round(v))); return [n >> 8, n & 255]; };
const byte = v => Math.max(0, Math.min(255, Math.round(v)));
const text = (s, len) => [...s.padEnd(len, '\0')].map(c => c.charCodeAt(0));
const MODULES = {
  0x7E0: { F197: 'PCM', F188: 'PXFA-188K2-B', dtcs: [[0x04, 0x20, 0x00, 0x08]] },
  0x7E1: { F197: 'TCM', F188: 'PXFB-189E1-A', dtcs: [] },
  0x760: { F197: 'DSC', F188: 'DGH9-43702-C', dtcs: [] },
  0x726: { F197: 'BCM', F188: 'DGJ1-675X0-D', dtcs: [[0x93, 0x10, 0x11, 0x08]] },
  0x723: { F188: 'DGH9-67880-A', dtcs: [] },
  0x720: { F188: 'DGH9-55430-B', dtcs: null },
};

export class DemoTransport {
  cleared = false;
  target = 0x7DF;
  constructor({ speedup = 1, delay = 25 } = {}) { this.t0 = Date.now(); this.speedup = speedup; this.delay = delay; }
  get handle() { return null; }
  async connect() { return 'Demo adapter'; }
  async disconnect() { this.gone = true; }

  async write(s) {
    const cmd = s.trim();
    if (!cmd) return;
    setTimeout(() => { if (!this.gone) this.onData?.(this.reply(cmd) + '\r\r>'); }, this.delay);
  }

  // Pojednostavljena vožnja: grad, otvorena cesta, stajanje
  car() {
    const t = (Date.now() - this.t0) / 1000 * this.speedup;
    const c = t % 180;
    const ramp = (a, b, from, to) => from + (to - from) * Math.min(1, Math.max(0, (c - a) / (b - a)));
    const v = c < 12 ? 0 : c < 30 ? ramp(12, 30, 0, 52) : c < 60 ? 52 + 3 * Math.sin(c / 3) : c < 85 ? ramp(60, 85, 52, 98)
      : c < 135 ? 98 + 4 * Math.sin(c / 5) : c < 160 ? ramp(135, 160, 98, 0) : 0;
    const pull = (c >= 12 && c < 30) || (c >= 60 && c < 85);
    const brake = c >= 135 && c < 160;
    const stopped = v < 1;
    const off = stopped && c > 166;                       // i-stop
    const gear = stopped ? 1 : Math.min(6, 1 + Math.floor(v / 17));
    const rpm = off ? 0 : stopped ? 650 : 900 + (v / gear) * 42 + (pull ? 700 : 0);
    const load = off ? 0 : brake ? 14 : pull ? 72 : stopped ? 25 : 38 + 4 * Math.sin(c);
    const lambda = brake || stopped || pull ? 1 : 1.75 + 0.08 * Math.sin(c / 2);
    const maf = off ? 0 : rpm * load / 9000 * (lambda > 1.2 ? 1.5 : 1);
    return { t, v, rpm, load, lambda, maf, gear, brake, off, coolant: Math.min(91, 40 + t / 2), pedal: pull ? 38 : brake || stopped ? 16 : 23 };
  }

  pids() {
    const s = this.car();
    const pc = v => byte(v * 2.55);
    return {
      0x01: [this.cleared ? 0 : 0x81, 0x07, 0xF5, this.cleared ? 0xF5 : 0x04], 0x41: [0, 0x07, 0xF5, 0x21],
      0x03: [s.off ? 0 : s.brake ? 4 : 2, 0], 0x04: [pc(s.load)], 0x05: [byte(s.coolant + 40)],
      0x06: [byte(128 + 6 * Math.sin(s.t))], 0x07: [122], 0x0B: [byte(s.off ? 101 : 22 + s.load * 0.75)],
      0x0C: word(s.rpm * 4), 0x0D: [byte(s.v)], 0x0E: [byte(128 + 2 * (s.brake ? 4 : 18))], 0x0F: [63],
      0x10: word(s.maf * 100), 0x11: [pc(s.pedal * 0.8)], 0x15: [byte(140), 255], 0x1C: [6], 0x1F: word(s.t),
      0x21: word(0), 0x23: word(4000 + s.load * 40), 0x2F: [pc(82)], 0x30: [44], 0x31: word(2150), 0x33: [101],
      0x34: [...word(s.lambda * 32768), 128, 0], 0x3C: word((420 + s.load * 3 + 40) * 10), 0x42: word(14010 - (s.off ? 1300 : 0)),
      0x43: word(s.load * 2.2), 0x44: word(s.lambda * 32768), 0x46: [byte(59)], 0x49: [pc(s.pedal)], 0x4D: word(0), 0x4E: word(3120),
      0x51: [1], 0x9D: [...word(s.brake ? 0 : s.maf / 14.7 / s.lambda * 50), 0, 0], 0x62: [byte(125 + (s.brake ? -8 : s.load * 0.8))], 0x63: word(240), 0xA4: [3, s.gear << 4, 0, 0],
      0xA6: [0, 6, ...word(180 * 60 % 65536)],
    };
  }

  iso(ecu, bytes) {
    const line = b => ecu + ' ' + b.map(x => hex(x)).join(' ');
    if (bytes.length < 8) return line([bytes.length, ...bytes]);
    const out = [line([0x10 | bytes.length >> 8, bytes.length & 255, ...bytes.slice(0, 6)])];
    for (let i = 6, n = 1; i < bytes.length; i += 7, n++) {
      const part = bytes.slice(i, i + 7);
      while (part.length < 7) part.push(0xAA);
      out.push(line([0x20 | n & 15, ...part]));
    }
    return out.join(' \r');
  }

  reply(cmd) {
    if (cmd === 'ATZ') { this.target = 0x7DF; return 'ELM327 v2.2 (demo)'; }
    if (cmd === 'ATRV') return this.car().off ? '12.5V' : '13.9V';
    if (cmd === 'ATDPN') return 'A6';
    if (cmd.startsWith('ATSH')) this.target = parseInt(cmd.slice(4), 16);
    if (cmd.startsWith('AT')) return 'OK';
    const b = cmd.match(/../g).map(x => parseInt(x, 16));
    return this.target === 0x7DF ? this.obd(b, cmd) : this.uds(b);
  }

  obd([mode, ...rest], cmd) {
    const eng = d => this.iso('7E8', d);
    const both = d => this.iso('7E9', d) + ' \r' + this.iso('7E8', d);
    const pids = this.pids();
    const bitmap = (base, list) => {
      const b = [0, 0, 0, 0];
      for (const p of list) if (p > base && p <= base + 32) b[(p - base - 1) >> 3] |= 0x80 >> ((p - base - 1) & 7);
      return b;
    };
    if (mode === 1) {
      if (rest[0] % 0x20 === 0) return eng([0x41, rest[0], ...bitmap(rest[0], [...Object.keys(pids).map(Number), 0x20, 0x40, 0x60, 0x80, 0xA0])]);
      const out = rest.filter(p => pids[p]).flatMap(p => [p, ...pids[p]]);
      return out.length ? eng([0x41, ...out]) : 'NO DATA';
    }
    if (mode === 2) {
      if (this.cleared) return eng([0x42, 2, 0, 0, 0]);
      if (rest[0] === 2) return eng([0x42, 2, 0, 0x04, 0x20]);
      return pids[rest[0]] ? eng([0x42, rest[0], 0, ...pids[rest[0]]]) : 'NO DATA';
    }
    if (cmd === '03') return this.cleared ? both([0x43, 0]) : this.iso('7E9', [0x43, 0]) + '\r' + eng([0x43, 1, 0x04, 0x20]);
    if (cmd === '07') return both([0x47, 0]);
    if (cmd === '0A') return both([0x4A, 0]);
    if (cmd === '04') { this.cleared = true; return both([0x44]); }
    if (mode === 6) {
      const tests = { 0x01: [0x05, 0x0B, 0x01, 0x90, 0, 0, 0x02, 0xBC], 0x21: [0x80, 0x20, 0x01, 0x10, 0x01, 0x33, 0xFF, 0xFF], 0xA2: [0x0B, 0x24, 0, 0, 0, 0, 0, 0x32], 0xA3: [0x0B, 0x24, 0, 2, 0, 0, 0, 0x32] };
      if (rest[0] % 0x20 === 0) return eng([0x46, rest[0], ...bitmap(rest[0], [...Object.keys(tests).map(Number), 0x20, 0x40, 0x60, 0x80, 0xA0])]);
      return tests[rest[0]] ? eng([0x46, rest[0], ...tests[rest[0]]]) : 'NO DATA';
    }
    if (cmd === '0902') return eng([0x49, 2, 1, ...text('JMZDEMO0000000000', 17)]);
    if (cmd === '0904') return eng([0x49, 4, 1, ...text('PXFA-188K2-B', 16)]);
    if (cmd === '0917') return eng([0x49, 0x17, 1, 0, 0, 0x10, 0, 0, 6, 0x97, 0x80, 0, 0, 1, 0, 0, 4, 0x5A, 0]);
    if (cmd === '090A') return eng([0x49, 0x0A, 1, ...text('ECM\0-EngineControl', 20)]) + '\r' + this.iso('7E9', [0x49, 0x0A, 1, ...text('TCM\0-TransmisCtrl', 20)]);
    return 'NO DATA';
  }

  uds([sid, a, b]) {
    const m = MODULES[this.target];
    if (!m) return 'NO DATA';
    const ans = d => this.iso(hex(this.target + 8, 3), d);
    if (sid === 0x01 && a === 0x0D) return ans([0x41, 0x0D, 0]);
    if (sid === 0x3E) return ans([0x7E, 0]);
    if (sid === 0x19) return m.dtcs ? ans([0x59, 2, 0xFF, ...m.dtcs.flat()]) : ans([0x7F, 0x19, 0x11]);
    if (sid === 0x22) {
      const s = this.car();
      const known = {
        0x7E0: { 0x1310: word((s.coolant - 6 + 40) * 100), 0x0415: word(s.off ? 0 : 150 + s.rpm / 12), 0x070D: word(38 * 16), 0x4028: [86], 0x4029: [62], 0x0519: word(740), 0x0304: word(28700), 0x16E9: word(s.off ? 100 : 113), 0x0378: word(12000), 0x099B: [1], 0x0393: word(620), 0x03B9: word(9800), 0x03EC: word(-256 & 0xFFFF), 0x03E8: word(-15000 & 0xFFFF) },
        0x7E1: { 0x1E1C: word((s.coolant - 14) * 16), 0x1E12: [s.off || s.v < 1 ? 70 : s.gear], 0x1EE4: word(Math.max(0, s.load * 2.1) * 50) },
        0x760: { 0x2B00: [0] },
        0x723: { 0xD914: word(640 + 80 * Math.sin(s.t / 20)), 0x480D: word(2510) },
        0x726: { 0xD922: [174], 0xD923: [175], 0xD924: [170], 0xD925: [158], 0xD926: [68], 0xD927: [69], 0xD928: [66], 0xD929: [67], 0xDD01: [0, 0xA8, 0xC0] },
      }[this.target]?.[a * 256 + b];
      if (known) return ans([0x62, a, b, ...known]);
      const id = m[hex(a) + hex(b)];
      if (id) return ans([0x62, a, b, ...text(id, id.length)]);
      if (a === 0x1E && b < 4) return ans([0x62, a, b, byte(80 + b + (b === 2 ? Date.now() / 1000 % 20 : 0))]);
      return ans([0x7F, 0x22, 0x31]);
    }
    return ans([0x7F, sid, 0x11]);
  }
}
