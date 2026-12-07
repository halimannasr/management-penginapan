import { esc, money, opt, field, formData, empty } from '../ui/kit.js';
import { emptyState } from '../core/store.js';
import { ensureAccounts, computeTax } from '../domain/accounting.js';
import { buildSample } from '../domain/sample.js';

const TABS = [['profil', 'Profil hotel'], ['pajak', 'Pajak & jam'], ['kamar', 'Tipe & kamar'], ['absensi', 'Shift & presensi'], ['data', 'Data']];

export function view(ctx, params) {
  const s = ctx.store;
  const tab = params.tab || 'profil';
  const head = `<div class="toolbar"><div class="chips">${TABS.map(([k, l]) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/pengaturan?tab=${k}">${l}</a>`).join('')}</div></div>`;
  const v = { profil, pajak, kamar, absensi, data }[tab] || profil;
  const out = v(ctx);
  return { title: 'Pengaturan', html: head + out.html, actions: out.actions, mount: out.mount };
}

function profil(ctx) {
  const h = ctx.store.settings.hotel;
  return {
    html: `<form class="panel narrow" data-form="save">
      <div class="form-grid">
        <div class="span-2">${field('Nama hotel', `<input name="name" required value="${esc(h.name)}">`)}</div>
        <div class="span-2">${field('Alamat', `<input name="address" value="${esc(h.address)}">`)}</div>
        ${field('Telepon / WA', `<input name="phone" value="${esc(h.phone)}">`)}
        ${field('Email', `<input name="email" type="email" value="${esc(h.email)}">`)}
      </div>
      <h2>Titik lokasi untuk presensi selfie</h2>
      <p class="hint">Pegawai yang presensi dengan selfie harus berada dalam radius ini. Paling mudah: buka halaman ini di perangkat yang sedang berada di hotel, lalu tekan «Pakai lokasi saya».</p>
      <div class="form-grid">
        ${field('Lintang (latitude)', `<input name="lat" type="number" step="any" value="${h.lat ?? ''}">`)}
        ${field('Bujur (longitude)', `<input name="lng" type="number" step="any" value="${h.lng ?? ''}">`)}
        ${field('Radius (meter)', `<input name="radiusM" type="number" min="20" max="2000" value="${h.radiusM}">`)}
        <div class="field"><span class="field-label">&nbsp;</span><button type="button" class="btn" data-action="locate">Pakai lokasi saya</button></div>
      </div>
      <div class="form-actions"><button class="btn primary">Simpan</button></div>
    </form>`,
    actions: {
      save: (form) => {
        const d = formData(form);
        ctx.run((st) => Object.assign(st.settings.hotel, { name: d.name, address: d.address, phone: d.phone, email: d.email, lat: d.lat === '' ? null : +d.lat, lng: d.lng === '' ? null : +d.lng, radiusM: +d.radiusM || 150 }), 'Profil disimpan');
      },
      locate: (el) => {
        if (!navigator.geolocation) return ctx.toast('Perangkat tidak mendukung lokasi', 'error');
        el.disabled = true; el.textContent = 'Mengambil lokasi…';
        navigator.geolocation.getCurrentPosition((p) => {
          const f = el.form; f.lat.value = p.coords.latitude.toFixed(6); f.lng.value = p.coords.longitude.toFixed(6);
          el.disabled = false; el.textContent = 'Pakai lokasi saya';
          ctx.toast(`Lokasi diambil (akurasi ±${Math.round(p.coords.accuracy)} m). Tekan Simpan.`, 'ok');
        }, () => { el.disabled = false; el.textContent = 'Pakai lokasi saya'; ctx.toast('Izin lokasi ditolak', 'error'); }, { enableHighAccuracy: true, timeout: 15000 });
      },
    },
  };
}

function pajak(ctx) {
  const s = ctx.store.settings;
  const ex = computeTax(500000, s.tax);
  return {
    html: `<form class="panel narrow" data-form="save">
      <h2>Pajak dan service charge</h2>
      <p class="hint">Pajak hotel kini disebut PBJT (Pajak Barang dan Jasa Tertentu) atas jasa perhotelan menurut UU 1/2022, tarif paling tinggi 10% dan ditetapkan perda masing-masing daerah. Periksa perda kota/kabupaten Anda.</p>
      <div class="form-grid">
        ${field('Tarif PBJT (%)', `<input name="taxRate" type="number" min="0" max="100" step="0.01" value="${+(s.tax.taxRate * 100).toFixed(2)}">`)}
        ${field('Service charge (%)', `<input name="serviceRate" type="number" min="0" max="100" step="0.01" value="${+(s.tax.serviceRate * 100).toFixed(2)}">`)}
        <label class="check span-2"><input type="checkbox" name="taxOnService" ${s.tax.taxOnService ? 'checked' : ''}> PBJT dihitung dari tarif + service charge</label>
      </div>
      <p class="muted">Contoh tarif Rp500.000: service ${money(ex.service)}, PBJT ${money(ex.tax)}, total ${money(ex.total)}.</p>
      <h2>Jam operasional</h2>
      <div class="form-grid">
        ${field('Jam check-in', `<input type="time" name="checkInTime" value="${s.checkInTime}">`)}
        ${field('Jam check-out', `<input type="time" name="checkOutTime" value="${s.checkOutTime}">`)}
        ${field('Tanggal operasional', `<input type="date" name="businessDate" value="${s.businessDate}">`, 'Biasanya maju sendiri lewat night audit. Ubah manual hanya saat mulai memakai aplikasi.')}
      </div>
      <div class="form-actions"><button class="btn primary">Simpan</button></div>
    </form>`,
    actions: {
      save: (form) => {
        const d = formData(form);
        ctx.run((st) => {
          Object.assign(st.settings.tax, { taxRate: (+d.taxRate || 0) / 100, serviceRate: (+d.serviceRate || 0) / 100, taxOnService: d.taxOnService });
          Object.assign(st.settings, { checkInTime: d.checkInTime, checkOutTime: d.checkOutTime, businessDate: d.businessDate || st.settings.businessDate });
        }, 'Pengaturan disimpan');
      },
    },
  };
}

function kamar(ctx) {
  const s = ctx.store;
  const types = s.all('roomTypes');
  const rooms = [...s.all('rooms')].sort((a, b) => a.number.localeCompare(b.number, 'id', { numeric: true }));
  const typeForm = (t = {}) => `<form data-form="saveType" class="form-grid">
    ${field('Kode', `<input name="code" required maxlength="5" value="${esc(t.code || '')}" placeholder="DLX">`)}
    ${field('Nama tipe', `<input name="name" required value="${esc(t.name || '')}" placeholder="Deluxe">`)}
    ${field('Tarif per malam (Rp, sebelum pajak)', `<input name="rate" type="number" min="0" step="1000" required value="${t.rate ?? ''}">`)}
    ${field('Kapasitas (orang)', `<input name="capacity" type="number" min="1" max="12" value="${t.capacity ?? 2}">`)}
    <div class="span-2">${field('Deskripsi untuk halaman booking', `<textarea name="description" rows="2">${esc(t.description || '')}</textarea>`)}</div>
    <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Simpan</button></div>
  </form>`;
  return {
    html: `<div class="split">
      <section class="panel"><div class="panel-head"><h2>Tipe kamar</h2><button class="btn sm" data-action="newType">Tambah tipe</button></div>
        ${types.length ? `<table class="table"><thead><tr><th>Tipe</th><th class="num">Tarif</th><th class="num">Kamar</th><th></th></tr></thead><tbody>
          ${types.map((t) => `<tr><td><b>${esc(t.name)}</b> <small class="muted">${esc(t.code)} · ${t.capacity || 2} org</small></td><td class="num">${money(t.rate)}</td><td class="num">${rooms.filter((r) => r.typeId === t.id).length}</td><td><button class="btn ghost sm" data-action="editType" data-id="${t.id}">Ubah</button></td></tr>`).join('')}
        </tbody></table>` : '<p class="muted">Buat tipe kamar dulu, lalu tambahkan nomor kamarnya.</p>'}
      </section>
      <section class="panel"><div class="panel-head"><h2>Kamar (${rooms.length})</h2>${types.length ? '<button class="btn sm" data-action="bulk">Tambah kamar</button>' : ''}</div>
        ${rooms.length ? `<table class="table"><thead><tr><th>No.</th><th>Tipe</th><th>Lantai</th><th></th></tr></thead><tbody>
          ${rooms.map((r) => `<tr><td><b>${esc(r.number)}</b></td><td><select data-change="roomType" data-id="${r.id}" aria-label="Tipe kamar ${esc(r.number)}">${types.map((t) => opt(t.id, t.name, r.typeId)).join('')}</select></td><td>${r.floor ?? ''}</td>
            <td>${s.all('reservations').some((x) => x.roomId === r.id) ? '' : `<button class="btn ghost sm" data-action="delRoom" data-id="${r.id}">Hapus</button>`}</td></tr>`).join('')}
        </tbody></table>` : '<p class="muted">Belum ada kamar.</p>'}
      </section></div>`,
    actions: {
      newType: () => ctx.modal({ title: 'Tipe kamar baru', html: typeForm(), actions: { saveType: (f) => { const d = formData(f); if (ctx.run((st) => st.insert('roomTypes', { ...d, code: d.code.toUpperCase(), rate: +d.rate, capacity: +d.capacity || 2 }), 'Tipe kamar ditambahkan')) ctx.closeModal(); } } }),
      editType: (el) => { const t = s.find('roomTypes', el.dataset.id); ctx.modal({ title: `Ubah ${esc(t.name)}`, html: typeForm(t), actions: { saveType: (f) => { const d = formData(f); if (ctx.run((st) => st.update('roomTypes', t.id, { ...d, code: d.code.toUpperCase(), rate: +d.rate, capacity: +d.capacity || 2 }), 'Tipe kamar disimpan')) ctx.closeModal(); } } }); },
      bulk: () => ctx.modal({
        title: 'Tambah kamar',
        html: `<form data-form="saveRooms" class="form-grid">
          ${field('Tipe', `<select name="typeId">${types.map((t) => opt(t.id, t.name)).join('')}</select>`)}
          ${field('Lantai', '<input name="floor" type="number" min="0" value="1">')}
          <div class="span-2">${field('Nomor kamar', '<input name="numbers" required placeholder="101-108, 110, 112">', 'Rentang dengan tanda hubung, pisahkan dengan koma')}</div>
          <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Tambah</button></div>
        </form>`,
        actions: {
          saveRooms: (f) => {
            const d = formData(f);
            const nums = [];
            for (const part of d.numbers.split(',').map((x) => x.trim()).filter(Boolean)) {
              const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
              if (m) { const w = m[1].length; for (let i = +m[1]; i <= +m[2] && nums.length < 500; i++) nums.push(String(i).padStart(w, '0')); } else nums.push(part);
            }
            const r = ctx.run((st) => {
              const dup = nums.filter((n) => st.all('rooms').some((x) => x.number === n));
              if (dup.length) throw new Error(`Nomor sudah ada: ${dup.join(', ')}`);
              nums.forEach((n) => st.insert('rooms', { number: n, typeId: d.typeId, floor: +d.floor, hk: 'inspected', ooo: false }));
              return nums.length;
            }, `${nums.length} kamar ditambahkan`);
            if (r) ctx.closeModal();
          },
        },
      }),
      roomType: (el) => ctx.run((st) => st.update('rooms', el.dataset.id, { typeId: el.value }), 'Tipe kamar diubah'),
      delRoom: (el) => { const r = s.find('rooms', el.dataset.id); if (ctx.confirm(`Hapus kamar ${r.number}?`)) ctx.run((st) => st.remove('rooms', r.id), 'Kamar dihapus'); },
    },
  };
}

function absensi(ctx) {
  const s = ctx.store.settings;
  return {
    html: `<form class="panel narrow" data-form="save">
      <h2>Shift kerja</h2>
      <div class="shift-rows">${s.shifts.map((x, i) => `<div class="form-grid three"><input type="hidden" name="id${i}" value="${esc(x.id)}">
        ${field('Nama', `<input name="name${i}" value="${esc(x.name)}" required>`)}${field('Mulai', `<input type="time" name="start${i}" value="${x.start}">`)}${field('Selesai', `<input type="time" name="end${i}" value="${x.end}">`)}</div>`).join('')}</div>
      ${field('Toleransi terlambat (menit)', `<input name="lateToleranceMin" type="number" min="0" max="120" value="${s.lateToleranceMin}">`)}
      <h2>Checklist inspeksi kamar</h2>
      ${field('Satu butir per baris', `<textarea name="checklist" rows="8">${esc(s.inspectionChecklist.join('\n'))}</textarea>`)}
      <h2>Kode presensi di meja resepsionis</h2>
      <p class="hint">Kode 6 angka dibuat dari kunci rahasia ini dan berganti tiap menit. Ganti kunci bila ada yang menyebarkan kode ke luar hotel.</p>
      <button type="button" class="btn" data-action="rotate">Ganti kunci rahasia</button>
      <div class="form-actions"><button class="btn primary">Simpan</button></div>
    </form>`,
    actions: {
      save: (form) => {
        const d = formData(form);
        ctx.run((st) => {
          st.settings.shifts = st.settings.shifts.map((x, i) => ({ id: d[`id${i}`], name: d[`name${i}`], start: d[`start${i}`], end: d[`end${i}`] }));
          st.settings.lateToleranceMin = +d.lateToleranceMin || 0;
          st.settings.inspectionChecklist = d.checklist.split('\n').map((x) => x.trim()).filter(Boolean);
        }, 'Pengaturan disimpan');
      },
      rotate: () => { if (ctx.confirm('Ganti kunci? Layar kode di resepsionis akan langsung memakai kunci baru (muat ulang halaman itu).')) ctx.run((st) => { st.settings.attendanceSecret = `k${crypto.getRandomValues(new Uint32Array(2)).join('')}`; }, 'Kunci diganti'); },
    },
  };
}

function data(ctx) {
  const s = ctx.store;
  const size = new Blob([JSON.stringify(s.state)]).size;
  return {
    html: `<div class="method-grid">
      <section class="panel"><h2>Cadangkan</h2><p>Data tersimpan di browser perangkat ini (${(size / 1024).toFixed(0)} KB). Unduh cadangan secara rutin, misalnya setiap selesai night audit.</p><button class="btn primary" data-action="export">Unduh cadangan (.json)</button></section>
      <section class="panel"><h2>Pulihkan</h2><p>Buka file cadangan untuk menggantikan seluruh data di perangkat ini.</p><label class="btn file-btn">Buka file cadangan<input type="file" accept=".json,application/json" data-change="import" hidden></label></section>
      <section class="panel"><h2>Data contoh</h2><p>Isi dengan hotel rekaan (22 kamar, 10 pegawai, riwayat sejak awal bulan lalu) untuk mencoba semua fitur. Data yang ada sekarang akan diganti.</p><button class="btn" data-action="sample">Muat data contoh</button></section>
      <section class="panel danger-zone"><h2>Mulai dari kosong</h2><p>Menghapus semua data di perangkat ini. Unduh cadangan dulu jika masih diperlukan.</p><button class="btn danger" data-action="reset">Hapus semua data</button></section>
    </div>`,
    actions: {
      export: () => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(s.state, null, 1)], { type: 'application/json' }));
        a.download = `wisma-cadangan-${s.settings.businessDate}.json`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      },
      import: async (el) => {
        const f = el.querySelector('input')?.files?.[0] || el.files?.[0]; if (!f) return;
        try {
          const json = JSON.parse(await f.text());
          if (!json || typeof json !== 'object' || !json.settings || !Array.isArray(json.rooms)) throw new Error('Bukan file cadangan Wisma');
          if (!ctx.confirm('Ganti semua data di perangkat ini dengan isi file cadangan?')) return;
          s.replace(json); ctx.toast('Data dipulihkan', 'ok'); ctx.rerender();
        } catch (e) { ctx.toast(`Gagal membuka: ${e.message}`, 'error'); }
      },
      sample: () => { if (ctx.confirm('Ganti data sekarang dengan data contoh?')) loadSample(ctx); },
      reset: () => { if (ctx.confirm('Hapus semua data di perangkat ini? Tindakan ini tidak bisa diurungkan.')) { const st = emptyState(); s.replace(st); s.tx(() => ensureAccounts(s)); s.undo = []; ctx.toast('Semua data dihapus', 'ok'); ctx.go('mulai'); ctx.rerender(); } },
    },
  };
}

function loadSample(ctx) {
  const st = buildSample();
  ctx.store.replace(st);
  ctx.store.undo = [];
  ctx.toast('Data contoh dimuat', 'ok');
  location.hash = '#/hari-ini';
  ctx.rerender();
}

// ---------- Halaman awal (belum ada kamar) ----------
export function welcome(ctx) {
  return {
    title: 'Selamat datang',
    html: `<div class="welcome">
      <p class="lead">Wisma mengelola reservasi, kamar, housekeeping, maintenance, inventaris, absensi pegawai, dan pembukuan hotel dalam satu aplikasi. Data tersimpan di perangkat ini.</p>
      <div class="method-grid">
        <section class="panel"><h2>Siapkan hotel Anda</h2><ol class="steps">
          <li><a href="#/pengaturan?tab=profil">Isi profil hotel</a> dan titik lokasi untuk presensi.</li>
          <li><a href="#/pengaturan?tab=pajak">Atur tarif PBJT dan service charge</a> sesuai perda.</li>
          <li><a href="#/pengaturan?tab=kamar">Buat tipe kamar dan nomor kamar</a>.</li>
          <li><a href="#/pegawai">Tambahkan pegawai</a> beserta shift dan PIN presensi.</li>
          <li>Catat saldo awal kas, bank, dan modal di <a href="#/jurnal">Jurnal umum</a> → Transaksi cepat.</li>
        </ol></section>
        <section class="panel"><h2>Atau coba dulu</h2><p>Muat hotel rekaan dengan 22 kamar, 10 pegawai, dan riwayat sejak awal bulan lalu: tamu menginap, night audit, pembayaran, stok, perbaikan, absensi, dan laporan keuangan yang sudah terisi.</p>
          <button class="btn primary" data-action="sample">Muat data contoh</button></section>
      </div></div>`,
    actions: { sample: () => loadSample(ctx) },
  };
}
