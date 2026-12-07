/**
 * Operasional: housekeeping, inspeksi kamar, maintenance (work order), inventaris, barang temuan.
 */
import { ACC, PAYMENT_ACCOUNT, postJournal } from './accounting.js';

// ---------- Housekeeping ----------
export function setHousekeeping(store, roomId, hk, staffName = '') {
  if (!['clean', 'dirty', 'inspected'].includes(hk)) throw new Error('Status kebersihan tidak dikenal');
  return store.update('rooms', roomId, { hk, hkBy: staffName || null, hkAt: new Date().toISOString() });
}

export function assignHousekeeper(store, roomId, staffName) {
  return store.update('rooms', roomId, { hkAssignee: staffName || null });
}

export function setOutOfOrder(store, roomId, ooo, reason = '') {
  const inHouse = store.all('reservations').some((r) => r.roomId === roomId && r.status === 'checked_in');
  if (ooo && inHouse) throw new Error('Kamar masih ditempati tamu');
  return store.update('rooms', roomId, { ooo: !!ooo, oooReason: ooo ? reason : '' });
}

// ---------- Inspeksi ----------
export function recordInspection(store, { roomId, inspector, results, notes = '', date }) {
  const keys = Object.keys(results || {});
  if (!keys.length) throw new Error('Isi hasil pemeriksaan');
  const failed = keys.filter((k) => !results[k]);
  const passed = failed.length === 0;
  const ins = store.insert('inspections', { roomId, inspector, results, notes, date: date || store.settings.businessDate, at: new Date().toISOString(), passed, failed });
  const room = store.find('rooms', roomId);
  const occupied = store.all('reservations').some((r) => r.roomId === roomId && r.status === 'checked_in');
  if (!occupied) room.hk = passed ? 'inspected' : 'dirty';
  return ins;
}

// ---------- Maintenance ----------
export const WO_STATUS = { open: 'Dilaporkan', progress: 'Dikerjakan', waiting: 'Menunggu suku cadang', done: 'Selesai', cancelled: 'Dibatalkan' };
export const PRIORITY = { low: 'Rendah', normal: 'Normal', high: 'Tinggi', urgent: 'Darurat' };

export function createWorkOrder(store, { roomId = null, area = '', title, description = '', priority = 'normal', reporter = '', assignee = '', ooo = false }) {
  if (!title?.trim()) throw new Error('Judul kerusakan wajib diisi');
  if (!roomId && !area.trim()) throw new Error('Pilih kamar atau isi lokasi');
  const wo = store.insert('workOrders', {
    code: store.nextNumber('wo', 'WO-', 4), roomId, area, title: title.trim(), description, priority, reporter, assignee,
    status: 'open', reportedAt: new Date().toISOString(), reportedDate: store.settings.businessDate, cost: 0, history: [],
  });
  if (ooo && roomId) setOutOfOrder(store, roomId, true, `${wo.code}: ${title}`);
  store.event?.('work_order.created', { workOrder: wo });
  return wo;
}

export function updateWorkOrder(store, id, { status, assignee, note }) {
  const wo = store.find('workOrders', id);
  const entry = { at: new Date().toISOString(), status: status || wo.status, note: note || '' };
  if (assignee != null) wo.assignee = assignee;
  if (status) wo.status = status;
  wo.history = [...(wo.history || []), entry];
  return wo;
}

/** Selesaikan work order; biaya dicatat sebagai beban pemeliharaan. */
export function completeWorkOrder(store, id, { cost = 0, method = 'cash', note = '', releaseRoom = true }) {
  const wo = store.find('workOrders', id);
  if (wo.status === 'done') throw new Error('Work order sudah selesai');
  cost = +cost || 0;
  if (cost < 0) throw new Error('Biaya tidak boleh negatif');
  if (cost > 0) {
    const credit = method === 'payable' ? ACC.payable : PAYMENT_ACCOUNT[method] || ACC.cash;
    const j = postJournal(store, { date: store.settings.businessDate, memo: `${wo.code} ${wo.title}`, ref: wo.code, source: 'maintenance', lines: [{ account: ACC.maintenanceExpense, debit: cost }, { account: credit, credit: cost }] });
    wo.journalId = j.id;
  }
  Object.assign(wo, { status: 'done', cost, doneAt: new Date().toISOString(), doneDate: store.settings.businessDate });
  wo.history = [...(wo.history || []), { at: wo.doneAt, status: 'done', note }];
  if (releaseRoom && wo.roomId) {
    const room = store.find('rooms', wo.roomId);
    if (room?.ooo && (room.oooReason || '').startsWith(wo.code)) { room.ooo = false; room.oooReason = ''; room.hk = 'dirty'; }
  }
  store.event?.('work_order.completed', { workOrder: wo });
  return wo;
}

// ---------- Inventaris (rata-rata tertimbang) ----------
export const ITEM_CATEGORIES = ['Amenities', 'Linen', 'Makanan & Minuman', 'Kebersihan', 'Teknik & Suku Cadang', 'Alat Tulis', 'Aset Tetap'];

export function createItem(store, { sku, name, category = 'Amenities', unit = 'pcs', min = 0, location = '' }) {
  if (!name?.trim()) throw new Error('Nama barang wajib diisi');
  return store.insert('items', { sku: sku || store.nextNumber('sku', 'BRG-', 4), name: name.trim(), category, unit, min: +min || 0, location, stock: 0, avgCost: 0 });
}

const EXPENSE_BY_CATEGORY = {
  Amenities: ACC.amenitiesExpense, Linen: ACC.amenitiesExpense, Kebersihan: ACC.amenitiesExpense,
  'Makanan & Minuman': ACC.fnbCost, 'Teknik & Suku Cadang': ACC.maintenanceExpense, 'Alat Tulis': '5-1900',
};

/**
 * Mutasi stok.
 *  in:     pembelian (Dr Persediaan, Kr Kas/Bank/Utang)
 *  out:    pemakaian (Dr Beban sesuai kategori, Kr Persediaan) pada harga rata-rata
 *  adjust: koreksi stok opname (selisih ke beban umum)
 */
export function moveStock(store, itemId, { type, qty, unitCost = 0, method = 'cash', note = '', date, roomId = null }) {
  const item = store.find('items', itemId);
  qty = +qty;
  if (type !== 'adjust' && !(qty > 0)) throw new Error('Jumlah harus lebih dari 0');
  date = date || store.settings.businessDate;
  let journal = null;
  let value = 0;
  if (type === 'in') {
    unitCost = +unitCost;
    if (!(unitCost >= 0)) throw new Error('Harga satuan tidak valid');
    value = Math.round(qty * unitCost);
    const newStock = item.stock + qty;
    item.avgCost = newStock ? (item.stock * item.avgCost + value) / newStock : unitCost;
    item.stock = newStock;
    if (value) {
      const credit = method === 'payable' ? ACC.payable : PAYMENT_ACCOUNT[method] || ACC.cash;
      journal = postJournal(store, { date, memo: `Pembelian ${item.name} ×${qty}`, ref: item.sku, source: 'inventory', lines: [{ account: ACC.inventory, debit: value }, { account: credit, credit: value }] });
    }
  } else if (type === 'out') {
    if (qty > item.stock) throw new Error(`Stok ${item.name} hanya ${item.stock}`);
    value = Math.round(qty * item.avgCost);
    item.stock -= qty;
    if (value) {
      journal = postJournal(store, { date, memo: `Pemakaian ${item.name} ×${qty}`, ref: item.sku, source: 'inventory', lines: [{ account: EXPENSE_BY_CATEGORY[item.category] || '5-1900', debit: value }, { account: ACC.inventory, credit: value }] });
    }
  } else if (type === 'adjust') {
    // qty = stok hasil hitung fisik
    const diff = qty - item.stock;
    value = Math.round(diff * item.avgCost);
    item.stock = qty;
    if (value) {
      journal = postJournal(store, {
        date, memo: `Stok opname ${item.name} (${diff > 0 ? '+' : ''}${diff})`, ref: item.sku, source: 'inventory',
        lines: value > 0 ? [{ account: ACC.inventory, debit: value }, { account: '5-1900', credit: value }] : [{ account: '5-1900', debit: -value }, { account: ACC.inventory, credit: -value }],
      });
    }
  } else throw new Error('Jenis mutasi tidak dikenal');
  if (type !== 'in' && item.min > 0 && item.stock <= item.min) store.event?.('inventory.low_stock', { item: { id: item.id, sku: item.sku, name: item.name, stock: item.stock, min: item.min, unit: item.unit } });
  return store.insert('stockMoves', { itemId, date, type, qty, unitCost: type === 'in' ? unitCost : Math.round(item.avgCost), value, note, roomId, journalId: journal?.id || null });
}

export const stockValue = (store) => store.all('items').reduce((s, i) => s + Math.round(i.stock * i.avgCost), 0);
export const lowStock = (store) => store.all('items').filter((i) => i.min > 0 && i.stock <= i.min);

// ---------- Barang temuan ----------
export function recordLostFound(store, { item, location, foundBy, roomId = null }) {
  if (!item?.trim()) throw new Error('Isi nama barang');
  return store.insert('lostFound', { code: store.nextNumber('lf', 'LF-', 4), item: item.trim(), location, foundBy, roomId, date: store.settings.businessDate, status: 'disimpan' });
}
