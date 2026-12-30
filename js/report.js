// Tekstualni izvještaj o autu, npr. za slanje majstoru. Broj šasije se izostavlja.
import { stamp } from './ui.js';
import { FACTORY, MODULE_NAMES } from './mazda.js';

const SIGN = { ok: '', warn: ' [provjeri]', bad: ' [problem]', none: ' [nepoznato]' };

export function reportText(groups, st, now = Date.now()) {
  const lines = ['Mazda CX-30 2021 e-Skyactiv X, izvještaj iz OBD dashboarda', `Izrađeno ${stamp(now)}${st ? `, statusi očitani ${stamp(st.at)}` : ''}`];
  if (st?.demo) lines.push('DEMO, izmišljeni podaci');
  for (const [title, rows] of groups) {
    lines.push('', title);
    for (const r of rows) if (r.label !== 'VIN') lines.push(`- ${r.label}: ${r.value}${SIGN[r.level] ?? ''}${r.note ? ` (${r.note})` : ''}`);
  }
  return lines.join('\n');
}

// Popis modula i odgovori na Mazdine upite, za daljnju analizu
export function modulesText(m, factory) {
  const code = n => n.toString(16).toUpperCase().padStart(3, '0');
  const lines = [`Moduli, pretraga ${stamp(m.at)}${m.demo ? ', DEMO, izmišljeni podaci' : ''}`];
  for (const x of m.list) {
    lines.push('', `${code(x.req)} ${MODULE_NAMES[x.req] ?? 'Nepoznat modul'}`);
    for (const [k, v] of Object.entries(x.ids)) lines.push(`- ${k}: ${v}`);
    lines.push(!x.dtcs ? '- Greške: modul ne daje popis' : x.dtcs.length
      ? `- Greške: ${x.dtcs.map(d => `${d.code}-${d.sub} (${d.active ? 'aktivna' : d.confirmed ? 'potvrđena' : 'na čekanju'})`).join(', ')}` : '- Greške: nema');
  }
  if (factory) {
    const name = id => `${code(FACTORY[id].req)}/${FACTORY[id].did.toString(16).toUpperCase().padStart(4, '0')} ${FACTORY[id].label}`;
    const all = Object.keys(FACTORY).filter(id => !FACTORY[id].custom);
    lines.push('', 'Mazdini podaci koji odgovaraju', ...all.filter(id => factory.ids.includes(id)).map(name),
      '', 'Mazdini podaci bez odgovora', ...all.filter(id => !factory.ids.includes(id)).map(name));
  }
  return lines.join('\n');
}

// Jedna datoteka za analizu vožnje. CSV je zadnji, da ga se može lako izdvojiti.
export function tripFile({ trip, status, modules, log, csv }) {
  const part = (title, text) => `===== ${title} =====\n${text || 'nema podataka'}\n`;
  return [part('VOŽNJA', `${stamp(trip.start)} do ${stamp(trip.end)}${trip.demo ? ', DEMO, izmišljeni podaci' : ''}\n${JSON.stringify(trip)}`),
    part('STATUSI', status), part('MODULI', modules), part('LOG', log.join('\n')), part('ZAPISI (CSV)', csv.replace('\ufeff', ''))].join('\n');
}
