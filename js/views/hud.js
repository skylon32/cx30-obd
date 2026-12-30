// Prikaz za odraz u vjetrobranu: zrcalno, crna pozadina, samo ono što treba u vožnji.
import { h, put, num } from '../ui.js';
import { state, on } from '../live.js';
import { withUnit, format } from '../pids.js';

export function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
// PID A4 stiže češće, a Mazdin podatak zna i P, R i N
export const gearText = v => v[0xA4] > 0 && v[0x0D] > 0 ? String(v[0xA4]) : v.x7e11e12 !== undefined ? format('x7e11e12', v.x7e11e12) : '';

let close = null;
export function openHud() {
  if (close) return;
  const rpm = h('div.fill'), speed = h('div.hud-speed'), gear = h('span'), cons = h('span'), alert = h('p.hud-alert');
  const box = h('div.hud', { role: 'button', tabIndex: 0, ariaLabel: 'HUD prikaz. Dodirni za izlaz.' },
    h('div.hud-in', h('div.track', rpm), speed, h('div.hud-row', gear, cons), alert));
  const hint = h('p.hud-hint', 'Dodirni za izlaz');
  box.append(hint);
  setTimeout(() => hint.remove(), 4000);
  const own = !document.fullscreenElement;
  let gone;
  const draw = () => {
    const live = state.conn === 'on', { v } = state;
    clearTimeout(gone);
    // kratak prekid prolazi kroz 'off' prije ponovnog spajanja
    if (state.conn === 'off') gone = setTimeout(() => close?.(), 5000);
    rpm.style.transform = `scaleX(${Math.min(1, (v[0x0C] ?? 0) / 7000)})`;
    put(speed, v[0x0D] === undefined ? '–' : String(Math.round(v[0x0D])));
    put(gear, gearText(v));
    put(cons, v.l100 !== undefined ? `${num(v.l100, 1)} L/100` : v.lph !== undefined ? `${num(v.lph, 1)} L/h` : '');
    const a = state.alerts.find(x => x.level === 'bad') ?? state.alerts[0];
    put(alert, !live ? 'Nema veze' : state.silent ? 'Auto ne odgovara' : a ? `${a.label} ${withUnit(a.sig, v[a.sig] ?? a.value)}` : '');
  };
  const off = [on('tick', draw), on('conn', draw), on('alerts', draw)];
  const key = e => { if (['Escape', 'Enter', ' '].includes(e.key)) { e.preventDefault(); close(); } };
  close = () => {
    clearTimeout(gone);
    off.forEach(f => f());
    removeEventListener('keydown', key);
    box.remove();
    close = null;
    if (own && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  box.addEventListener('click', () => close());
  addEventListener('keydown', key);
  document.body.append(box);
  if (own) fullscreen();
  draw();
}
