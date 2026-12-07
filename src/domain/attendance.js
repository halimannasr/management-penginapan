/**
 * Absensi pegawai.
 * Metode: passkey (sidik jari/wajah bawaan perangkat lewat WebAuthn), selfie + lokasi, kode QR berputar,
 * impor dari mesin fingerprint (CSV/Excel), dan input manual oleh admin.
 */
import { minutesOf } from '../core/dates.js';

export const METHODS = { passkey: 'Sidik jari/wajah perangkat', selfie: 'Selfie + lokasi', qr: 'Kode QR', machine: 'Mesin fingerprint', manual: 'Manual admin' };
export const STATUSES = { hadir: 'Hadir', izin: 'Izin', sakit: 'Sakit', cuti: 'Cuti', alpha: 'Tanpa keterangan', libur: 'Libur' };

/** Jarak dua koordinat dalam meter (rumus haversine). */
export function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

/**
 * Kode presensi 6 digit yang berganti tiap `step` detik (pola TOTP, HMAC-SHA-256).
 * Ditampilkan di layar resepsionis; pegawai memindai/mengetiknya untuk membuktikan hadir di lokasi.
 */
export async function rotatingCode(secret, at = Date.now(), step = 60) {
  const counter = Math.floor(at / 1000 / step);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(String(counter))));
  const off = sig[sig.length - 1] & 0x0f;
  const bin = ((sig[off] & 0x7f) << 24) | (sig[off + 1] << 16) | (sig[off + 2] << 8) | sig[off + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

/** Kode diterima jika cocok dengan langkah sekarang atau satu langkah sebelumnya. */
export async function verifyCode(secret, code, at = Date.now(), step = 60) {
  const c = String(code || '').trim();
  return c === (await rotatingCode(secret, at, step)) || c === (await rotatingCode(secret, at - step * 1000, step));
}

/** Catat masuk/pulang. Jika sudah ada catatan masuk hari itu dan belum pulang, dicatat sebagai pulang. */
export function clock(store, empId, { date, time, method, lat = null, lng = null, photo = null, note = '' }) {
  const emp = store.find('employees', empId);
  if (!emp) throw new Error('Pegawai tidak ditemukan');
  const h = store.settings.hotel;
  let distance = null;
  if (lat != null && h.lat != null) {
    distance = distanceM(lat, lng, h.lat, h.lng);
    if (method === 'selfie' && distance > (h.radiusM || 150)) throw new Error(`Anda berada ${distance} m dari hotel (batas ${h.radiusM} m)`);
  }
  const rec = store.all('attendance').find((a) => a.empId === empId && a.date === date && a.status === 'hadir');
  if (rec && !rec.out) {
    Object.assign(rec, { out: time, outMethod: method, outLat: lat, outLng: lng, outDistance: distance, outPhoto: photo });
    store.event?.('attendance.recorded', { employee: { id: emp.id, name: emp.name, nip: emp.nip }, action: 'out', record: rec });
    return { record: rec, action: 'out' };
  }
  if (rec && rec.out) throw new Error(`${emp.name} sudah tercatat masuk dan pulang hari ini`);
  const record = store.insert('attendance', { empId, date, in: time, out: null, method, lat, lng, distance, photo, status: 'hadir', note, source: method });
  store.event?.('attendance.recorded', { employee: { id: emp.id, name: emp.name, nip: emp.nip }, action: 'in', record });
  return { record, action: 'in' };
}

export function setManual(store, { empId, date, status, in: tin = null, out: tout = null, note = '' }) {
  if (!STATUSES[status]) throw new Error('Status tidak dikenal');
  const existing = store.all('attendance').find((a) => a.empId === empId && a.date === date);
  const patch = { status, in: status === 'hadir' ? tin : null, out: status === 'hadir' ? tout : null, note, method: 'manual', source: 'manual', editedAt: new Date().toISOString() };
  if (existing) return Object.assign(existing, patch);
  return store.insert('attendance', { empId, date, ...patch });
}

/**
 * Impor log mesin fingerprint. Menerima CSV/TSV dengan kolom ID (NIP/PIN mesin), tanggal, jam
 * (atau satu kolom tanggal-jam). Untuk setiap pegawai per tanggal: scan pertama = masuk, terakhir = pulang.
 */
export function parseMachineLog(text) {
  const rows = [];
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const cols = line.split(/\t|;|,/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 2) continue;
    const id = cols[0];
    const rest = cols.slice(1).join(' ');
    const m = rest.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T]+(\d{1,2}):(\d{2})/) || rest.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})[ T]+(\d{1,2}):(\d{2})/);
    if (!m) continue;
    let y, mo, d;
    if (m[1].length === 4) [y, mo, d] = [m[1], m[2], m[3]]; else [d, mo, y] = [m[1], m[2], m[3]];
    rows.push({ id, date: `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`, time: `${m[4].padStart(2, '0')}:${m[5]}` });
  }
  return rows;
}

export function importMachineLog(store, text) {
  const rows = parseMachineLog(text);
  const byKey = new Map();
  for (const r of rows) {
    const k = `${r.id}|${r.date}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r.time);
  }
  const unknown = new Set();
  let imported = 0;
  for (const [k, times] of byKey) {
    const [id, date] = k.split('|');
    const emp = store.all('employees').find((e) => e.nip === id || e.machineId === id);
    if (!emp) { unknown.add(id); continue; }
    times.sort();
    const tin = times[0];
    const tout = times.length > 1 ? times[times.length - 1] : null;
    const existing = store.all('attendance').find((a) => a.empId === emp.id && a.date === date);
    if (existing) Object.assign(existing, { status: 'hadir', in: tin, out: tout, method: 'machine', source: 'machine' });
    else store.insert('attendance', { empId: emp.id, date, in: tin, out: tout, method: 'machine', status: 'hadir', source: 'machine' });
    imported++;
  }
  if (imported) store.event?.('attendance.imported', { scans: rows.length, imported, unknownIds: [...unknown] });
  return { scans: rows.length, imported, unknownIds: [...unknown] };
}

/** Rekap bulanan per pegawai: hadir, terlambat (menit), izin, sakit, cuti, alpha. */
export function monthlySummary(store, from, to) {
  const shifts = new Map(store.settings.shifts.map((s) => [s.id, s]));
  const tol = store.settings.lateToleranceMin || 0;
  return store.all('employees').filter((e) => e.active !== false).map((e) => {
    const recs = store.all('attendance').filter((a) => a.empId === e.id && a.date >= from && a.date < to);
    const sum = { hadir: 0, izin: 0, sakit: 0, cuti: 0, alpha: 0, libur: 0, terlambat: 0, menitTerlambat: 0, tanpaPulang: 0 };
    const shift = shifts.get(e.shiftId);
    for (const a of recs) {
      sum[a.status] = (sum[a.status] || 0) + 1;
      if (a.status === 'hadir') {
        if (!a.out) sum.tanpaPulang++;
        if (shift && a.in) {
          const late = minutesOf(a.in) - minutesOf(shift.start);
          if (late > tol && late < 8 * 60) { sum.terlambat++; sum.menitTerlambat += late; }
        }
      }
    }
    return { employee: e, ...sum };
  });
}

// ---------- Passkey (WebAuthn) ----------
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const passkeySupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

/** Daftarkan sidik jari/wajah perangkat untuk seorang pegawai (memakai authenticator bawaan perangkat). */
export async function registerPasskey(emp, hotelName = 'Wisma') {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: hotelName },
      user: { id: new TextEncoder().encode(emp.id), name: emp.nip || emp.id, displayName: emp.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000,
    },
  });
  return b64(cred.rawId);
}

/**
 * Verifikasi dengan passkey. Mengembalikan credentialId yang dipakai.
 * Catatan: pada versi tanpa server, tanda tangan tidak diperiksa di sisi server;
 * perangkat sudah memverifikasi sidik jari/wajah pemiliknya. Tahap server menambahkan verifikasi kriptografis.
 */
export async function verifyPasskey(credentialIds) {
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: credentialIds.map((id) => ({ type: 'public-key', id: unb64(id) })),
      userVerification: 'required',
      timeout: 60000,
    },
  });
  return b64(assertion.rawId);
}
