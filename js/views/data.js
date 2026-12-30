// Svi parametri uživo i grafovi odabranih veličina.
import { h, put } from '../ui.js';
import { state, settings, on, setCharts, liveSignals } from '../live.js';
import { GROUPS, signal, format } from '../pids.js';
import { Chart } from '../chart.js';

const WINDOWS = [[60, '1 min'], [300, '5 min'], [900, '15 min']];
const MAX = 4;
const key = id => String(id);

export default {
  id: 'data', title: 'Podaci', icon: 'data',
  mount(root) {
    let win = 60, hover = null, charts = [], rows = {}, shape = '';
    const visible = () => !root.hidden && state.conn === 'on';
    const windows = h('div.segmented', { role: 'group', ariaLabel: 'Vremenski raspon' }, WINDOWS.map(([s, t]) => h('button', {
      ariaPressed: String(s === win), onclick: e => { win = s; for (const b of windows.children) b.ariaPressed = String(b === e.currentTarget); draw(); } }, t)));
    const plots = h('div.plots');
    const list = h('div.params');
    const empty = h('p.empty', 'Podaci se pojavljuju kad se spojiš na auto.');
    const body = h('div.split', h('div', h('div.toolbar', windows, h('button', { onclick: () => { state.min = {}; state.max = {}; draw(); } }, 'Poništi min/max')), plots), list);
    root.append(empty, body);

    const toggle = id => {
      const has = settings.charts.some(x => key(x) === key(id));
      setCharts(has ? settings.charts.filter(x => key(x) !== key(id)) : [...settings.charts, id].slice(-MAX));
    };
    function buildCharts() {
      charts = settings.charts.filter(id => signal(id)).map(id => new Chart(id, { onhover: t => { hover = t; draw(); }, onremove: toggle }));
      plots.replaceChildren(...charts.map(c => c.el));
      if (!charts.length) plots.append(h('p.empty', 'Dodirni parametar u popisu za prikaz na grafu. Najviše četiri.'));
      for (const [id, r] of Object.entries(rows)) r.el.ariaPressed = String(settings.charts.some(x => key(x) === id));
      draw();
    }
    function buildList() {
      const ids = liveSignals();
      const now = ids.join();
      if (now === shape) return;
      shape = now;
      rows = {};
      list.replaceChildren(...Object.entries(GROUPS).map(([g, title]) => {
        const mine = ids.filter(id => signal(id).g === g);
        if (!mine.length) return null;
        return h('section', h('h3', title), mine.map(id => {
          const value = h('span.value'), range = h('span.range');
          const el = h('button.param', { onclick: () => toggle(id), ariaPressed: String(settings.charts.some(x => key(x) === key(id))) }, h('span.name', signal(id).label), range, value);
          rows[id] = { el, value, range };
          return el;
        }));
      }).filter(Boolean));
    }
    let queued = false;
    function draw() {
      if (queued || !visible()) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        buildList();
        for (const [id, r] of Object.entries(rows)) {
          const s = signal(id);
          put(r.value, `${format(id, state.v[id])}${state.v[id] === undefined || !s.unit ? '' : ' ' + s.unit}`);
          put(r.range, s.text || state.min[id] === undefined ? '' : `${format(id, state.min[id])} do ${format(id, state.max[id])}`);
        }
        const t1 = Date.now(), t0 = t1 - win * 1000;
        const label = (t, exact) => {
          const s = Math.round((t1 - t) / 1000);
          return exact ? `prije ${s} s` : s === 0 ? 'sada' : s % 60 ? `−${s} s` : `−${s / 60} min`;
        };
        charts.forEach((c, i) => {
          const d = state.hist[c.id] ?? { t: [], v: [] };
          c.draw(d.t, d.v, t0, t1, hover, label, i === charts.length - 1);
        });
      });
    }
    const sync = () => {
      empty.hidden = state.conn === 'on';
      body.hidden = !empty.hidden;
      draw();
    };
    on('tick', draw);
    on('conn', sync);
    on('charts', buildCharts);
    on('theme', draw);
    addEventListener('resize', draw);
    buildCharts();
    sync();
    this.show = sync;
  },
};
