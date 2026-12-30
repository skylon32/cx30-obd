// Postavke dashboarda i log veze.
import { h, num, copy, toast, ask } from '../ui.js';
import { state, settings, saveSettings, on, fuelSource, newTrip } from '../live.js';
import { RULES, armSound, beep } from '../alerts.js';

const parse = s => parseFloat(String(s).replace(',', '.'));
const text = v => String(v).replace('.', ',');

export default {
  id: 'settings', title: 'Postavke', icon: 'gear',
  mount(root, { applyTheme }) {
    const field = (label, input, note) => h('label.field', h('span', label, note && h('small', note)), input);
    const input = (value, onchange) => h('input', { inputMode: 'decimal', value, onchange });

    const alertRows = RULES.map(r => {
      const limit = settings.limits[r.id] === undefined ? r.limit : settings.limits[r.id];
      const box = h('input', { type: 'checkbox', checked: limit !== null, ariaLabel: `Uključi: ${r.label}` });
      const val = input(text(limit ?? r.limit));
      const save = () => {
        const v = parse(val.value);
        if (Number.isNaN(v)) { val.value = text(settings.limits[r.id] ?? r.limit); toast('Upiši broj'); return; }
        settings.limits[r.id] = box.checked ? v : null;
        val.disabled = !box.checked;
        saveSettings();
      };
      box.onchange = val.onchange = save;
      val.disabled = limit === null;
      val.ariaLabel = `Granica: ${r.label}`;
      return h('div.rule', box, h('span', r.label), h('span', { '>': 'iznad', '<': 'ispod', '±': 'izvan ±' }[r.op]), val, h('span', r.unit));
    });
    const sound = h('input', { type: 'checkbox', checked: settings.sound, onchange: () => { settings.sound = sound.checked; saveSettings(); if (sound.checked) { armSound(); setTimeout(() => beep('warn'), 100); } } });

    const source = h('p.note'), factor = input(text(settings.factor), () => {
      const v = parse(factor.value);
      if (!(v > 0.5 && v < 2)) { toast('Korekcija mora biti između 0,5 i 2'); factor.value = text(settings.factor); return; }
      settings.factor = v; saveSettings();
    });
    const tank = input(text(settings.tank), () => {
      const v = parse(tank.value);
      if (!(v > 20 && v < 100)) { toast('Upiši zapreminu u litrama'); tank.value = text(settings.tank); return; }
      settings.tank = v; saveSettings();
    });
    const shown = input(''), real = input('');
    const calibrate = h('button', { onclick: () => {
      const a = parse(shown.value), b = parse(real.value), f = settings.factor * b / a;
      if (!(a > 0 && b > 0) || !(f > 0.5 && f < 2)) { toast('Provjeri upisane litre'); return; }
      settings.factor = Math.round(f * 1000) / 1000;
      factor.value = text(settings.factor);
      shown.value = real.value = '';
      saveSettings();
      toast(`Nova korekcija: ${text(settings.factor)}`);
    } }, 'Izračunaj korekciju');

    const theme = h('select', { onchange: () => { settings.theme = theme.value; saveSettings(); applyTheme(); } }, [['auto', 'Kao uređaj'], ['dark', 'Tamna'], ['light', 'Svijetla'], ['night', 'Noćna crvena']].map(([v, t]) => h('option', { value: v }, t)));
    theme.value = settings.theme;

    const pre = h('pre'), conn = h('p.note');
    root.append(h('div.columns',
      h('section', h('h3', 'Upozorenja'), alertRows, field('Zvučni signal', sound)),
      h('section', h('h3', 'Potrošnja'), source, field('Korekcija', factor, '1 = bez korekcije'), field('Spremnik (L)', tank, 'Za procjenu dometa'),
        h('p.note', 'Kalibracija: natoči do vrha, vozi, ponovno natoči do vrha i upiši litre.'), field('Dashboard pokazao (L)', shown), field('Natočeno na pumpi (L)', real), calibrate),
      h('section', h('h3', 'Prikaz i vožnja'), field('Tema', theme), h('p.note', 'Vožnja se snima sama. Prekid do 5 minuta nastavlja istu vožnju.'),
        h('button', { onclick: async () => { if (await ask('Završiti trenutnu vožnju i početi novu od nule?', 'Započni novu')) { await newTrip(); toast('Nova vožnja počinje'); } } }, 'Započni novu vožnju'))),
    h('section', h('h3', 'Log veze'), conn, h('div.toolbar', h('button', { onclick: draw }, 'Osvježi log'), h('button', { onclick: () => copy(state.log.join('\n')) }, 'Kopiraj log')), pre));
    function draw() {
      if (root.hidden) return;
      const { info } = state;
      source.textContent = !info ? 'Način izračuna ovisi o autu i vidi se nakon spajanja.' : { ecu: 'Izvor: protok goriva koji javlja sam auto.', maf: 'Izvor: procjena iz protoka zraka i zadane lambde.' }[fuelSource(info.pids)] ?? 'Auto ne daje podatke za izračun potrošnje.';
      conn.textContent = info ? `${state.name}, ${info.version}, protokol ${info.protocol}, ${info.batch} PID-ova po upitu, ${num(state.rate, 1)} krugova u sekundi. VIN se ne upisuje u log.` : 'Još nema veze.';
      pre.textContent = state.log.slice(-400).join('\n') || 'Log je prazan.';
      pre.scrollTop = pre.scrollHeight;
    }
    on('conn', draw);
    this.show = draw;
  },
};
