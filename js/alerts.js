// Upozorenja: pravilo se javlja tek kad uvjet traje dovoljno dugo.
export const RULES = [
  { id: 'coolant', sig: 0x05, op: '>', limit: 110, unit: '°C', hold: 3, label: 'Previsoka temperatura rashladne tekućine', level: 'bad' },
  { id: 'oil', sig: 0x5C, alt: 'x7e01310', op: '>', limit: 130, unit: '°C', hold: 5, label: 'Previsoka temperatura ulja', level: 'bad' },
  { id: 'voltlow', sig: 0x42, op: '<', limit: 12, unit: 'V', hold: 10, label: 'Nizak napon', level: 'warn' },
  { id: 'volthigh', sig: 0x42, op: '>', limit: 15.5, unit: 'V', hold: 5, label: 'Previsok napon', level: 'bad' },
  { id: 'ltft', sig: 0x07, op: '±', limit: 15, unit: '%', hold: 30, label: 'Dugoročni fuel trim izvan granica', level: 'warn' },
  { id: 'cat', sig: 0x3C, op: '>', limit: 900, unit: '°C', hold: 10, label: 'Pregrijan katalizator', level: 'bad' },
  { id: 'fuel', sig: 0x2F, op: '<', limit: 12, unit: '%', hold: 60, label: 'Malo goriva', level: 'warn' },
];

const hit = (op, v, limit) => op === '>' ? v > limit : op === '<' ? v < limit : Math.abs(v) > limit;

export class Alerts {
  #since = {};
  active = [];

  // Vraća nova upozorenja; this.active su sva trenutna
  check(t, v, limits = {}) {
    const now = [];
    for (const r of RULES) {
      const limit = limits[r.id] === undefined ? r.limit : limits[r.id];
      const sig = r.alt && v[r.alt] !== undefined ? r.alt : r.sig;     // Mazdin podatak ako ga auto daje
      if (limit === null || v[sig] === undefined || !hit(r.op, v[sig], limit)) { delete this.#since[r.id]; continue; }
      this.#since[r.id] ??= t;
      if (t - this.#since[r.id] >= r.hold * 1000) now.push({ ...r, sig, limit, value: v[sig] });
    }
    const fresh = now.filter(a => !this.active.some(b => b.id === a.id));
    this.active = now;
    return fresh;
  }
}

let audio;
// Zvuk smije krenuti tek nakon dodira, zato se priprema pri spajanju
export function armSound() { try { audio ??= new AudioContext(); audio.resume(); } catch { /* bez zvuka */ } }
export function beep(level) {
  if (!audio || audio.state !== 'running') return;
  for (let i = 0; i < (level === 'bad' ? 3 : 1); i++) {
    const osc = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime + i * 0.28;
    osc.frequency.value = level === 'bad' ? 988 : 660;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.24);
  }
}
