/**
 * Akuntansi berpasangan (double-entry) untuk hotel.
 * Bagan akun disusun mengikuti pola Uniform System of Accounts for the Lodging Industry (USALI)
 * yang disederhanakan, dengan nama laporan mengikuti SAK EP (Standar Akuntansi Keuangan
 * Entitas Privat, berlaku 1 Januari 2025): Laporan Posisi Keuangan, Laporan Laba Rugi,
 * Laporan Arus Kas.
 */
import { newId } from '../core/store.js';

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'];
export const NORMAL_DEBIT = new Set(['asset', 'expense']);

// cashflow: operasi / investasi / pendanaan, dipakai Laporan Arus Kas metode langsung.
export const DEFAULT_ACCOUNTS = [
  { code: '1-1100', name: 'Kas', type: 'asset', isCash: true },
  { code: '1-1200', name: 'Bank', type: 'asset', isCash: true },
  { code: '1-1300', name: 'Piutang Tamu (Guest Ledger)', type: 'asset' },
  { code: '1-1310', name: 'Piutang Usaha (City Ledger)', type: 'asset' },
  { code: '1-1400', name: 'Persediaan', type: 'asset' },
  { code: '1-1500', name: 'Biaya Dibayar di Muka', type: 'asset' },
  { code: '1-2100', name: 'Peralatan & Perabot', type: 'asset', cashflow: 'investasi' },
  { code: '1-2200', name: 'Bangunan', type: 'asset', cashflow: 'investasi' },
  { code: '1-2900', name: 'Akumulasi Penyusutan', type: 'asset', contra: true },
  { code: '2-1100', name: 'Utang Usaha', type: 'liability' },
  { code: '2-1200', name: 'Uang Muka Tamu (Deposit)', type: 'liability' },
  { code: '2-1300', name: 'Utang Pajak Hotel (PBJT)', type: 'liability' },
  { code: '2-1400', name: 'Utang Service Charge', type: 'liability' },
  { code: '2-1500', name: 'Utang Gaji', type: 'liability' },
  { code: '2-2100', name: 'Utang Bank Jangka Panjang', type: 'liability', cashflow: 'pendanaan' },
  { code: '3-1000', name: 'Modal Pemilik', type: 'equity', cashflow: 'pendanaan' },
  { code: '3-2000', name: 'Saldo Laba', type: 'equity' },
  { code: '3-3000', name: 'Prive / Dividen', type: 'equity', cashflow: 'pendanaan' },
  { code: '4-1100', name: 'Pendapatan Kamar', type: 'revenue' },
  { code: '4-1200', name: 'Pendapatan Makanan & Minuman', type: 'revenue' },
  { code: '4-1300', name: 'Pendapatan Laundry', type: 'revenue' },
  { code: '4-1900', name: 'Pendapatan Lain-lain', type: 'revenue' },
  { code: '5-1100', name: 'Beban Gaji & Tunjangan', type: 'expense' },
  { code: '5-1200', name: 'Beban Perlengkapan Kamar (Amenities)', type: 'expense' },
  { code: '5-1300', name: 'Beban Pemeliharaan & Perbaikan', type: 'expense' },
  { code: '5-1400', name: 'Beban Listrik, Air & Gas', type: 'expense' },
  { code: '5-1500', name: 'Beban Pemasaran & Komisi OTA', type: 'expense' },
  { code: '5-1600', name: 'Beban Penyusutan', type: 'expense' },
  { code: '5-1700', name: 'Harga Pokok Makanan & Minuman', type: 'expense' },
  { code: '5-1900', name: 'Beban Umum & Administrasi', type: 'expense' },
];

export const ACC = {
  cash: '1-1100', bank: '1-1200', guestLedger: '1-1300', cityLedger: '1-1310', inventory: '1-1400',
  payable: '2-1100', deposit: '2-1200', taxPayable: '2-1300', servicePayable: '2-1400',
  roomRevenue: '4-1100', fnbRevenue: '4-1200', laundryRevenue: '4-1300', otherRevenue: '4-1900',
  amenitiesExpense: '5-1200', maintenanceExpense: '5-1300', fnbCost: '5-1700', retained: '3-2000',
};

export const CHARGE_REVENUE = { room: ACC.roomRevenue, fnb: ACC.fnbRevenue, laundry: ACC.laundryRevenue, other: ACC.otherRevenue };
export const PAYMENT_ACCOUNT = { cash: ACC.cash, transfer: ACC.bank, card: ACC.bank, qris: ACC.bank };

export const round = (x) => Math.round(x);

/** Hitung service charge dan pajak dari harga dasar. */
export function computeTax(base, tax) {
  const service = round(base * (tax.serviceRate || 0));
  const taxable = base + (tax.taxOnService ? service : 0);
  const t = round(taxable * (tax.taxRate || 0));
  return { base: round(base), service, tax: t, total: round(base) + service + t };
}

export function ensureAccounts(store) {
  if (!store.all('accounts').length) for (const a of DEFAULT_ACCOUNTS) store.insert('accounts', { id: a.code, ...a });
}

/** Catat jurnal. Wajib seimbang dan memakai akun yang ada. */
export function postJournal(store, { date, memo, ref = '', source = 'manual', lines }) {
  const clean = lines.filter((l) => (l.debit || 0) !== 0 || (l.credit || 0) !== 0)
    .map((l) => ({ account: l.account, debit: round(l.debit || 0), credit: round(l.credit || 0) }));
  if (!clean.length) return null;
  const d = clean.reduce((s, l) => s + l.debit, 0);
  const c = clean.reduce((s, l) => s + l.credit, 0);
  if (d !== c) throw new Error(`Jurnal tidak seimbang: debit ${d} ≠ kredit ${c}`);
  for (const l of clean) {
    if (!store.find('accounts', l.account)) throw new Error(`Akun ${l.account} tidak ada`);
    if (l.debit < 0 || l.credit < 0) throw new Error('Nilai debit/kredit tidak boleh negatif');
  }
  if (!date) throw new Error('Tanggal jurnal wajib diisi');
  const no = store.nextNumber('journal', 'JU-', 5);
  const j = store.insert('journals', { id: newId('ju'), no, date, memo, ref, source, lines: clean, createdAt: new Date().toISOString() });
  store.event?.('journal.posted', { journal: j });
  return j;
}

/** Jurnal balik (untuk koreksi/void), menjaga jejak audit. */
export function reverseJournal(store, journalId, date, memo) {
  const j = store.find('journals', journalId);
  if (!j) throw new Error('Jurnal tidak ditemukan');
  if (j.reversedBy) throw new Error('Jurnal sudah dibalik');
  const r = postJournal(store, {
    date, memo: memo || `Pembalikan ${j.no}`, ref: j.no, source: 'reversal',
    lines: j.lines.map((l) => ({ account: l.account, debit: l.credit, credit: l.debit })),
  });
  j.reversedBy = r.id;
  return r;
}

export function balances(store, { from = '0000-00-00', to = '9999-12-31' } = {}) {
  const map = new Map();
  for (const j of store.all('journals')) {
    if (j.date < from || j.date > to) continue;
    for (const l of j.lines) {
      const b = map.get(l.account) || { debit: 0, credit: 0 };
      b.debit += l.debit; b.credit += l.credit;
      map.set(l.account, b);
    }
  }
  return map;
}

/** Saldo bertanda sesuai saldo normal akun (positif = normal). */
export function signedBalance(account, b) {
  if (!b) return 0;
  const raw = b.debit - b.credit;
  const normalDebit = NORMAL_DEBIT.has(account.type) !== !!account.contra;
  return normalDebit ? raw : -raw;
}

export function trialBalance(store, to) {
  const bal = balances(store, { to });
  const rows = store.all('accounts').map((a) => {
    const b = bal.get(a.id) || { debit: 0, credit: 0 };
    const net = b.debit - b.credit;
    return { account: a, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
  }).filter((r) => r.debit || r.credit);
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  return { rows, totalDebit, totalCredit, balanced: totalDebit === totalCredit };
}

export function ledger(store, accountId, { from = '0000-00-00', to = '9999-12-31' } = {}) {
  const acc = store.find('accounts', accountId);
  const open = signedBalance(acc, balances(store, { to: prevDay(from) }).get(accountId));
  let running = open;
  const rows = [];
  const js = store.all('journals').filter((j) => j.date >= from && j.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no));
  for (const j of js) {
    for (const l of j.lines) {
      if (l.account !== accountId) continue;
      const delta = signedBalance(acc, { debit: l.debit, credit: l.credit });
      running += delta;
      rows.push({ journal: j, debit: l.debit, credit: l.credit, balance: running });
    }
  }
  return { account: acc, opening: open, rows, closing: running };
}

function prevDay(iso) {
  if (iso <= '0000-00-00') return '0000-00-00';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** Laporan Laba Rugi untuk periode [from, to]. */
export function incomeStatement(store, from, to) {
  const bal = balances(store, { from, to });
  const pick = (type) => store.all('accounts').filter((a) => a.type === type)
    .map((a) => ({ account: a, amount: signedBalance(a, bal.get(a.id)) })).filter((r) => r.amount !== 0);
  const revenue = pick('revenue');
  const expense = pick('expense');
  const totalRevenue = revenue.reduce((s, r) => s + r.amount, 0);
  const totalExpense = expense.reduce((s, r) => s + r.amount, 0);
  return { revenue, expense, totalRevenue, totalExpense, netIncome: totalRevenue - totalExpense };
}

/** Laporan Posisi Keuangan per tanggal `to`. Laba berjalan dimasukkan ke ekuitas. */
export function balanceSheet(store, to) {
  const bal = balances(store, { to });
  const sect = (type) => store.all('accounts').filter((a) => a.type === type)
    .map((a) => ({ account: a, amount: signedBalance(a, bal.get(a.id)) * (a.contra ? -1 : 1) })).filter((r) => r.amount !== 0);
  const assets = sect('asset');
  const liabilities = sect('liability');
  const equity = sect('equity');
  const pl = incomeStatement(store, '0000-00-00', to).netIncome;
  if (pl) equity.push({ account: { id: 'current-earnings', code: '', name: 'Laba (Rugi) Berjalan' }, amount: pl });
  const sum = (xs) => xs.reduce((s, r) => s + r.amount, 0);
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  const totalEquity = sum(equity);
  return { assets, liabilities, equity, totalAssets, totalLiabilities, totalEquity, balanced: totalAssets === totalLiabilities + totalEquity };
}

/** Laporan Arus Kas metode langsung: setiap mutasi kas dikelompokkan menurut akun lawannya. */
export function cashFlow(store, from, to) {
  const accounts = new Map(store.all('accounts').map((a) => [a.id, a]));
  const groups = { operasi: new Map(), investasi: new Map(), pendanaan: new Map() };
  let opening = 0;
  for (const j of store.all('journals')) {
    const cashNet = j.lines.filter((l) => accounts.get(l.account)?.isCash).reduce((s, l) => s + l.debit - l.credit, 0);
    if (!cashNet) continue;
    if (j.date < from) { opening += cashNet; continue; }
    if (j.date > to) continue;
    const others = j.lines.filter((l) => !accounts.get(l.account)?.isCash);
    const otherTotal = others.reduce((s, l) => s + Math.abs(l.debit - l.credit), 0) || 1;
    let allocated = 0;
    others.forEach((l, i) => {
      const a = accounts.get(l.account);
      const share = i === others.length - 1 ? cashNet - allocated : Math.round((cashNet * Math.abs(l.debit - l.credit)) / otherTotal);
      allocated += share;
      const g = groups[a.cashflow || 'operasi'];
      g.set(a.name, (g.get(a.name) || 0) + share);
    });
  }
  const toRows = (m) => [...m.entries()].map(([name, amount]) => ({ name, amount })).filter((r) => r.amount);
  const res = { operasi: toRows(groups.operasi), investasi: toRows(groups.investasi), pendanaan: toRows(groups.pendanaan), opening };
  const sum = (xs) => xs.reduce((s, r) => s + r.amount, 0);
  res.totals = { operasi: sum(res.operasi), investasi: sum(res.investasi), pendanaan: sum(res.pendanaan) };
  res.netChange = res.totals.operasi + res.totals.investasi + res.totals.pendanaan;
  res.closing = opening + res.netChange;
  return res;
}
