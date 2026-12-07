import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store.js';
import { ensureAccounts, trialBalance, incomeStatement, balanceSheet, cashFlow, postJournal, reverseJournal, ledger, computeTax, ACC } from '../src/domain/accounting.js';
import { freeRooms, availability, createReservation, assignRoom, checkIn, checkOut, addCharge, addPayment, folio, nightAudit, kpis, cancelReservation, roomStatus } from '../src/domain/frontoffice.js';
import { createWorkOrder, completeWorkOrder, createItem, moveStock, recordInspection } from '../src/domain/operations.js';
import { distanceM, rotatingCode, verifyCode, clock, importMachineLog, monthlySummary, setManual } from '../src/domain/attendance.js';
import { addDays } from '../src/core/dates.js';

function setup() {
  const s = new Store();
  s.tx(() => {
    ensureAccounts(s);
    s.settings.businessDate = '2027-01-10';
    s.settings.tax = { serviceRate: 0.1, taxRate: 0.1, taxOnService: true };
    s.insert('roomTypes', { id: 'std', code: 'STD', name: 'Standar', capacity: 2, rate: 500000 });
    s.insert('roomTypes', { id: 'dlx', code: 'DLX', name: 'Deluxe', capacity: 2, rate: 800000 });
    for (const n of ['101', '102']) s.insert('rooms', { id: `r${n}`, number: n, typeId: 'std', hk: 'clean' });
    s.insert('rooms', { id: 'r201', number: '201', typeId: 'dlx', hk: 'clean' });
    s.insert('guests', { id: 'g1', name: 'Tamu Satu' });
    s.insert('guests', { id: 'g2', name: 'Tamu Dua' });
    s.insert('guests', { id: 'g3', name: 'Tamu Tiga' });
  });
  return s;
}

test('pajak & service: 500.000 + 10% service + 10% pajak atas (tarif + service)', () => {
  assert.deepEqual(computeTax(500000, { serviceRate: 0.1, taxRate: 0.1, taxOnService: true }), { base: 500000, service: 50000, tax: 55000, total: 605000 });
});

test('ketersediaan mencegah overbooking per tipe kamar', () => {
  const s = setup();
  s.tx(() => {
    createReservation(s, { guestId: 'g1', roomTypeId: 'std', arrival: '2027-01-10', departure: '2027-01-12' });
    createReservation(s, { guestId: 'g2', roomTypeId: 'std', arrival: '2027-01-11', departure: '2027-01-13' });
  });
  assert.equal(availability(s, 'std', '2027-01-11', '2027-01-12'), 0);
  assert.equal(availability(s, 'std', '2027-01-12', '2027-01-13'), 1);
  assert.throws(() => s.tx(() => createReservation(s, { guestId: 'g3', roomTypeId: 'std', arrival: '2027-01-11', departure: '2027-01-12' })), /penuh/);
  assert.equal(s.all('reservations').length, 2, 'transaksi gagal tidak meninggalkan data');
});

test('alur lengkap: deposit → check-in → night audit → biaya → bayar → check-out; pembukuan seimbang', () => {
  const s = setup();
  const r = s.tx(() => createReservation(s, { guestId: 'g1', roomTypeId: 'std', arrival: '2027-01-10', departure: '2027-01-12' }));
  s.tx(() => addPayment(s, r.id, { method: 'transfer', amount: 300000 }));
  assert.throws(() => s.tx(() => checkIn(s, r.id)), /nomor kamar/);
  s.tx(() => { assignRoom(s, r.id, 'r101'); checkIn(s, r.id); });
  assert.equal(roomStatus(s, s.find('rooms', 'r101')).code, 'OC');

  s.tx(() => nightAudit(s));            // malam 10 Jan
  s.tx(() => addCharge(s, r.id, { type: 'laundry', desc: 'Laundry', amount: 50000 }));
  s.tx(() => nightAudit(s));            // malam 11 Jan
  const f = folio(s, r.id);
  assert.equal(f.charges.filter((c) => c.type === 'room').length, 2);
  assert.equal(f.totalCharges, 605000 * 2 + 60500);
  assert.throws(() => s.tx(() => checkOut(s, r.id)), /Masih ada tagihan/);
  s.tx(() => addPayment(s, r.id, { method: 'cash', amount: f.balance }));
  s.tx(() => checkOut(s, r.id));
  assert.equal(s.find('rooms', 'r101').hk, 'dirty');

  const tb = trialBalance(s);
  assert.ok(tb.balanced);
  const bal = (code) => ledger(s, code).closing;
  assert.equal(bal(ACC.guestLedger), 0, 'piutang tamu lunas');
  assert.equal(bal(ACC.deposit), 0, 'deposit sudah diterapkan');
  assert.equal(bal(ACC.roomRevenue), 1000000);
  assert.equal(bal(ACC.taxPayable), 110000 + 5500);
  const is = incomeStatement(s, '2027-01-01', '2027-01-31');
  assert.equal(is.totalRevenue, 1050000);
  const bs = balanceSheet(s, '2027-01-31');
  assert.ok(bs.balanced, `aset ${bs.totalAssets} = kewajiban ${bs.totalLiabilities} + ekuitas ${bs.totalEquity}`);
  const cf = cashFlow(s, '2027-01-01', '2027-01-31');
  assert.equal(cf.closing, bal(ACC.cash) + bal(ACC.bank));
});

test('night audit tidak memposting dua kali dan menandai no-show', () => {
  const s = setup();
  const a = s.tx(() => createReservation(s, { guestId: 'g1', roomTypeId: 'dlx', roomId: 'r201', arrival: '2027-01-10', departure: '2027-01-11' }));
  const b = s.tx(() => createReservation(s, { guestId: 'g2', roomTypeId: 'std', arrival: '2027-01-10', departure: '2027-01-11' }));
  s.tx(() => checkIn(s, a.id));
  const res = s.tx(() => nightAudit(s));
  assert.equal(res.posted.length, 1);
  assert.equal(res.noShows.length, 1);
  assert.equal(s.find('reservations', b.id).status, 'no_show');
  assert.equal(s.settings.businessDate, '2027-01-11');
  const k = kpis(s, '2027-01-10', '2027-01-11');
  assert.equal(k.sold, 1);
  assert.equal(k.available, 3);
  assert.equal(Math.round(k.occupancy * 100), 33);
  assert.equal(k.adr, 800000);
});

test('check-out ke city ledger memindahkan saldo ke piutang usaha', () => {
  const s = setup();
  const r = s.tx(() => createReservation(s, { guestId: 'g1', roomTypeId: 'std', roomId: 'r102', arrival: '2027-01-10', departure: '2027-01-11', source: 'Korporat' }));
  s.tx(() => { checkIn(s, r.id); nightAudit(s); checkOut(s, r.id, { toCityLedger: true }); });
  assert.equal(ledger(s, ACC.cityLedger).closing, 605000);
  assert.equal(ledger(s, ACC.guestLedger).closing, 0);
});

test('pembatalan dan kamar yang sama tidak bisa dipakai dua tamu', () => {
  const s = setup();
  const r = s.tx(() => createReservation(s, { guestId: 'g1', roomTypeId: 'std', roomId: 'r101', arrival: '2027-01-10', departure: '2027-01-12' }));
  assert.throws(() => s.tx(() => createReservation(s, { guestId: 'g2', roomTypeId: 'std', roomId: 'r101', arrival: '2027-01-11', departure: '2027-01-13' })), /terpakai/);
  s.tx(() => cancelReservation(s, r.id));
  s.tx(() => createReservation(s, { guestId: 'g2', roomTypeId: 'std', roomId: 'r101', arrival: '2027-01-11', departure: '2027-01-13' }));
});

test('jurnal harus seimbang; pembalikan menetralkan', () => {
  const s = setup();
  assert.throws(() => s.tx(() => postJournal(s, { date: '2027-01-10', memo: 'x', lines: [{ account: ACC.cash, debit: 100 }, { account: '3-1000', credit: 90 }] })), /tidak seimbang/);
  const j = s.tx(() => postJournal(s, { date: '2027-01-10', memo: 'Setoran modal', lines: [{ account: ACC.cash, debit: 1000000 }, { account: '3-1000', credit: 1000000 }] }));
  s.tx(() => reverseJournal(s, j.id, '2027-01-11'));
  assert.equal(ledger(s, ACC.cash).closing, 0);
  assert.throws(() => s.tx(() => reverseJournal(s, j.id, '2027-01-11')), /sudah dibalik/);
});

test('inventaris: rata-rata tertimbang, pemakaian ke beban, stok opname', () => {
  const s = setup();
  const it = s.tx(() => createItem(s, { name: 'Sabun batang', category: 'Amenities', unit: 'pcs', min: 50 }));
  s.tx(() => moveStock(s, it.id, { type: 'in', qty: 100, unitCost: 1000 }));
  s.tx(() => moveStock(s, it.id, { type: 'in', qty: 100, unitCost: 2000 }));
  assert.equal(it.avgCost, 1500);
  s.tx(() => moveStock(s, it.id, { type: 'out', qty: 40 }));
  assert.equal(it.stock, 160);
  assert.equal(ledger(s, ACC.amenitiesExpense).closing, 60000);
  assert.throws(() => s.tx(() => moveStock(s, it.id, { type: 'out', qty: 500 })), /Stok/);
  s.tx(() => moveStock(s, it.id, { type: 'adjust', qty: 150 }));
  assert.equal(s.find('items', it.id).stock, 150, 'baca ulang: transaksi gagal sebelumnya memulihkan state');
  assert.equal(ledger(s, ACC.inventory).closing, 150 * 1500);
  assert.ok(trialBalance(s).balanced);
});

test('work order: kamar OOO lalu dilepas saat selesai, biaya jadi beban', () => {
  const s = setup();
  const wo = s.tx(() => createWorkOrder(s, { roomId: 'r102', title: 'AC tidak dingin', priority: 'high', ooo: true }));
  assert.equal(s.find('rooms', 'r102').ooo, true);
  assert.equal(availability(s, 'std', '2027-01-10', '2027-01-11'), 1);
  s.tx(() => completeWorkOrder(s, wo.id, { cost: 350000, method: 'cash' }));
  assert.equal(s.find('rooms', 'r102').ooo, false);
  assert.equal(ledger(s, ACC.maintenanceExpense).closing, 350000);
});

test('inspeksi: lolos → siap jual, gagal → kotor', () => {
  const s = setup();
  s.tx(() => recordInspection(s, { roomId: 'r101', inspector: 'Supervisor', results: { kasur: true, kamarMandi: true } }));
  assert.equal(s.find('rooms', 'r101').hk, 'inspected');
  s.tx(() => recordInspection(s, { roomId: 'r101', inspector: 'Supervisor', results: { kasur: true, kamarMandi: false } }));
  assert.equal(s.find('rooms', 'r101').hk, 'dirty');
});

test('absensi: jarak, kode berputar, masuk/pulang, impor mesin, rekap', async () => {
  assert.ok(Math.abs(distanceM(-6.2, 106.8, -6.201, 106.8) - 111) <= 1);
  const code = await rotatingCode('rahasia', 1_800_000_000_000);
  assert.match(code, /^\d{6}$/);
  assert.ok(await verifyCode('rahasia', code, 1_800_000_000_000 + 30_000));
  assert.ok(!(await verifyCode('rahasia', code, 1_800_000_000_000 + 200_000)));

  const s = setup();
  s.tx(() => {
    s.settings.hotel = { ...s.settings.hotel, lat: -6.9, lng: 106.9, radiusM: 150 };
    s.insert('employees', { id: 'e1', nip: '1001', name: 'Pegawai A', shiftId: 'pagi', active: true });
    s.insert('employees', { id: 'e2', nip: '1002', name: 'Pegawai B', shiftId: 'pagi', active: true });
  });
  assert.throws(() => s.tx(() => clock(s, 'e1', { date: '2027-01-10', time: '07:00', method: 'selfie', lat: -6.95, lng: 106.9 })), /dari hotel/);
  const a = s.tx(() => clock(s, 'e1', { date: '2027-01-10', time: '07:25', method: 'selfie', lat: -6.9001, lng: 106.9 }));
  assert.equal(a.action, 'in');
  const b = s.tx(() => clock(s, 'e1', { date: '2027-01-10', time: '15:05', method: 'qr' }));
  assert.equal(b.action, 'out');
  const imp = s.tx(() => importMachineLog(s, '1002,2027-01-11 06:58\n1002,2027-01-11 15:02\n9999,2027-01-11 07:00\n1001\t11/01/2027 07:05'));
  assert.equal(imp.imported, 2);
  assert.deepEqual(imp.unknownIds, ['9999']);
  s.tx(() => setManual(s, { empId: 'e2', date: '2027-01-12', status: 'sakit', note: 'surat dokter' }));
  const sum = monthlySummary(s, '2027-01-01', '2027-02-01');
  const A = sum.find((x) => x.employee.id === 'e1');
  const B = sum.find((x) => x.employee.id === 'e2');
  assert.equal(A.hadir, 2);
  assert.equal(A.terlambat, 1);
  assert.equal(A.menitTerlambat, 25);
  assert.equal(A.tanpaPulang, 1);
  assert.equal(B.sakit, 1);
});

test('data contoh: buku seimbang, kas cocok, tidak ada stok minus', async () => {
  const { buildSample } = await import('../src/domain/sample.js');
  const A = await import('../src/domain/accounting.js');
  const { Store, MemoryAdapter } = await import('../src/core/store.js');
  for (const day of ['2027-01-20', '2027-03-01']) {
    const s = new Store(new MemoryAdapter(buildSample(day)));
    assert.equal(s.settings.businessDate, day);
    assert.ok(A.trialBalance(s, day).balanced);
    assert.ok(A.balanceSheet(s, day).balanced);
    const cf = A.cashFlow(s, '2000-01-01', day);
    assert.equal(cf.closing, A.ledger(s, '1-1100').closing + A.ledger(s, '1-1200').closing);
    assert.ok(s.all('items').every((i) => i.stock >= 0));
    assert.ok(s.all('reservations').some((r) => r.status === 'checked_in'));
  }
});

test('kode QR bisa dibentuk untuk teks presensi', async () => {
  const { qrMatrix } = await import('../src/ui/qr.js');
  assert.equal(qrMatrix('WISMA-123456').length, 21);
  assert.equal(qrMatrix('x'.repeat(60)).length, 33);
  assert.throws(() => qrMatrix('x'.repeat(200)));
});

test('tamu yang lewat jadwal keluar tetap menempati kamar', async () => {
  const { buildSample } = await import('../src/domain/sample.js');
  const { Store, MemoryAdapter } = await import('../src/core/store.js');
  const s = new Store(new MemoryAdapter(buildSample('2027-01-20')));
  const bd = s.settings.businessDate;
  const over = s.all('reservations').filter((r) => r.status === 'checked_in' && r.departure <= bd);
  for (const r of over) assert.ok(!freeRooms(s, null, bd, addDays(bd, 1)).some((x) => x.id === r.roomId));
});

test('integrasi: peristiwa terkirim ke webhook dengan tanda tangan HMAC yang benar', async () => {
  const I = await import('../src/domain/integrations.js');
  const { createHmac } = await import('node:crypto');
  const s = setup();
  const sent = [];
  const fakeFetch = async (url, opt) => { sent.push({ url, opt }); return { ok: true, status: 200 }; };
  const w = s.tx(() => I.saveWebhook(s, { url: 'https://contoh.invalid/hook', events: ['reservation.created', 'reservation.checked_in'] }));
  I.startWebhooks(s, { fetchImpl: fakeFetch });
  const g = s.tx(() => s.insert('guests', { name: 'Uji Webhook', phone: '0811' }));
  s.tx(() => createReservation(s, { guestId: g.id, roomTypeId: 'std', arrival: s.settings.businessDate, departure: addDays(s.settings.businessDate, 2) }));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sent.length, 1);
  const body = sent[0].opt.body;
  const msg = JSON.parse(body);
  assert.equal(msg.event, 'reservation.created');
  assert.equal(msg.data.guest.name, 'Uji Webhook');
  const expected = createHmac('sha256', w.secret).update(body).digest('hex');
  assert.equal(sent[0].opt.headers['X-Wisma-Signature'], `sha256=${expected}`);
  assert.equal(s.state.integrationLog[0].ok, true);
  // transaksi gagal tidak mengirim peristiwa
  assert.throws(() => s.tx(() => { createReservation(s, { guestId: g.id, roomTypeId: 'std', arrival: s.settings.businessDate, departure: addDays(s.settings.businessDate, 1) }); throw new Error('batal'); }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.length, 1);
});

test('integrasi: impor dan ekspor iCal', async () => {
  const I = await import('../src/domain/integrations.js');
  const s = setup();
  const bd = s.settings.businessDate;
  const d = (n) => addDays(bd, n).replace(/-/g, '');
  const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a1@ota\r\nDTSTART;VALUE=DATE:${d(1)}\r\nDTEND;VALUE=DATE:${d(3)}\r\nSUMMARY:Reserved\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a2@ota\r\nDTSTART;VALUE=DATE:${d(-5)}\r\nDTEND;VALUE=DATE:${d(-3)}\r\nSUMMARY:Lama\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  const r1 = s.tx(() => I.importIcs(s, ics, { roomTypeId: 'std', source: 'OTA' }));
  assert.equal(r1.created, 1); assert.equal(r1.past, 1);
  const r2 = s.tx(() => I.importIcs(s, ics, { roomTypeId: 'std' }));
  assert.equal(r2.created, 0); assert.equal(r2.skipped, 1);
  const out = I.exportIcs(s, { roomTypeId: 'std' });
  assert.match(out, new RegExp(`DTSTART;VALUE=DATE:${d(1)}`));
  assert.doesNotMatch(out, /Reserved|Tamu/);
  assert.equal(I.parseIcs(out).length, 1);
  assert.equal(I.paymentLink('https://pay.invalid/?ref={kode}&amt={total}', { code: 'R00001', total: 770000.4 }), 'https://pay.invalid/?ref=R00001&amt=770000');
});
