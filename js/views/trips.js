// Povijest vožnji: popis, sažetak, grafovi i izvoz u CSV.
import { h, num, duration, stamp, ask, toast } from '../ui.js';
import { on, flush, state, deleteTrip } from '../live.js';
import * as store from '../store.js';
import { signal, PIDS } from '../pids.js';
import { csv } from '../elm.js';
import { Trip } from '../fuel.js';
import { compareTrips } from '../checks.js';
import { reportText, modulesText, tripFile } from '../report.js';
import { collect } from './status.js';
import { Chart, clock } from '../chart.js';

const DEFAULTS = ['13', 'l100', '68', '5'];
const col = (trip, id) => signal(id) ?? trip.cols?.find(c => String(c.id) === id);

function tripCsv(trip, rows) {
  const ids = [...new Set(rows.flatMap(r => Object.keys(r.v)))].filter(id => col(trip, id));
  // stare snimke imaju svoje jedinice (npr. kPa umjesto bar)
  const cols = ids.map(id => { const c = trip.cols?.find(x => String(x.id) === id) ?? signal(id); return { id, label: c.label, unit: c.unit }; });
  return csv(cols, rows.map(r => ({ t: new Date(r.t), v: r.v })));
}

// Sve o jednoj vožnji u jednoj datoteci: statusi, moduli, log i svi zapisi
async function exportAll(trip, rows) {
  const st = !!state.status?.demo === !!trip.demo ? state.status : null;
  save(trip, tripFile({
    trip, status: st && reportText(collect(st, {}, false), st), modules: state.modules && modulesText(state.modules, state.factory),
    log: await store.loadLog(trip.id), csv: tripCsv(trip, rows),
  }), '_analiza.txt', 'text/plain');
}

async function save(trip, text, ending, type) {
  const file = new File([text], `cx30_${new Date(trip.start).toISOString().slice(0, 16).replace(/[:T]/g, '-')}${ending}`, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = h('a', { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export default {
  id: 'trips', title: 'Povijest', icon: 'trips',
  mount(root) {
    const list = h('div.triplist'), detail = h('div.detail');
    const body = h('div.split.trips', list, detail);
    const empty = h('p.empty', 'Još nema vožnji. Snimaju se same čim se spojiš i motor radi.');
    root.append(empty, body);
    let trips = [], open = null, redraw = () => {};

    async function refresh() {
      if (root.hidden) return;
      await flush();
      trips = await store.listTrips().catch(() => []);
      empty.hidden = trips.length > 0;
      body.hidden = !trips.length;
      const total = trips.filter(t => !t.demo).reduce((s, t) => ({ km: s.km + (t.km || 0), l: s.l + (t.fuelKm ? t.liters : 0), f: s.f + (t.fuelKm || 0) }), { km: 0, l: 0, f: 0 });
      list.replaceChildren(
        h('p.note', `Ukupno ${num(total.km)} km${total.f > 1 ? `, prosjek ${num(total.l / total.f * 100, 1)} L/100 km` : ''}`),
        ...trips.map(t => h('button.trip', { ariaPressed: String(t.id === open), onclick: () => show(t) },
          h('span.name', stamp(t.start), t.demo && ' (demo)'),
          h('span.value', t.legacy ? 'stara snimka' : `${num(t.km, 1)} km`),
          h('span.range', `${duration((t.end - t.start) / 1000)}${t.fuelKm >= 0.5 ? `, ${num(t.liters / t.fuelKm * 100, 1)} L/100 km` : ''}`))));
      const current = trips.find(t => t.id === open);
      if (!current) { open = null; detail.replaceChildren(h('p.empty', 'Odaberi vožnju za sažetak i grafove.')); }
    }

    async function show(trip) {
      open = trip.id;
      for (const [i, b] of [...list.querySelectorAll('.trip')].entries()) b.ariaPressed = String(trips[i].id === open);
      detail.replaceChildren(h('p.note', 'Učitavam…'));
      const saved = await store.loadRows(trip.id);
      // stara snimka ima pune redove; tamo podatak koji nedostaje stvarno nije očitan
      const rows = trip.legacy ? saved : store.expand(saved);
      if (open !== trip.id) return;
      const t = new Trip(trip);
      const fact = (label, value) => value && h('div', h('dt', label), h('dd', value));
      const facts = trip.legacy ? null : h('dl.strip', [
        fact('Udaljenost', `${num(t.km, 1)} km`), fact('Trajanje', duration(t.seconds)),
        fact('Prosjek', t.average && `${num(t.average, 1)} L/100 km`), fact('Potrošeno', `${num(t.liters, 2)} L`),
        fact('Prosječna brzina', t.speed && `${num(t.speed)} km/h`), fact('Najveća brzina', `${num(t.maxSpeed)} km/h`),
        fact('Najviše okretaja', `${num(t.maxRpm)} o/min`), fact('Najviša rashladna', t.maxCoolant !== null && `${num(t.maxCoolant)} °C`),
        fact('Siromašan rad', t.moving > 60 && `${num(t.lean / t.moving * 100)} %`), fact('Prazni hod', duration(t.idle)), fact('Motor ugašen', duration(t.off)),
      ]);
      const ids = [...new Set(rows.flatMap(r => Object.keys(r.v)))].filter(id => signal(id) && !signal(id).text);
      let chosen = DEFAULTS.filter(id => ids.includes(id));
      if (!chosen.length) chosen = ids.slice(0, 2);
      const series = {};
      // stara verzija je tlak goriva spremala u kPa
      const scale = id => trip.cols?.find(c => String(c.id) === id)?.unit === 'kPa' && signal(id).unit === 'bar' ? 0.01 : 1;
      const get = id => series[id] ??= rows.reduce((s, r) => { if (r.v[id] !== undefined) { s.t.push(r.t); s.v.push(r.v[id] * scale(id)); } return s; }, { t: [], v: [] });
      let charts = [], hover = null;
      const plots = h('div.plots');
      redraw = () => charts.forEach((c, i) => { const s = get(c.id); c.draw(s.t, s.v, trip.start, Math.max(trip.end, trip.start + 1000), hover, clock, i === charts.length - 1); });
      const build = () => {
        charts = chosen.map(id => new Chart(id, { onhover: x => { hover = x; redraw(); }, onremove: x => { chosen = chosen.filter(y => y !== x); build(); } }));
        plots.replaceChildren(...charts.map(c => c.el));
        pick.replaceChildren(h('option', { value: '' }, 'Dodaj graf…'), ...ids.filter(id => !chosen.includes(id)).map(id => h('option', { value: id }, signal(id).label)));
        pick.disabled = chosen.length >= 6;
        redraw();
      };
      const others = trip.legacy ? [] : trips.filter(x => x.id !== trip.id && !x.legacy && !!x.demo === !!trip.demo);
      const table = h('div.scroll');
      const versus = others.length ? h('select', { ariaLabel: 'Usporedi s drugom vožnjom', onchange: () => {
        const other = others.find(x => String(x.id) === versus.value);
        table.replaceChildren(other ? h('table', h('thead', h('tr', ['', 'Ova vožnja', stamp(other.start), 'Razlika'].map(x => h('th', x)))),
          h('tbody', compareTrips(t, new Trip(other)).map(r => h('tr', h('td', r.label), ...[r.a, r.b].map(x => h('td', x === undefined ? '–' : `${num(x, r.d)} ${r.unit}`)),
            h('td', r.a === undefined || r.b === undefined ? '–' : `${r.a >= r.b ? '+' : '−'}${num(Math.abs(r.a - r.b), r.d)}`))))) : '');
      } }, h('option', { value: '' }, 'Usporedi s…'), others.map(x => h('option', { value: x.id }, `${stamp(x.start)}, ${num(x.km, 1)} km`))) : null;
      const pick = h('select', { ariaLabel: 'Dodaj graf', onchange: () => { if (pick.value) { chosen.push(pick.value); build(); } } });
      detail.replaceChildren(h('h2', stamp(trip.start)), facts ?? h('p.note', `${rows.length} zapisa iz prve verzije dashboarda`),
        h('div.toolbar', pick, versus ?? '', h('button', { onclick: () => save(trip, tripCsv(trip, rows), '.csv', 'text/csv') }, 'Izvezi CSV'),
          trip.legacy ? '' : h('button', { onclick: () => exportAll(trip, rows).catch(e => toast(e.message)), title: 'Statusi, moduli, log i svi zapisi, bez broja šasije' }, 'Izvezi za analizu'),
          h('button.danger', { onclick: async () => {
            if (state.trip.running && state.trip.start === trip.id && state.conn === 'on') { toast('Ova vožnja još traje'); return; }
            if (!await ask('Obrisati ovu vožnju? Podaci se ne mogu vratiti.', 'Obriši vožnju', true)) return;
            await deleteTrip(trip.id);
            open = null;
            refresh();
          } }, 'Obriši')), table, plots);
      build();
    }
    addEventListener('resize', () => { if (!root.hidden) redraw(); });
    on('theme', () => { if (!root.hidden) redraw(); });
    this.show = refresh;
  },
};
