// Transporti. Sučelje: connect(), write(str), disconnect(), onData(str), onClose()

// Klasični Bluetooth (SPP) preko Web Seriala - Android Chrome 138+, desktop Chrome/Edge
export class SerialTransport {
  async connect() {
    if (!navigator.serial) throw new Error('Preglednik ne podržava Web Serial. Na Androidu koristi Chrome 138+; na iPhoneu radi samo BLE.');
    this.port = await navigator.serial.requestPort();
    await this.port.open({ baudRate: 38400 });
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    this.#read();
    return this.port.getInfo?.().bluetoothServiceClassId ? 'Bluetooth serijski port' : 'serijski port';
  }

  async #read() {
    const dec = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        this.onData?.(dec.decode(value, { stream: true }));
      }
    } catch { /* veza pukla */ }
    if (!this.closing) this.onClose?.();
  }

  write(s) { return this.writer.write(new TextEncoder().encode(s)); }

  async disconnect() {
    this.closing = true;
    await this.reader?.cancel().catch(() => {});
    this.reader?.releaseLock();
    this.writer?.releaseLock();
    await this.port?.close().catch(() => {});
  }
}

// Poznati servisi BLE ELM327 adaptera (Vgate/vLinker i generički)
const BLE_SERVICES = [
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  0xfff0, 0xffe0, 0x18f0,
];

export class BleTransport {
  async connect() {
    if (!navigator.bluetooth) throw new Error('Preglednik ne podržava Web Bluetooth. Na iPhoneu otvori stranicu u aplikaciji Bluefy.');
    this.device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
    this.device.addEventListener('gattserverdisconnected', () => { if (!this.closing) this.onClose?.(); });
    const server = await this.device.gatt.connect();
    for (const id of BLE_SERVICES) {
      let chars;
      try { chars = await (await server.getPrimaryService(id)).getCharacteristics(); } catch { continue; }
      const notify = chars.find(c => c.properties.notify || c.properties.indicate);
      const write = chars.find(c => c.properties.writeWithoutResponse) ?? chars.find(c => c.properties.write);
      if (!notify || !write) continue;
      const dec = new TextDecoder();
      await notify.startNotifications();
      notify.addEventListener('characteristicvaluechanged', e => this.onData?.(dec.decode(e.target.value, { stream: true })));
      this.tx = write;
      return this.device.name || 'BLE adapter';
    }
    await this.disconnect();
    throw new Error('Uređaj nema poznati ELM327 BLE servis');
  }

  async write(s) {
    const bytes = new TextEncoder().encode(s);
    for (let i = 0; i < bytes.length; i += 20) {
      const part = bytes.slice(i, i + 20);
      const c = this.tx;
      if (c.properties.writeWithoutResponse && c.writeValueWithoutResponse) await c.writeValueWithoutResponse(part);
      else if (c.writeValueWithResponse) await c.writeValueWithResponse(part);
      else await c.writeValue(part);
    }
  }

  async disconnect() {
    this.closing = true;
    this.device?.gatt.disconnect();
  }
}

// Demo: glumi ELM327 i motor, za probu sučelja bez auta
export class DemoTransport {
  cleared = false;
  t0 = Date.now();
  async connect() { return 'Demo adapter'; }
  async disconnect() {}

  async write(s) {
    const cmd = s.trim();
    if (!cmd) return;
    setTimeout(() => this.onData?.(this.reply(cmd) + '\r\r>'), 15);
  }

  reply(cmd) {
    if (cmd === 'ATZ') return 'ELM327 v2.2 (demo)';
    if (cmd === 'ATRV') return '14.2V';
    if (cmd === 'ATDPN') return 'A6';
    if (cmd.startsWith('AT')) return 'OK';
    const frame = bytes => `7E8 ${[bytes.length, ...bytes].map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')}`;
    const t = (Date.now() - this.t0) / 1000;
    const wave = (lo, hi, period) => Math.round(lo + (hi - lo) * (1 + Math.sin(t * 2 * Math.PI / period)) / 2);
    const word = v => [v >> 8, v & 255];
    const data = {
      0x04: [wave(30, 160, 9)], 0x05: [Math.round(Math.min(130, 60 + t))], 0x06: [wave(124, 134, 5)], 0x07: [130],
      0x0B: [wave(30, 95, 9)], 0x0C: word(wave(800, 3200, 11) * 4), 0x0D: [wave(0, 90, 23)], 0x0F: [62],
      0x11: [wave(30, 120, 7)], 0x42: word(14200),
    };
    const mode = parseInt(cmd.slice(0, 2), 16);
    const pid = parseInt(cmd.slice(2, 4), 16);
    if (cmd === '0100') return frame([0x41, 0, 0x1E, 0x3A, 0x80, 0x01]);
    if (cmd === '0120') return frame([0x41, 0x20, 0, 0, 0, 0x01]);
    if (cmd === '0140') return frame([0x41, 0x40, 0x40, 0, 0, 0]);
    if (mode === 1 && data[pid]) return frame([0x41, pid, ...data[pid]]);
    if (mode === 2 && !this.cleared && pid === 2) return frame([0x42, 2, 0, 0x04, 0x20]);
    if (mode === 2 && !this.cleared && data[pid]) return frame([0x42, pid, 0, ...data[pid]]);
    if (cmd === '03') return frame(this.cleared ? [0x43, 0] : [0x43, 1, 0x04, 0x20]);
    if (cmd === '07') return frame([0x47, 0]);
    if (cmd === '0A') return frame([0x4A, 0]);
    if (cmd === '04') { this.cleared = true; return frame([0x44]); }
    return 'NO DATA';
  }
}
