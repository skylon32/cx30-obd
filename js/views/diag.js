// Dijagnostika: greške, testovi, moduli i istraživanje sirovih podataka.
import { h, num, ask, toast, mark, copy, stamp } from '../ui.js';
import { state, on, session, refreshStatus, clearDtcs, saveModules, probeFactory, dropCustom } from '../live.js';
import { PIDS, withUnit } from '../pids.js';
import { FACTORY, MODULE_NAMES } from '../mazda.js';
import { dtcText } from '../dtc-hr.js';
import { hex } from '../decode.js';
import { modulesText } from '../report.js';
import { compile, customs, addCustom } from '../custom.js';
import { checksPart } from './checks.js';

const moduleName = req => MODULE_NAMES[req] ?? 'Nepoznat modul';
const lookup = code => h('a', { href: `https://www.google.com/search?q=${encodeURIComponent('Mazda CX-30 ' + code)}`, target: '_blank', rel: 'noreferrer' }, 'Potraži na webu');
const online = () => state.conn === 'on' && !state.silent;

function dtcPart(root) {
  const read = h('button', { onclick: () => refreshStatus().catch(() => {}) }, 'Pročitaj ponovno');
  const clear = h('button.danger', { onclick: async () => {
    if (!await ask('Obrisati greške motora i mjenjača? Brišu se i freeze frame te spremnost za tehnički, pa auto treba više vožnji da je vrati. Motor mora biti ugašen, a kontakt uključen.', 'Obriši greške', true)) return;
    try { const r = await clearDtcs(); toast(r.message); } catch (e) { toast(e.message); }
  } }, 'Obriši greške');
  const out = h('div');
  root.append(h('div.toolbar', read, clear), out);
  const draw = () => {
    const st = state.status, d = st?.dtcs;
    read.disabled = !online() || !!state.busy;
    clear.disabled = read.disabled || !(d?.stored.length || d?.pending?.length);
    if (state.busy) { out.replaceChildren(h('p.note', `Čitam: ${state.busy.toLowerCase()}…`)); return; }
    if (!st) { out.replaceChildren(h('p.empty', 'Greške se čitaju čim se spojiš na auto.')); return; }
    if (!d) { out.replaceChildren(h('p.error', st.errors?.['Greške'] ?? 'Čitanje grešaka nije uspjelo')); return; }
    const section = (key, title) => h('section', h('h3', title),
      !d[key] ? h('p', 'Nijedan modul nije odgovorio na ovaj upit.')
        : d[key].length ? h('ul.codes', d[key].map(x => h('li', h('strong', x.code), h('span', dtcText(x.code)), h('small', moduleName(parseInt(x.ecu, 16) - 8), ' · ', lookup(x.code))))) : h('p', 'Nema grešaka.'),
      (d.missing?.[key] ?? []).map(ecu => h('p.note', `${moduleName(parseInt(ecu, 16) - 8)} (${ecu}) nije odgovorio, za njega se ne zna.`)));
    out.replaceChildren(h('p.note', `Očitano ${stamp(st.at)}. Ovdje su greške motora i mjenjača; ostali moduli su pod „Moduli”.`),
      h('div.columns', section('stored', 'Pohranjene'), section('pending', 'Na čekanju'), section('permanent', 'Trajne'),
        st.freeze && h('section', h('h3', `Uvjeti kad je nastala ${st.freeze.code}`), h('dl.rows', st.freeze.values.map(x => h('div', h('dt', PIDS[x.pid].label), h('dd', withUnit(x.pid, x.value))))))));
  };
  on('conn', draw); on('status', draw);
  return draw;
}

function testPart(root) {
  const out = h('div');
  const run = h('button.primary', { onclick: async () => {
    run.disabled = true;
    try {
      const { tests: r, unread } = await session().testResults(p => { run.textContent = `Čitam ${Math.round(p * 100)} %`; });
      const failed = r.filter(t => t.ran && !t.ok).length;
      const gaps = unread.map(m => hex(m)).join(', ');
      out.replaceChildren(gaps ? h('p.error', `Bez odgovora na oznake: ${gaps}. Za njih se ne zna.`) : '', h('p', !r.length ? 'Auto ne nudi rezultate testova.' : failed ? `${failed} od ${r.length} testova izvan granica.` : `${gaps ? 'Pročitanih' : 'Svih'} ${r.length} testova je unutar granica ili još nije izvedeno.`),
        r.length ? h('div.scroll', h('table', h('thead', h('tr', ['Test', 'Oznaka', 'Vrijednost', 'Najmanje', 'Najviše', ''].map(x => h('th', x)))),
          h('tbody', r.map(t => h('tr', h('td', t.name), h('td', `${hex(t.mid)}/${hex(t.tid)}`), h('td', t.ran ? `${t.value.toLocaleString('hr-HR', { maximumFractionDigits: 4 })} ${t.unit}` : 'nije izveden'),
            h('td', t.min.toLocaleString('hr-HR', { maximumFractionDigits: 4 })), h('td', t.max.toLocaleString('hr-HR', { maximumFractionDigits: 4 })), h('td', mark(!t.ran ? 'none' : t.ok ? 'ok' : 'bad'))))))) : '');
    } catch (e) { out.replaceChildren(h('p.error', e.message)); }
    run.textContent = 'Pročitaj testove';
    draw();
  } }, 'Pročitaj testove');
  root.append(h('p.note', 'Auto sam mjeri katalizator, lambda sonde, izostanke paljenja i drugo te rezultat uspoređuje s tvorničkim granicama. Tako se slabljenje dijela vidi prije nego što se upali lampica. Radi samo dok auto stoji.'), h('div.toolbar', run), out);
  on('source', () => out.replaceChildren());
  const draw = () => { if (run.textContent === 'Pročitaj testove') run.disabled = !online() || !!state.busy; };
  on('conn', draw);
  return draw;
}

function modulePart(root) {
  const out = h('div'), info = h('p.note', { role: 'status' });
  let stop = null;
  const run = h('button.primary', { onclick: scan }, 'Pretraži module');
  const probe = h('button', { onclick: () => probeFactory().catch(e => toast(e.message)) }, 'Ponovno ispitaj Mazdine podatke');
  const share = h('button', { onclick: () => copy(modulesText(state.modules, state.factory)), title: 'Bez broja šasije' }, 'Kopiraj module');
  root.append(h('p.note', 'Pronalazi upravljačke jedinice, njihove verzije softvera i greške, uključujući kočnice, karoseriju i zračne jastuke ako ih auto pokazuje kroz OBD. Radi samo dok auto stoji, traje nekoliko minuta. Greške ovih modula dashboard ne briše.'),
    h('div.toolbar', run, share, probe), info, out);
  async function scan() {
    if (stop) { stop.abort(); return; }
    stop = new AbortController();
    const { signal } = stop;
    run.textContent = 'Zaustavi';
    try {
      const s = session();
      const found = await s.scanModules((p, f) => { info.textContent = `Pretražujem ${Math.round(p * 100)} %, pronađeno ${f.length}`; }, signal);
      const list = [], begun = Date.now();
      for (const req of found) {
        if (signal.aborted) break;
        const n = list.length, left = n && Math.ceil((Date.now() - begun) / n * (found.length - n) / 5000) * 5;
        info.textContent = `Čitam modul ${n + 1} od ${found.length}: ${moduleName(req)} (${hex(req, 3)})${left ? `, još oko ${left} s` : ''}`;
        list.push({ req, ...await s.moduleInfo(req) });
      }
      info.textContent = signal.aborted ? 'Zaustavljeno. Prikazan je zadnji potpuni rezultat.' : `Pronađeno modula: ${list.length}`;
      if (!signal.aborted) saveModules(list);
    } catch (e) { info.textContent = e.message; }
    stop = null;
    run.textContent = 'Pretraži module';
    draw();
  }
  const draw = () => {
    run.disabled = !stop && (!online() || !!state.busy);
    share.disabled = !!stop || !state.modules;
    probe.disabled = !!stop || !online() || !!state.busy;
    const m = state.modules;
    const f = state.factory;
    out.replaceChildren(m ? h('div', h('p.note', `Zadnja pretraga ${stamp(m.at)}`), h('div.columns', m.list.map(x => h('section', h('h3', `${moduleName(x.req)}, ${hex(x.req, 3)}`),
      h('dl.rows', Object.entries(x.ids).map(([k, v]) => h('div', h('dt', k), h('dd.code', v)))),
      !x.dtcs ? h('p.note', 'Modul ne daje popis grešaka na ovaj upit.') : x.dtcs.length ? h('ul.codes', x.dtcs.map(d => h('li', h('strong', `${d.code}-${d.sub}`), h('span', dtcText(d.code)), h('small', d.active ? 'aktivna' : d.confirmed ? 'potvrđena, trenutno nije aktivna' : 'na čekanju', ' · ', lookup(d.code))))) : h('p', 'Nema grešaka.'))))) : '',
    f ? h('section', h('h3', 'Mazdini podaci'), h('p', f.ids.length ? `Auto odgovara na ${f.ids.length} od ${Object.values(FACTORY).filter(x => !x.custom).length} poznatih upita: ${f.ids.map(id => FACTORY[id]?.label).filter(Boolean).join('; ')}.` : 'Auto nije odgovorio ni na jedan poznati Mazdin upit.')) : '');
  };
  on('conn', draw); on('status', draw);
  return draw;
}

function rawPart(root) {
  const module = h('select', { ariaLabel: 'Modul' }), from = h('input', { value: 'D900', maxLength: 4, size: 6, id: 'raw-from', autocapitalize: 'characters' }), to = h('input', { value: 'D9FF', maxLength: 4, size: 6, id: 'raw-to', autocapitalize: 'characters' });
  const info = h('p.note', { role: 'status' }), out = h('div');
  let stop = null, before = null, now = null, range = '';
  on('source', () => { before = now = null; range = info.textContent = ''; out.replaceChildren(); });
  const run = h('button.primary', { onclick: start }, 'Pročitaj raspon');
  const save = h('button', { onclick: () => copy(`Modul ${range}\n` + Object.entries(now).map(([d, v]) => `${hex(+d, 4)}: ${v}`).join('\n')) }, 'Kopiraj rezultat');
  root.append(h('p.note', 'Za traženje podataka koji nisu javno opisani: pročitaj raspon, promijeni nešto u autu (npr. zaključavanje ili svjetla) i pročitaj ga ponovno. Promijenjeni redovi se istaknu. Ovo samo čita; ništa se ne upisuje. Radi samo dok auto stoji.'),
    h('div.toolbar', module, h('label', { htmlFor: 'raw-from' }, 'od ', from), h('label', { htmlFor: 'raw-to' }, 'do ', to), run, save), info, out);
  /* vlastiti senzori */
  const field = (label, input) => h('label.field', h('span', label), input);
  const name = h('input.wide', { maxLength: 40 }), unit = h('input', { maxLength: 8, size: 6 }), did = h('input', { maxLength: 4, size: 6, placeholder: '1310' }), formula = h('input.wide', { placeholder: '(A*256+B)/100-40', autocapitalize: 'characters' });
  const result = h('p.note', { role: 'status' }), mine = h('ul.codes');
  const values = () => {
    if (!/^[0-9a-f]{4}$/i.test(did.value.trim())) throw new Error('Oznaka ima četiri heksadecimalna znaka, npr. 1310.');
    return { label: name.value, unit: unit.value, req: parseInt(module.value, 16), did: parseInt(did.value, 16), formula: formula.value };
  };
  const attempt = h('button', { onclick: async () => {
    try {
      const x = values(), { n, f } = compile(x.formula);
      result.textContent = 'Čitam…';
      const raw = (await session().readDids(x.req, [x.did]))[x.did];
      const bytes = raw?.split(' ').map(b => parseInt(b, 16)) ?? [];
      result.textContent = !raw ? 'Modul nije odgovorio na tu oznaku.' : bytes.length < n ? `Odgovor ima ${bytes.length} B, a formula traži ${n}.` : `Bajtovi ${raw} daju ${f(bytes)?.toLocaleString('hr-HR', { maximumFractionDigits: 3 }) ?? 'neispravan rezultat'} ${x.unit}`;
    } catch (e) { result.textContent = e.message; }
  } }, 'Isprobaj');
  const add = h('button.primary', { onclick: () => {
    try { addCustom(values()); } catch (e) { result.textContent = e.message; return; }
    name.value = unit.value = did.value = formula.value = '';
    result.textContent = 'Dodano. Senzor je u Podacima, a možeš ga staviti i na pločicu u Vožnji.';
    listMine();
  } }, 'Dodaj senzor');
  const listMine = () => mine.replaceChildren(...customs().map(c => h('li', h('strong', hex(c.did, 4)), h('span', `${c.label}, ${c.formula} ${c.unit}`),
    h('small', moduleName(c.req), ' ', h('button.quiet', { onclick: () => { dropCustom(c.id); listMine(); } }, 'Ukloni')))));
  const own = h('section.own', h('h3', 'Vlastiti senzor'), h('p.note', 'Kad otkriješ što neka oznaka znači, dodaj je kao senzor za modul odabran gore. U formuli su A, B, C… bajtovi odgovora, a S16(…) i S8(…) čitaju broj s predznakom. Dodir na red u rezultatima upisuje oznaku.'),
    field('Naziv', name), field('Jedinica', unit), field('Oznaka (DID)', did), field('Formula', formula), h('div.toolbar', attempt, add), result, mine);
  listMine();
  root.append(own);

  async function start() {
    if (stop) { stop.abort(); return; }
    const a = parseInt(from.value, 16), b = parseInt(to.value, 16);
    if (!/^[0-9a-f]{1,4}$/i.test(from.value) || !/^[0-9a-f]{1,4}$/i.test(to.value) || b < a) { info.textContent = 'Upiši raspon od manjeg do većeg heksadecimalnog broja, npr. D900 do D9FF.'; return; }
    if (b - a >= 1024) { info.textContent = 'Najviše 1024 oznake odjednom.'; return; }
    const req = parseInt(module.value, 16);
    const key = `${hex(req, 3)} ${hex(a, 4)}-${hex(b, 4)}`;
    stop = new AbortController();
    run.textContent = 'Zaustavi';
    try {
      const r = await session().readDids(req, Array.from({ length: b - a + 1 }, (_, i) => a + i), (p, x) => { info.textContent = `Čitam ${Math.round(p * 100)} %, odgovora ${Object.keys(x).length}`; }, stop.signal);
      before = key === range ? now : null;
      now = r;
      range = key;
      const ids = Object.keys(r);
      const changed = before ? ids.filter(d => before[d] !== undefined && before[d] !== r[d]) : [];
      info.textContent = `${ids.length} odgovora${before ? `, promijenjeno ${changed.length}` : ''}`;
      out.replaceChildren(h('div.scroll', h('table', h('thead', h('tr', h('th', 'Oznaka'), h('th', 'Vrijednost (hex)'), before && h('th', 'Prije'))),
        h('tbody', [...changed, ...ids.filter(d => !changed.includes(d))].map(d => h(changed.includes(d) ? 'tr.changed' : 'tr', { onclick: () => { did.value = hex(+d, 4); did.scrollIntoView({ block: 'center' }); } }, h('td.code', hex(+d, 4)), h('td.code', r[d]), before && h('td.code', changed.includes(d) ? before[d] : '')))))));
    } catch (e) { info.textContent = e.message; }
    stop = null;
    run.textContent = 'Pročitaj raspon';
    draw();
  }
  const draw = () => {
    run.disabled = !stop && (!online() || !!state.busy);
    save.disabled = !now;
    attempt.disabled = !!stop || !online() || !!state.busy;
    const reqs = [...new Set([...(state.modules?.list ?? []).map(x => x.req), ...Object.keys(MODULE_NAMES).map(Number)])].sort((a, b) => a - b);
    if (module.options.length !== reqs.length) {
      const old = module.value || '726';
      module.replaceChildren(...reqs.map(r => h('option', { value: hex(r, 3) }, `${hex(r, 3)} ${moduleName(r)}`)));
      module.value = old;
    }
  };
  on('conn', draw); on('status', draw);
  return draw;
}

export default {
  id: 'diag', title: 'Dijagnostika', icon: 'diag',
  mount(root) {
    const parts = [['Greške', dtcPart], ['Testovi', testPart], ['Provjere', checksPart], ['Moduli', modulePart], ['Istraživanje', rawPart]].map(([title, build], i) => {
      const box = h('div.part', { hidden: i > 0 });
      return { title, box, draw: build(box) };
    });
    const tabs = h('div.segmented', { role: 'group', ariaLabel: 'Dijagnostika' }, parts.map((p, i) => h('button', { ariaPressed: String(i === 0), onclick: () => {
      parts.forEach((q, j) => { q.box.hidden = j !== i; tabs.children[j].ariaPressed = String(j === i); });
      p.draw();
    } }, p.title)));
    root.append(tabs, ...parts.map(p => p.box));
    this.show = () => parts.forEach(p => p.draw());
  },
};
