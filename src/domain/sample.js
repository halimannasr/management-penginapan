/**
 * Data contoh: hotel rekaan dengan riwayat 3 minggu, dibangun lewat fungsi domain yang sama
 * (reservasi, check-in, night audit, pembayaran, inventaris, maintenance, absensi),
 * sehingga semua jurnal dan laporan konsisten seperti pemakaian sungguhan.
 */
import { emptyState } from '../core/store.js';
import { addDays } from '../core/dates.js';
import { ensureAccounts, postJournal, ACC } from './accounting.js';
import { createReservation, assignRoom, freeRooms, checkIn, checkOut, addPayment, addCharge, nightAudit, folio, cancelReservation } from './frontoffice.js';
import { createItem, moveStock, createWorkOrder, completeWorkOrder, updateWorkOrder, recordInspection, recordLostFound, setHousekeeping } from './operations.js';
import { setManual } from './attendance.js';

function rng(seed) { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; }

const FIRST = ['Ahmad', 'Siti', 'Budi', 'Dewi', 'Rizki', 'Nur', 'Fajar', 'Laila', 'Hendra', 'Maya', 'Yusuf', 'Rina', 'Dimas', 'Aisyah', 'Galih', 'Putri', 'Arif', 'Wulan', 'Bayu', 'Fitri'];
const LAST = ['Pratama', 'Lestari', 'Santoso', 'Hidayat', 'Rahmawati', 'Saputra', 'Kurniawan', 'Wijaya', 'Nugroho', 'Maharani', 'Ramadhan', 'Setiawan'];

export function buildSample(today = new Date().toISOString().slice(0, 10)) {
  // Riwayat mulai awal bulan lalu agar laporan bulan lalu utuh dan bulan berjalan terisi.
  const [ty, tm] = today.split('-').map(Number);
  const firstPrev = new Date(Date.UTC(ty, tm - 2, 1)).toISOString().slice(0, 10);
  const days = Math.round((Date.parse(today) - Date.parse(firstPrev)) / 864e5);
  const r = rng(20270101);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const state = emptyState();
  const start = addDays(today, -days);
  Object.assign(state.settings, { businessDate: start, isSample: true });
  Object.assign(state.settings.hotel, { name: 'Wisma Contoh', address: 'Jl. Contoh No. 1, Yogyakarta', phone: '0274-000000', email: 'reservasi@contoh.invalid', lat: -7.7956, lng: 110.3695, radiusM: 150 });
  state.settings.tax.serviceRate = 0;

  // Store sederhana di atas state ini (tanpa adapter).
  const s = {
    state, undo: [],
    get settings() { return state.settings; },
    all: (c) => state[c], find: (c, id) => state[c].find((x) => x.id === id) || null, where: (c, fn) => state[c].filter(fn),
    insert(c, o) { const row = { id: o.id || `${c.slice(0, 2)}${state[c].length + 1}x${Math.floor(r() * 1e6).toString(36)}`, ...o }; state[c].push(row); return row; },
    update(c, id, p) { const row = this.find(c, id); Object.assign(row, p); return row; },
    remove(c, id) { state[c] = state[c].filter((x) => x.id !== id); },
    nextNumber(k, prefix, pad = 4) { const n = (state.counters[k] || 0) + 1; state.counters[k] = n; return `${prefix}${String(n).padStart(pad, '0')}`; },
    tx(fn) { return fn(this); },
  };
  ensureAccounts(s);

  const types = [
    { id: 'std', code: 'STD', name: 'Standar', rate: 350000, capacity: 2, description: 'Kasur double, kamar mandi shower, AC, TV.' },
    { id: 'twn', code: 'TWN', name: 'Twin', rate: 380000, capacity: 2, description: 'Dua kasur single, cocok untuk rekan kerja atau keluarga kecil.' },
    { id: 'dlx', code: 'DLX', name: 'Deluxe', rate: 520000, capacity: 3, description: 'Lebih luas, meja kerja, sarapan untuk dua orang.' },
    { id: 'fam', code: 'FAM', name: 'Keluarga', rate: 780000, capacity: 4, description: 'Dua kamar tidur tersambung, untuk 4 orang.' },
  ];
  types.forEach((t) => s.insert('roomTypes', t));
  const layout = [['std', 8], ['twn', 6], ['dlx', 6], ['fam', 2]];
  let floor = 1; let n = 1;
  for (const [typeId, count] of layout) for (let i = 0; i < count; i++) {
    if (n > 8) { floor++; n = 1; }
    s.insert('rooms', { number: `${floor}${String(n).padStart(2, '0')}`, floor, typeId, hk: 'inspected', ooo: false });
    n++;
  }

  // Modal awal dan aset.
  postJournal(s, { date: start, memo: 'Setoran modal awal', source: 'quick', lines: [{ account: ACC.bank, debit: 400000000 }, { account: '3-1000', credit: 400000000 }] });
  postJournal(s, { date: start, memo: 'Pembelian perabot kamar', source: 'quick', lines: [{ account: '1-2100', debit: 180000000 }, { account: ACC.bank, credit: 180000000 }] });
  postJournal(s, { date: start, memo: 'Kas kecil resepsionis', source: 'quick', lines: [{ account: ACC.cash, debit: 5000000 }, { account: ACC.bank, credit: 5000000 }] });

  // Pegawai.
  const emps = [
    ['Rahmat Hidayat', 'Manajemen', 'General Manager', 'pagi'], ['Sari Utami', 'Front Office', 'Resepsionis', 'pagi'], ['Dodi Saputra', 'Front Office', 'Resepsionis', 'siang'],
    ['Agus Salim', 'Front Office', 'Night auditor', 'malam'], ['Lina Marlina', 'Housekeeping', 'Room attendant', 'pagi'], ['Wawan Setiadi', 'Housekeeping', 'Room attendant', 'pagi'],
    ['Tuti Handayani', 'Housekeeping', 'Supervisor HK', 'pagi'], ['Joko Susilo', 'Teknik', 'Teknisi', 'pagi'], ['Eka Prasetya', 'Keuangan', 'Akuntan', 'pagi'], ['Bambang Irawan', 'Keamanan', 'Satpam', 'malam'],
  ].map(([name, dept, position, shiftId], i) => s.insert('employees', { name, dept, position, shiftId, nip: String(1001 + i), pin: String(1001 + i).slice(-4).padStart(4, '0'), passkeys: [], active: true }));

  // Inventaris.
  const items = [
    ['Sabun batang 25 g', 'Amenities', 'pcs', 100, 1800, 400], ['Sampo sachet', 'Amenities', 'pcs', 100, 1200, 400], ['Sikat gigi + pasta', 'Amenities', 'set', 80, 3500, 300],
    ['Air mineral 600 ml', 'Makanan & Minuman', 'botol', 120, 2500, 480], ['Sprei double', 'Linen', 'lembar', 30, 145000, 60], ['Handuk mandi', 'Linen', 'lembar', 40, 65000, 90],
    ['Cairan pembersih lantai', 'Kebersihan', 'liter', 10, 18000, 40], ['Lampu LED 9 W', 'Teknik & Suku Cadang', 'pcs', 10, 32000, 12], ['Freon R32', 'Teknik & Suku Cadang', 'kg', 2, 250000, 3],
  ].map(([name, category, unit, min, cost, qty]) => { const it = createItem(s, { name, category, unit, min }); moveStock(s, it.id, { type: 'in', qty, unitCost: cost, method: 'transfer', date: start, note: 'Stok awal' }); return it; });

  // Tamu.
  const guests = Array.from({ length: 46 }, (_, i) => s.insert('guests', { name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`, phone: `08${String(1200000000 + Math.floor(r() * 8e8))}`.slice(0, 12), email: '', idNo: '', createdAt: `${start}T08:00:00Z` }));
  const sources = ['Walk-in', 'Telepon/WA', 'Website', 'OTA', 'OTA', 'Korporat'];
  let gi = 0;
  const book = (arrival, nights, typeId, status = 'confirmed') => {
    const free = freeRooms(s, typeId, arrival, addDays(arrival, nights));
    if (!free.length) return null;
    const g = guests[gi++ % guests.length];
    const src = pick(sources);
    let res;
    try { res = createReservation(s, { guestId: g.id, roomTypeId: typeId, arrival, departure: addDays(arrival, nights), adults: 2, source: src, status, rate: src === 'Korporat' ? Math.round(types.find((t) => t.id === typeId).rate * 0.85) : undefined }); } catch { return null; }
    const made = addDays(arrival, -Math.floor(r() * 10));
    res.createdAt = `${made < s.settings.businessDate ? made : s.settings.businessDate}T09:00:00Z`;
    if (r() < 0.8) assignRoom(s, res.id, free[0].id);
    if (r() < 0.35 && status === 'confirmed') addPayment(s, res.id, { method: 'transfer', amount: Math.round(res.rate * 1.1), date: res.createdAt.slice(0, 10) });
    return res;
  };

  // Simulasi hari demi hari.
  for (let d = start; d < today; d = addDays(d, 1)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    const demand = dow === 5 || dow === 6 ? 9 : 5;
    for (let k = 0; k < demand; k++) book(d, 1 + Math.floor(r() * 3), pick(['std', 'std', 'twn', 'dlx', 'dlx', 'fam']));
    // Kedatangan hari ini: sebagian kecil batal/no-show, sisanya check-in.
    for (const res of s.where('reservations', (x) => x.arrival === d && ['confirmed', 'tentative'].includes(x.status))) {
      const roll = r();
      if (roll < 0.05) { cancelReservation(s, res.id); continue; }
      if (roll < 0.08) continue; // akan jadi no-show di night audit
      if (!res.roomId) { const f = freeRooms(s, res.roomTypeId, res.arrival, res.departure, res.id); if (!f.length) { cancelReservation(s, res.id); continue; } assignRoom(s, res.id, f[0].id); }
      try { checkIn(s, res.id); } catch { cancelReservation(s, res.id); }
    }
    // Tagihan tambahan sesekali.
    for (const res of s.where('reservations', (x) => x.status === 'checked_in')) {
      if (r() < 0.15) addCharge(s, res.id, { type: 'fnb', desc: 'Makan malam', amount: 85000 + Math.floor(r() * 4) * 25000, date: d });
      if (r() < 0.08) addCharge(s, res.id, { type: 'laundry', desc: 'Laundry', amount: 45000, date: d });
    }
    // Pemakaian amenities harian.
    const occ = s.where('reservations', (x) => x.status === 'checked_in').length;
    for (const it of [items[0], items[1], items[3]]) { const cur = s.find('items', it.id); if (cur.stock < occ * 2 + cur.min) moveStock(s, it.id, { type: 'in', qty: cur.min * 4, unitCost: Math.round(cur.avgCost), method: 'payable', date: d, note: 'Pembelian rutin' }); }
    if (occ) { moveStock(s, items[0].id, { type: 'out', qty: occ, date: d }); moveStock(s, items[1].id, { type: 'out', qty: occ, date: d }); moveStock(s, items[3].id, { type: 'out', qty: occ * 2, date: d }); }
    // Housekeeping membersihkan kamar kotor.
    for (const room of s.all('rooms')) if (room.hk === 'dirty' && r() < 0.9) setHousekeeping(s, room.id, r() < 0.5 ? 'inspected' : 'clean', pick(['Lina Marlina', 'Wawan Setiadi']));
    // Absensi pegawai.
    for (const e of emps) {
      const roll = r();
      if (roll < 0.04) setManual(s, { empId: e.id, date: d, status: 'sakit', note: 'Surat dokter' });
      else if (roll < 0.06) setManual(s, { empId: e.id, date: d, status: 'izin' });
      else if (dow === 0 && e.dept === 'Keuangan') setManual(s, { empId: e.id, date: d, status: 'libur' });
      else {
        const sh = state.settings.shifts.find((x) => x.id === e.shiftId);
        const [hh, mm] = sh.start.split(':').map(Number);
        const late = r() < 0.12 ? 12 + Math.floor(r() * 25) : -Math.floor(r() * 15);
        const t = hh * 60 + mm + late; const tin = `${String(Math.floor(((t + 1440) % 1440) / 60)).padStart(2, '0')}:${String(((t % 60) + 60) % 60).padStart(2, '0')}`;
        const [eh, em] = sh.end.split(':').map(Number);
        const tout = `${String(eh).padStart(2, '0')}:${String(em + Math.floor(r() * 9)).padStart(2, '0')}`;
        const method = pick(['machine', 'machine', 'selfie', 'qr', 'passkey']);
        s.insert('attendance', { empId: e.id, date: d, in: tin, out: tout, method, status: 'hadir', source: method, distance: method === 'selfie' ? Math.floor(r() * 80) : null });
      }
    }
    // Check-out tamu yang jatuh tempo besok pagi (sebelum night audit, untuk tanggal keluar = besok, dilakukan di hari berikutnya).
    // Biaya rutin: listrik tanggal 10, gaji/komisi/penyusutan di akhir bulan.
    if (d.endsWith('-10')) { const bill = 9400000 + Math.floor(r() * 8) * 100000; postJournal(s, { date: d, memo: 'Tagihan listrik, air & gas', source: 'quick', lines: [{ account: '5-1400', debit: bill }, { account: ACC.bank, credit: bill }] }); }
    if (addDays(d, 1).endsWith('-01')) {
      postJournal(s, { date: d, memo: 'Gaji & tunjangan pegawai', source: 'quick', lines: [{ account: '5-1100', debit: 52000000 }, { account: ACC.bank, credit: 52000000 }] });
      postJournal(s, { date: d, memo: 'Komisi OTA', source: 'quick', lines: [{ account: '5-1500', debit: 4300000 }, { account: ACC.payable, credit: 4300000 }] });
      postJournal(s, { date: d, memo: 'Penyusutan perabot', source: 'quick', lines: [{ account: '5-1600', debit: 3000000 }, { account: '1-2900', credit: 3000000 }] });
      postJournal(s, { date: d, memo: 'Belanja kantor & administrasi', source: 'quick', lines: [{ account: '5-1900', debit: 2150000 }, { account: ACC.cash, credit: 2150000 }] });
    }
    nightAudit(s, { markNoShow: true });
    const bd = s.settings.businessDate;
    for (const res of s.where('reservations', (x) => x.status === 'checked_in' && x.departure <= bd && bd < today)) {
      const f = folio(s, res.id);
      const isCorp = res.source === 'Korporat';
      if (f.balance > 0 && !isCorp) addPayment(s, res.id, { method: pick(['cash', 'transfer', 'card', 'qris']), amount: f.balance, date: bd });
      checkOut(s, res.id, { toCityLedger: isCorp && f.balance > 0 });
    }
  }

  // Reservasi mendatang.
  for (let i = 0; i < 14; i++) book(addDays(today, Math.floor(r() * 10)), 1 + Math.floor(r() * 3), pick(['std', 'twn', 'dlx', 'fam']), r() < 0.25 ? 'tentative' : 'confirmed');

  // Maintenance & inspeksi.
  const rooms = s.all('rooms');
  const w1 = createWorkOrder(s, { roomId: rooms[3].id, title: 'AC tidak dingin', description: 'Tamu mengeluh AC hanya meniup angin.', priority: 'high', reporter: 'Sari Utami', assignee: 'Joko Susilo' });
  completeWorkOrder(s, w1.id, { cost: 350000, method: 'cash', note: 'Isi freon dan bersihkan filter' });
  const w2 = createWorkOrder(s, { roomId: rooms[12].id, title: 'Kran wastafel bocor', priority: 'normal', reporter: 'Lina Marlina', assignee: 'Joko Susilo' });
  updateWorkOrder(s, w2.id, { status: 'waiting', note: 'Menunggu kran pengganti' });
  const freeNow = rooms.filter((x) => !s.all('reservations').some((res) => res.roomId === x.id && ['checked_in', 'confirmed', 'tentative'].includes(res.status)));
  if (freeNow[0]) createWorkOrder(s, { roomId: freeNow[0].id, title: 'Plafon kamar mandi rembes', priority: 'urgent', reporter: 'Tuti Handayani', ooo: true });
  createWorkOrder(s, { area: 'Lobi', title: 'Lampu teras mati 2 titik', priority: 'low', reporter: 'Bambang Irawan' });
  const checklist = state.settings.inspectionChecklist;
  recordInspection(s, { roomId: rooms[1].id, inspector: 'Tuti Handayani', results: Object.fromEntries(checklist.map((c) => [c, true])), date: addDays(today, -1) });
  recordInspection(s, { roomId: rooms[9].id, inspector: 'Tuti Handayani', results: Object.fromEntries(checklist.map((c, i) => [c, i !== 2])), notes: 'Amenities kurang sikat gigi', date: addDays(today, -1) });
  recordLostFound(s, { item: 'Charger laptop hitam', location: 'Kamar 205', foundBy: 'Wawan Setiadi' });

  s.settings.businessDate = today;
  state.audits = state.audits || [];
  return state;
}
