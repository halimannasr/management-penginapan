/**
 * Front office: ketersediaan kamar, reservasi, check-in/out, folio, night audit, KPI.
 */
import { addDays, diffDays, eachDay, overlaps } from '../core/dates.js';
import { ACC, CHARGE_REVENUE, PAYMENT_ACCOUNT, computeTax, postJournal } from './accounting.js';

export const ACTIVE_STATUSES = new Set(['tentative', 'confirmed', 'checked_in']);
export const RES_STATUS_LABEL = {
  tentative: 'Menunggu konfirmasi', confirmed: 'Terkonfirmasi', checked_in: 'Menginap',
  checked_out: 'Selesai', cancelled: 'Batal', no_show: 'Tidak datang',
};
export const HK_LABEL = { clean: 'Bersih', dirty: 'Kotor', inspected: 'Siap (diinspeksi)' };
export const SOURCES = ['Walk-in', 'Telepon/WA', 'Website', 'OTA', 'Korporat', 'Grup'];

/** Status kamar gabungan untuk rak kamar dan housekeeping. */
export function roomStatus(store, room, date = store.settings.businessDate) {
  if (room.ooo) return { code: 'OOO', label: 'Tidak bisa dijual', occupied: false };
  const inHouse = store.all('reservations').find((r) => r.roomId === room.id && r.status === 'checked_in');
  const occupied = !!inHouse;
  const hk = room.hk || 'clean';
  const code = occupied ? (hk === 'dirty' ? 'OD' : 'OC') : hk === 'dirty' ? 'VD' : hk === 'inspected' ? 'VCI' : 'VC';
  const label = { OD: 'Terisi, kotor', OC: 'Terisi, bersih', VD: 'Kosong, kotor', VC: 'Kosong, bersih', VCI: 'Kosong, siap jual' }[code];
  const arriving = store.all('reservations').find((r) => r.roomId === room.id && ['confirmed', 'tentative'].includes(r.status) && r.arrival === date);
  return { code, label, occupied, reservation: inHouse || null, arriving: arriving || null };
}

/** Jumlah kamar tersedia per tipe untuk rentang [arrival, departure). */
export function availability(store, typeId, arrival, departure, { excludeResId } = {}) {
  const rooms = store.all('rooms').filter((r) => r.typeId === typeId && !r.ooo);
  const nights = eachDay(arrival, departure);
  const bdNext = addDays(store.settings.businessDate, 1);
  const end = (r) => (r.status === 'checked_in' && r.departure < bdNext ? bdNext : r.departure);
  let min = Infinity;
  for (const d of nights) {
    const booked = store.all('reservations').filter((r) => r.id !== excludeResId && ACTIVE_STATUSES.has(r.status) && r.roomTypeId === typeId && r.arrival <= d && d < end(r)).length;
    min = Math.min(min, rooms.length - booked);
  }
  return nights.length ? Math.max(0, min) : rooms.length;
}

export function roomIsFree(store, roomId, arrival, departure, excludeResId) {
  // Tamu yang belum check-out tetap menempati kamar walau tanggal keluarnya sudah lewat.
  const bdNext = addDays(store.settings.businessDate, 1);
  return !store.all('reservations').some((r) => r.id !== excludeResId && r.roomId === roomId && ACTIVE_STATUSES.has(r.status)
    && overlaps(arrival, departure, r.arrival, r.status === 'checked_in' && r.departure < bdNext ? bdNext : r.departure));
}

export function freeRooms(store, typeId, arrival, departure, excludeResId) {
  return store.all('rooms').filter((r) => (!typeId || r.typeId === typeId) && !r.ooo && roomIsFree(store, r.id, arrival, departure, excludeResId));
}

export function createReservation(store, input) {
  const { guestId, roomTypeId, arrival, departure } = input;
  if (!guestId) throw new Error('Pilih atau isi data tamu');
  if (!roomTypeId) throw new Error('Pilih tipe kamar');
  if (!arrival || !departure || departure <= arrival) throw new Error('Tanggal keluar harus setelah tanggal datang');
  if (availability(store, roomTypeId, arrival, departure) < 1) throw new Error('Tipe kamar ini penuh pada tanggal tersebut');
  if (input.roomId && !roomIsFree(store, input.roomId, arrival, departure)) throw new Error('Kamar yang dipilih sudah terpakai pada tanggal tersebut');
  const type = store.find('roomTypes', roomTypeId);
  const code = store.nextNumber('res', 'R', 5);
  const res = store.insert('reservations', {
    code, guestId, roomTypeId, roomId: input.roomId || null, arrival, departure,
    adults: +input.adults || 1, children: +input.children || 0,
    rate: input.rate != null && input.rate !== '' ? +input.rate : type.rate,
    status: input.status || 'confirmed', source: input.source || 'Walk-in',
    notes: input.notes || '', createdAt: new Date().toISOString(),
  });
  store.event?.('reservation.created', { reservation: res });
  return res;
}

export function updateReservation(store, id, patch) {
  const r = store.find('reservations', id);
  const next = { ...r, ...patch };
  if (next.departure <= next.arrival) throw new Error('Tanggal keluar harus setelah tanggal datang');
  if (ACTIVE_STATUSES.has(next.status)) {
    if (availability(store, next.roomTypeId, next.arrival, next.departure, { excludeResId: id }) < 1) throw new Error('Tipe kamar penuh pada tanggal tersebut');
    if (next.roomId && !roomIsFree(store, next.roomId, next.arrival, next.departure, id)) throw new Error('Kamar sudah terpakai pada tanggal tersebut');
  }
  const res = store.update('reservations', id, patch);
  store.event?.('reservation.updated', { reservation: res, changed: Object.keys(patch) });
  return res;
}

export function assignRoom(store, resId, roomId) {
  const r = store.find('reservations', resId);
  const room = store.find('rooms', roomId);
  if (room.typeId !== r.roomTypeId) store.update('reservations', resId, { roomTypeId: room.typeId });
  if (!roomIsFree(store, roomId, r.arrival, r.departure, resId)) throw new Error(`Kamar ${room.number} sudah terpakai`);
  return store.update('reservations', resId, { roomId });
}

export function folio(store, resId) {
  const charges = store.where('charges', (c) => c.resId === resId && !c.voided);
  const payments = store.where('payments', (p) => p.resId === resId && !p.voided);
  const totalCharges = charges.reduce((s, c) => s + c.base + c.service + c.tax, 0);
  const totalPaid = payments.reduce((s, p) => s + (p.kind === 'refund' ? -p.amount : p.amount), 0);
  return { charges, payments, totalCharges, totalPaid, balance: totalCharges - totalPaid };
}

/** Estimasi total menginap (sebelum night audit) untuk ditampilkan saat booking. */
export function estimate(store, rate, arrival, departure) {
  const nights = Math.max(0, diffDays(arrival, departure));
  const per = computeTax(rate, store.settings.tax);
  return { nights, perNight: per, total: per.total * nights };
}

export function addCharge(store, resId, { type = 'other', desc, amount, date }) {
  const r = store.find('reservations', resId);
  if (r.status !== 'checked_in') throw new Error('Biaya tambahan hanya untuk tamu yang sedang menginap');
  amount = +amount;
  if (!(amount > 0)) throw new Error('Jumlah harus lebih dari 0');
  date = date || store.settings.businessDate;
  const t = computeTax(amount, store.settings.tax);
  const j = postJournal(store, {
    date, memo: `${desc} — ${r.code}`, ref: r.code, source: 'folio',
    lines: [
      { account: ACC.guestLedger, debit: t.total },
      { account: CHARGE_REVENUE[type] || ACC.otherRevenue, credit: t.base },
      { account: ACC.servicePayable, credit: t.service },
      { account: ACC.taxPayable, credit: t.tax },
    ],
  });
  return store.insert('charges', { resId, date, type, desc, base: t.base, service: t.service, tax: t.tax, journalId: j?.id });
}

export function addPayment(store, resId, { method = 'cash', amount, date, note = '' }) {
  const r = store.find('reservations', resId);
  amount = +amount;
  if (!(amount > 0)) throw new Error('Jumlah harus lebih dari 0');
  date = date || store.settings.businessDate;
  const kind = r.status === 'checked_in' || r.status === 'checked_out' ? 'payment' : 'deposit';
  const credit = kind === 'deposit' ? ACC.deposit : ACC.guestLedger;
  const j = postJournal(store, {
    date, memo: `${kind === 'deposit' ? 'Deposit' : 'Pembayaran'} ${r.code}`, ref: r.code, source: 'folio',
    lines: [{ account: PAYMENT_ACCOUNT[method] || ACC.cash, debit: amount }, { account: credit, credit: amount }],
  });
  const pay = store.insert('payments', { resId, date, method, amount, kind, note, journalId: j.id, applied: kind !== 'deposit' });
  store.event?.('payment.received', { payment: pay, reservation: r });
  return pay;
}

export function checkIn(store, resId) {
  const r = store.find('reservations', resId);
  const bd = store.settings.businessDate;
  if (!['confirmed', 'tentative'].includes(r.status)) throw new Error('Reservasi ini tidak bisa check-in');
  if (r.arrival > bd) throw new Error(`Tanggal datang ${r.arrival} belum tiba (tanggal operasional ${bd})`);
  if (!r.roomId) throw new Error('Tentukan nomor kamar dulu');
  const room = store.find('rooms', r.roomId);
  if (room.ooo) throw new Error(`Kamar ${room.number} sedang tidak bisa dijual`);
  if (store.all('reservations').some((x) => x.roomId === r.roomId && x.status === 'checked_in')) throw new Error(`Kamar ${room.number} masih ditempati tamu lain`);
  // Pindahkan deposit dari uang muka ke piutang tamu.
  const deposits = store.where('payments', (p) => p.resId === resId && p.kind === 'deposit' && !p.applied && !p.voided);
  const dep = deposits.reduce((s, p) => s + p.amount, 0);
  if (dep) {
    postJournal(store, { date: bd, memo: `Deposit diterapkan ${r.code}`, ref: r.code, source: 'folio', lines: [{ account: ACC.deposit, debit: dep }, { account: ACC.guestLedger, credit: dep }] });
    for (const p of deposits) p.applied = true;
  }
  store.update('reservations', resId, { status: 'checked_in', checkedInAt: new Date().toISOString() });
  store.event?.('reservation.checked_in', { reservation: r });
  return r;
}

/** Check-out. Sisa tagihan bisa dipindah ke piutang usaha (city ledger), mis. tamu korporat. */
export function checkOut(store, resId, { toCityLedger = false } = {}) {
  const r = store.find('reservations', resId);
  if (r.status !== 'checked_in') throw new Error('Tamu belum check-in');
  const f = folio(store, resId);
  if (f.balance > 0 && !toCityLedger) throw new Error(`Masih ada tagihan ${f.balance.toLocaleString('id-ID')}. Terima pembayaran atau pindahkan ke piutang usaha.`);
  if (f.balance > 0 && toCityLedger) {
    postJournal(store, { date: store.settings.businessDate, memo: `Pindah ke city ledger ${r.code}`, ref: r.code, source: 'folio', lines: [{ account: ACC.cityLedger, debit: f.balance }, { account: ACC.guestLedger, credit: f.balance }] });
    store.update('reservations', resId, { cityLedger: f.balance });
  }
  store.update('reservations', resId, { status: 'checked_out', checkedOutAt: new Date().toISOString() });
  store.event?.('reservation.checked_out', { reservation: r, folio: folio(store, resId) });
  store.update('rooms', r.roomId, { hk: 'dirty' });
  return r;
}

export function cancelReservation(store, resId, { noShow = false } = {}) {
  const r = store.find('reservations', resId);
  if (!['confirmed', 'tentative'].includes(r.status)) throw new Error('Hanya reservasi yang belum check-in yang bisa dibatalkan');
  store.update('reservations', resId, { status: noShow ? 'no_show' : 'cancelled', cancelledAt: new Date().toISOString() });
  store.event?.(noShow ? 'reservation.no_show' : 'reservation.cancelled', { reservation: r });
}

/**
 * Night audit: tutup tanggal operasional.
 * 1. Posting tarif kamar untuk setiap tamu menginap (sekali per malam).
 * 2. Tandai no-show untuk kedatangan hari itu yang tidak datang (opsional).
 * 3. Kamar terisi ditandai kotor untuk pembersihan harian.
 * 4. Majukan tanggal operasional.
 */
export function nightAudit(store, { markNoShow = true } = {}) {
  const d = store.settings.businessDate;
  const posted = [];
  for (const r of store.where('reservations', (x) => x.status === 'checked_in')) {
    if (d < r.arrival || d >= r.departure) continue;
    const already = store.all('charges').some((c) => c.resId === r.id && c.type === 'room' && c.date === d && !c.voided);
    if (already) continue;
    const room = store.find('rooms', r.roomId);
    const t = computeTax(r.rate, store.settings.tax);
    const j = postJournal(store, {
      date: d, memo: `Tarif kamar ${room?.number || ''} ${r.code}`, ref: r.code, source: 'night-audit',
      lines: [
        { account: ACC.guestLedger, debit: t.total },
        { account: ACC.roomRevenue, credit: t.base },
        { account: ACC.servicePayable, credit: t.service },
        { account: ACC.taxPayable, credit: t.tax },
      ],
    });
    posted.push(store.insert('charges', { resId: r.id, date: d, type: 'room', desc: `Kamar ${room?.number || ''} malam ${d}`, base: t.base, service: t.service, tax: t.tax, journalId: j.id }));
    if (room) room.hk = 'dirty';
  }
  const noShows = [];
  if (markNoShow) {
    for (const r of store.where('reservations', (x) => ['confirmed', 'tentative'].includes(x.status) && x.arrival <= d)) {
      r.status = 'no_show';
      noShows.push(r);
    }
  }
  const lateCheckout = store.where('reservations', (x) => x.status === 'checked_in' && x.departure <= d);
  store.settings.businessDate = addDays(d, 1);
  store.state.audits = [...(store.state.audits || []), { date: d, at: new Date().toISOString(), posted: posted.length, noShows: noShows.length }];
  for (const r of noShows) store.event?.('reservation.no_show', { reservation: r });
  store.event?.('night_audit.closed', { date: d, roomNightsPosted: posted.length, noShows: noShows.length, nextBusinessDate: store.settings.businessDate });
  return { date: d, posted, noShows, lateCheckout, next: store.settings.businessDate };
}

/** Okupansi, ADR, RevPAR dari tarif kamar yang benar-benar diposting pada periode [from, to). */
export function kpis(store, from, to) {
  const days = eachDay(from, to);
  const sellable = store.all('rooms').filter((r) => !r.ooo).length;
  const available = sellable * days.length;
  const roomCharges = store.all('charges').filter((c) => c.type === 'room' && !c.voided && c.date >= from && c.date < to);
  const sold = roomCharges.length;
  const revenue = roomCharges.reduce((s, c) => s + c.base, 0);
  return {
    days: days.length, available, sold, revenue,
    occupancy: available ? sold / available : 0,
    adr: sold ? revenue / sold : 0,
    revpar: available ? revenue / available : 0,
  };
}

export function arrivalsDepartures(store, date = store.settings.businessDate) {
  const res = store.all('reservations');
  return {
    arrivals: res.filter((r) => r.arrival === date && ['confirmed', 'tentative'].includes(r.status)),
    departures: res.filter((r) => r.status === 'checked_in' && r.departure <= date),
    inHouse: res.filter((r) => r.status === 'checked_in'),
    pending: res.filter((r) => r.status === 'tentative'),
  };
}
