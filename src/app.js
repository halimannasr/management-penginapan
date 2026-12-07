import { Store, LocalAdapter } from './core/store.js';
import { ensureAccounts } from './domain/accounting.js';
import { esc, icon, dateLong } from './ui/kit.js';
import * as frontdesk from './views/frontdesk.js';
import * as reservations from './views/reservations.js';
import * as ops from './views/ops.js';
import * as hr from './views/hr.js';
import * as finance from './views/finance.js';
import * as settings from './views/settings.js';
import * as booking from './views/booking.js';
import * as kiosk from './views/kiosk.js';
import * as integrations from './views/integrations.js';
import { startWebhooks } from './domain/integrations.js';

export const store = new Store(new LocalAdapter('wisma:v1'));
if (!store.all('accounts').length) { ensureAccounts(store); store.adapter.save(store.state); }

// Peran menentukan menu yang terlihat. Pada versi tanpa server, peran dipilih tanpa login.
export const ROLES = {
  admin: { label: 'Admin', home: 'hari-ini' },
  manajer: { label: 'Manajer', home: 'laporan' },
  resepsionis: { label: 'Resepsionis', home: 'hari-ini' },
  housekeeping: { label: 'Housekeeping', home: 'housekeeping' },
  teknisi: { label: 'Teknisi', home: 'maintenance' },
  gudang: { label: 'Gudang', home: 'inventaris' },
  hrd: { label: 'HRD', home: 'absensi' },
  akuntan: { label: 'Akuntan', home: 'jurnal' },
};

const NAV = [
  { group: 'Front office', items: [
    { id: 'hari-ini', label: 'Hari ini', view: frontdesk.today, roles: ['admin', 'manajer', 'resepsionis'] },
    { id: 'rak-kamar', label: 'Rak kamar', view: frontdesk.rack, roles: ['admin', 'manajer', 'resepsionis'] },
    { id: 'reservasi', label: 'Reservasi', view: reservations.list, roles: ['admin', 'manajer', 'resepsionis'] },
    { id: 'tamu', label: 'Tamu', view: reservations.guests, roles: ['admin', 'manajer', 'resepsionis'] },
  ] },
  { group: 'Operasional', items: [
    { id: 'housekeeping', label: 'Housekeeping', view: ops.housekeeping, roles: ['admin', 'manajer', 'resepsionis', 'housekeeping'] },
    { id: 'inspeksi', label: 'Inspeksi kamar', view: ops.inspections, roles: ['admin', 'manajer', 'housekeeping'] },
    { id: 'maintenance', label: 'Maintenance', view: ops.maintenance, roles: ['admin', 'manajer', 'resepsionis', 'housekeeping', 'teknisi'] },
    { id: 'inventaris', label: 'Inventaris', view: ops.inventory, roles: ['admin', 'manajer', 'gudang', 'housekeeping'] },
    { id: 'barang-temuan', label: 'Barang temuan', view: ops.lostFound, roles: ['admin', 'manajer', 'resepsionis', 'housekeeping'] },
  ] },
  { group: 'SDM', items: [
    { id: 'absensi', label: 'Absensi', view: hr.attendance, roles: ['admin', 'manajer', 'hrd'] },
    { id: 'pegawai', label: 'Pegawai', view: hr.employees, roles: ['admin', 'hrd'] },
  ] },
  { group: 'Keuangan', items: [
    { id: 'jurnal', label: 'Jurnal umum', view: finance.journals, roles: ['admin', 'akuntan'] },
    { id: 'buku-besar', label: 'Buku besar', view: finance.ledgerView, roles: ['admin', 'akuntan', 'manajer'] },
    { id: 'laporan-keuangan', label: 'Laporan keuangan', view: finance.statements, roles: ['admin', 'akuntan', 'manajer'] },
    { id: 'akun', label: 'Bagan akun', view: finance.accounts, roles: ['admin', 'akuntan'] },
  ] },
  { group: 'Laporan', items: [
    { id: 'laporan', label: 'Kinerja hotel', view: finance.operations, roles: ['admin', 'manajer', 'akuntan'] },
  ] },
  { group: 'Sistem', items: [
    { id: 'pengaturan', label: 'Pengaturan', view: settings.view, roles: ['admin'] },
    { id: 'integrasi', label: 'Integrasi & API', view: integrations.view, roles: ['admin'] },
  ] },
];

const ALL_ITEMS = NAV.flatMap((g) => g.items);

const ui = {
  role: localStorage.getItem('wisma:role') || 'admin',
  navOpen: false,
  view: null,
};

const $ = (s, r = document) => r.querySelector(s);

// ---------- konteks untuk view ----------
export const ctx = {
  store,
  get role() { return ui.role; },
  go(path) { location.hash = '#/' + path; },
  rerender() { render(); },
  toast,
  modal: openModal,
  closeModal,
  confirm: (msg) => window.confirm(msg),
  run(fn, okMsg) {
    try { const r = store.tx(() => fn(store)); if (okMsg) toast(okMsg, 'ok'); render(); return r; } catch (e) { toast(e.message, 'error'); return null; }
  },
};

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { parts, params: Object.fromEntries(new URLSearchParams(query)) };
}

function allowed(item) { return item.roles.includes(ui.role) || ui.role === 'admin'; }

// ---------- render ----------
function render() {
  const { parts, params } = parseRoute();
  const app = $('#app');
  // Halaman publik tanpa kerangka staf.
  if (parts[0] === 'booking') return mountPublic(app, booking.page, params);
  if (parts[0] === 'presensi') return mountPublic(app, parts[1] === 'kode' ? kiosk.codeScreen : kiosk.page, params);

  const first = !store.all('rooms').length && !store.settings.isSample;
  const id = parts[0] || (first ? 'mulai' : ROLES[ui.role].home);
  let item = ALL_ITEMS.find((x) => x.id === id);
  if (id === 'mulai') item = { id: 'mulai', label: 'Mulai', view: settings.welcome, roles: Object.keys(ROLES) };
  if (!item || (!allowed(item) && id !== 'mulai')) {
    const home = ALL_ITEMS.find((x) => x.id === ROLES[ui.role].home);
    item = home;
  }
  const v = item.view(ctx, params, parts.slice(1));
  ui.view = v;
  const s = store.settings;
  app.innerHTML = `
  <div class="shell ${ui.navOpen ? 'nav-open' : ''}">
    <aside class="sidebar" id="sidebar" aria-label="Navigasi utama">
      <div class="brand">
        <span class="mark" aria-hidden="true">W</span>
        <div><b>${esc(s.hotel.name || 'Wisma')}</b><small>Sistem manajemen hotel</small></div>
        <button class="icon-btn only-mobile" data-shell="close-nav" aria-label="Tutup menu">${icon.close}</button>
      </div>
      <nav>${NAV.map((g) => {
        const items = g.items.filter(allowed);
        if (!items.length) return '';
        return `<div class="nav-group"><p class="nav-label">${g.group}</p>${items.map((it) =>
          `<a href="#/${it.id}" class="nav-item ${it.id === item.id ? 'current' : ''}" ${it.id === item.id ? 'aria-current="page"' : ''}>${it.label}</a>`).join('')}</div>`;
      }).join('')}
        <div class="nav-group"><p class="nav-label">Akses cepat</p>
          <a class="nav-item" href="#/booking" target="_blank" rel="noopener">Halaman booking tamu ↗</a>
          <a class="nav-item" href="#/presensi" target="_blank" rel="noopener">Presensi pegawai ↗</a>
        </div>
      </nav>
      <label class="role-picker"><span>Masuk sebagai</span>
        <select data-shell="role">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${k === ui.role ? 'selected' : ''}>${r.label}</option>`).join('')}</select>
      </label>
    </aside>
    <div class="scrim only-mobile" data-shell="close-nav"></div>
    <div class="main">
      <header class="topbar">
        <button class="icon-btn only-mobile" data-shell="open-nav" aria-label="Buka menu" aria-controls="sidebar" aria-expanded="${ui.navOpen}">${icon.menu}</button>
        <h1>${esc(v.title || item.label)}</h1>
        <div class="topbar-right">
          <span class="bizdate" title="Tanggal operasional (berganti saat night audit)">${dateLong(s.businessDate)}</span>
          <button class="btn ghost sm" data-shell="undo" ${store.undo.length ? '' : 'disabled'}>Urungkan</button>
        </div>
      </header>
      ${s.isSample ? '<div class="sample-banner" role="note">Data contoh: semua nama, kamar, dan transaksi di sini rekaan untuk mencoba aplikasi. Hapus di Pengaturan → Data sebelum dipakai sungguhan.</div>' : ''}
      <main id="view" class="view">${v.html}</main>
    </div>
  </div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <div id="modal" hidden></div>`;
  v.mount?.($('#view'));
  showToast();
}

function mountPublic(app, viewFn, params) {
  const v = viewFn(ctx, params);
  ui.view = v;
  app.innerHTML = `<div class="public">${v.html}</div><div id="toast" class="toast" role="status" aria-live="polite"></div><div id="modal" hidden></div>`;
  v.mount?.(app.querySelector('.public'));
}

// ---------- delegasi event (dipasang sekali) ----------
document.addEventListener('click', (e) => {
  const shell = e.target.closest('[data-shell]');
  if (shell) {
    const a = shell.dataset.shell;
    if (a === 'open-nav') { ui.navOpen = true; render(); $('#sidebar a, #sidebar button')?.focus(); }
    if (a === 'close-nav') { ui.navOpen = false; render(); $('[data-shell="open-nav"]')?.focus(); }
    if (a === 'undo') { if (store.undoLast()) toast('Perubahan terakhir dibatalkan', 'ok'); render(); }
    return;
  }
  if (e.target.closest('.nav-item') && ui.navOpen) ui.navOpen = false;
  const act = e.target.closest('[data-action]');
  if (act && ui.view?.actions?.[act.dataset.action]) {
    e.preventDefault();
    ui.view.actions[act.dataset.action](act, e);
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const fn = (modalView?.actions || {})[form.dataset.form] || ui.view?.actions?.[form.dataset.form];
  fn?.(form, e);
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.shell === 'role') {
    ui.role = el.value; localStorage.setItem('wisma:role', ui.role);
    location.hash = '#/' + ROLES[ui.role].home; render(); return;
  }
  const ch = el.closest('[data-change]');
  if (ch && ui.view?.actions?.[ch.dataset.change]) ui.view.actions[ch.dataset.change](ch, e);
});

document.addEventListener('keydown', (e) => {
  // Baris tabel yang bisa diklik juga bisa dibuka dengan Enter/Spasi.
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('tr[data-action], div[data-action][tabindex], li[data-action][tabindex]')) {
    e.preventDefault(); e.target.click(); return;
  }
  if (e.key === 'Escape') {
    if (!$('#modal')?.hidden) closeModal();
    else if (ui.navOpen) { ui.navOpen = false; render(); $('[data-shell="open-nav"]')?.focus(); }
  }
});

window.addEventListener('hashchange', () => { ui.navOpen = false; render(); window.scrollTo(0, 0); });

// ---------- toast & modal ----------
let toastTimer;
let toastState = null; // dipasang ulang bila layar dirender ulang selagi toast tampil
function showToast() {
  const el = $('#toast'); if (!el) return;
  if (!toastState || Date.now() > toastState.until) { el.className = 'toast'; return; }
  el.textContent = toastState.msg; el.className = `toast show ${toastState.kind}`;
}
function toast(msg, kind = 'info') {
  const ms = kind === 'error' || kind === 'warn' ? 6000 : 3500;
  toastState = { msg, kind, until: Date.now() + ms };
  queueMicrotask(showToast);
  clearTimeout(toastTimer); toastTimer = setTimeout(showToast, ms + 50);
}

let modalView = null;
let lastFocus = null;
let modalAbort = null;
function openModal({ title, html, actions = {}, mount, wide = false }) {
  const root = $('#modal');
  modalAbort?.abort();
  modalAbort = new AbortController();
  const signal = modalAbort.signal;
  lastFocus = document.activeElement;
  modalView = { actions };
  root.innerHTML = `<div class="modal-backdrop" data-modal-close></div>
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <header><h2 id="modal-title">${title}</h2><button class="icon-btn" data-modal-close aria-label="Tutup">${icon.close}</button></header>
      <div class="modal-body">${html}</div></div>`;
  root.hidden = false;
  root.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));
  root.addEventListener('click', (e) => {
    const a = e.target.closest('[data-maction]');
    if (a && actions[a.dataset.maction]) { e.preventDefault(); actions[a.dataset.maction](a, e); }
  }, { signal });
  root.addEventListener('change', (e) => {
    const a = e.target.closest('[data-mchange]');
    if (a && actions[a.dataset.mchange]) actions[a.dataset.mchange](a, e);
  }, { signal });
  root.addEventListener('input', (e) => {
    const a = e.target.closest('[data-minput]');
    if (a && actions[a.dataset.minput]) actions[a.dataset.minput](a, e);
  }, { signal });
  mount?.(root.querySelector('.modal'));
  (root.querySelector('[autofocus]') || root.querySelector('input, select, textarea, button:not([data-modal-close])'))?.focus();
}
function closeModal() {
  modalAbort?.abort(); modalAbort = null;
  const root = $('#modal'); if (!root) return;
  root.hidden = true; root.innerHTML = ''; modalView = null;
  lastFocus?.focus?.();
}

// Kirim webhook setelah setiap transaksi; segarkan riwayat jika halaman integrasi sedang dibuka.
startWebhooks(store, {
  onDelivered(r, w) {
    if (!r.ok) toast(`Webhook ${w.name} gagal terkirim. Lihat Integrasi → Webhook.`, 'warn');
    if (location.hash.startsWith('#/integrasi') && $('#modal')?.hidden) render();
  },
});

render();
