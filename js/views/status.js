// Svi statusi auta na jednom mjestu. Bez veze prikazuje zadnje spremljeno očitanje.
import { h, mark, num, stamp, copy } from '../ui.js';
import { reportText } from '../report.js';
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
  const all = { ...st?.values, ...st?.factory, ...(live ? v : {}) };   // samo za ono što se sporo mijenja (gume, servis)
  const m = st?.monitors, d = st?.dtcs;

  const motor = [];
  if (st) motor.push(m ? row('Lampica motora', m.mil ? 'upaljena' : 'ugašena', m.mil ? 'bad' : 'ok') : row('Lampica motora', 'nije pročitano', 'none'));
  if (d) {
    const names = list => list.map(x => x.code).join(', ');
    for (const [key, label, level] of [['stored', 'Pohranjene greške', 'bad'], ['pending', 'Greške na čekanju', 'warn'], ['permanent', 'Trajne greške', 'warn']]) {
      const list = d[key], missing = d.missing?.[key]?.map(ecu => `${MODULE_NAMES[parseInt(ecu, 16) - 8] ?? 'Modul'} (${ecu}) nije odgovorio`).join(', ');
      const note = [list?.map(x => dtcText(x.code)).join('; '), missing].filter(Boolean).join('. ');
      motor.push(!list ? row(label, 'modul nije odgovorio', 'none')
        : list.length ? row(label, names(list), level, note)
          : row(label, missing ? 'nije pročitano do kraja' : 'nema', missing ? 'none' : 'ok', note));
    }
  } else if (st) motor.push(row('Greške', 'čitanje nije uspjelo', 'none', st.errors?.['Greške']));
  if (live) {
    motor.push(row('Rad motora', v[0x0C] === undefined ? '–' : v[0x0C] === 0 ? 'ugašen' : v[0x0D] > 0 ? 'vožnja' : 'prazni hod'));
    if (v[0x03] !== undefined) motor.push(row('Regulacija smjese', withUnit(0x03, v[0x03]), v[0x03] === 8 || v[0x03] === 16 ? 'warn' : 'ok'));
    if (v[0x07] !== undefined) motor.push(row('Dugoročni fuel trim', withUnit(0x07, v[0x07]), judge('ltft', v[0x07])));
  }
  if (motor.length) groups.push(['Motor', motor]);

  if (live) {
    const t = [];
    const add = (id, rule, label) => v[id] !== undefined && t.push(row(label ?? signal(id).label, withUnit(id, v[id]), rule && judge(rule, v[id])));
    add(0x05, 'coolant'); add('x7e01310', 'oil'); add(0x5C, 'oil'); add('x7e11e1c'); add('x7e0070d'); add(0x3C, 'cat'); add(0x46);
    if (t.length) groups.push(['Temperature', t]);

    const e = [];
    if (v[0x42] !== undefined) {
      const lo = judge('voltlow', v[0x42]), hi = judge('volthigh', v[0x42]);
      e.push(row('12 V sustav', withUnit(0x42, v[0x42]), hi === 'bad' ? hi : lo));
    }
    for (const id of Object.keys(FACTORY)) if (FACTORY[id].g === 'struja' && v[id] !== undefined) e.push(row(FACTORY[id].label, withUnit(id, v[id])));
    if (v[0x2F] !== undefined) e.push(row('Gorivo', `${num(v[0x2F])} %, oko ${num(v[0x2F] / 100 * settings.tank)} L`, judge('fuel', v[0x2F])));
    if (e.length) groups.push(['Energija i gorivo', e]);
  }

  const known = (g, from = all) => Object.keys(FACTORY).filter(id => FACTORY[id].g === g && from[id] !== undefined).map(id => row(FACTORY[id].label, withUnit(id, from[id])));
  for (const g of ['gume', 'klima', 'vlastiti']) {
    const rows = g === 'gume' ? known(g) : live ? known(g, v) : [];
    if (rows.length) groups.push([GROUPS[g], rows]);
  }

  if (m?.monitors.length) {
    const open = m.monitors.filter(x => !x.done).length;
    groups.push(['Spremnost za tehnički (readiness)', [row('Ukupno', open ? `nije završeno: ${open}` : 'svi završeni', open ? 'warn' : 'ok'), ...m.monitors.map(x => {
      const c = st.cycle?.monitors.find(y => y.name === x.name);
      return row(x.name, x.done ? 'završen' : 'nije završen', x.done ? 'ok' : undefined, c && `Ovaj ciklus: ${c.done ? 'završen' : 'nije završen'}`);
    })]]);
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
      const waiting = x.dtcs?.filter(y => y.pending && !act.includes(y)) ?? [];
      return row(`${MODULE_NAMES[x.req] ?? 'Nepoznat modul'}, ${x.req.toString(16).toUpperCase()}`, x.dtcs ? act.length ? act.map(y => y.code).join(', ') : waiting.length ? 'na čekanju: ' + waiting.map(y => y.code).join(', ') : 'nema grešaka' : 'greške nisu dostupne', x.dtcs ? act.length || waiting.length ? 'warn' : 'ok' : 'none');
    })]);
  }
  return groups;
}

export default {
  id: 'status', title: 'Stanje', icon: 'status',
  mount(root) {
    const verdict = h('h2'), info = h('p.note'), refresh = h('button', { onclick: () => refreshStatus().catch(() => {}) }, 'Osvježi');
    const share = h('button', { onclick: async () => {
      const live = state.conn === 'on' && !state.silent && Date.now() - state.tickAt < 3000;
      const text = reportText(collect(state.status, state.v, live), state.status);
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      copy(text);
    }, title: 'Bez broja šasije' }, 'Izvještaj');
    const grid = h('div.columns');
    root.append(h('div.lead', h('div', verdict, info), h('div.toolbar', share, refresh)), grid);
    let last = 0;
    const draw = () => {
      if (root.hidden) return;
      last = Date.now();
      const live = state.conn === 'on' && !state.silent;
      const st = state.status;
      const groups = collect(st, state.v, live);
      const levels = groups.flatMap(([, r]) => r.map(x => x.level));
      const bad = levels.filter(x => x === 'bad').length, warn = levels.filter(x => x === 'warn').length;
      // bez lampice i grešaka motora ne može se reći da je sve u redu
      const partial = !st?.monitors || !st.dtcs?.pending || !!st.dtcs.missing?.stored || !!st.dtcs.missing?.pending;
      const parts = [bad && `${bad} ${bad === 1 ? 'problem' : bad < 5 ? 'problema' : 'problema'}`, warn && `${warn} za provjeru`, partial && (st ? 'nije sve pročitano' : 'greške još nisu pročitane')].filter(Boolean);
      verdict.textContent = !groups.length ? 'Još nema očitanja' : parts.length ? parts.join(', ').replace(/^./, c => c.toUpperCase()) : 'Sve provjereno je u redu';
      verdict.className = bad ? 'bad' : warn || (partial && st) ? 'warn' : '';
      info.textContent = state.busy ? `Čitam: ${state.busy.toLowerCase()}…` : st ? `${st.demo ? 'Demo, izmišljeni podaci. ' : ''}Statusi očitani ${stamp(st.at)}${live ? ', temperature i napon uživo' : ', bez veze s autom'}` : 'Statusi se čitaju čim se spojiš na auto.';
      refresh.disabled = !live || !!state.busy;
      share.disabled = !groups.length || !!state.busy;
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
