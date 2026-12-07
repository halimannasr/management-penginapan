import { esc, dateShort, opt, field, formData, empty, csvDownload, monthName } from '../ui/kit.js';
import { monthRange, addDays } from '../core/dates.js';
import { METHODS, STATUSES, importMachineLog, setManual, monthlySummary, passkeySupported, registerPasskey } from '../domain/attendance.js';

export const DEPTS = ['Front Office', 'Housekeeping', 'Teknik', 'F&B', 'Keamanan', 'Keuangan', 'Gudang', 'Manajemen'];

// ---------- Absensi ----------
export function attendance(ctx, params) {
  const s = ctx.store;
  const tab = params.tab || 'hari';
  const date = params.date || s.settings.businessDate;
  const emps = s.all('employees').filter((e) => e.active !== false);
  const tabs = [['hari', 'Hari ini'], ['rekap', 'Rekap bulanan'], ['impor', 'Impor mesin fingerprint'], ['metode', 'Cara presensi']];
  const head = `<div class="toolbar"><div class="chips">${tabs.map(([k, l]) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/absensi?tab=${k}">${l}</a>`).join('')}</div>
    <a class="btn" href="#/presensi" target="_blank" rel="noopener">Buka layar presensi ↗</a></div>`;
  if (!emps.length) return { title: 'Absensi', html: head + empty('Belum ada pegawai', 'Tambahkan pegawai dulu agar bisa mencatat kehadiran.', '<a class="btn primary" href="#/pegawai">Tambah pegawai</a>') };

  if (tab === 'hari') {
    const recs = new Map(s.all('attendance').filter((a) => a.date === date).map((a) => [a.empId, a]));
    const shifts = new Map(s.settings.shifts.map((x) => [x.id, x]));
    const present = emps.filter((e) => recs.get(e.id)?.status === 'hadir').length;
    return {
      title: 'Absensi',
      html: head + `
      <div class="toolbar"><form data-form="day" class="inline-form"><label class="inline-field">Tanggal <input type="date" name="date" value="${date}"></label><button class="btn sm">Tampilkan</button></form>
        <span class="muted">Hadir <b>${present}</b> dari ${emps.length} pegawai</span></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Pegawai</th><th>Shift</th><th>Masuk</th><th>Pulang</th><th>Cara</th><th>Status</th><th></th></tr></thead>
        <tbody>${emps.map((e) => {
          const a = recs.get(e.id);
          const sh = shifts.get(e.shiftId);
          return `<tr><td><b>${esc(e.name)}</b><br><small class="muted">${esc(e.dept || '')}</small></td>
            <td>${sh ? `${esc(sh.name)} ${sh.start}` : '—'}</td>
            <td>${a?.in || '—'}${a?.distance != null ? `<br><small class="muted">${a.distance} m</small>` : ''}</td>
            <td>${a?.out || (a?.status === 'hadir' ? '<span class="warn-text">belum</span>' : '—')}</td>
            <td>${a ? METHODS[a.method] || a.method : '—'}${a?.photo ? ` <button class="linkish" data-action="photo" data-id="${a.id}">foto</button>` : ''}</td>
            <td>${a ? `<span class="status st-att-${a.status}">${STATUSES[a.status]}</span>` : '<span class="muted">belum ada</span>'}</td>
            <td><button class="btn ghost sm" data-action="manual" data-emp="${e.id}">Ubah</button></td></tr>`;
        }).join('')}</tbody></table></div>`,
      actions: {
        day: (form) => ctx.go(`absensi?tab=hari&date=${formData(form).date}`),
        manual: (el) => manualForm(ctx, el.dataset.emp, date),
        photo: (el) => { const a = s.find('attendance', el.dataset.id); ctx.modal({ title: 'Foto presensi', html: `<img class="selfie" src="${a.photo}" alt="Foto presensi ${esc(s.find('employees', a.empId)?.name)}" width="320" height="240"><p class="muted">${a.date} ${a.in} · ${a.distance ?? '?'} m dari hotel</p>` }); },
      },
    };
  }

  if (tab === 'rekap') {
    const month = params.month || s.settings.businessDate.slice(0, 7);
    const { start, end } = monthRange(`${month}-01`);
    const rows = monthlySummary(s, start, end);
    return {
      title: 'Absensi',
      html: head + `
      <div class="toolbar"><form data-form="month" class="inline-form"><label class="inline-field">Bulan <input type="month" name="month" value="${month}"></label><button class="btn sm">Tampilkan</button></form>
        <span class="muted">${monthName(start)} · toleransi terlambat ${s.settings.lateToleranceMin} menit</span>
        <button class="btn ghost" data-action="csv">Ekspor CSV</button></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Pegawai</th><th class="num">Hadir</th><th class="num">Terlambat</th><th class="num">Menit terlambat</th><th class="num">Tanpa absen pulang</th><th class="num">Izin</th><th class="num">Sakit</th><th class="num">Cuti</th><th class="num">Tanpa keterangan</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td><b>${esc(r.employee.name)}</b><br><small class="muted">${esc(r.employee.dept || '')}</small></td><td class="num">${r.hadir}</td><td class="num ${r.terlambat ? 'due' : ''}">${r.terlambat}</td><td class="num">${r.menitTerlambat}</td><td class="num">${r.tanpaPulang}</td><td class="num">${r.izin}</td><td class="num">${r.sakit}</td><td class="num">${r.cuti}</td><td class="num">${r.alpha}</td></tr>`).join('')}</tbody>
      </table></div>`,
      actions: {
        month: (form) => ctx.go(`absensi?tab=rekap&month=${formData(form).month}`),
        csv: () => csvDownload(`rekap-absensi-${month}.csv`, [['NIP', 'Nama', 'Bagian', 'Hadir', 'Terlambat', 'Menit terlambat', 'Tanpa absen pulang', 'Izin', 'Sakit', 'Cuti', 'Tanpa keterangan'], ...rows.map((r) => [r.employee.nip, r.employee.name, r.employee.dept, r.hadir, r.terlambat, r.menitTerlambat, r.tanpaPulang, r.izin, r.sakit, r.cuti, r.alpha])]),
      },
    };
  }

  if (tab === 'impor') {
    return {
      title: 'Absensi',
      html: head + `<div class="split">
        <form class="panel" data-form="import">
          <h2>Impor log mesin fingerprint</h2>
          <p class="hint">Ekspor log dari mesin (ZKTeco, Solution, Fingerspot, dll.) ke CSV/Excel, lalu salin kolom <b>ID/PIN</b>, <b>tanggal</b>, dan <b>jam</b> ke sini. Format tanggal 2027-01-31 atau 31/01/2027. Scan pertama dihitung masuk, scan terakhir dihitung pulang.</p>
          ${field('Isi log', '<textarea name="log" rows="10" required placeholder="1001,2027-01-31 07:02&#10;1001,2027-01-31 15:10"></textarea>')}
          <label class="btn ghost file-btn">Pilih file CSV/TXT<input type="file" accept=".csv,.txt,.tsv" data-change="file" hidden></label>
          <div class="form-actions"><button class="btn primary">Impor</button></div>
        </form>
        <section class="panel"><h2>Pencocokan ID</h2><p class="hint">ID di mesin dicocokkan dengan <b>NIP</b> atau <b>ID mesin</b> pegawai.</p>
          <ul class="lines">${emps.map((e) => `<li class="row-line"><span>${esc(e.name)}</span><span class="muted">NIP ${esc(e.nip || '—')}${e.machineId ? ` · ID mesin ${esc(e.machineId)}` : ''}</span></li>`).join('')}</ul>
        </section></div>`,
      actions: {
        import: (form) => {
          const r = ctx.run((st) => importMachineLog(st, formData(form).log));
          if (r) ctx.toast(`${r.scans} scan dibaca, ${r.imported} kehadiran tercatat${r.unknownIds.length ? `. ID tidak dikenal: ${r.unknownIds.join(', ')}` : ''}`, r.unknownIds.length ? 'warn' : 'ok');
        },
        file: async (el) => { const f = el.querySelector('input')?.files?.[0] || el.files?.[0]; if (f) el.closest('form').log.value = await f.text(); },
      },
    };
  }

  // Cara presensi
  const h = s.settings.hotel;
  return {
    title: 'Absensi',
    html: head + `<div class="method-grid">
      <section class="panel"><h2>Sidik jari / wajah di HP atau laptop</h2><p>Pegawai mendaftarkan sidik jari atau Face ID perangkatnya sekali (menu Pegawai → Daftarkan). Setelah itu presensi cukup dengan menempelkan jari. Data biometrik tidak pernah keluar dari perangkat; aplikasi hanya menerima tanda bahwa pemiliknya terverifikasi.</p>
        <p class="${passkeySupported() ? 'ok-text' : 'warn-text'}">${passkeySupported() ? 'Browser ini mendukung.' : 'Browser ini tidak mendukung passkey.'}</p></section>
      <section class="panel"><h2>Selfie + lokasi dari HP</h2><p>Pegawai membuka layar presensi di HP, mengambil foto, dan lokasi GPS dicek harus dalam radius ${h.radiusM} m dari hotel.</p>
        <p class="${h.lat != null ? 'ok-text' : 'warn-text'}">${h.lat != null ? `Titik hotel sudah diatur (${h.lat.toFixed(5)}, ${h.lng.toFixed(5)}).` : 'Titik lokasi hotel belum diatur. Atur di Pengaturan → Profil hotel.'}</p></section>
      <section class="panel"><h2>Kode QR di meja resepsionis</h2><p>Tampilkan <a href="#/presensi/kode" target="_blank" rel="noopener">layar kode presensi</a> di monitor/tablet resepsionis. Kode berganti tiap menit, jadi harus dipindai di lokasi.</p></section>
      <section class="panel"><h2>Mesin fingerprint kantor</h2><p>Impor log mesin secara berkala di tab «Impor mesin fingerprint».</p></section>
      <section class="panel"><h2>Manual oleh admin/HRD</h2><p>Untuk koreksi, izin, sakit, cuti, dan libur: tombol «Ubah» di tab «Hari ini».</p></section>
    </div>`,
  };
}

function manualForm(ctx, empId, date) {
  const s = ctx.store;
  const e = s.find('employees', empId);
  const a = s.all('attendance').find((x) => x.empId === empId && x.date === date);
  ctx.modal({
    title: `${esc(e.name)} · ${dateShort(date)}`,
    html: `<form data-form="save" class="form-grid">
      ${field('Status', `<select name="status">${Object.entries(STATUSES).map(([k, v]) => opt(k, v, a?.status || 'hadir')).join('')}</select>`)}
      ${field('Tanggal', `<input type="date" name="date" value="${date}">`)}
      ${field('Jam masuk', `<input type="time" name="in" value="${a?.in || ''}">`)}
      ${field('Jam pulang', `<input type="time" name="out" value="${a?.out || ''}">`)}
      <div class="span-2">${field('Keterangan', `<input name="note" value="${esc(a?.note || '')}" placeholder="mis. surat dokter, cuti tahunan">`)}</div>
      <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Simpan</button></div>
    </form>`,
    actions: { save: (form) => { const d = formData(form); if (ctx.run((st) => setManual(st, { ...d, empId }), 'Kehadiran disimpan')) ctx.closeModal(); } },
  });
}

// ---------- Pegawai ----------
export function employees(ctx) {
  const s = ctx.store;
  const list = [...s.all('employees')].sort((a, b) => (a.dept || '').localeCompare(b.dept || '') || a.name.localeCompare(b.name));
  const shifts = s.settings.shifts;
  const form = (e = {}) => `<form data-form="save" class="form-grid">
    ${field('Nama', `<input name="name" required value="${esc(e.name || '')}">`)}
    ${field('NIP', `<input name="nip" value="${esc(e.nip || '')}" placeholder="dipakai juga untuk cocokkan mesin">`)}
    ${field('Bagian', `<select name="dept">${DEPTS.map((d) => opt(d, d, e.dept)).join('')}</select>`)}
    ${field('Jabatan', `<input name="position" value="${esc(e.position || '')}">`)}
    ${field('Shift', `<select name="shiftId">${shifts.map((x) => opt(x.id, `${x.name} ${x.start}–${x.end}`, e.shiftId)).join('')}</select>`)}
    ${field('ID mesin fingerprint', `<input name="machineId" value="${esc(e.machineId || '')}" placeholder="jika berbeda dari NIP">`)}
    ${field('PIN presensi (4–6 angka)', `<input name="pin" inputmode="numeric" pattern="[0-9]{4,6}" value="${esc(e.pin || '')}" required>`, 'Dipakai di layar presensi untuk memilih diri sendiri')}
    ${field('No. HP', `<input name="phone" value="${esc(e.phone || '')}">`)}
    <label class="check span-2"><input type="checkbox" name="active" ${e.active === false ? '' : 'checked'}> Aktif</label>
    <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Simpan</button></div>
  </form>`;
  return {
    title: 'Pegawai',
    html: `<div class="toolbar"><span class="muted">${list.filter((e) => e.active !== false).length} pegawai aktif</span><button class="btn primary" data-action="new">Tambah pegawai</button></div>
    ${list.length ? `<div class="table-wrap"><table class="table">
      <thead><tr><th>Nama</th><th>Bagian</th><th>Shift</th><th>NIP / ID mesin</th><th>Sidik jari perangkat</th><th></th></tr></thead>
      <tbody>${list.map((e) => `<tr class="${e.active === false ? 'inactive' : ''}"><td><b>${esc(e.name)}</b><br><small class="muted">${esc(e.position || '')}</small></td><td>${esc(e.dept || '')}</td>
        <td>${esc(shifts.find((x) => x.id === e.shiftId)?.name || '—')}</td><td>${esc(e.nip || '—')}${e.machineId ? ` / ${esc(e.machineId)}` : ''}</td>
        <td>${(e.passkeys || []).length ? `${e.passkeys.length} perangkat` : '<span class="muted">belum</span>'} ${passkeySupported() ? `<button class="btn ghost sm" data-action="passkey" data-id="${e.id}">Daftarkan perangkat ini</button>` : ''}</td>
        <td><button class="btn ghost sm" data-action="edit" data-id="${e.id}">Ubah</button></td></tr>`).join('')}</tbody>
    </table></div>` : empty('Belum ada pegawai', 'Tambahkan pegawai untuk absensi, penugasan housekeeping, dan teknisi.', '<button class="btn primary" data-action="new">Tambah pegawai</button>')}`,
    actions: {
      new: () => ctx.modal({ title: 'Tambah pegawai', html: form(), actions: { save: (f) => { const d = formData(f); if (ctx.run((st) => st.insert('employees', { ...d, passkeys: [] }), 'Pegawai ditambahkan')) ctx.closeModal(); } } }),
      edit: (el) => { const e = s.find('employees', el.dataset.id); ctx.modal({ title: `Ubah ${esc(e.name)}`, html: form(e), actions: { save: (f) => { if (ctx.run((st) => st.update('employees', e.id, formData(f)), 'Data pegawai disimpan')) ctx.closeModal(); } } }); },
      passkey: async (el) => {
        const e = s.find('employees', el.dataset.id);
        try {
          const id = await registerPasskey(e, s.settings.hotel.name || 'Wisma');
          ctx.run((st) => { const emp = st.find('employees', e.id); emp.passkeys = [...(emp.passkeys || []), id]; }, `Sidik jari/wajah perangkat ini terdaftar untuk ${e.name}`);
        } catch (err) { ctx.toast(err.name === 'NotAllowedError' ? 'Pendaftaran dibatalkan' : `Gagal mendaftarkan: ${err.message}`, 'error'); }
      },
    },
  };
}

export { addDays };
