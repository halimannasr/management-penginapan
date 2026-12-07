// Utilitas tampilan bersama.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const rp = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
export const money = (n) => (n < 0 ? '−' : '') + 'Rp' + rp.format(Math.abs(Math.round(n || 0)));
export const num = (n, d = 0) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: d, minimumFractionDigits: d }).format(n || 0);
export const pct = (x) => `${num((x || 0) * 100, 1)}%`;

const DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTHS_LONG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

export function dateShort(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
export function dateLong(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const wd = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd}, ${d} ${MONTHS_LONG[m - 1]} ${y}`;
}
export function dayLabel(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { wd: DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()], d, mon: MONTHS[m - 1], weekend: [0, 6].includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay()) };
}
export const monthName = (iso) => { const [y, m] = iso.split('-').map(Number); return `${MONTHS_LONG[m - 1]} ${y}`; };

export function formData(form) {
  const fd = new FormData(form);
  const out = {};
  for (const [k, v] of fd.entries()) out[k] = typeof v === 'string' ? v.trim() : v;
  form.querySelectorAll('input[type=checkbox][name]').forEach((c) => { out[c.name] = c.checked; });
  return out;
}

export const opt = (value, label, selected) => `<option value="${esc(value)}" ${String(value) === String(selected ?? '') ? 'selected' : ''}>${esc(label)}</option>`;

export function field(label, control, hint = '') {
  return `<label class="field"><span class="field-label">${label}</span>${control}${hint ? `<span class="field-hint">${hint}</span>` : ''}</label>`;
}

export function empty(title, text, action = '') {
  return `<div class="empty"><p class="empty-title">${title}</p><p>${text}</p>${action}</div>`;
}

export function csvDownload(name, rows) {
  const body = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Ikon garis sederhana, hanya dipakai di tempat yang butuh penanda (tombol menu, tutup).
export const icon = {
  menu: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 6l-6 6 6 6" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
