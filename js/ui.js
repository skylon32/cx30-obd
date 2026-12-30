// Sitni pomoćnici za sučelje.
export function h(spec, props = {}, ...kids) {
  if (typeof props !== 'object' || props === null || props instanceof Node || Array.isArray(props)) { kids.unshift(props); props = {}; }
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter(x => x !== null && x !== undefined && x !== false));
  return el;
}

// Mijenja tekst samo kad je drukčiji, da se stranica ne crta bez potrebe
export const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };

const ICONS = {
  drive: '<path d="M4 17a8.5 8.5 0 1 1 16 0"/><path d="M12 15l4.5-5.5"/><circle cx="12" cy="15.5" r="1.4"/>',
  status: '<path d="M4 6l1.6 1.6L8.5 4.7M4 12l1.6 1.6 2.9-2.9M4 18l1.6 1.6 2.9-2.9M12 6.5h8M12 12.5h8M12 18.5h8"/>',
  data: '<path d="M3 17l5-6 4 3 4-7 5 5"/><path d="M3 21h18"/>',
  trips: '<path d="M6 20c0-7 12-6 12-12"/><circle cx="6" cy="20" r="1.6"/><circle cx="18" cy="6" r="2.4"/>',
  diag: '<path d="M7 9h8l2 2h2v5h-2l-2 2H9l-2-2H5v-5h2z"/><path d="M11 9V6M8.5 6h5"/>',
  full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"/>',
};
export function icon(name) {
  const s = h('span.icon', { ariaHidden: 'true' });
  s.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return s;
}

const MARKS = { ok: ['✓', 'U redu'], warn: ['!', 'Provjeri'], bad: ['✕', 'Problem'], none: ['–', 'Nema podatka'] };
export const mark = level => h('span.mark.' + level, { title: MARKS[level][1], role: 'img', ariaLabel: MARKS[level][1] }, MARKS[level][0]);

export function ask(text, action, danger, extra) {
  return new Promise(resolve => {
    const d = h('dialog.ask', h('p', text), extra, h('div.actions',
      h('button', { onclick: () => d.close('') }, 'Odustani'),
      h('button.' + (danger ? 'danger' : 'primary'), { onclick: () => d.close('ok') }, action)));
    d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'ok'); });
    document.body.append(d);
    d.showModal();
  });
}

let toastTimer;
export function toast(text) {
  document.querySelector('.toast')?.remove();
  const t = h('div.toast', { role: 'status' }, text);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 4000);
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Kopirano'); } catch { toast('Kopiranje nije uspjelo'); }
}

export const num = (v, d = 0) => v === undefined || v === null || Number.isNaN(v) ? '–'
  : v.toLocaleString('hr-HR', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: Math.abs(v) >= 10000 });
export const duration = s => {
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
};
export const stamp = t => new Date(t).toLocaleString('hr-HR', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
