// Potrošnja iz protoka zraka i sažetak vožnje.
const AFR = 14.7;        // stehiometrijski omjer zrak/benzin
const DENSITY = 745;     // g/L

// Trenutna potrošnja u L/h; undefined ako nema podataka.
export function fuelRate(v, factor = 1) {
  if (v[0x0C] === 0) return 0;
  if (v[0x9D] !== undefined) return v[0x9D] * 3600 / DENSITY * factor;
  if (v[0x5E] !== undefined) return v[0x5E] * factor;
  if (v[0x10] === undefined || v[0x0C] === undefined) return undefined;
  // prekid ubrizgavanja pri otpuštenom gasu
  if (v[0x03] === 4 && v[0x0D] > 0 && (v[0x04] ?? 100) < 35) return 0;
  return v[0x10] * 3600 / (AFR * Math.max(0.7, v[0x44] ?? 1)) / DENSITY * factor;
}
export const fuelSource = pids => pids.includes(0x9D) || pids.includes(0x5E) ? 'ecu' : pids.includes(0x10) ? 'maf' : null;

export function derive(v, factor, refNm) {
  const lph = fuelRate(v, factor);
  return {
    lph,
    l100: lph !== undefined && v[0x0D] >= 5 ? Math.min(99, lph / v[0x0D] * 100) : undefined,
    kw: refNm && v[0x62] !== undefined && v[0x0C] !== undefined ? v[0x62] / 100 * refNm * v[0x0C] / 9549 : undefined,
  };
}

// Iznad ove zadane lambde motor radi sa siromašnom smjesom
export const LEAN = 1.1;

export class Trip {
  constructor(rec = {}) {
    Object.assign(this, { start: null, end: null, km: 0, liters: 0, fuelKm: 0, seconds: 0, moving: 0, idle: 0, off: 0, lean: 0, maxSpeed: 0, maxRpm: 0, maxCoolant: null, rows: 0, demo: false }, rec);
  }

  get running() { return this.start !== null; }
  get average() { return this.fuelKm >= 0.5 ? this.liters / this.fuelKm * 100 : undefined; }
  get speed() { return this.moving > 10 ? this.km / this.moving * 3600 : undefined; }

  update(t, v, lph) {
    if (!this.running) {
      if (!(v[0x0C] > 0 || v[0x0D] > 0)) return;
      this.start = t;
    }
    const dt = (t - this.last) / 1000;
    this.last = t;
    this.end = t;
    this.maxSpeed = Math.max(this.maxSpeed, v[0x0D] ?? 0);
    this.maxRpm = Math.max(this.maxRpm, v[0x0C] ?? 0);
    if (v[0x05] !== undefined) this.maxCoolant = Math.max(this.maxCoolant ?? -99, v[0x05]);
    // rupa u podacima (prekid veze) ne ulazi u zbroj
    if (!(dt > 0 && dt < 5)) return;
    const km = (v[0x0D] ?? 0) * dt / 3600;
    this.seconds += dt;
    this.km += km;
    if (lph !== undefined) { this.liters += lph * dt / 3600; this.fuelKm += km; }
    if (v[0x0D] > 0) this.moving += dt;
    else if (v[0x0C] > 0) this.idle += dt;
    if (v[0x0C] === 0) this.off += dt;
    else if (v[0x44] > LEAN) this.lean += dt;
  }

  toJSON() { const { last, ...rec } = this; return rec; }
}
