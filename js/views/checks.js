// Dijagnostika > Provjere: akumulator s punjenjem i brzina prema GPS-u.
import { h, num, mark } from '../ui.js';
import { state, on, session, holdFactory } from '../live.js';
import { batteryReport, SpeedCheck } from '../checks.js';

const online = () => state.conn === 'on';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function checksPart(root) {
  /* ---------- akumulator ---------- */
  const step = h('p.note', { role: 'status' }), out = h('div');
  let stop = false, running = false;
  const run = h('button.primary', { onclick: () => { if (running) stop = true; else battery(); } }, 'Pokreni provjeru');
  const show = data => out.replaceChildren(h('dl.rows', batteryReport(data).map(r => h('div', h('dt', r.label, r.note && h('small', r.note)), h('dd', r.value === undefined ? '–' : `${num(r.value, 1)} V`), mark(r.level)))));

  async function battery() {
    const s = session();
    const data = { rest: [], crank: [], run: [] };
    const rpm = () => state.v[0x0C];
    const read = async list => {
      const v = parseFloat(await s.voltage());
      if (v > 5 && v < 20) list.push(v);
      await sleep(20);
    };
    const wait = async (text, done, list, limit = 120000) => {
      step.textContent = text;
      const end = Date.now() + limit;
      while (!done()) {
        if (stop) throw new Error('Provjera je zaustavljena.');
        if (Date.now() > end) throw new Error('Isteklo je vrijeme čekanja. Pokreni provjeru ponovno.');
        await read(list ?? []);
      }
    };
    const collect = async (text, list, ms) => { const end = Date.now() + ms; await wait(text, () => Date.now() > end, list); };
    running = true; stop = false; run.textContent = 'Zaustavi'; out.replaceChildren();
    try {
      if (state.v[0x0D] > 0) throw new Error('Provjera se pokreće dok auto stoji.');
      await wait('Ugasi motor i ostavi uključen kontakt. Ugasi svjetla i klimu.', () => rpm() === 0);
      await collect('Mjerim napon u mirovanju…', data.rest, 6000);
      if (rpm() > 0) throw new Error('Motor je pokrenut prerano. Pokreni provjeru ponovno.');
      holdFactory(true);
      await wait('Pokreni motor.', () => rpm() > 400, data.crank);
      holdFactory(false);
      await collect('Motor radi, čekam da se napon smiri…', [], 8000);
      await collect('Mjerim napon punjenja…', data.run, 8000);
      if (!(rpm() > 0)) throw new Error('Motor se ugasio tijekom mjerenja punjenja. Pokreni provjeru ponovno.');
      show(data);
      step.textContent = (state.demo ? 'Demo, izmišljeni podaci. ' : '') + 'Gotovo. Granice su okvirne; konačnu ocjenu daje ispitivač pod opterećenjem.';
    } catch (e) { step.textContent = e.message; }
    holdFactory(false);
    running = false; run.textContent = 'Pokreni provjeru';
    draw();
  }

  /* ---------- brzina ---------- */
  const gpsInfo = h('p.note', { role: 'status' });
  let watch = null, check = null;
  const gps = h('button.primary', { onclick: () => { if (watch === null) startGps(); else stopGps(); } }, 'Pokreni usporedbu');
  function startGps() {
    check = new SpeedCheck();
    gps.textContent = 'Zaustavi';
    gpsInfo.textContent = 'Čekam GPS. Vozi ravnomjerno iznad 30 km/h, usporedba se skuplja sama.';
    watch = navigator.geolocation.watchPosition(p => {
      const car = state.v[0x0D], { speed, accuracy } = p.coords;
      if (car === undefined || state.silent || !online() || Date.now() - state.tickAt > 1500) return;
      if (speed === null) { gpsInfo.textContent = 'GPS još ne daje brzinu.'; return; }
      check.add(Date.now(), car, speed * 3.6, accuracy);
      const r = check.result;
      gpsInfo.textContent = r ? `Auto javlja ${num(r.car, 1)} km/h, GPS ${num(r.gps, 1)} km/h: ${r.percent >= 0 ? '+' : '−'}${num(Math.abs(r.percent), 1)} % (${check.count} mjerenja).`
        : `Skupljeno ${check.count} od 20 mjerenja u mirnoj vožnji.`;
    }, e => {
      if (e.code !== 1) { if (!check.result) gpsInfo.textContent = 'Nema GPS signala, čekam dalje.'; return; }
      stopGps();
      gpsInfo.textContent = 'Pristup lokaciji nije dopušten. Uključi ga za ovu stranicu u postavkama preglednika.';
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 60000 });
    draw();
  }
  function stopGps() {
    navigator.geolocation.clearWatch(watch);
    watch = null;
    gps.textContent = 'Pokreni usporedbu';
    if (!check.result) gpsInfo.textContent = `Zaustavljeno, premalo mjerenja (${check.count} od 20).`;
    draw();
  }

  root.append(h('div.columns',
    h('section', h('h3', 'Akumulator i punjenje'), h('p.note', 'Mjeri napon na OBD priključku u mirovanju, pri pokretanju i dok motor radi. Traje oko minute.'), h('div.toolbar', run), step, out),
    h('section', h('h3', 'Brzina prema GPS-u'), h('p.note', 'Uspoređuje brzinu koju javlja auto sa stvarnom. Kazaljka na ploči obično pokazuje nešto više od obje. Lokacija ostaje na uređaju. Pokreni prije vožnje.'), h('div.toolbar', gps), gpsInfo)));
  const draw = () => {
    run.disabled = !running && (!online() || !!state.busy);
    gps.disabled = watch === null && (state.demo || !online() || !navigator.geolocation);
  };
  on('conn', draw);
  on('source', () => { stop = true; if (watch !== null) stopGps(); out.replaceChildren(); step.textContent = gpsInfo.textContent = ''; });
  return draw;
}
