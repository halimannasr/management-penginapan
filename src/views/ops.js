import { esc, money, num, dateShort, opt, field, formData, empty, csvDownload } from '../ui/kit.js';
import { roomStatus, HK_LABEL } from '../domain/frontoffice.js';
import {
  setHousekeeping, assignHousekeeper, setOutOfOrder, recordInspection, WO_STATUS, PRIORITY,
  createWorkOrder, updateWorkOrder, completeWorkOrder, ITEM_CATEGORIES, createItem, moveStock, stockValue, lowStock, recordLostFound,
} from '../domain/operations.js';
import { STATUS_CLASS } from './frontdesk.js';

const sortRooms = (rooms) => [...rooms].sort((a, b) => a.number.localeCompare(b.number, 'id', { numeric: true }));
const staffNames = (s, dept) => s.all('employees').filter((e) => e.active !== false && (!dept || e.dept === dept)).map((e) => e.name);

// ---------- Housekeeping ----------
export function housekeeping(ctx, params) {
  const s = ctx.store;
  const filter = params.f || 'perlu';
  const rooms = sortRooms(s.all('rooms'));
  if (!rooms.length) return { title: 'Housekeeping', html: empty('Belum ada kamar', 'Tambahkan kamar di Pengaturan.') };
  const data = rooms.map((r) => ({ r, st: roomStatus(s, r) }));
  const shown = data.filter(({ st }) => filter === 'semua' || (filter === 'perlu' ? ['VD', 'OD'].includes(st.code) : filter === 'inspeksi' ? st.code === 'VC' : st.code === 'OOO'));
  const counts = { perlu: data.filter((x) => ['VD', 'OD'].includes(x.st.code)).length, inspeksi: data.filter((x) => x.st.code === 'VC').length, rusak: data.filter((x) => x.st.code === 'OOO').length, semua: data.length };
  const hk = staffNames(s, 'Housekeeping');
  return {
    title: 'Housekeeping',
    html: `
    <div class="toolbar">
      <div class="chips">
        ${[['perlu', 'Perlu dibersihkan'], ['inspeksi', 'Menunggu inspeksi'], ['rusak', 'Tidak bisa dijual'], ['semua', 'Semua kamar']].map(([k, l]) => `<a class="chip ${k === filter ? 'on' : ''}" href="#/housekeeping?f=${k}">${l} <b>${counts[k]}</b></a>`).join('')}
      </div>
    </div>
    ${shown.length ? `<ul class="hk-list">${shown.map(({ r, st }) => `
      <li class="hk-card">
        <div class="hk-top">
          <span class="room-tag big ${STATUS_CLASS[st.code]}">${esc(r.number)}</span>
          <div><b>${st.label}</b><small class="muted">${esc(s.find('roomTypes', r.typeId)?.name || '')}${st.arriving ? ' · tamu datang hari ini' : ''}${r.ooo && r.oooReason ? ` · ${esc(r.oooReason)}` : ''}</small></div>
        </div>
        <label class="inline-field">Petugas <select data-change="assign" data-id="${r.id}">${opt('', '—', r.hkAssignee)}${hk.map((n) => opt(n, n, r.hkAssignee)).join('')}</select></label>
        <div class="hk-actions">
          ${r.ooo ? '' : r.hk === 'dirty' ? `<button class="btn primary sm" data-action="clean" data-id="${r.id}">Sudah bersih</button>` : `<button class="btn sm" data-action="dirty" data-id="${r.id}">Tandai kotor</button>`}
          ${!r.ooo && !st.occupied && r.hk !== 'dirty' ? `<a class="btn sm" href="#/inspeksi?room=${r.id}">Inspeksi</a>` : ''}
          <button class="btn ghost sm" data-action="report" data-id="${r.id}">Lapor kerusakan</button>
        </div>
      </li>`).join('')}</ul>`
      : empty(filter === 'perlu' ? 'Semua kamar sudah bersih' : 'Tidak ada kamar di kategori ini', filter === 'perlu' ? 'Kamar yang selesai check-out atau terisi setelah night audit akan muncul di sini.' : 'Pilih kategori lain di atas.')}`,
    actions: {
      clean: (el) => ctx.run((st) => setHousekeeping(st, el.dataset.id, 'clean', ctx.role), 'Kamar ditandai bersih'),
      dirty: (el) => ctx.run((st) => setHousekeeping(st, el.dataset.id, 'dirty'), 'Kamar ditandai kotor'),
      assign: (el) => ctx.run((st) => assignHousekeeper(st, el.dataset.id, el.value)),
      report: (el) => openWorkOrderForm(ctx, { roomId: el.dataset.id }),
    },
  };
}

// ---------- Inspeksi ----------
export function inspections(ctx, params) {
  const s = ctx.store;
  const rooms = sortRooms(s.all('rooms')).filter((r) => !r.ooo);
  const roomId = params.room || '';
  const checklist = s.settings.inspectionChecklist;
  const history = [...s.all('inspections')].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  return {
    title: 'Inspeksi kamar',
    html: `
    <div class="split">
      <form class="panel" data-form="inspect">
        <h2>Periksa kamar</h2>
        ${field('Kamar', `<select name="roomId" required>${opt('', 'Pilih kamar')}${rooms.map((r) => opt(r.id, `${r.number} — ${roomStatus(s, r).label}`, roomId)).join('')}</select>`)}
        ${field('Pemeriksa', `<input name="inspector" required value="${esc(ctx.role === 'housekeeping' ? '' : '')}" placeholder="Nama supervisor">`)}
        <fieldset><legend>Daftar periksa</legend>
          ${checklist.map((c, i) => `<div class="check-row"><span>${esc(c)}</span>
            <label><input type="radio" name="c${i}" value="1" required> Baik</label>
            <label><input type="radio" name="c${i}" value="0"> Perlu perbaikan</label></div>`).join('')}
        </fieldset>
        ${field('Catatan', '<textarea name="notes" rows="2" placeholder="Temuan, barang kurang, dll."></textarea>')}
        <p class="hint">Jika semua baik dan kamar kosong, statusnya menjadi «Siap (diinspeksi)». Jika ada yang perlu perbaikan, kamar kembali ke daftar kotor.</p>
        <div class="form-actions"><button class="btn primary">Simpan hasil</button></div>
      </form>
      <section class="panel">
        <h2>Riwayat inspeksi</h2>
        ${history.length ? `<ul class="lines">${history.map((h) => `<li class="row-line"><span class="room-num">${esc(s.find('rooms', h.roomId)?.number)}</span><span>${dateShort(h.date)} · ${esc(h.inspector)}</span><span class="${h.passed ? 'ok-text' : 'warn-text'}">${h.passed ? 'Lolos' : `${h.failed.length} temuan`}</span></li>`).join('')}</ul>` : empty('Belum ada inspeksi', 'Hasil pemeriksaan kamar akan tercatat di sini.')}
      </section>
    </div>`,
    actions: {
      inspect: (form) => {
        const d = formData(form);
        const results = Object.fromEntries(checklist.map((c, i) => [c, d[`c${i}`] === '1']));
        const ins = ctx.run((st) => recordInspection(st, { roomId: d.roomId, inspector: d.inspector, results, notes: d.notes }), 'Hasil inspeksi tersimpan');
        if (ins && !ins.passed && ctx.confirm('Ada temuan. Buat laporan kerusakan untuk teknisi?')) openWorkOrderForm(ctx, { roomId: d.roomId, title: ins.failed.join(', '), description: d.notes });
      },
    },
  };
}

// ---------- Maintenance ----------
export function openWorkOrderForm(ctx, pre = {}) {
  const s = ctx.store;
  const rooms = sortRooms(s.all('rooms'));
  const techs = staffNames(s, 'Teknik');
  ctx.modal({
    title: 'Lapor kerusakan',
    html: `<form data-form="save" class="form-grid">
      ${field('Kamar', `<select name="roomId">${opt('', 'Bukan kamar (area umum)')}${rooms.map((r) => opt(r.id, r.number, pre.roomId)).join('')}</select>`)}
      ${field('Lokasi (jika bukan kamar)', '<input name="area" placeholder="Lobi, dapur, genset, …">')}
      <div class="span-2">${field('Kerusakan', `<input name="title" required value="${esc(pre.title || '')}" placeholder="mis. AC bocor, kran kamar mandi macet">`)}</div>
      <div class="span-2">${field('Detail', `<textarea name="description" rows="2">${esc(pre.description || '')}</textarea>`)}</div>
      ${field('Prioritas', `<select name="priority">${Object.entries(PRIORITY).map(([k, v]) => opt(k, v, 'normal')).join('')}</select>`)}
      ${field('Teknisi', `<select name="assignee">${opt('', 'Belum ditentukan')}${techs.map((n) => opt(n, n)).join('')}</select>`)}
      ${field('Pelapor', '<input name="reporter" placeholder="Nama">')}
      <label class="check span-2"><input type="checkbox" name="ooo"> Kamar tidak bisa dijual sampai diperbaiki</label>
      <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Kirim laporan</button></div>
    </form>`,
    actions: {
      save: (form) => {
        const d = formData(form);
        if (ctx.run((st) => createWorkOrder(st, { ...d, roomId: d.roomId || null }), 'Laporan kerusakan terkirim')) ctx.closeModal();
      },
    },
  });
}

export function maintenance(ctx, params) {
  const s = ctx.store;
  const show = params.f || 'aktif';
  const all = [...s.all('workOrders')].sort((a, b) => b.reportedAt.localeCompare(a.reportedAt));
  const active = all.filter((w) => !['done', 'cancelled'].includes(w.status));
  const rank = { urgent: 0, high: 1, normal: 2, low: 3 };
  const rows = show === 'aktif' ? active.sort((a, b) => rank[a.priority] - rank[b.priority]) : all.filter((w) => w.status === 'done');
  const where = (w) => (w.roomId ? `Kamar ${s.find('rooms', w.roomId)?.number}` : w.area);
  const monthCost = all.filter((w) => w.status === 'done' && (w.doneDate || '').slice(0, 7) === s.settings.businessDate.slice(0, 7)).reduce((t, w) => t + (w.cost || 0), 0);
  return {
    title: 'Maintenance',
    html: `
    <div class="toolbar">
      <div class="chips"><a class="chip ${show === 'aktif' ? 'on' : ''}" href="#/maintenance">Belum selesai <b>${active.length}</b></a><a class="chip ${show === 'selesai' ? 'on' : ''}" href="#/maintenance?f=selesai">Selesai</a></div>
      <span class="muted">Biaya perbaikan bulan ini: <b>${money(monthCost)}</b></span>
      <button class="btn primary" data-action="new">Lapor kerusakan</button>
    </div>
    ${rows.length ? `<div class="table-wrap"><table class="table">
      <thead><tr><th>Kerusakan</th><th>Lokasi</th><th>Prioritas</th><th>Status</th><th>Teknisi</th><th>Dilaporkan</th><th></th></tr></thead>
      <tbody>${rows.map((w) => `<tr>
        <td><b>${esc(w.title)}</b><br><small class="muted">${w.code}${w.description ? ' · ' + esc(w.description) : ''}</small></td>
        <td>${esc(where(w))}${w.roomId && s.find('rooms', w.roomId)?.ooo ? '<br><small class="warn-text">tidak bisa dijual</small>' : ''}</td>
        <td><span class="prio p-${w.priority}">${PRIORITY[w.priority]}</span></td>
        <td>${show === 'aktif' ? `<select data-change="status" data-id="${w.id}" aria-label="Status">${['open', 'progress', 'waiting'].map((k) => opt(k, WO_STATUS[k], w.status)).join('')}</select>` : `${WO_STATUS[w.status]}<br><small class="muted">${dateShort(w.doneDate)} · ${money(w.cost)}</small>`}</td>
        <td>${esc(w.assignee || '—')}</td>
        <td>${dateShort(w.reportedDate)}</td>
        <td>${show === 'aktif' ? `<button class="btn sm" data-action="done" data-id="${w.id}">Selesai</button>` : ''}</td></tr>`).join('')}</tbody>
    </table></div>` : empty(show === 'aktif' ? 'Tidak ada kerusakan yang belum ditangani' : 'Belum ada pekerjaan selesai', 'Laporan dari housekeeping, resepsionis, atau hasil inspeksi masuk ke sini.')}`,
    actions: {
      new: () => openWorkOrderForm(ctx),
      status: (el) => ctx.run((st) => updateWorkOrder(st, el.dataset.id, { status: el.value }), 'Status diperbarui'),
      done: (el) => {
        const w = s.find('workOrders', el.dataset.id);
        ctx.modal({
          title: `Selesaikan ${w.code}`,
          html: `<form data-form="finish" class="form-grid">
            <p class="span-2">${esc(w.title)} · ${esc(where(w))}</p>
            ${field('Biaya perbaikan', '<input type="number" name="cost" min="0" value="0">', 'Dicatat sebagai beban pemeliharaan')}
            ${field('Dibayar dengan', `<select name="method">${opt('cash', 'Kas')}${opt('transfer', 'Bank')}${opt('payable', 'Utang ke vendor')}</select>`)}
            <div class="span-2">${field('Catatan', '<input name="note" placeholder="Apa yang diperbaiki/diganti">')}</div>
            <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Tandai selesai</button></div>
          </form>`,
          actions: { finish: (form) => { if (ctx.run((st) => completeWorkOrder(st, w.id, formData(form)), 'Pekerjaan selesai')) ctx.closeModal(); } },
        });
      },
    },
  };
}

// ---------- Inventaris ----------
export function inventory(ctx, params) {
  const s = ctx.store;
  const cat = params.cat || '';
  const items = s.all('items').filter((i) => !cat || (cat === 'menipis' ? i.min > 0 && i.stock <= i.min : i.category === cat))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const low = lowStock(s);
  const moves = [...s.all('stockMoves')].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
  const TYPE = { in: 'Masuk', out: 'Keluar', adjust: 'Opname' };
  return {
    title: 'Inventaris',
    html: `
    <div class="toolbar">
      <div class="chips">
        <a class="chip ${!cat ? 'on' : ''}" href="#/inventaris">Semua</a>
        <a class="chip ${cat === 'menipis' ? 'on' : ''}" href="#/inventaris?cat=menipis">Stok menipis <b>${low.length}</b></a>
        ${ITEM_CATEGORIES.map((c) => `<a class="chip ${cat === c ? 'on' : ''}" href="#/inventaris?cat=${encodeURIComponent(c)}">${c}</a>`).join('')}
      </div>
      <span class="muted">Nilai persediaan: <b>${money(stockValue(s))}</b></span>
      <button class="btn primary" data-action="new">Barang baru</button>
    </div>
    ${items.length ? `<div class="table-wrap"><table class="table">
      <thead><tr><th>Barang</th><th>Kategori</th><th class="num">Stok</th><th class="num">Minimum</th><th class="num">Harga rata-rata</th><th class="num">Nilai</th><th></th></tr></thead>
      <tbody>${items.map((i) => `<tr>
        <td><b>${esc(i.name)}</b><br><small class="muted">${esc(i.sku)}${i.location ? ' · ' + esc(i.location) : ''}</small></td>
        <td>${esc(i.category)}</td>
        <td class="num ${i.min > 0 && i.stock <= i.min ? 'due' : ''}">${num(i.stock)} ${esc(i.unit)}</td>
        <td class="num">${num(i.min)}</td>
        <td class="num">${money(i.avgCost)}</td>
        <td class="num">${money(i.stock * i.avgCost)}</td>
        <td class="row-btns"><button class="btn sm" data-action="move" data-id="${i.id}" data-type="in">Masuk</button><button class="btn sm" data-action="move" data-id="${i.id}" data-type="out">Keluar</button><button class="btn ghost sm" data-action="move" data-id="${i.id}" data-type="adjust">Opname</button></td></tr>`).join('')}</tbody>
    </table></div>` : empty('Belum ada barang', 'Catat amenities, linen, bahan kebersihan, suku cadang, dan aset hotel di sini.', '<button class="btn primary" data-action="new">Barang baru</button>')}
    <section class="panel">
      <header class="panel-head"><h2>Mutasi terakhir</h2><button class="btn ghost sm" data-action="csv">Ekspor stok (CSV)</button></header>
      ${moves.length ? `<ul class="lines">${moves.map((m) => { const it = s.find('items', m.itemId); return `<li class="row-line"><span>${dateShort(m.date)}</span><span><b>${TYPE[m.type]}</b> ${esc(it?.name)} ${m.type === 'adjust' ? `→ ${num(m.qty)}` : `×${num(m.qty)}`}${m.note ? ` · ${esc(m.note)}` : ''}</span><span class="muted">${money(Math.abs(m.value))}</span></li>`; }).join('')}</ul>` : empty('Belum ada mutasi', 'Pembelian, pemakaian, dan stok opname tercatat di sini dan otomatis masuk jurnal.')}
    </section>`,
    actions: {
      new: () => ctx.modal({
        title: 'Barang baru',
        html: `<form data-form="save" class="form-grid">
          <div class="span-2">${field('Nama barang', '<input name="name" required placeholder="mis. Sabun batang 25 g">')}</div>
          ${field('Kategori', `<select name="category">${ITEM_CATEGORIES.map((c) => opt(c, c)).join('')}</select>`)}
          ${field('Satuan', '<input name="unit" value="pcs">')}
          ${field('Stok minimum', '<input type="number" name="min" min="0" value="0">', 'Peringatan muncul jika stok sama atau di bawah angka ini')}
          ${field('Lokasi simpan', '<input name="location" placeholder="Gudang lantai 1">')}
          ${field('Kode (opsional)', '<input name="sku" placeholder="otomatis">')}
          <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Simpan</button></div>
        </form>`,
        actions: { save: (form) => { if (ctx.run((st) => createItem(st, formData(form)), 'Barang ditambahkan')) ctx.closeModal(); } },
      }),
      move: (el) => {
        const it = s.find('items', el.dataset.id);
        const type = el.dataset.type;
        const title = { in: `Barang masuk: ${it.name}`, out: `Barang keluar: ${it.name}`, adjust: `Stok opname: ${it.name}` }[type];
        ctx.modal({
          title: esc(title),
          html: `<form data-form="save" class="form-grid">
            <p class="span-2 muted">Stok sekarang ${num(it.stock)} ${esc(it.unit)} · harga rata-rata ${money(it.avgCost)}</p>
            ${field(type === 'adjust' ? 'Jumlah hasil hitung fisik' : 'Jumlah', `<input type="number" name="qty" min="0" step="any" required>`)}
            ${type === 'in' ? field('Harga satuan', '<input type="number" name="unitCost" min="0" required>') : ''}
            ${type === 'in' ? field('Dibayar dengan', `<select name="method">${opt('cash', 'Kas')}${opt('transfer', 'Bank')}${opt('payable', 'Utang ke pemasok')}</select>`) : ''}
            ${type === 'out' ? field('Untuk kamar (opsional)', `<select name="roomId">${opt('', '—')}${sortRooms(s.all('rooms')).map((r) => opt(r.id, r.number)).join('')}</select>`) : ''}
            <div class="span-2">${field('Catatan', `<input name="note" placeholder="${type === 'in' ? 'Pemasok / no. nota' : type === 'out' ? 'Dipakai untuk' : 'Alasan selisih'}">`)}</div>
            <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Simpan</button></div>
          </form>`,
          actions: { save: (form) => { const d = formData(form); if (ctx.run((st) => moveStock(st, it.id, { ...d, type, roomId: d.roomId || null }), 'Mutasi stok tercatat')) ctx.closeModal(); } },
        });
      },
      csv: () => csvDownload('stok.csv', [['Kode', 'Barang', 'Kategori', 'Stok', 'Satuan', 'Minimum', 'Harga rata-rata', 'Nilai'], ...s.all('items').map((i) => [i.sku, i.name, i.category, i.stock, i.unit, i.min, Math.round(i.avgCost), Math.round(i.stock * i.avgCost)])]),
    },
  };
}

// ---------- Barang temuan ----------
export function lostFound(ctx) {
  const s = ctx.store;
  const rows = [...s.all('lostFound')].sort((a, b) => b.date.localeCompare(a.date));
  return {
    title: 'Barang temuan',
    html: `<div class="split">
      <form class="panel" data-form="save">
        <h2>Catat barang temuan</h2>
        ${field('Barang', '<input name="item" required placeholder="mis. Charger HP hitam">')}
        ${field('Ditemukan di', `<select name="roomId">${opt('', 'Area umum')}${sortRooms(s.all('rooms')).map((r) => opt(r.id, `Kamar ${r.number}`)).join('')}</select>`)}
        ${field('Detail lokasi', '<input name="location" placeholder="laci meja, lobi, …">')}
        ${field('Ditemukan oleh', '<input name="foundBy" placeholder="Nama petugas">')}
        <div class="form-actions"><button class="btn primary">Simpan</button></div>
      </form>
      <section class="panel"><h2>Daftar</h2>
        ${rows.length ? `<ul class="lines">${rows.map((r) => `<li class="row-line"><span>${r.code}<br><small class="muted">${dateShort(r.date)}</small></span><span><b>${esc(r.item)}</b><br><small class="muted">${r.roomId ? `Kamar ${esc(s.find('rooms', r.roomId)?.number)}` : 'Area umum'} ${esc(r.location || '')} · ${esc(r.foundBy || '')}</small></span>
          ${r.status === 'disimpan' ? `<button class="btn sm" data-action="returned" data-id="${r.id}">Sudah diambil</button>` : `<span class="ok-text">Diambil ${dateShort(r.returnedDate)}</span>`}</li>`).join('')}</ul>` : empty('Belum ada barang temuan', 'Barang tertinggal tamu dicatat di sini sampai diambil.')}
      </section></div>`,
    actions: {
      save: (form) => { if (ctx.run((st) => recordLostFound(st, formData(form)), 'Barang temuan tercatat')) form.reset(); },
      returned: (el) => ctx.run((st) => st.update('lostFound', el.dataset.id, { status: 'diambil', returnedDate: st.settings.businessDate }), 'Ditandai sudah diambil'),
    },
  };
}

export { setOutOfOrder };
