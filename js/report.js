// Tekstualni izvještaj o autu, npr. za slanje majstoru. Broj šasije se izostavlja.
import { stamp } from './ui.js';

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
