// Transporti. Sučelje: connect(), write(str), disconnect(), onData(str), onClose()

// Klasični Bluetooth (SPP) preko Web Seriala - Android Chrome 138+, desktop Chrome/Edge
export class SerialTransport {
  // known: port iz prethodnog spajanja; pick: uvijek prikaži izbornik
  constructor({ known, pick } = {}) { this.port = known; this.pick = pick; }
  get handle() { return this.port; }

  async connect() {
    if (!navigator.serial) throw new Error('Preglednik ne podržava Web Serial. Na Androidu koristi Chrome 138+; na iPhoneu radi samo BLE.');
    if (!this.port && !this.pick) {
      const granted = await navigator.serial.getPorts();
      if (granted.length === 1) this.port = granted[0];
    }
    this.port ??= await navigator.serial.requestPort();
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
  ...['fff0', 'ffe0', '18f0'].map(x => `0000${x}-0000-1000-8000-00805f9b34fb`),
];

export class BleTransport {
  constructor({ known } = {}) { this.device = known; }
  get handle() { return this.device; }

  async connect() {
    if (!navigator.bluetooth) throw new Error('Preglednik ne podržava Web Bluetooth. Na iPhoneu otvori stranicu u aplikaciji Bluefy.');
    this.device ??= await this.#choose();
    this.device.addEventListener('gattserverdisconnected', () => { if (!this.closing) this.onClose?.(); }, { once: true });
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

  // Preglednik istu grešku javlja za odustajanje i za izbornik koji se nije otvorio, pa se razlog uvijek ispiše
  async #choose() {
    try {
      return await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
    } catch (e) {
      const wait = new Promise(r => setTimeout(r, 1000));
      const ready = await Promise.race([Promise.resolve(navigator.bluetooth.getAvailability?.()).catch(() => undefined), wait]);
      throw new Error((ready === false ? 'Bluetooth je isključen ili ga preglednik ne smije koristiti. Provjeri dopuštenje u postavkama uređaja.' : 'Nijedan uređaj nije odabran.')
        + ` Preglednik javlja: ${e?.name ?? 'greška'}${e?.message ? ', ' + e.message : ''}`);
    }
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
