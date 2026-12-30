// Svi statusi auta na jednom mjestu. Bez veze prikazuje zadnje spremljeno očitanje.
import { h, mark, num, stamp } from '../ui.js';
import { state, settings, on, refreshStatus } from '../live.js';
import { withUnit, signal, GROUPS } from '../pids.js';
import { FACTORY, MODULE_NAMES } from '../mazda.js';
import { dtcText } from '../dtc-hr.js';
import { RULES } from '../alerts.js';

const row = (label, value, level, note) => ({ label, value, level, note });

// Granica iz postavki upozorenja -> ok | warn | bad
function judge(id, v) {
  if (v === undefined) return 'none';
  const r = RULES.find(x => x.id === id);
  const limit = settings.limits[id] === undefined ? r.limit : settings.limits[id];
  if (limit === null) return undefined;
  const hit = r.op === '>' ? v > limit : r.op === '<' ? v < limit : Math.abs(v) > limit;
  return hit ? r.level : 'ok';
}

export function collect(st, v, live) {
  const groups = [];
  const all = { ...st?.values, ...st?.factory, ...(live ? v : {}) };
  const m = st?.monitors, d = st?.dtcs;

  const motor = [];
  if (m) motor.push(row('Lampica motora', m.mil ? 'upaljena' : 'ugašena', m.mil ? 'bad' : 'ok'));
  if (d) {
    const names = list => list.map(x => x.code).join(', ');
    motor.push(row('Pohranjene greške', d.stored.length ? names(d.stored) : 'nema', d.stored.length ? 'bad' : 'ok', d.stored.map(x => dtcText(x.code)).join('; ')));
    motor.push(row('Greške na čekanju', d.pending ? names(d.pending) || 'nema' : 'modul nije odgovorio', d.pending ? d.pending.length ? 'warn' : 'ok' : 'none'));
    const missing = d.missing?.permanent?.map(e => e).join(', ');
    motor.push(row('Trajne greške', d.permanent ? names(d.permanent) || 'nema' : 'modul nije odgovorio', d.permanent ? d.permanent.length ? 'warn' : missing ? 'none' : 'ok' : 'none', missing && `Modul ${missing} nije odgovorio`));
  } else if (st) motor.push(row('Greške', 'čitanje nije uspjelo', 'none', st.errors?.['Greške']));
  if (live) {
    motor.push(row('Rad motora', v[0x0C] === undefined ? '–' : v[0x0C] === 0 ? 'ugašen' : v[0x0D] > 0 ? 'vožnja' : 'prazni hod'));
    if (v[0x03] !== undefined) motor.push(row('Regulacija smjese', withUnit(0x03, v[0x03]), v[0x03] === 8 || v[0x03] === 16 ? 'warn' : 'ok'));
    if (v[0x07] !== undefined) motor.push(row('Dugoročni fuel trim', withUnit(0x07, v[0x07]), judge('ltft', v[0x07])));
  }
  if (motor.length) groups.push(['Motor', motor]);

  if (live) {
    const t = [];
    const add = (id, rule, label) => all[id] !== undefined && t.push(row(label ?? signal(id).label, withUnit(id, all[id]), rule && judge(rule, all[id])));
    add(0x05, 'coolant'); add('x7e01310', 'oil'); add(0x5C, 'oil'); add('x7e11e1c'); add('x7e0070d'); add(0x3C, 'cat'); add(0x46);
    if (t.length) groups.push(['Temperature', t]);

    const e = [];
    if (v[0x42] !== undefined) {
      const lo = judge('voltlow', v[0x42]), hi = judge('volthigh', v[0x42]);
      e.push(row('12 V sustav', withUnit(0x42, v[0x42]), hi === 'bad' ? hi : lo));
    }
    for (const id of Object.keys(FACTORY)) if (FACTORY[id].g === 'struja' && all[id] !== undefined) e.push(row(FACTORY[id].label, withUnit(id, all[id])));
    if (v[0x2F] !== undefined) e.push(row('Gorivo', `${num(v[0x2F])} %, oko ${num(v[0x2F] / 100 * settings.tank)} L`, judge('fuel', v[0x2F])));
    if (e.length) groups.push(['Energija i gorivo', e]);
  }

  const known = g => Object.keys(FACTORY).filter(id => FACTORY[id].g === g && all[id] !== undefined).map(id => row(FACTORY[id].label, withUnit(id, all[id])));
  const tyres = known('gume');
  if (tyres.length) groups.push(['Gume', tyres]);

  if (m?.monitors.length) {
    groups.push(['Spremnost za tehnički (readiness)', m.monitors.map(x => {
      const c = st.cycle?.monitors.find(y => y.name === x.name);
      return row(x.name, x.done ? 'završen' : 'nije završen', x.done ? 'ok' : 'warn', c && `Ovaj ciklus: ${c.done ? 'završen' : 'nije završen'}`);
    })]);
  }

  const vehicle = [];
  if (st?.identity?.vin) vehicle.push(row('VIN', st.identity.vin));
  for (const id of [0xA6, 0x31, 0x30, 0x4E, 0x21, 0x51, 0x1C, 0x63]) if (st?.values?.[id] !== undefined) vehicle.push(row(signal(id).label, withUnit(id, st.values[id]), id === 0x21 ? st.values[id] ? 'warn' : 'ok' : undefined));
  if (st?.identity?.fuel) vehicle.push(row('Potrošnja od proizvodnje', `${num(st.identity.fuel.l100, 1)} L/100 km`, undefined, `${num(st.identity.fuel.liters)} L na ${num(st.identity.fuel.km)} km, prema brojaču u autu`));
  vehicle.push(...known('servis'));
  for (const [ecu, x] of Object.entries(st?.identity?.ecus ?? {})) if (x.cal?.length) vehicle.push(row(`Softver, ${MODULE_NAMES[parseInt(ecu, 16) - 8] ?? ecu}`, x.cal.join(', ')));
  if (vehicle.length) groups.push(['Vozilo i servis', vehicle]);

  if (state.modules?.list?.length) {
    groups.push([`Moduli, pretraga ${stamp(state.modules.at)}`, state.modules.list.map(x => {
      const act = x.dtcs?.filter(y => y.active || y.confirmed) ?? [];
      return row(MODULE_NAMES[x.req] ?? 'Modul ' + x.req.toString(16).toUpperCase(), x.dtcs ? act.length ? act.map(y => y.code).join(', ') : 'nema grešaka' : 'greške nisu dostupne', x.dtcs ? act.length ? 'warn' : 'ok' : 'none');
    })]);
  }
  return groups;
}

export default {
  id: 'status', title: 'Stanje', icon: 'status',
  mount(root) {
    const verdict = h('h2'), info = h('p.note'), refresh = h('button', { onclick: () => refreshStatus().catch(() => {}) }, 'Osvježi');
    const grid = h('div.columns');
    root.append(h('div.lead', h('div', verdict, info), refresh), grid);
    let last = 0;
    const draw = () => {
      if (root.hidden) return;
      last = Date.now();
      const live = state.conn === 'on' && !state.silent;
      const st = state.status;
      const groups = collect(st, state.v, live);
      const levels = groups.flatMap(([, r]) => r.map(x => x.level));
      const bad = levels.filter(x => x === 'bad').length, warn = levels.filter(x => x === 'warn').length;
      const parts = [bad && `${bad} ${bad === 1 ? 'problem' : bad < 5 ? 'problema' : 'problema'}`, warn && `${warn} za provjeru`].filter(Boolean);
      verdict.textContent = !groups.length ? 'Još nema očitanja' : parts.length ? parts.join(', ') : 'Sve provjereno je u redu';
      verdict.className = bad ? 'bad' : warn ? 'warn' : '';
      info.textContent = state.busy ? `Čitam: ${state.busy.toLowerCase()}…` : st ? `Statusi očitani ${stamp(st.at)}${live ? ', temperature i napon uživo' : ', bez veze s autom'}` : 'Statusi se čitaju čim se spojiš na auto.';
      refresh.disabled = !live || !!state.busy;
      grid.replaceChildren(...groups.map(([title, rows]) => h('section', h('h3', title), h('dl.rows', rows.map(r =>
        h('div', h('dt', r.label, r.note && h('small', r.note)), h('dd', r.value), r.level ? mark(r.level) : h('span.mark')))))));
    };
    on('status', draw);
    on('conn', draw);
    on('alerts', draw);
    on('tick', () => { if (Date.now() - last > 2000) draw(); });
    this.show = draw;
  },
};
