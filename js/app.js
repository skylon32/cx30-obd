import { h, put, icon, num } from './ui.js';
import { state, settings, on, boot, disconnect } from './live.js';
import { readColors } from './chart.js';
import { withUnit } from './pids.js';
import drive from './views/drive.js';
import status from './views/status.js';
import data from './views/data.js';
import trips from './views/trips.js';
import diag from './views/diag.js';
import options from './views/settings.js';
import { openHud, fullscreen } from './views/hud.js';

const views = [drive, status, data, trips, diag, options];
const roots = {}, tabs = {};
let current = '';

function applyTheme() {
  const night = settings.theme === 'night';
  const dark = settings.theme === 'dark' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = night ? 'night' : dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  readColors();
}

function go(id) {
  if (!roots[id]) id = 'drive';
  current = id;
  for (const v of views) {
    roots[v.id].hidden = v.id !== id;
    tabs[v.id].setAttribute('aria-current', v.id === id ? 'page' : 'false');
  }
  if (location.hash.slice(1) !== id) history.replaceState(null, '', '#' + id);
  scrollTo(0, 0);
  views.find(v => v.id === id).show?.();
}

const dot = h('i.led'), label = h('span', { role: 'status' }), rate = h('span.rate');
const off = h('button.quiet', { onclick: () => disconnect() }, 'Odspoji');
const join = h('button.primary', { onclick: () => go('drive') }, 'Spoji');
const hud = h('button.quiet', { onclick: openHud, title: 'Zrcalni prikaz za vjetrobran' }, 'HUD');
const full = h('button.quiet', { onclick: fullscreen, title: 'Cijeli zaslon', ariaLabel: 'Cijeli zaslon' }, icon('full'));
const banner = h('div.banner', { role: 'alert', hidden: true });
const main = h('main');
const nav = h('nav', { ariaLabel: 'Glavni izbornik' });
document.body.append(h('header', dot, label, rate, h('span.gap'), hud, full, join, off), nav, h('div.page', banner, main));

let stale = false;
function header() {
  const { conn, silent } = state;
  dot.dataset.state = conn === 'on' ? silent ? 'warn' : 'on' : conn === 'off' ? 'off' : 'warn';
  put(label, conn === 'on' ? silent ? 'Auto ne odgovara. Provjeri kontakt.' : stale ? 'Prikaz uživo stoji dok se čita ostalo' : state.kind === 'demo' ? 'Demo, izmišljeni podaci' : 'Spojeno' : conn === 'off' ? 'Nije spojeno' : state.message);
  off.hidden = conn === 'off';
  put(off, conn === 'on' ? 'Odspoji' : 'Odustani');
  join.hidden = conn !== 'off' || current === 'drive';
  hud.hidden = full.hidden = conn !== 'on' || silent || current !== 'drive';
  if (!document.fullscreenEnabled) full.hidden = true;
  rate.hidden = conn !== 'on' || silent || stale;
}
function alerts() {
  banner.hidden = !state.alerts.length && !state.storageError;
  banner.dataset.level = state.alerts.some(a => a.level === 'bad') ? 'bad' : 'warn';
  banner.replaceChildren(...[...state.alerts.map(a => h('p', h('strong', a.label), ` ${withUnit(a.sig, state.v[a.sig] ?? a.value)}`)), state.storageError && h('p', state.storageError)].filter(Boolean));
}

for (const v of views) {
  roots[v.id] = h('section.view', { id: 'view-' + v.id, hidden: true, ariaLabel: v.title });
  main.append(roots[v.id]);
  tabs[v.id] = h('button', { onclick: () => { go(v.id); header(); } }, icon(v.icon), h('span', v.title));
  nav.append(tabs[v.id]);
}
applyTheme();
await boot();
for (const v of views) v.mount(roots[v.id], { applyTheme });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
on('conn', () => { header(); alerts(); });
on('alerts', alerts);
let shown = 0;
on('tick', () => { if (Date.now() - shown > 1000) { shown = Date.now(); put(rate, `${num(state.rate, 1)} očitanja/s`); } });
setInterval(() => {
  const now = state.conn === 'on' && !state.silent && Date.now() - state.tickAt > 3000;
  if (now === stale) return;
  stale = now;
  document.body.classList.toggle('stale', stale);
  header();
}, 500);
addEventListener('hashchange', () => { go(location.hash.slice(1)); header(); });
go(location.hash.slice(1) || 'drive');
header();
alerts();

if ('serviceWorker' in navigator) {
  const first = !navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (first || document.querySelector('.update')) return;
    document.querySelector('header').insertBefore(h('button.update', { onclick: () => location.reload() }, 'Nova verzija, osvježi'), off);
  });
}
