// Linijski graf jedne veličine na platnu. Više veličina = više grafova s istom vremenskom osi.
import { h, put } from './ui.js';
import { signal, format } from './pids.js';

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
let colors;
export const readColors = () => { colors = { line: css('--accent'), grid: css('--line'), text: css('--dim'), cross: css('--text') }; };

// najmanji prikazani raspon, da sitni šum ne izgleda kao velika promjena
const SPAN = { 'km/h': 20, 'o/min': 1000, '°C': 10, '%': 10, V: 1, 'λ': 0.2, bar: 1, 'L/h': 2, 'L/100 km': 5, kPa: 20, 'g/s': 5 };
// potrošnja pri polasku skoči na 99; bez granice ostatak grafa bude ravna crta
const CAP = { 'L/100 km': 30 };
const FROM_ZERO = new Set(['km/h', 'o/min', 'L/h', 'L/100 km', 'g/s', 'kW']);

export function scale(lo, hi, unit) {
  if (FROM_ZERO.has(unit)) lo = Math.min(0, lo);
  const span = Math.max(hi - lo, SPAN[unit] ?? 1);
  if (!FROM_ZERO.has(unit)) lo -= (span - (hi - lo)) / 2;
  const raw = span / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(k => k * pow).find(k => k >= raw);
  const min = Math.floor(lo / step + 1e-9) * step;
  const max = Math.max(min + step, Math.ceil(Math.max(hi, lo + span * 0.6) / step - 1e-9) * step);
  return { min, max, step };
}

const lowerBound = (a, x) => { let l = 0, r = a.length; while (l < r) { const m = (l + r) >> 1; if (a[m] < x) l = m + 1; else r = m; } return l; };

export class Chart {
  constructor(id, { onhover, onremove, height = 120 } = {}) {
    this.id = id;
    this.height = height;
    const s = signal(id);
    this.now = h('span.now');
    this.canvas = h('canvas', { tabIndex: 0, role: 'img', ariaLabel: `Graf: ${s.label}` });
    this.el = h('figure.chart', h('figcaption', h('span.name', s.label), this.now,
      onremove && h('button.quiet', { onclick: () => onremove(id), ariaLabel: `Ukloni graf ${s.label}` }, '✕')), this.canvas);
    const at = e => {
      const r = this.canvas.getBoundingClientRect();
      const f = (e.clientX - r.left - this.left) / (r.width - this.left);
      onhover?.(f >= 0 && f <= 1 ? this.t0 + f * (this.t1 - this.t0) : null);
    };
    this.canvas.addEventListener('pointermove', at);
    this.canvas.addEventListener('pointerdown', at);
    this.canvas.addEventListener('pointerleave', () => onhover?.(null));
    this.canvas.addEventListener('keydown', e => {
      const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!dir) return;
      e.preventDefault();
      const step = (this.t1 - this.t0) / 60;
      onhover?.(Math.min(this.t1, Math.max(this.t0, (this.hover ?? this.t1) + dir * step)));
    });
  }

  // T, V: vremena i vrijednosti; label(t): tekst na vremenskoj osi
  draw(T, V, t0, t1, hover, label, axis = true) {
    Object.assign(this, { t0, t1, hover, left: 46 });
    if (!colors) readColors();
    const s = signal(this.id);
    const w = this.canvas.clientWidth, H = this.height + (axis ? 20 : 0), dpr = devicePixelRatio || 1;
    if (!w) return;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(H * dpr);
      this.canvas.style.height = H + 'px';
    }
    const c = this.canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, H);
    c.font = '500 12px "Barlow Semi Condensed", sans-serif';

    const a = Math.max(0, lowerBound(T, t0) - 1), b = Math.min(T.length, lowerBound(T, t1) + 1);
    let lo = Infinity, hi = -Infinity;
    for (let i = a; i < b; i++) { if (V[i] < lo) lo = V[i]; if (V[i] > hi) hi = V[i]; }
    if (lo === Infinity) { put(this.now, 'nema podataka'); lo = 0; hi = 1; }
    const y = scale(lo, Math.min(hi, CAP[s.unit] ?? hi), s.unit);
    const top = 8, bottom = this.height - 6;
    const X = t => this.left + (t - t0) / (t1 - t0) * (w - this.left - 2);
    const Y = v => bottom - (v - y.min) / (y.max - y.min) * (bottom - top);

    c.strokeStyle = colors.grid;
    c.fillStyle = colors.text;
    c.lineWidth = 1;
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    const digits = y.step < 0.1 ? 2 : y.step < 1 || y.step % 1 ? 1 : 0;
    for (let v = y.min; v <= y.max + y.step / 2; v += y.step) {
      const py = Math.round(Y(v)) + 0.5;
      c.beginPath(); c.moveTo(this.left, py); c.lineTo(w, py); c.stroke();
      c.fillText(v.toLocaleString('hr-HR', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }), this.left - 8, py);
    }
    if (axis) {
      c.textBaseline = 'alphabetic';
      for (let i = 0; i <= 4; i++) {
        c.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center';
        const t = t0 + (t1 - t0) * i / 4;
        c.fillText(label(t), X(t), H - 4);
      }
    }

    // po stupcu piksela najmanja i najveća vrijednost; rupa u podacima prekida liniju
    c.save();
    c.beginPath(); c.rect(this.left, 0, w - this.left, this.height); c.clip();
    c.strokeStyle = colors.line;
    c.lineWidth = 2;
    c.lineJoin = 'round';
    c.beginPath();
    const gap = Math.max(20000, (t1 - t0) / 40);
    let i = a, pen = false;
    while (i < b) {
      const col = Math.floor(X(T[i]));
      if (pen && T[i] - T[i - 1] > gap) pen = false;
      let mn = V[i], mx = V[i], j = i;
      const first = V[i];
      while (j + 1 < b && Math.floor(X(T[j + 1])) === col) { j++; if (V[j] < mn) mn = V[j]; if (V[j] > mx) mx = V[j]; }
      if (pen) c.lineTo(X(T[i]), Y(first)); else c.moveTo(X(T[i]), Y(first));
      if (j > i) { c.lineTo(col, Y(mn)); c.lineTo(col, Y(mx)); c.lineTo(X(T[j]), Y(V[j])); }
      pen = true;
      i = j + 1;
    }
    c.stroke();
    c.restore();

    let shown = V[b - 1], when = '';
    if (hover != null && b > a) {
      let k = Math.min(b - 1, lowerBound(T, hover));
      if (k > a && hover - T[k - 1] < T[k] - hover) k--;
      shown = V[k];
      when = label(T[k], true) + '  ';
      c.strokeStyle = colors.text;
      c.lineWidth = 1;
      c.beginPath(); c.moveTo(X(T[k]), top); c.lineTo(X(T[k]), bottom); c.stroke();
      c.fillStyle = colors.line;
      c.beginPath(); c.arc(X(T[k]), Y(shown), 4.5, 0, 7); c.fill();
    }
    if (b > a) put(this.now, `${when}${format(this.id, shown)} ${s.unit}`);
  }
}

export const clock = (t, sec) => new Date(t).toLocaleTimeString('hr-HR', sec ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
