// Vozački prikaz: okretaji, brzina, potrošnja i način rada motora.
import { h, put, num, duration, ask, toast } from '../ui.js';
import { state, settings, saveSettings, on, connect, disconnect, liveSignals } from '../live.js';
import { GROUPS, signal, withUnit } from '../pids.js';
import { gearText } from './hud.js';
import { LEAN } from '../fuel.js';

const RPM_MAX = 7000, L100_MAX = 20, MIX = [0.8, 2.2];
const at = (v, lo, hi) => Math.min(100, Math.max(0, (v - lo) / (hi - lo) * 100));

// Pločice koje nisu jedan parametar; ostale prikazuju bilo koji podatak uživo
const u = (x, d, unit) => x === undefined ? undefined : `${num(x, d)} ${unit}`;
const SPECIAL = {
  km: { label: 'Udaljenost', text: (v, t) => u(t.km, 1, 'km') },
  time: { label: 'Trajanje', text: (v, t) => duration(t.seconds) },
  avg: { label: 'Prosjek', text: (v, t, avg) => u(avg, 1, 'L/100') },
  used: { label: 'Potrošeno', text: (v, t) => u(t.liters, 2, 'L') },
  lean: { label: 'Siromašan rad', text: (v, t) => t.moving > 60 ? u(t.lean / t.moving * 100, 0, '%') : undefined },
  coolant: { label: 'Rashladna', text: v => u(v[0x05], 0, '°C'), alerts: ['coolant'] },
  oil: { label: 'Ulje motora', text: v => u(v.x7e01310 ?? v[0x5C], 0, '°C'), alerts: ['oil'] },
  atf: { label: 'Ulje mjenjača', text: v => u(v.x7e11e1c, 0, '°C') },
  volt12: { label: 'Napon', text: v => u(v[0x42] ?? v.volt, 1, 'V'), alerts: ['voltlow', 'volthigh'] },
  fuel: { label: 'Gorivo', alerts: ['fuel'], text(v, t, avg) {
    const level = v[0x2F];
    if (level === undefined || !avg) return u(level, 0, '%');
    return `${num(level)} %, ${num(Math.round(level / 100 * settings.tank / avg * 10) * 10)} km`;
  } },
};
const chosen = () => settings.tiles ?? Object.keys(SPECIAL);
const tileLabel = id => SPECIAL[id]?.label ?? signal(id)?.label ?? 'Nepoznato';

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
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const err = h('p.error', { role: 'alert' });
  const progress = h('p.progress', { role: 'status' });
  const cancel = h('button', { onclick: () => disconnect() }, 'Odustani');
  const options = h('div.options',
    option('serial', 'Bluetooth 3.0 adapter', 'Vgate iCar i slični. Android, Windows, Mac.', can.serial, ios ? 'Ne radi s iPhoneom ni u jednom pregledniku. Za iPhone treba Bluetooth LE adapter.' : 'Ovaj preglednik ga ne podržava. Na Androidu koristi Chrome.'),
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

    const tiles = h('div.strip.tiles');
    const buildTiles = () => tiles.replaceChildren(...chosen().map((id, i) => {
      const dd = h('span.dd');
      return h('button', { onclick: () => pickTile(i) }, h('span.dt', tileLabel(id)), dd);
    }));
    buildTiles();
    async function pickTile(i) {
      if (state.v[0x0D] > 0) { toast('Pločice se mijenjaju dok auto stoji'); return; }
      const signals = liveSignals();
      const group = (title, list) => list.length ? h('optgroup', { label: title }, list.map(([v, t]) => h('option', { value: v }, t))) : null;
      const sel = h('select', { ariaLabel: 'Podatak na pločici' }, group('Sažetak', Object.entries(SPECIAL).map(([k, x]) => [k, x.label])),
        Object.entries(GROUPS).map(([g, title]) => group(title, signals.filter(id => signal(id).g === g).map(id => [String(id), signal(id).label]))).filter(Boolean));
      sel.value = chosen()[i];
      if (!await ask('Što će ova pločica prikazivati?', 'Postavi', false, sel) || !sel.value) return;
      settings.tiles = chosen().map((id, j) => j === i ? sel.value : id);
      saveSettings();
      buildTiles();
      tick();
    }
    const cluster = h('div.cluster', tach, left, h('section.centre', speed, h('span.unit', 'km/h'), gear), right, tiles);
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
      const g = gearText(v);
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

      chosen().forEach((id, i) => {
        const box = tiles.children[i], x = SPECIAL[id];
        put(box.lastChild, (x ? x.text(v, trip, avg) : v[id] === undefined ? undefined : withUnit(id, v[id])) ?? '–');
        box.dataset.level = state.alerts.find(al => x ? x.alerts?.includes(al.id) : String(al.sig) === id)?.level ?? '';
      });
    };
    on('conn', sync);
    on('tick', tick);
    sync();
    this.show = sync;
  },
};
