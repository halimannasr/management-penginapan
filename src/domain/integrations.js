/**
 * Integrasi dengan aplikasi lain.
 *
 * Versi tanpa server bisa:
 *  - mengirim webhook (HTTP POST) untuk setiap peristiwa: n8n, Make, Zapier, Google Apps Script,
 *    server sendiri, aplikasi akuntansi yayasan/kantor pusat, dll.
 *  - membaca dan membuat kalender iCal (.ics) untuk sinkron ketersediaan dengan OTA,
 *  - mengekspor jurnal dan data mentah dalam format terbuka,
 *  - menampilkan instruksi pembayaran (rekening, QRIS statis, link pembayaran) di halaman booking.
 *
 * Yang butuh server (lihat docs/INTEGRASI.md): payment gateway otomatis dengan server key,
 * menerima webhook dari luar, dan REST API untuk aplikasi lain.
 */
import { newId } from '../core/store.js';
import { addDays } from '../core/dates.js';
import { createReservation, folio, estimate } from './frontoffice.js';

export const EVENTS = {
  'reservation.created': 'Reservasi baru',
  'reservation.updated': 'Reservasi diubah / dikonfirmasi',
  'reservation.cancelled': 'Reservasi dibatalkan',
  'reservation.no_show': 'Tamu tidak datang',
  'reservation.checked_in': 'Check-in',
  'reservation.checked_out': 'Check-out',
  'payment.received': 'Pembayaran / deposit diterima',
  'night_audit.closed': 'Night audit selesai',
  'work_order.created': 'Laporan kerusakan baru',
  'work_order.completed': 'Perbaikan selesai',
  'inventory.low_stock': 'Stok di bawah minimum',
  'attendance.recorded': 'Presensi pegawai',
  'attendance.imported': 'Impor log mesin fingerprint',
  'journal.posted': 'Jurnal diposting',
};

export function defaultIntegrations() {
  return { webhooks: [] };
}

export function defaultPayment() {
  return { enabled: false, depositPct: 0, bankAccounts: '', qrisImage: null, payLink: '', note: '' };
}

function integ(store) {
  store.settings.integrations ||= defaultIntegrations();
  return store.settings.integrations;
}

// ---------- Webhook ----------
export function saveWebhook(store, input) {
  const url = String(input.url || '').trim();
  if (!/^https:\/\/|^http:\/\/localhost/.test(url)) throw new Error('URL webhook harus diawali https://');
  const list = integ(store).webhooks;
  const events = Array.isArray(input.events) && input.events.length ? input.events : ['*'];
  const data = { name: (input.name || '').trim() || new URL(url).host, url, mode: input.mode === 'simple' ? 'simple' : 'json', events, active: input.active !== false };
  if (input.id) {
    const w = list.find((x) => x.id === input.id);
    if (!w) throw new Error('Webhook tidak ditemukan');
    return Object.assign(w, data);
  }
  const w = { id: newId('wh'), secret: randomSecret(), createdAt: new Date().toISOString(), ...data };
  list.push(w);
  return w;
}

export function removeWebhook(store, id) {
  const i = integ(store);
  i.webhooks = i.webhooks.filter((w) => w.id !== id);
}

export function randomSecret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sign(secret, body) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Lengkapi data peristiwa dengan nama tamu, kamar, dan tipe agar penerima tidak perlu bertanya balik. */
export function enrich(store, ev) {
  const d = structuredClone(ev.data);
  const res = d?.reservation;
  if (res) {
    const g = store.find('guests', res.guestId);
    const room = res.roomId ? store.find('rooms', res.roomId) : null;
    const type = store.find('roomTypes', res.roomTypeId);
    d.guest = g ? { id: g.id, name: g.name, phone: g.phone || '', email: g.email || '' } : null;
    d.room = room ? { id: room.id, number: room.number } : null;
    d.roomType = type ? { id: type.id, code: type.code, name: type.name } : null;
    d.estimate = estimate(store, res.rate, res.arrival, res.departure).total;
    if (store.find('reservations', res.id)) d.balance = folio(store, res.id).balance;
  }
  return d;
}

export function envelope(store, ev) {
  return { id: ev.id, event: ev.type, createdAt: ev.at, hotel: { name: store.settings.hotel.name || '' }, data: enrich(store, ev) };
}

/** Kirim satu peristiwa ke satu webhook. */
export async function deliver(store, webhook, ev, fetchImpl = globalThis.fetch) {
  const body = JSON.stringify(envelope(store, ev));
  const sig = await sign(webhook.secret, body);
  try {
    if (webhook.mode === 'simple') {
      // Mode sederhana untuk penerima tanpa CORS (mis. Google Apps Script): status balasan tidak bisa dibaca.
      const u = new URL(webhook.url);
      u.searchParams.set('wisma_signature', sig);
      await fetchImpl(u.toString(), { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body });
      return { ok: true, status: 'terkirim', body };
    }
    const r = await fetchImpl(webhook.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Wisma-Event': ev.type, 'X-Wisma-Delivery': ev.id, 'X-Wisma-Signature': `sha256=${sig}` },
      body,
    });
    return { ok: r.ok, status: String(r.status), body };
  } catch (e) {
    return { ok: false, status: 'gagal', error: e.message || String(e), body };
  }
}

const wants = (w, type) => w.active && (w.events.includes('*') || w.events.includes(type));

function pushLog(store, entry) {
  store.state.integrationLog = [entry, ...(store.state.integrationLog || [])].slice(0, 150);
  store.adapter?.save?.(store.state);
}

/** Pasang pengirim webhook pada store. Dipanggil sekali saat aplikasi dibuka. */
export function startWebhooks(store, { fetchImpl, onDelivered } = {}) {
  return store.onEvent(async (ev) => {
    for (const w of integ(store).webhooks.filter((x) => wants(x, ev.type))) {
      const r = await deliver(store, w, ev, fetchImpl);
      pushLog(store, { id: newId('lg'), at: new Date().toISOString(), webhookId: w.id, webhookName: w.name, event: ev.type, ok: r.ok, status: r.status, error: r.error || '', ev });
      onDelivered?.(r, w, ev);
    }
  });
}

export async function retryDelivery(store, logId, fetchImpl) {
  const entry = (store.state.integrationLog || []).find((x) => x.id === logId);
  if (!entry) throw new Error('Catatan pengiriman tidak ditemukan');
  const w = integ(store).webhooks.find((x) => x.id === entry.webhookId);
  if (!w) throw new Error('Webhook sudah dihapus');
  const r = await deliver(store, w, entry.ev, fetchImpl);
  pushLog(store, { id: newId('lg'), at: new Date().toISOString(), webhookId: w.id, webhookName: w.name, event: entry.ev.type, ok: r.ok, status: r.status, error: r.error || '', ev: entry.ev, retryOf: logId });
  return r;
}

export function testEvent(store) {
  return { id: newId('ev'), type: 'test.ping', at: new Date().toISOString(), data: { message: 'Uji koneksi dari Wisma', businessDate: store.settings.businessDate } };
}

// ---------- iCal (.ics) untuk OTA / kalender ----------
const icsDate = (iso) => iso.replace(/-/g, '');
const fromIcsDate = (v) => { const m = String(v).match(/(\d{4})(\d{2})(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };

export function parseIcs(text) {
  const unfolded = String(text || '').replace(/\r?\n[ \t]/g, '');
  const out = [];
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0];
    const get = (k) => body.match(new RegExp(`^${k}(?:;[^:\\n]*)?:(.*)$`, 'm'))?.[1]?.trim() || '';
    const start = fromIcsDate(get('DTSTART'));
    let end = fromIcsDate(get('DTEND'));
    if (start && (!end || end <= start)) end = addDays(start, 1);
    if (start) out.push({ uid: get('UID') || `${start}-${end}`, start, end, summary: get('SUMMARY').replace(/\\,/g, ',').replace(/\\n/gi, ' ') });
  }
  return out;
}

/**
 * Impor kalender OTA (Airbnb, Booking.com, Traveloka, Tiket.com, Google Calendar, dll.)
 * sebagai reservasi agar kamar tidak terjual dua kali. Acara yang sama (UID) tidak diimpor ulang.
 */
export function importIcs(store, text, { roomTypeId, source = 'OTA', from = store.settings.businessDate } = {}) {
  if (!store.find('roomTypes', roomTypeId)) throw new Error('Pilih tipe kamar tujuan');
  const events = parseIcs(text);
  if (!events.length) throw new Error('Tidak ada acara (VEVENT) di file ini');
  const seen = new Set(store.all('reservations').map((r) => r.icsUid).filter(Boolean));
  const report = { total: events.length, created: 0, skipped: 0, past: 0, failed: [] };
  for (const e of events) {
    if (seen.has(e.uid)) { report.skipped++; continue; }
    if (e.end <= from) { report.past++; continue; }
    try {
      const name = e.summary && !/^(reserved|not available|blocked|closed|airbnb)/i.test(e.summary) ? e.summary : `Tamu ${source}`;
      const g = store.insert('guests', { name, phone: '', email: '', idNo: '', createdAt: new Date().toISOString() });
      const r = createReservation(store, { guestId: g.id, roomTypeId, arrival: e.start, departure: e.end, source, status: 'confirmed', notes: `Diimpor dari kalender ${source}` });
      r.icsUid = e.uid;
      report.created++;
    } catch (err) {
      report.failed.push(`${e.start}–${e.end}: ${err.message}`);
    }
  }
  return report;
}

/** Kalender ketersediaan (.ics) per tipe kamar: hanya tanggal terisi, tanpa nama tamu. */
export function exportIcs(store, { roomTypeId = null } = {}) {
  const hotel = store.settings.hotel.name || 'Wisma';
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const res = store.all('reservations').filter((r) => ['tentative', 'confirmed', 'checked_in'].includes(r.status) && (!roomTypeId || r.roomTypeId === roomTypeId) && r.departure > store.settings.businessDate);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//Wisma//${hotel}//ID`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const r of res) {
    const room = r.roomId ? store.find('rooms', r.roomId) : null;
    lines.push('BEGIN:VEVENT', `UID:${r.id}@wisma`, `DTSTAMP:${now}`, `DTSTART;VALUE=DATE:${icsDate(r.arrival)}`, `DTEND;VALUE=DATE:${icsDate(r.departure)}`, `SUMMARY:Terisi${room ? ` (kamar ${room.number})` : ''}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

// ---------- Ekspor akuntansi ----------
/** Baris jurnal datar, cocok untuk diimpor ke aplikasi akuntansi lain atau spreadsheet. */
export function journalRows(store, from, to) {
  const acc = new Map(store.all('accounts').map((a) => [a.id, a]));
  const rows = [['Tanggal', 'No. jurnal', 'Keterangan', 'Referensi', 'Kode akun', 'Nama akun', 'Debit', 'Kredit', 'Sumber']];
  for (const j of store.all('journals').filter((x) => x.date >= from && x.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))) {
    for (const l of j.lines) rows.push([j.date, j.no, j.memo, j.ref || '', acc.get(l.account)?.code || l.account, acc.get(l.account)?.name || '', l.debit, l.credit, j.source]);
  }
  return rows;
}

// ---------- Pembayaran ----------
/** Isi placeholder {kode} {total} {nama} pada link pembayaran. */
export function paymentLink(template, { code, total, name }) {
  if (!template) return '';
  return template.replace(/\{kode\}/g, encodeURIComponent(code)).replace(/\{total\}/g, String(Math.round(total))).replace(/\{nama\}/g, encodeURIComponent(name || ''));
}

export function amountDue(payment, total) {
  const pct = Math.min(100, Math.max(0, +payment.depositPct || 0));
  return pct ? Math.round((total * pct) / 100) : total;
}
