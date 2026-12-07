import { esc, money, num, pct, dateShort, dateLong, opt, field, formData, empty, csvDownload, monthName } from '../ui/kit.js';
import { monthRange, addDays } from '../core/dates.js';
import { ACCOUNT_TYPES, postJournal, reverseJournal, ledger, trialBalance, incomeStatement, balanceSheet, cashFlow, balances, signedBalance, ACC } from '../domain/accounting.js';
import { kpis, RES_STATUS_LABEL } from '../domain/frontoffice.js';
import { stockValue, lowStock, WO_STATUS, PRIORITY } from '../domain/operations.js';
import { monthlySummary } from '../domain/attendance.js';

const TYPE_LABEL = { asset: 'Aset', liability: 'Liabilitas', equity: 'Ekuitas', revenue: 'Pendapatan', expense: 'Beban' };
const SOURCE_LABEL = { manual: 'Manual', 'night-audit': 'Night audit', reversal: 'Pembalikan', folio: 'Folio tamu', charge: 'Tagihan tamu', payment: 'Pembayaran', deposit: 'Deposit', checkin: 'Check-in', checkout: 'Check-out', inventory: 'Inventaris', maintenance: 'Maintenance', quick: 'Transaksi cepat' };

/** Periode dari parameter: ?from=&to= (inklusif) atau bulan tanggal operasional. */
function period(ctx, params, { closedOnly = false } = {}) {
  if (params.from && params.to) return { from: params.from, to: params.to };
  // Bawaan: awal bulan sampai tanggal operasional (bulan berjalan).
  // closedOnly: sampai hari terakhir yang sudah ditutup night audit.
  const bd = ctx.store.settings.businessDate;
  const to = closedOnly ? addDays(bd, -1) : bd;
  return { from: monthRange(to).start, to };
}

function periodForm(from, to, extra = '') {
  return `<form data-form="period" class="inline-form">
    <label class="inline-field">Dari <input type="date" name="from" value="${from}" required></label>
    <label class="inline-field">Sampai <input type="date" name="to" value="${to}" required></label>
    ${extra}<button class="btn sm">Tampilkan</button></form>`;
}

const accLabel = (a) => `${a.code} ${a.name}`;
const accountOptions = (s, selected, filter = () => true) => {
  const byType = ACCOUNT_TYPES.map((t) => `<optgroup label="${TYPE_LABEL[t]}">${s.all('accounts').filter((a) => a.type === t && filter(a)).sort((a, b) => a.code.localeCompare(b.code)).map((a) => opt(a.id, accLabel(a), selected)).join('')}</optgroup>`);
  return byType.join('');
};

function printReport(title, sub, bodyHtml) {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${esc(title)}</title>
  <style>body{font:13px/1.45 system-ui,sans-serif;color:#1e2a32;margin:32px}h1{font-size:18px;margin:0}p.sub{margin:2px 0 18px;color:#555}
  table{width:100%;border-collapse:collapse}td,th{padding:5px 6px;border-bottom:1px solid #ddd;text-align:left}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
  tr.total td{font-weight:700;border-top:2px solid #1e2a32}tr.sec td{font-weight:700;background:#f3f1ec}</style></head>
  <body><h1>${esc(title)}</h1><p class="sub">${sub}</p>${bodyHtml}<script>print()<\/script></body></html>`);
  w.document.close();
}

// ---------- Jurnal umum ----------
const QUICK = {
  expense: { label: 'Bayar beban operasional', debit: (a) => a.type === 'expense', credit: (a) => a.isCash, d: '5-1400', c: ACC.cash },
  purchase: { label: 'Beban dibayar nanti (utang usaha)', debit: (a) => a.type === 'expense' || a.id === ACC.inventory, credit: (a) => a.id === ACC.payable, d: '5-1900', c: ACC.payable },
  payPayable: { label: 'Bayar utang usaha', debit: (a) => a.type === 'liability', credit: (a) => a.isCash, d: ACC.payable, c: ACC.bank },
  payTax: { label: 'Setor pajak hotel (PBJT) / service', debit: (a) => [ACC.taxPayable, ACC.servicePayable].includes(a.id), credit: (a) => a.isCash, d: ACC.taxPayable, c: ACC.bank },
  collect: { label: 'Terima pelunasan piutang City Ledger', debit: (a) => a.isCash, credit: (a) => a.id === ACC.cityLedger, d: ACC.bank, c: ACC.cityLedger },
  capital: { label: 'Setoran modal / pinjaman', debit: (a) => a.isCash, credit: (a) => a.type === 'equity' || a.type === 'liability', d: ACC.bank, c: '3-1000' },
  asset: { label: 'Beli aset tetap', debit: (a) => a.cashflow === 'investasi', credit: (a) => a.isCash || a.id === ACC.payable, d: '1-2100', c: ACC.bank },
  depreciation: { label: 'Catat penyusutan', debit: (a) => a.id === '5-1600', credit: (a) => a.contra, d: '5-1600', c: '1-2900' },
  transfer: { label: 'Pindah kas ↔ bank', debit: (a) => a.isCash, credit: (a) => a.isCash, d: ACC.bank, c: ACC.cash },
  drawing: { label: 'Prive / dividen', debit: (a) => a.id === '3-3000', credit: (a) => a.isCash, d: '3-3000', c: ACC.bank },
};

export function journals(ctx, params) {
  const s = ctx.store;
  const { from, to } = period(ctx, params);
  const q = (params.q || '').toLowerCase();
  const list = s.all('journals').filter((j) => j.date >= from && j.date <= to)
    .filter((j) => !q || `${j.no} ${j.memo} ${j.ref}`.toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
  const accs = new Map(s.all('accounts').map((a) => [a.id, a]));
  const total = list.reduce((t, j) => t + j.lines.reduce((x, l) => x + l.debit, 0), 0);

  return {
    title: 'Jurnal umum',
    html: `<div class="toolbar">${periodForm(from, to, `<label class="inline-field">Cari <input name="q" value="${esc(params.q || '')}" placeholder="no, memo, ref"></label>`)}
      <div class="toolbar-right"><button class="btn" data-action="quick">Transaksi cepat</button><button class="btn primary" data-action="new">Jurnal manual</button></div></div>
      <p class="muted">${list.length} jurnal · total debit ${money(total)}. Jurnal dari front office, night audit, inventaris, dan maintenance dibuat otomatis. Koreksi dilakukan dengan jurnal pembalik agar jejak audit tetap utuh.</p>
      ${list.length ? `<div class="table-wrap"><table class="table journal">
        <thead><tr><th>Tanggal</th><th>No.</th><th>Keterangan / akun</th><th class="num">Debit</th><th class="num">Kredit</th><th></th></tr></thead>
        ${list.map((j) => `<tbody class="${j.reversedBy ? 'reversed' : ''}">
          <tr class="j-head"><td>${dateShort(j.date)}</td><td><b>${esc(j.no)}</b></td><td><b>${esc(j.memo)}</b> <small class="muted">${SOURCE_LABEL[j.source] || esc(j.source)}${j.ref ? ` · ${esc(j.ref)}` : ''}${j.reversedBy ? ' · sudah dibalik' : ''}</small></td><td></td><td></td>
            <td>${j.reversedBy || j.source === 'reversal' ? '' : `<button class="btn ghost sm" data-action="reverse" data-id="${j.id}">Balik</button>`}</td></tr>
          ${j.lines.map((l) => `<tr class="j-line"><td></td><td></td><td class="${l.credit ? 'cr' : ''}">${esc(accs.get(l.account) ? accLabel(accs.get(l.account)) : l.account)}</td><td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td><td></td></tr>`).join('')}
        </tbody>`).join('')}
      </table></div>` : empty('Belum ada jurnal di periode ini', 'Jurnal muncul otomatis saat ada transaksi tamu, night audit, pembelian stok, atau biaya perbaikan. Transaksi lain dicatat lewat «Transaksi cepat».')}`,
    actions: {
      period: (form) => { const d = formData(form); ctx.go(`jurnal?from=${d.from}&to=${d.to}${d.q ? `&q=${encodeURIComponent(d.q)}` : ''}`); },
      new: () => manualJournal(ctx),
      quick: () => quickEntry(ctx),
      reverse: (el) => {
        const j = s.find('journals', el.dataset.id);
        if (!ctx.confirm(`Buat jurnal pembalik untuk ${j.no} (${j.memo}) per ${dateLong(s.settings.businessDate)}?`)) return;
        ctx.run((st) => reverseJournal(st, j.id, st.settings.businessDate), `${j.no} dibalik`);
      },
    },
  };
}

function quickEntry(ctx, kind = 'expense') {
  const s = ctx.store;
  const q = QUICK[kind];
  ctx.modal({
    title: 'Transaksi cepat',
    html: `<form data-form="save" class="form-grid">
      <div class="span-2">${field('Jenis transaksi', `<select name="kind" data-mchange="kind">${Object.entries(QUICK).map(([k, v]) => opt(k, v.label, kind)).join('')}</select>`)}</div>
      ${field('Akun didebit', `<select name="debit">${accountOptions(s, q.d, q.debit)}</select>`)}
      ${field('Akun dikredit', `<select name="credit">${accountOptions(s, q.c, q.credit)}</select>`)}
      ${field('Jumlah (Rp)', '<input name="amount" type="number" min="1" step="1" required inputmode="numeric">')}
      ${field('Tanggal', `<input type="date" name="date" value="${s.settings.businessDate}" required>`)}
      <div class="span-2">${field('Keterangan', '<input name="memo" required placeholder="mis. Tagihan PLN Januari">')}</div>
      ${field('No. bukti', '<input name="ref" placeholder="opsional">')}
      <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Catat</button></div>
    </form>`,
    actions: {
      kind: (el) => { const f = el.form; const keep = { amount: f.amount.value, memo: f.memo.value, date: f.date.value, ref: f.ref.value }; quickEntry(ctx, el.value); const g = document.querySelector('#modal form'); Object.entries(keep).forEach(([k, v]) => { g[k].value = v; }); },
      save: (form) => {
        const d = formData(form);
        const amt = Number(d.amount);
        if (d.debit === d.credit) return ctx.toast('Akun debit dan kredit harus berbeda', 'error');
        if (ctx.run((st) => postJournal(st, { date: d.date, memo: d.memo, ref: d.ref, source: 'quick', lines: [{ account: d.debit, debit: amt }, { account: d.credit, credit: amt }] }), 'Transaksi dicatat')) ctx.closeModal();
      },
    },
  });
}

function manualJournal(ctx) {
  const s = ctx.store;
  const line = () => `<div class="jl"><select name="account" aria-label="Akun">${opt('', 'Pilih akun')}${accountOptions(s)}</select>
    <input name="debit" type="number" min="0" step="1" placeholder="Debit" aria-label="Debit" inputmode="numeric"><input name="credit" type="number" min="0" step="1" placeholder="Kredit" aria-label="Kredit" inputmode="numeric">
    <button type="button" class="icon-btn" data-maction="del" aria-label="Hapus baris">×</button></div>`;
  ctx.modal({
    title: 'Jurnal manual', wide: true,
    html: `<form data-form="save">
      <div class="form-grid">${field('Tanggal', `<input type="date" name="date" value="${s.settings.businessDate}" required>`)}${field('No. bukti', '<input name="ref">')}
      <div class="span-2">${field('Keterangan', '<input name="memo" required>')}</div></div>
      <div class="jl-head"><span>Akun</span><span>Debit</span><span>Kredit</span><span></span></div>
      <div id="jl-lines" data-minput="sum">${line()}${line()}</div>
      <button type="button" class="btn ghost sm" data-maction="add">Tambah baris</button>
      <p id="jl-sum" class="jl-sum" aria-live="polite"></p>
      <div class="form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Posting</button></div>
    </form>`,
    mount: (m) => sum(m),
    actions: {
      add: () => { document.getElementById('jl-lines').insertAdjacentHTML('beforeend', line()); },
      del: (el) => { if (document.querySelectorAll('.jl').length > 2) el.closest('.jl').remove(); sum(document); },
      sum: () => sum(document),
      save: (form) => {
        const d = formData(form);
        const lines = [...form.querySelectorAll('.jl')].map((r) => ({ account: r.querySelector('[name=account]').value, debit: Number(r.querySelector('[name=debit]').value || 0), credit: Number(r.querySelector('[name=credit]').value || 0) }))
          .filter((l) => l.debit || l.credit);
        if (lines.some((l) => !l.account)) return ctx.toast('Setiap baris yang berisi nilai harus punya akun', 'error');
        if (lines.some((l) => l.debit && l.credit)) return ctx.toast('Satu baris hanya boleh debit atau kredit', 'error');
        if (ctx.run((st) => postJournal(st, { date: d.date, memo: d.memo, ref: d.ref, source: 'manual', lines }), 'Jurnal diposting')) ctx.closeModal();
      },
    },
  });
  function sum(root) {
    let dr = 0; let cr = 0;
    root.querySelectorAll('.jl').forEach((r) => { dr += Number(r.querySelector('[name=debit]').value || 0); cr += Number(r.querySelector('[name=credit]').value || 0); });
    const el = root.querySelector('#jl-sum');
    if (el) { el.textContent = `Debit ${money(dr)} · Kredit ${money(cr)}${dr === cr ? (dr ? ' · seimbang' : '') : ` · selisih ${money(Math.abs(dr - cr))}`}`; el.className = `jl-sum ${dr !== cr ? 'warn-text' : 'ok-text'}`; }
  }
}

// ---------- Buku besar ----------
export function ledgerView(ctx, params) {
  const s = ctx.store;
  const { from, to } = period(ctx, params);
  const accId = params.acc || ACC.cash;
  const L = ledger(s, accId, { from, to });
  return {
    title: 'Buku besar',
    html: `<div class="toolbar">${periodForm(from, to, `<label class="inline-field">Akun <select name="acc">${accountOptions(s, accId)}</select></label>`)}
      <button class="btn ghost" data-action="csv">Ekspor CSV</button></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Tanggal</th><th>No.</th><th>Keterangan</th><th class="num">Debit</th><th class="num">Kredit</th><th class="num">Saldo</th></tr></thead>
        <tbody><tr class="sec"><td colspan="5">Saldo awal ${dateShort(from)}</td><td class="num">${money(L.opening)}</td></tr>
        ${L.rows.map((r) => `<tr><td>${dateShort(r.journal.date)}</td><td>${esc(r.journal.no)}</td><td>${esc(r.journal.memo)}</td><td class="num">${r.debit ? money(r.debit) : ''}</td><td class="num">${r.credit ? money(r.credit) : ''}</td><td class="num">${money(r.balance)}</td></tr>`).join('')}
        ${L.rows.length ? '' : '<tr><td colspan="6" class="muted">Tidak ada mutasi di periode ini.</td></tr>'}
        <tr class="total"><td colspan="5">Saldo akhir ${dateShort(to)}</td><td class="num">${money(L.closing)}</td></tr></tbody>
      </table></div>`,
    actions: {
      period: (form) => { const d = formData(form); ctx.go(`buku-besar?from=${d.from}&to=${d.to}&acc=${d.acc}`); },
      csv: () => csvDownload(`buku-besar-${L.account.code}-${from}-${to}.csv`, [['Tanggal', 'No', 'Keterangan', 'Debit', 'Kredit', 'Saldo'], ['', '', 'Saldo awal', '', '', L.opening], ...L.rows.map((r) => [r.journal.date, r.journal.no, r.journal.memo, r.debit, r.credit, r.balance])]),
    },
  };
}

// ---------- Laporan keuangan ----------
const rowsHtml = (rows) => rows.map((r) => `<tr><td>${r.account.code ? `<span class="code">${esc(r.account.code)}</span> ` : ''}${esc(r.account.name)}</td><td class="num">${money(r.amount)}</td></tr>`).join('');

export function statements(ctx, params) {
  const s = ctx.store;
  const tab = params.tab || 'posisi';
  const { from, to } = period(ctx, params);
  const tabs = [['posisi', 'Posisi keuangan'], ['labarugi', 'Laba rugi'], ['aruskas', 'Arus kas'], ['saldo', 'Neraca saldo']];
  let title = ''; let body = ''; let note = '';
  if (tab === 'posisi') {
    const b = balanceSheet(s, to);
    title = 'Laporan Posisi Keuangan'; note = `per ${dateLong(to)}`;
    body = `<table class="table report">
      <tr class="sec"><td colspan="2">Aset</td></tr>${rowsHtml(b.assets)}<tr class="total"><td>Jumlah aset</td><td class="num">${money(b.totalAssets)}</td></tr>
      <tr class="sec"><td colspan="2">Liabilitas</td></tr>${rowsHtml(b.liabilities)}<tr class="subtotal"><td>Jumlah liabilitas</td><td class="num">${money(b.totalLiabilities)}</td></tr>
      <tr class="sec"><td colspan="2">Ekuitas</td></tr>${rowsHtml(b.equity)}<tr class="subtotal"><td>Jumlah ekuitas</td><td class="num">${money(b.totalEquity)}</td></tr>
      <tr class="total"><td>Jumlah liabilitas dan ekuitas</td><td class="num">${money(b.totalLiabilities + b.totalEquity)}</td></tr></table>
      <p class="${b.balanced ? 'ok-text' : 'warn-text'}">${b.balanced ? 'Aset = liabilitas + ekuitas.' : 'Tidak seimbang. Periksa jurnal manual.'}</p>`;
  } else if (tab === 'labarugi') {
    const r = incomeStatement(s, from, to);
    title = 'Laporan Laba Rugi'; note = `${dateLong(from)} – ${dateLong(to)}`;
    body = `<table class="table report">
      <tr class="sec"><td colspan="2">Pendapatan</td></tr>${rowsHtml(r.revenue)}<tr class="subtotal"><td>Jumlah pendapatan</td><td class="num">${money(r.totalRevenue)}</td></tr>
      <tr class="sec"><td colspan="2">Beban</td></tr>${rowsHtml(r.expense)}<tr class="subtotal"><td>Jumlah beban</td><td class="num">${money(r.totalExpense)}</td></tr>
      <tr class="total"><td>${r.netIncome >= 0 ? 'Laba' : 'Rugi'} periode berjalan</td><td class="num">${money(r.netIncome)}</td></tr></table>
      <p class="muted">Pendapatan dicatat saat diposting (tarif kamar per malam saat night audit, tagihan lain saat dibebankan), bukan saat dibayar. Pajak hotel (PBJT) dan service charge bukan pendapatan; keduanya utang yang disetor.</p>`;
  } else if (tab === 'aruskas') {
    const c = cashFlow(s, from, to);
    const sec = (name, rows, total) => `<tr class="sec"><td colspan="2">Arus kas dari aktivitas ${name}</td></tr>${rows.map((r) => `<tr><td>${r.amount >= 0 ? 'Penerimaan' : 'Pembayaran'}: ${esc(r.name)}</td><td class="num">${money(r.amount)}</td></tr>`).join('') || '<tr><td class="muted">Tidak ada</td><td></td></tr>'}<tr class="subtotal"><td>Kas bersih dari aktivitas ${name}</td><td class="num">${money(total)}</td></tr>`;
    title = 'Laporan Arus Kas (metode langsung)'; note = `${dateLong(from)} – ${dateLong(to)}`;
    body = `<table class="table report">${sec('operasi', c.operasi, c.totals.operasi)}${sec('investasi', c.investasi, c.totals.investasi)}${sec('pendanaan', c.pendanaan, c.totals.pendanaan)}
      <tr class="total"><td>Kenaikan (penurunan) kas bersih</td><td class="num">${money(c.netChange)}</td></tr>
      <tr><td>Kas dan setara kas awal periode</td><td class="num">${money(c.opening)}</td></tr>
      <tr class="total"><td>Kas dan setara kas akhir periode</td><td class="num">${money(c.closing)}</td></tr></table>`;
  } else {
    const t = trialBalance(s, to);
    title = 'Neraca Saldo'; note = `per ${dateLong(to)}`;
    body = `<table class="table report"><thead><tr><th>Akun</th><th class="num">Debit</th><th class="num">Kredit</th></tr></thead>
      ${t.rows.map((r) => `<tr><td><span class="code">${esc(r.account.code)}</span> ${esc(r.account.name)}</td><td class="num">${r.debit ? money(r.debit) : ''}</td><td class="num">${r.credit ? money(r.credit) : ''}</td></tr>`).join('')}
      <tr class="total"><td>Jumlah</td><td class="num">${money(t.totalDebit)}</td><td class="num">${money(t.totalCredit)}</td></tr></table>
      <p class="${t.balanced ? 'ok-text' : 'warn-text'}">${t.balanced ? 'Debit dan kredit seimbang.' : 'Tidak seimbang.'}</p>`;
  }
  const hotel = s.settings.hotel.name || 'Hotel';
  return {
    title: 'Laporan keuangan',
    html: `<div class="toolbar"><div class="chips">${tabs.map(([k, l]) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/laporan-keuangan?tab=${k}&from=${from}&to=${to}">${l}</a>`).join('')}</div></div>
      <div class="toolbar">${periodForm(from, to, `<input type="hidden" name="tab" value="${tab}">`)}<button class="btn ghost" data-action="print">Cetak / PDF</button></div>
      <section class="panel statement"><header><b>${esc(hotel)}</b><h2>${title}</h2><p class="muted">${note} · dalam Rupiah</p></header>${body}</section>
      <p class="muted small">Nama dan susunan laporan mengikuti SAK EP (berlaku 1 Januari 2025). Bagan akun disederhanakan dari USALI. Laporan ini alat bantu pembukuan; laporan resmi tetap perlu ditinjau akuntan.</p>`,
    actions: {
      period: (form) => { const d = formData(form); ctx.go(`laporan-keuangan?tab=${d.tab}&from=${d.from}&to=${d.to}`); },
      print: () => printReport(`${title}`, `${esc(hotel)} · ${note} · dalam Rupiah`, document.querySelector('.statement table').outerHTML),
    },
  };
}

// ---------- Bagan akun ----------
export function accounts(ctx) {
  const s = ctx.store;
  const bal = balances(s, { to: s.settings.businessDate });
  const used = new Set(s.all('journals').flatMap((j) => j.lines.map((l) => l.account)));
  return {
    title: 'Bagan akun',
    html: `<div class="toolbar"><span class="muted">${s.all('accounts').length} akun · saldo per ${dateLong(s.settings.businessDate)}</span><button class="btn primary" data-action="new">Tambah akun</button></div>
      ${ACCOUNT_TYPES.map((t) => `<section class="panel"><h2>${TYPE_LABEL[t]}</h2><table class="table">
        <tbody>${s.all('accounts').filter((a) => a.type === t).sort((a, b) => a.code.localeCompare(b.code)).map((a) => `<tr>
          <td class="code">${esc(a.code)}</td><td>${esc(a.name)}${a.isCash ? ' <small class="muted">kas</small>' : ''}${a.contra ? ' <small class="muted">kontra</small>' : ''}${a.cashflow && a.cashflow !== 'operasi' ? ` <small class="muted">${a.cashflow}</small>` : ''}</td>
          <td class="num">${money(signedBalance(a, bal.get(a.id)))}</td>
          <td><button class="btn ghost sm" data-action="edit" data-id="${a.id}">Ubah</button>${used.has(a.id) ? '' : ` <button class="btn ghost sm" data-action="del" data-id="${a.id}">Hapus</button>`}</td></tr>`).join('')}</tbody></table></section>`).join('')}`,
    actions: {
      new: () => accountForm(ctx),
      edit: (el) => accountForm(ctx, s.find('accounts', el.dataset.id)),
      del: (el) => { const a = s.find('accounts', el.dataset.id); if (ctx.confirm(`Hapus akun ${a.code} ${a.name}?`)) ctx.run((st) => st.remove('accounts', a.id), 'Akun dihapus'); },
    },
  };
}

function accountForm(ctx, a = null) {
  const used = a && ctx.store.all('journals').some((j) => j.lines.some((l) => l.account === a.id));
  ctx.modal({
    title: a ? `Ubah akun ${esc(a.code)}` : 'Tambah akun',
    html: `<form data-form="save" class="form-grid">
      ${field('Kode', `<input name="code" required pattern="[0-9]-[0-9]{4}" value="${esc(a?.code || '')}" ${a ? 'readonly' : ''} placeholder="5-1800">`, 'Format 1-1234. Awalan 1 aset, 2 liabilitas, 3 ekuitas, 4 pendapatan, 5 beban')}
      ${field('Nama', `<input name="name" required value="${esc(a?.name || '')}">`)}
      ${field('Jenis', `<select name="type" ${used ? 'disabled' : ''}>${ACCOUNT_TYPES.map((t) => opt(t, TYPE_LABEL[t], a?.type)).join('')}</select>`)}
      ${field('Kelompok arus kas', `<select name="cashflow">${opt('operasi', 'Operasi', a?.cashflow || 'operasi')}${opt('investasi', 'Investasi', a?.cashflow)}${opt('pendanaan', 'Pendanaan', a?.cashflow)}</select>`)}
      <label class="check"><input type="checkbox" name="isCash" ${a?.isCash ? 'checked' : ''}> Akun kas/bank</label>
      <label class="check"><input type="checkbox" name="contra" ${a?.contra ? 'checked' : ''}> Akun kontra (mis. akumulasi penyusutan)</label>
      <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Simpan</button></div>
    </form>`,
    actions: {
      save: (form) => {
        const d = formData(form);
        const ok = ctx.run((st) => {
          if (a) return st.update('accounts', a.id, { name: d.name, cashflow: d.cashflow, isCash: d.isCash, contra: d.contra, ...(used ? {} : { type: d.type }) });
          if (st.find('accounts', d.code)) throw new Error(`Kode ${d.code} sudah dipakai`);
          return st.insert('accounts', { id: d.code, code: d.code, name: d.name, type: d.type, cashflow: d.cashflow, isCash: d.isCash, contra: d.contra });
        }, 'Akun disimpan');
        if (ok) ctx.closeModal();
      },
    },
  });
}

// ---------- Kinerja hotel (laporan manajemen) ----------
export function operations(ctx, params) {
  const s = ctx.store;
  const { from, to } = period(ctx, params, { closedOnly: true });
  const end = addDays(to, 1);
  const k = kpis(s, from, end);
  const res = s.all('reservations');
  const resById = new Map(res.map((r) => [r.id, r]));
  const roomCharges = s.all('charges').filter((c) => c.type === 'room' && !c.voided && c.date >= from && c.date <= to);

  const bySource = new Map();
  for (const c of roomCharges) { const src = resById.get(c.resId)?.source || 'Lainnya'; const x = bySource.get(src) || { nights: 0, revenue: 0 }; x.nights++; x.revenue += c.base; bySource.set(src, x); }
  const types = new Map(s.all('roomTypes').map((t) => [t.id, t]));
  const rooms = new Map(s.all('rooms').map((r) => [r.id, r]));
  const byType = new Map();
  for (const c of roomCharges) { const r = resById.get(c.resId); const t = types.get(rooms.get(r?.roomId)?.typeId)?.name || 'Lainnya'; const x = byType.get(t) || { nights: 0, revenue: 0 }; x.nights++; x.revenue += c.base; byType.set(t, x); }

  const perDay = new Map();
  for (const c of roomCharges) perDay.set(c.date, (perDay.get(c.date) || 0) + 1);
  const sellable = s.all('rooms').filter((r) => !r.ooo).length || 1;
  const days = []; for (let d = from; d <= to && days.length < 62; d = addDays(d, 1)) days.push(d);

  const is = incomeStatement(s, from, to);
  const resInPeriod = res.filter((r) => r.createdAt?.slice(0, 10) >= from && r.createdAt?.slice(0, 10) <= to);
  const cancelled = res.filter((r) => r.arrival >= from && r.arrival <= to && ['cancelled', 'no_show'].includes(r.status));
  const arrivals = res.filter((r) => r.arrival >= from && r.arrival <= to);

  const clBal = signedBalance(s.find('accounts', ACC.cityLedger), balances(s, { to }).get(ACC.cityLedger));
  const depBal = signedBalance(s.find('accounts', ACC.deposit), balances(s, { to }).get(ACC.deposit));
  const taxBal = signedBalance(s.find('accounts', ACC.taxPayable), balances(s, { to }).get(ACC.taxPayable));

  const wos = s.all('workOrders');
  const woOpen = wos.filter((w) => !['done', 'cancelled'].includes(w.status));
  const woDone = wos.filter((w) => w.status === 'done' && w.doneDate >= from && w.doneDate <= to);
  const woCost = woDone.reduce((t, w) => t + (w.cost || 0), 0);
  const ooo = s.all('rooms').filter((r) => r.ooo);

  const att = monthlySummary(s, from, end);
  const attHadir = att.reduce((t, r) => t + r.hadir, 0);
  const attLate = att.reduce((t, r) => t + r.terlambat, 0);
  const low = lowStock(s);

  const table = (m) => [...m.entries()].sort((a, b) => b[1].revenue - a[1].revenue).map(([name, x]) => `<tr><td>${esc(name)}</td><td class="num">${num(x.nights)}</td><td class="num">${money(x.revenue)}</td><td class="num">${money(x.nights ? x.revenue / x.nights : 0)}</td><td class="num">${pct(k.revenue ? x.revenue / k.revenue : 0)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Belum ada malam kamar terjual.</td></tr>';

  return {
    title: 'Kinerja hotel',
    html: `<div class="toolbar">${periodForm(from, to)}<button class="btn ghost" data-action="print">Cetak</button></div>
    <section class="kpi-row" aria-label="Indikator utama">
      <div class="kpi"><span>Okupansi</span><b>${pct(k.occupancy)}</b><small>${num(k.sold)} dari ${num(k.available)} malam kamar</small></div>
      <div class="kpi"><span>ADR</span><b>${money(k.adr)}</b><small>rata-rata tarif per kamar terjual</small></div>
      <div class="kpi"><span>RevPAR</span><b>${money(k.revpar)}</b><small>pendapatan kamar per kamar tersedia</small></div>
      <div class="kpi"><span>Laba periode</span><b class="${is.netIncome < 0 ? 'due' : ''}">${money(is.netIncome)}</b><small>pendapatan ${money(is.totalRevenue)}</small></div>
    </section>
    <p class="muted small">Dihitung dari tarif kamar yang sudah diposting night audit, tanpa pajak dan service. Kamar tidak bisa dijual (OOO) tidak dihitung sebagai tersedia.</p>

    <div class="split">
      <section class="panel"><h2>Okupansi harian</h2>
        ${roomCharges.length ? `<div class="occ-chart" role="table" aria-label="Okupansi harian">${days.map((d) => { const o = (perDay.get(d) || 0) / sellable; return `<div class="occ-row" role="row"><span role="cell">${dateShort(d)}</span><span class="occ-bar" role="cell"><i style="width:${Math.min(100, o * 100)}%"></i></span><span role="cell" class="num">${pct(o)}</span></div>`; }).join('')}</div>` : '<p class="muted">Belum ada malam kamar yang diposting di periode ini. Okupansi terisi setelah night audit dijalankan.</p>'}
      </section>
      <div class="stack">
        <section class="panel"><h2>Reservasi</h2><ul class="lines">
          <li class="row-line"><span>Dibuat di periode ini</span><b>${resInPeriod.length}</b></li>
          <li class="row-line"><span>Kedatangan terjadwal</span><b>${arrivals.length}</b></li>
          <li class="row-line"><span>Batal / no-show</span><b>${cancelled.length}${arrivals.length ? ` <small class="muted">(${pct(cancelled.length / arrivals.length)})</small>` : ''}</b></li>
        </ul></section>
        <section class="panel"><h2>Posisi yang perlu diawasi</h2><ul class="lines">
          <li class="row-line"><span>Piutang City Ledger</span><b>${money(clBal)}</b></li>
          <li class="row-line"><span>Deposit tamu ditahan</span><b>${money(depBal)}</b></li>
          <li class="row-line"><span>PBJT belum disetor</span><b>${money(taxBal)}</b></li>
        </ul></section>
      </div>
    </div>

    <section class="panel"><h2>Pendapatan kamar per sumber</h2><div class="table-wrap"><table class="table"><thead><tr><th>Sumber</th><th class="num">Malam kamar</th><th class="num">Pendapatan</th><th class="num">ADR</th><th class="num">Porsi</th></tr></thead><tbody>${table(bySource)}</tbody></table></div></section>
    <section class="panel"><h2>Pendapatan kamar per tipe</h2><div class="table-wrap"><table class="table"><thead><tr><th>Tipe</th><th class="num">Malam kamar</th><th class="num">Pendapatan</th><th class="num">ADR</th><th class="num">Porsi</th></tr></thead><tbody>${table(byType)}</tbody></table></div></section>

    <div class="method-grid">
      <section class="panel"><h2>Maintenance</h2><ul class="lines">
        <li class="row-line"><span>Order kerja terbuka</span><b>${woOpen.length}</b></li>
        ${Object.entries(PRIORITY).map(([p, l]) => { const n = woOpen.filter((w) => w.priority === p).length; return n ? `<li class="row-line"><span class="muted">· ${l}</span><span>${n}</span></li>` : ''; }).join('')}
        <li class="row-line"><span>Selesai di periode ini</span><b>${woDone.length}</b></li>
        <li class="row-line"><span>Biaya perbaikan</span><b>${money(woCost)}</b></li>
        <li class="row-line"><span>Kamar tidak bisa dijual</span><b>${ooo.length}</b></li>
      </ul><a href="#/maintenance">Buka maintenance</a></section>
      <section class="panel"><h2>Inventaris</h2><ul class="lines">
        <li class="row-line"><span>Nilai persediaan</span><b>${money(stockValue(s))}</b></li>
        <li class="row-line"><span>Barang di bawah stok minimum</span><b class="${low.length ? 'due' : ''}">${low.length}</b></li>
        ${low.slice(0, 5).map((i) => `<li class="row-line"><span class="muted">· ${esc(i.name)}</span><span>${num(i.stock)} / min ${num(i.min)} ${esc(i.unit || '')}</span></li>`).join('')}
      </ul><a href="#/inventaris">Buka inventaris</a></section>
      <section class="panel"><h2>Kehadiran pegawai</h2><ul class="lines">
        <li class="row-line"><span>Hari hadir (semua pegawai)</span><b>${num(attHadir)}</b></li>
        <li class="row-line"><span>Kedatangan terlambat</span><b>${num(attLate)}${attHadir ? ` <small class="muted">(${pct(attLate / attHadir)})</small>` : ''}</b></li>
        <li class="row-line"><span>Izin / sakit / cuti</span><b>${num(att.reduce((t, r) => t + r.izin + r.sakit + r.cuti, 0))}</b></li>
      </ul><a href="#/absensi?tab=rekap">Buka rekap absensi</a></section>
    </div>
    <section class="panel"><h2>Riwayat night audit</h2>${(s.state.audits || []).length ? `<table class="table"><thead><tr><th>Tanggal operasional</th><th class="num">Malam kamar diposting</th><th class="num">No-show</th><th>Dijalankan</th></tr></thead><tbody>${[...s.state.audits].reverse().slice(0, 14).map((a) => `<tr><td>${dateLong(a.date)}</td><td class="num">${a.posted}</td><td class="num">${a.noShows}</td><td class="muted">${new Date(a.at).toLocaleString('id-ID')}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Night audit belum pernah dijalankan.</p>'}</section>`,
    actions: {
      period: (form) => { const d = formData(form); ctx.go(`laporan?from=${d.from}&to=${d.to}`); },
      print: () => window.print(),
    },
  };
}

export { RES_STATUS_LABEL, WO_STATUS, monthName };
