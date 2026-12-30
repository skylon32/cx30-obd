// Vozački prikaz: okretaji, brzina, potrošnja i način rada motora.
import { h, put, num, duration } from '../ui.js';
import { state, settings, on, connect, disconnect } from '../live.js';
import { format } from '../pids.js';
import { LEAN } from '../fuel.js';

const RPM_MAX = 7000, L100_MAX = 20, MIX = [0.8, 2.2];
const at = (v, lo, hi) => Math.min(100, Math.max(0, (v - lo) / (hi - lo) * 100));

export function mode(v) {
  if (v[0x0C] === undefined) return ['–', 'none'];
  if (v[0x0C] === 0) return ['Motor ugašen', 'none'];
  if (v[0x0D] > 0 && (v[0x9D] === 0 || (v[0x03] === 4 && (v[0x04] ?? 100) < 35))) return ['Bez goriva', 'lean'];
  const l = v[0x44];
  if (l === undefined) return ['–', 'none'];
  return l > LEAN ? ['Siromašna smjesa', 'lean'] : l < 0.95 ? ['Bogata smjesa', 'rich'] : ['Normalna smjesa', 'normal'];
}

function connectPanel() {
  const can = { serial: 'serial' in navigator, ble: 'bluetooth' in navigator };
  const option = (kind, title, text, ok, no) => h('button.option' + (ok ? '' : '.no'), { onclick: () => connect(kind), disabled: !ok },
    h('strong', title), h('span', ok ? text : no));
  const err = h('p.error', { role: 'alert' });
  const progress = h('p.progress', { role: 'status' });
  const cancel = h('button', { onclick: () => disconnect() }, 'Odustani');
  const options = h('div.options',
    option('serial', 'Bluetooth 3.0 adapter', 'Vgate iCar i slični. Android, Windows, Mac.', can.serial, 'Ovaj preglednik ga ne podržava. Na Androidu koristi Chrome.'),
    option('ble', 'Bluetooth LE adapter', 'Na iPhoneu otvori stranicu u aplikaciji Bluefy.', can.ble, 'Ovaj preglednik ga ne podržava. Na iPhoneu koristi Bluefy.'),
    h('div.links', h('button.quiet', { onclick: () => connect('demo') }, 'Demo bez auta'),
      can.serial && h('button.quiet', { onclick: () => connect('serial', { pick: true }) }, 'Odaberi drugi adapter')));
  const help = h('ol.help', h('li', 'Utakni adapter i uključi kontakt.'), h('li', 'Upari ga jednom u Bluetooth postavkama (PIN 1234 ili 0000). Status „Spremljeno” je u redu.'), h('li', 'Spoji se ovdje. Ostale OBD aplikacije moraju biti zatvorene.'));
  const el = h('div.connect', h('h2', 'Spoji se na auto'), err, progress, cancel, options, help);
  const sync = () => {
    const busy = state.conn !== 'off';
    err.hidden = !state.error;
    put(err, state.error);
    progress.hidden = cancel.hidden = !busy;
    put(progress, state.message);
    options.hidden = help.hidden = busy;
  };
  return { el, sync };
}

export default {
  id: 'drive', title: 'Vožnja', icon: 'drive',
  mount(root) {
    const panel = connectPanel();
    const rpm = h('div.fill'), rpmText = h('span.num'), speed = h('span.speed'), gear = h('span.gear');
    const tach = h('div.tach', h('div.head', h('span', 'Okretaji'), h('span', rpmText, h('small', ' o/min'))),
      h('div.track', rpm), h('div.ticks', ...Array.from({ length: 8 }, (_, i) => h('span', { style: `left:${i / 7 * 100}%` }, String(i)))));

    const cons = h('span.num'), consUnit = h('small'), consFill = h('div.fill'), avgTick = h('i.tick', { title: 'Prosjek vožnje' }), avgText = h('span');
    const left = h('section.side', h('h3', 'Trenutna potrošnja'), h('p.big', cons, consUnit), h('div.bar', consFill, avgTick),
      h('div.ends', h('span', '0'), avgText, h('span', String(L100_MAX))));

    const mixName = h('p.mode'), mixValue = h('span'), mixDot = h('i.dot');
    const right = h('section.side.mix', h('h3', 'Način rada motora'), mixName, h('div.bar.scale', h('i.tick', { style: `left:${at(1, ...MIX)}%` }), mixDot),
      h('div.ends', h('span', 'bogato'), mixValue, h('span', 'siromašno')));

    const items = {};
    const strip = h('dl.strip', [['km', 'Udaljenost'], ['time', 'Trajanje'], ['avg', 'Prosjek'], ['used', 'Potrošeno'], ['lean', 'Siromašan rad'],
      ['coolant', 'Rashladna'], ['oil', 'Ulje motora'], ['atf', 'Ulje mjenjača'], ['volt', 'Napon'], ['fuel', 'Gorivo']].map(([k, label]) => {
      const dd = h('dd');
      items[k] = { dd, box: h('div', h('dt', label), dd) };
      return items[k].box;
    }));
    const cluster = h('div.cluster', tach, left, h('section.centre', speed, h('span.unit', 'km/h'), gear), right, strip);
    root.append(panel.el, cluster);

    const sync = () => {
      const live = state.conn === 'on';
      panel.el.hidden = live;
      cluster.hidden = !live;
      panel.sync();
      if (live) tick();
    };
    const tick = () => {
      if (cluster.hidden) return;
      const { v, trip } = state;
      const r = v[0x0C];
      rpm.style.transform = `scaleX(${at(r ?? 0, 0, RPM_MAX) / 100})`;
      put(rpmText, num(r === undefined ? undefined : Math.round(r / 10) * 10));
      put(speed, v[0x0D] === undefined ? '–' : String(Math.round(v[0x0D])));
      const g = v.x7e11e12 !== undefined ? format('x7e11e12', v.x7e11e12) : v[0xA4] > 0 && v[0x0D] > 0 ? String(v[0xA4]) : '';
      put(gear, g);
      gear.hidden = !g;

      const moving = v.l100 !== undefined;
      put(cons, num(moving ? v.l100 : v.lph, 1));
      put(consUnit, moving ? ' L/100 km' : ' L/h');
      consFill.style.transform = `scaleX(${moving ? at(v.l100, 0, L100_MAX) / 100 : 0})`;
      const avg = trip.average;
      avgTick.hidden = avg === undefined;
      if (avg !== undefined) avgTick.style.left = at(avg, 0, L100_MAX) + '%';
      put(avgText, avg === undefined ? '' : `prosjek ${num(avg, 1)}`);

      const [name, kind] = mode(v);
      put(mixName, name);
      right.dataset.mode = kind;
      const l = v[0x44];
      mixDot.hidden = l === undefined || kind === 'none';
      if (l !== undefined) mixDot.style.left = at(l, ...MIX) + '%';
      put(mixValue, l === undefined || kind === 'none' ? '' : `λ ${num(l, 2)}`);

      const show = (k, text, alert) => {
        put(items[k].dd, text ?? '');
        items[k].box.hidden = text === undefined;
        items[k].box.dataset.level = state.alerts.find(a => a.id === alert)?.level ?? '';
      };
      const u = (x, d, unit) => x === undefined ? undefined : `${num(x, d)} ${unit}`;
      show('km', u(trip.km, 1, 'km'));
      show('time', duration(trip.seconds));
      show('avg', avg === undefined ? '–' : u(avg, 1, 'L/100'));
      show('used', u(trip.liters, 2, 'L'));
      show('lean', trip.moving > 60 ? `${num(trip.lean / trip.moving * 100)} %` : '–');
      show('coolant', u(v[0x05], 0, '°C'), 'coolant');
      show('oil', u(v.x7e01310 ?? v[0x5C], 0, '°C'), 'oil');
      show('atf', u(v.x7e11e1c, 0, '°C'));
      show('volt', u(v[0x42] ?? v.volt, 1, 'V'), v[0x42] < 13 ? 'voltlow' : 'volthigh');
      const level = v[0x2F];
      const range = level !== undefined && avg ? level / 100 * settings.tank / avg * 100 : undefined;
      show('fuel', level === undefined ? undefined : range ? `${num(level)} %, ${num(Math.round(range / 10) * 10)} km` : `${num(level)} %`, 'fuel');
    };
    on('conn', sync);
    on('tick', tick);
    sync();
    this.show = sync;
  },
};
