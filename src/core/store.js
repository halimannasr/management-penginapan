/**
 * Lapisan data Wisma.
 *
 * Semua modul membaca dan menulis lewat `Store`, bukan langsung ke penyimpanan.
 * Adapter saat ini: LocalAdapter (localStorage, satu perangkat).
 * Tahap server: ganti dengan adapter yang memanggil API (lihat docs/ARSITEKTUR.md);
 * tampilan dan logika domain tidak perlu diubah.
 */

export const COLLECTIONS = [
  'roomTypes', 'rooms', 'guests', 'reservations', 'charges', 'payments',
  'accounts', 'journals', 'items', 'stockMoves', 'workOrders', 'inspections',
  'employees', 'attendance', 'lostFound',
];

export const SCHEMA_VERSION = 1;

export function newId(prefix = '') {
  const rnd = crypto?.getRandomValues ? Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36).padStart(2, '0')).join('') : Math.random().toString(36).slice(2, 14);
  return `${prefix}${Date.now().toString(36)}${rnd}`.slice(0, 22);
}

export function emptyState() {
  const s = { version: SCHEMA_VERSION, settings: defaultSettings(), counters: {} };
  for (const c of COLLECTIONS) s[c] = [];
  return s;
}

export function defaultSettings() {
  return {
    hotel: { name: '', address: '', phone: '', email: '', lat: null, lng: null, radiusM: 150 },
    tax: { serviceRate: 0, taxRate: 0.1, taxOnService: true },
    businessDate: new Date().toISOString().slice(0, 10),
    checkInTime: '14:00',
    checkOutTime: '12:00',
    shifts: [
      { id: 'pagi', name: 'Pagi', start: '07:00', end: '15:00' },
      { id: 'siang', name: 'Siang', start: '15:00', end: '23:00' },
      { id: 'malam', name: 'Malam', start: '23:00', end: '07:00' },
    ],
    lateToleranceMin: 10,
    attendanceSecret: newId('k'),
    inspectionChecklist: ['Tempat tidur & linen', 'Kamar mandi', 'Amenities lengkap', 'AC & lampu', 'TV & remote', 'Lantai & debu', 'Minibar', 'Bau ruangan'],
    isSample: false,
  };
}

export class LocalAdapter {
  constructor(key = 'wisma:v1', storage = globalThis.localStorage) { this.key = key; this.storage = storage; }
  load() {
    try { const raw = this.storage?.getItem(this.key); return raw ? JSON.parse(raw) : null; } catch { return null; }
  }
  save(state) {
    try { this.storage?.setItem(this.key, JSON.stringify(state)); return true; } catch { return false; }
  }
}

export class MemoryAdapter {
  constructor(initial = null) { this.data = initial; }
  load() { return this.data ? JSON.parse(JSON.stringify(this.data)) : null; }
  save(state) { this.data = JSON.parse(JSON.stringify(state)); return true; }
}

export class Store {
  constructor(adapter = new MemoryAdapter()) {
    this.adapter = adapter;
    const loaded = adapter.load();
    this.state = loaded ? migrate(loaded) : emptyState();
    this.listeners = new Set();
    this.undo = [];
  }

  get settings() { return this.state.settings; }
  all(c) { return this.state[c]; }
  find(c, id) { return this.state[c].find((x) => x.id === id) || null; }
  where(c, fn) { return this.state[c].filter(fn); }

  /** Jalankan perubahan sebagai satu transaksi: disimpan sekali, bisa diurungkan. */
  tx(fn) {
    const snapshot = JSON.stringify(this.state);
    try {
      const result = fn(this);
      this.undo.push(snapshot);
      if (this.undo.length > 15) this.undo.shift();
      this.adapter.save(this.state);
      this.emit();
      return result;
    } catch (e) {
      this.state = JSON.parse(snapshot);
      throw e;
    }
  }

  insert(c, obj) {
    const row = { id: obj.id || newId(c.slice(0, 2)), ...obj };
    this.state[c].push(row);
    return row;
  }
  update(c, id, patch) {
    const row = this.find(c, id);
    if (!row) throw new Error(`${c} ${id} tidak ditemukan`);
    Object.assign(row, patch);
    return row;
  }
  remove(c, id) { this.state[c] = this.state[c].filter((x) => x.id !== id); }

  nextNumber(key, prefix, pad = 4) {
    const n = (this.state.counters[key] || 0) + 1;
    this.state.counters[key] = n;
    return `${prefix}${String(n).padStart(pad, '0')}`;
  }

  undoLast() {
    const prev = this.undo.pop();
    if (!prev) return false;
    this.state = JSON.parse(prev);
    this.adapter.save(this.state);
    this.emit();
    return true;
  }

  replace(state) { this.state = migrate(state); this.adapter.save(this.state); this.emit(); }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { for (const fn of this.listeners) fn(this.state); }
}

function migrate(s) {
  const base = emptyState();
  const out = { ...base, ...s, settings: { ...base.settings, ...(s.settings || {}) } };
  out.settings.hotel = { ...base.settings.hotel, ...(s.settings?.hotel || {}) };
  out.settings.tax = { ...base.settings.tax, ...(s.settings?.tax || {}) };
  for (const c of COLLECTIONS) if (!Array.isArray(out[c])) out[c] = [];
  out.version = SCHEMA_VERSION;
  return out;
}
