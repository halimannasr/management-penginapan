import { esc, money, dateShort, opt, field, formData, empty, csvDownload } from '../ui/kit.js';
import { addDays, diffDays } from '../core/dates.js';
import {
  RES_STATUS_LABEL, SOURCES, availability, createReservation, updateReservation, assignRoom, freeRooms, folio,
  checkIn, checkOut, cancelReservation, addCharge, addPayment, estimate, roomStatus,
} from '../domain/frontoffice.js';

export const guestName = (s, id) => s.find('guests', id)?.name || '—';
const PAY = { cash: 'Tunai', transfer: 'Transfer bank', card: 'Kartu debit/kredit', qris: 'QRIS' };
const CHARGE = { fnb: 'Makanan & minuman', laundry: 'Laundry', other: 'Lain-lain' };

// ---------- Daftar reservasi ----------
export function list(ctx, params) {
  const s = ctx.store;
  const status = params.status || 'aktif';
  const q = (params.q || '').toLowerCase();
  let rows = [...s.all('reservations')].sort((a, b) => b.arrival.localeCompare(a.arrival));
  if (status === 'aktif') rows = rows.filter((r) => ['tentative', 'confirmed', 'checked_in'].includes(r.status));
  else if (status !== 'semua') rows = rows.filter((r) => r.status === status);
  if (q) rows = rows.filter((r) => r.code.toLowerCase().includes(q) || guestName(s, r.guestId).toLowerCase().includes(q) || (s.find('guests', r.guestId)?.phone || '').includes(q));
  const filters = [['aktif', 'Aktif'], ['tentative', 'Menunggu konfirmasi'], ['confirmed', 'Terkonfirmasi'], ['checked_in', 'Menginap'], ['checked_out', 'Selesai'], ['cancelled', 'Batal'], ['no_show', 'Tidak datang'], ['semua', 'Semua']];
  return {
    title: 'Reservasi',
    html: `
    <div class="toolbar">
      <form class="search-form" data-form="search"><input type="search" name="q" value="${esc(params.q || '')}" placeholder="Cari nama, kode, atau nomor HP" aria-label="Cari reservasi"><input type="hidden" name="status" value="${esc(status)}"></form>
      <div class="chips">${filters.map(([k, l]) => `<a class="chip ${k === status ? 'on' : ''}" href="#/reservasi?status=${k}${q ? `&q=${encodeURIComponent(q)}` : ''}">${l}</a>`).join('')}</div>
      <button class="btn primary" data-action="new">Reservasi baru</button>
    </div>
    ${rows.length ? `<div class="table-wrap"><table class="table">
      <thead><tr><th>Tamu</th><th>Tanggal</th><th>Kamar</th><th>Status</th><th class="num">Saldo folio</th><th>Sumber</th></tr></thead>
      <tbody>${rows.map((r) => {
        const room = r.roomId ? s.find('rooms', r.roomId) : null;
        const f = folio(s, r.id);
        return `<tr class="clickable" data-action="open" data-id="${r.id}" tabindex="0">
          <td><b>${esc(guestName(s, r.guestId))}</b><br><small class="muted">${r.code}</small></td>
          <td>${dateShort(r.arrival)} – ${dateShort(r.departure)}<br><small class="muted">${diffDays(r.arrival, r.departure)} malam</small></td>
          <td>${room ? esc(room.number) : '<span class="warn-text">belum</span>'}<br><small class="muted">${esc(s.find('roomTypes', r.roomTypeId)?.name || '')}</small></td>
          <td><span class="status s-${r.status}">${RES_STATUS_LABEL[r.status]}</span></td>
          <td class="num ${f.balance > 0 ? 'due' : ''}">${money(f.balance)}</td>
          <td>${esc(r.source)}</td></tr>`;
      }).join('')}</tbody></table></div>`
      : empty(q ? 'Tidak ditemukan' : 'Belum ada reservasi di kategori ini', q ? `Tidak ada reservasi yang cocok dengan «${esc(q)}».` : 'Buat reservasi baru, atau bagikan halaman booking agar tamu memesan sendiri.', '<button class="btn primary" data-action="new">Reservasi baru</button>')}`,
    actions: {
      new: () => openNewReservation(ctx, {}),
      open: (el) => openReservation(ctx, el.dataset.id),
      search: (form) => { const d = formData(form); ctx.go(`reservasi?status=${d.status}&q=${encodeURIComponent(d.q)}`); },
    },
  };
}

// ---------- Form reservasi baru ----------
export function openNewReservation(ctx, pre = {}) {
  const s = ctx.store;
  const bd = s.settings.businessDate;
  const types = s.all('roomTypes');
  if (!types.length) return ctx.toast('Tambahkan tipe kamar di Pengaturan lebih dulu', 'error');
  const arrival = pre.arrival || bd;
  const departure = pre.departure || addDays(arrival, 1);
  const typeId = pre.roomTypeId || types[0].id;
  const guests = s.all('guests');

  const body = () => `
  <form data-form="create" class="form-grid">
    <fieldset class="span-2"><legend>Tamu</legend>
      <div class="two">
        ${field('Nama tamu', `<input name="guestName" list="guest-list" required autocomplete="off" value="${esc(pre.guestName || '')}" placeholder="Nama lengkap">`, 'Ketik nama tamu lama untuk memakai datanya')}
        ${field('No. HP / WhatsApp', `<input name="phone" inputmode="tel" value="${esc(pre.phone || '')}" placeholder="08…">`)}
      </div>
      <div class="two">
        ${field('Email', `<input name="email" type="email" value="${esc(pre.email || '')}" placeholder="opsional">`)}
        ${field('No. identitas (KTP/paspor)', '<input name="idNo" placeholder="opsional, bisa diisi saat check-in">')}
      </div>
      <datalist id="guest-list">${guests.map((g) => `<option value="${esc(g.name)}">${esc(g.phone || '')}</option>`).join('')}</datalist>
    </fieldset>
    <fieldset class="span-2"><legend>Menginap</legend>
      <div class="three">
        ${field('Datang', `<input type="date" name="arrival" value="${arrival}" min="${pre.walkIn ? bd : ''}" required data-mchange="recalc">`)}
        ${field('Keluar', `<input type="date" name="departure" value="${departure}" required data-mchange="recalc">`)}
        ${field('Tipe kamar', `<select name="roomTypeId" data-mchange="recalc">${types.map((t) => opt(t.id, `${t.name} — ${money(t.rate)}`, typeId)).join('')}</select>`)}
      </div>
      <div class="three">
        ${field('Nomor kamar', '<select name="roomId"></select>', 'Boleh dikosongkan, ditentukan saat check-in')}
        ${field('Dewasa', '<input type="number" name="adults" min="1" value="2">')}
        ${field('Anak', '<input type="number" name="children" min="0" value="0">')}
      </div>
      <div class="three">
        ${field('Tarif per malam', `<input type="number" name="rate" min="0" step="1000" value="${esc(pre.rate ?? '')}" placeholder="sesuai tipe" data-minput="recalc">`)}
        ${field('Sumber', `<select name="source">${SOURCES.map((x) => opt(x, x, pre.source || 'Telepon/WA')).join('')}</select>`)}
        ${field('Status', `<select name="status">${opt('confirmed', 'Terkonfirmasi', 'confirmed')}${opt('tentative', 'Menunggu konfirmasi')}</select>`)}
      </div>
      ${field('Catatan', '<input name="notes" placeholder="permintaan khusus, jam tiba, dll.">')}
    </fieldset>
    <div class="span-2 summary-box" id="res-summary" aria-live="polite"></div>
    <div class="span-2 form-actions">
      ${pre.walkIn ? '<label class="check"><input type="checkbox" name="checkinNow" checked> Langsung check-in</label>' : ''}
      <button type="button" class="btn ghost" data-modal-close>Batal</button>
      <button class="btn primary">Simpan reservasi</button>
    </div>
  </form>`;

  function recalc(m) {
    const f = m.querySelector('form');
    const d = formData(f);
    const tId = d.roomTypeId;
    const type = s.find('roomTypes', tId);
    const sum = m.querySelector('#res-summary');
    const sel = f.roomId;
    let keep = sel.value || pre.roomId || '';
    if (!d.arrival || !d.departure || d.departure <= d.arrival) {
      sum.innerHTML = '<p class="warn-text">Tanggal keluar harus setelah tanggal datang.</p>';
      sel.innerHTML = '<option value="">—</option>';
      return;
    }
    const avail = availability(s, tId, d.arrival, d.departure);
    const free = freeRooms(s, tId, d.arrival, d.departure);
    // Walk-in langsung check-in: usulkan kamar yang sudah siap.
    if (!keep && pre.walkIn) keep = (free.find((r) => ['VCI', 'VC'].includes(roomStatus(s, r).code)) || free[0])?.id || '';
    sel.innerHTML = `<option value="">Tentukan nanti</option>${free.map((r) => { const st = roomStatus(s, r); return opt(r.id, `${r.number}${st.code === 'VD' ? ' (kotor)' : ''}`, keep); }).join('')}`;
    const rate = d.rate !== '' ? +d.rate : type.rate;
    const e = estimate(s, rate, d.arrival, d.departure);
    sum.innerHTML = avail < 1
      ? `<p class="error-text">${esc(type.name)} penuh pada tanggal ini. Pilih tipe atau tanggal lain.</p>`
      : `<p><b>${e.nights} malam</b> × ${money(e.perNight.total)} = <b>${money(e.total)}</b> <span class="muted">(tarif ${money(e.perNight.base)}${e.perNight.service ? ` + service ${money(e.perNight.service)}` : ''} + pajak ${money(e.perNight.tax)} per malam). Sisa ${avail} kamar tipe ini.</span></p>`;
  }

  ctx.modal({
    title: pre.walkIn ? 'Tamu walk-in' : 'Reservasi baru',
    html: body(),
    wide: true,
    mount: (m) => recalc(m),
    actions: {
      recalc: (el) => recalc(el.closest('.modal')),
      create: (form) => {
        const d = formData(form);
        const r = ctx.run((st) => {
          let g = st.all('guests').find((x) => x.name.toLowerCase() === d.guestName.toLowerCase() && (!d.phone || !x.phone || x.phone === d.phone));
          if (!g) g = st.insert('guests', { name: d.guestName, phone: d.phone, email: d.email, idNo: d.idNo, createdAt: new Date().toISOString() });
          else Object.assign(g, { phone: d.phone || g.phone, email: d.email || g.email, idNo: d.idNo || g.idNo });
          const res = createReservation(st, { ...d, guestId: g.id, roomId: d.roomId || null });
          if (d.checkinNow) checkIn(st, res.id);
          return res;
        }, d.checkinNow ? 'Tamu sudah check-in' : 'Reservasi tersimpan');
        if (r) { ctx.closeModal(); openReservation(ctx, r.id); }
      },
    },
  });
}

// ---------- Detail reservasi + folio ----------
export function openReservation(ctx, id, opts = {}) {
  const s = ctx.store;
  const r = s.find('reservations', id);
  if (!r) return;
  const g = s.find('guests', r.guestId);
  const type = s.find('roomTypes', r.roomTypeId);
  const room = r.roomId ? s.find('rooms', r.roomId) : null;
  const f = folio(s, id);
  const editable = ['tentative', 'confirmed'].includes(r.status);
  const free = editable || r.status === 'checked_in' ? freeRooms(s, null, r.arrival, r.departure, r.id) : [];
  const bd = s.settings.businessDate;

  const html = `
  <div class="res-head">
    <div><p class="muted">${r.code} · ${esc(r.source)}</p>
      <p class="res-dates"><b>${dateShort(r.arrival)} – ${dateShort(r.departure)}</b> · ${diffDays(r.arrival, r.departure)} malam · ${r.adults} dewasa${r.children ? `, ${r.children} anak` : ''}</p>
      <p>${esc(type?.name)} · tarif ${money(r.rate)}/malam${room ? ` · Kamar <b>${esc(room.number)}</b>` : ''}</p>
      <p class="muted">${esc(g?.phone || '')} ${g?.email ? '· ' + esc(g.email) : ''} ${g?.idNo ? '· ID ' + esc(g.idNo) : ''}</p>
      ${r.notes ? `<p class="note">${esc(r.notes)}</p>` : ''}
    </div>
    <span class="status s-${r.status}">${RES_STATUS_LABEL[r.status]}</span>
  </div>

  <div class="res-actions">
    ${r.status === 'tentative' ? '<button class="btn" data-maction="confirm">Konfirmasi</button>' : ''}
    ${editable || r.status === 'checked_in' ? `<label class="inline-field">Kamar <select data-mchange="room" ${opts.focus === 'room' ? 'autofocus' : ''}>
        <option value="">${room ? esc(room.number) : 'Pilih'}</option>
        ${free.filter((x) => x.id !== r.roomId).map((x) => opt(x.id, `${x.number} · ${s.find('roomTypes', x.typeId)?.code || ''}${roomStatus(s, x).code === 'VD' ? ' (kotor)' : ''}`)).join('')}
      </select></label>` : ''}
    ${editable ? `<button class="btn primary" data-maction="checkin" ${r.arrival > bd ? 'disabled title="Belum tanggal datang"' : ''}>Check-in</button>` : ''}
    ${r.status === 'checked_in' ? `<button class="btn primary" data-maction="checkout">Check-out</button>${f.balance > 0 ? '<button class="btn" data-maction="checkoutCity">Check-out ke piutang usaha</button>' : ''}` : ''}
    ${editable ? '<button class="btn ghost" data-maction="edit">Ubah tanggal/tarif</button>' : ''}
    <button class="btn ghost" data-maction="print">Cetak folio</button>
    ${editable ? `<button class="btn ghost danger" data-maction="cancel">Batalkan</button>${r.arrival <= bd ? '<button class="btn ghost danger" data-maction="noshow">Tidak datang</button>' : ''}` : ''}
  </div>

  <section class="folio">
    <header><h3>Folio</h3><p>Tagihan <b>${money(f.totalCharges)}</b> · Dibayar <b>${money(f.totalPaid)}</b> · <span class="${f.balance > 0 ? 'due' : f.balance < 0 ? 'credit' : ''}">Saldo <b>${money(f.balance)}</b></span></p></header>
    <table class="table compact">
      <thead><tr><th>Tanggal</th><th>Keterangan</th><th class="num">Jumlah</th></tr></thead>
      <tbody>
        ${f.charges.map((c) => `<tr><td>${dateShort(c.date)}</td><td>${esc(c.desc)}<br><small class="muted">${money(c.base)}${c.service ? ` + service ${money(c.service)}` : ''} + pajak ${money(c.tax)}</small></td><td class="num">${money(c.base + c.service + c.tax)}</td></tr>`).join('')}
        ${f.payments.map((p) => `<tr class="pay"><td>${dateShort(p.date)}</td><td>${p.kind === 'deposit' ? 'Deposit' : 'Pembayaran'} · ${PAY[p.method] || p.method}${p.note ? ` · ${esc(p.note)}` : ''}</td><td class="num">−${money(p.amount)}</td></tr>`).join('')}
        ${!f.charges.length && !f.payments.length ? `<tr><td colspan="3" class="muted">Belum ada transaksi. Tarif kamar diposting otomatis setiap night audit selama tamu menginap.</td></tr>` : ''}
      </tbody>
    </table>
    <div class="folio-forms">
      <form data-form="pay" class="mini-form">
        <h4>Terima pembayaran${r.status === 'checked_in' || r.status === 'checked_out' ? '' : ' (deposit)'}</h4>
        <div class="two">
          <input type="number" name="amount" min="1" step="1" required placeholder="Jumlah" value="${f.balance > 0 ? f.balance : ''}" aria-label="Jumlah pembayaran">
          <select name="method" aria-label="Metode">${Object.entries(PAY).map(([k, v]) => opt(k, v, 'cash')).join('')}</select>
        </div>
        <input name="note" placeholder="Catatan (no. referensi transfer, dll.)" aria-label="Catatan">
        <button class="btn">Catat pembayaran</button>
      </form>
      ${r.status === 'checked_in' ? `<form data-form="charge" class="mini-form">
        <h4>Tambah biaya</h4>
        <div class="two">
          <select name="type" aria-label="Jenis biaya">${Object.entries(CHARGE).map(([k, v]) => opt(k, v)).join('')}</select>
          <input type="number" name="amount" min="1" required placeholder="Harga sebelum pajak" aria-label="Jumlah">
        </div>
        <input name="desc" required placeholder="Keterangan, mis. Nasi goreng ×2" aria-label="Keterangan">
        <button class="btn">Tambah ke folio</button>
      </form>` : ''}
    </div>
  </section>`;

  const reopen = () => { ctx.closeModal(); openReservation(ctx, id); };
  ctx.modal({
    title: esc(g?.name || 'Reservasi'),
    html,
    wide: true,
    actions: {
      confirm: () => { if (ctx.run((st) => updateReservation(st, id, { status: 'confirmed' }), 'Reservasi dikonfirmasi')) reopen(); },
      room: (el) => { if (el.value && ctx.run((st) => assignRoom(st, id, el.value), 'Kamar ditetapkan')) reopen(); },
      checkin: () => { if (ctx.run((st) => checkIn(st, id), 'Tamu sudah check-in')) reopen(); },
      checkout: () => { if (ctx.run((st) => checkOut(st, id), 'Check-out selesai, kamar ditandai kotor')) reopen(); },
      checkoutCity: () => {
        if (!ctx.confirm(`Pindahkan saldo ${money(f.balance)} ke piutang usaha (ditagih kemudian, mis. ke perusahaan) lalu check-out?`)) return;
        if (ctx.run((st) => checkOut(st, id, { toCityLedger: true }), 'Check-out selesai, saldo dipindah ke piutang usaha')) reopen();
      },
      cancel: () => { if (ctx.confirm('Batalkan reservasi ini?') && ctx.run((st) => cancelReservation(st, id), 'Reservasi dibatalkan')) reopen(); },
      noshow: () => { if (ctx.confirm('Tandai tamu tidak datang?') && ctx.run((st) => cancelReservation(st, id, { noShow: true }), 'Ditandai tidak datang')) reopen(); },
      edit: () => editReservation(ctx, id),
      print: () => printFolio(ctx, id),
      pay: (form) => { const d = formData(form); if (ctx.run((st) => addPayment(st, id, d), 'Pembayaran tercatat')) reopen(); },
      charge: (form) => { const d = formData(form); if (ctx.run((st) => addCharge(st, id, d), 'Biaya ditambahkan')) reopen(); },
    },
  });
}

function editReservation(ctx, id) {
  const s = ctx.store;
  const r = s.find('reservations', id);
  ctx.modal({
    title: `Ubah ${r.code}`,
    html: `<form data-form="save" class="form-grid">
      ${field('Datang', `<input type="date" name="arrival" value="${r.arrival}" required>`)}
      ${field('Keluar', `<input type="date" name="departure" value="${r.departure}" required>`)}
      ${field('Tipe kamar', `<select name="roomTypeId">${s.all('roomTypes').map((t) => opt(t.id, t.name, r.roomTypeId)).join('')}</select>`)}
      ${field('Tarif per malam', `<input type="number" name="rate" min="0" value="${r.rate}">`)}
      ${field('Dewasa', `<input type="number" name="adults" min="1" value="${r.adults}">`)}
      ${field('Anak', `<input type="number" name="children" min="0" value="${r.children}">`)}
      <div class="span-2">${field('Catatan', `<input name="notes" value="${esc(r.notes)}">`)}</div>
      <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Simpan</button></div>
    </form>`,
    actions: {
      save: (form) => {
        const d = formData(form);
        const patch = { ...d, rate: +d.rate, adults: +d.adults, children: +d.children };
        if (d.roomTypeId !== r.roomTypeId) patch.roomId = null;
        if (ctx.run((st) => updateReservation(st, id, patch), 'Reservasi diperbarui')) { ctx.closeModal(); openReservation(ctx, id); }
      },
    },
  });
}

function printFolio(ctx, id) {
  const s = ctx.store;
  const r = s.find('reservations', id);
  const g = s.find('guests', r.guestId);
  const room = r.roomId ? s.find('rooms', r.roomId) : null;
  const f = folio(s, id);
  const h = s.settings.hotel;
  const w = window.open('', '_blank');
  if (!w) return ctx.toast('Izinkan pop-up untuk mencetak', 'error');
  w.document.write(`<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>Folio ${r.code}</title>
  <style>body{font:13px/1.5 system-ui,sans-serif;margin:32px;color:#1e2a32}h1{font-size:18px;margin:0}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{padding:6px 4px;border-bottom:1px solid #ddd;text-align:left}td.n,th.n{text-align:right}.tot td{font-weight:700;border-top:2px solid #1e2a32}.muted{color:#666}</style></head><body>
  <h1>${esc(h.name || 'Hotel')}</h1><div class="muted">${esc(h.address || '')} ${esc(h.phone || '')}</div>
  <h2 style="font-size:15px;margin-top:20px">Folio tamu ${r.code}</h2>
  <div>${esc(g?.name)}${room ? ` · Kamar ${esc(room.number)}` : ''} · ${r.arrival} s.d. ${r.departure}</div>
  <table><thead><tr><th>Tanggal</th><th>Keterangan</th><th class="n">Tarif</th><th class="n">Service</th><th class="n">Pajak</th><th class="n">Jumlah</th></tr></thead><tbody>
  ${f.charges.map((c) => `<tr><td>${c.date}</td><td>${esc(c.desc)}</td><td class="n">${money(c.base)}</td><td class="n">${money(c.service)}</td><td class="n">${money(c.tax)}</td><td class="n">${money(c.base + c.service + c.tax)}</td></tr>`).join('')}
  ${f.payments.map((p) => `<tr><td>${p.date}</td><td>${p.kind === 'deposit' ? 'Deposit' : 'Pembayaran'} (${PAY[p.method] || p.method})</td><td></td><td></td><td></td><td class="n">−${money(p.amount)}</td></tr>`).join('')}
  <tr class="tot"><td colspan="5">Saldo</td><td class="n">${money(f.balance)}</td></tr></tbody></table>
  <p class="muted" style="margin-top:24px">Dicetak ${new Date().toLocaleString('id-ID')}</p>
  <script>print()<\/script></body></html>`);
  w.document.close();
}

// ---------- Tamu ----------
export function guests(ctx, params) {
  const s = ctx.store;
  const q = (params.q || '').toLowerCase();
  const rows = s.all('guests').filter((g) => !q || g.name.toLowerCase().includes(q) || (g.phone || '').includes(q))
    .map((g) => {
      const stays = s.all('reservations').filter((r) => r.guestId === g.id);
      const done = stays.filter((r) => r.status === 'checked_out');
      const nights = done.reduce((n, r) => n + diffDays(r.arrival, r.departure), 0);
      const spend = stays.reduce((n, r) => n + folio(s, r.id).totalCharges, 0);
      const last = stays.map((r) => r.arrival).sort().at(-1);
      return { g, stays: stays.length, nights, spend, last };
    }).sort((a, b) => (b.last || '').localeCompare(a.last || ''));
  return {
    title: 'Tamu',
    html: `<div class="toolbar">
      <form class="search-form" data-form="search"><input type="search" name="q" value="${esc(params.q || '')}" placeholder="Cari nama atau nomor HP" aria-label="Cari tamu"></form>
      <button class="btn ghost" data-action="csv">Ekspor CSV</button>
    </div>
    ${rows.length ? `<div class="table-wrap"><table class="table">
      <thead><tr><th>Nama</th><th>Kontak</th><th class="num">Reservasi</th><th class="num">Malam menginap</th><th class="num">Total tagihan</th><th>Terakhir</th></tr></thead>
      <tbody>${rows.map(({ g, stays, nights, spend, last }) => `<tr><td><b>${esc(g.name)}</b>${g.idNo ? `<br><small class="muted">ID ${esc(g.idNo)}</small>` : ''}</td><td>${esc(g.phone || '')}<br><small class="muted">${esc(g.email || '')}</small></td><td class="num">${stays}</td><td class="num">${nights}</td><td class="num">${money(spend)}</td><td>${last ? dateShort(last) : ''}</td></tr>`).join('')}</tbody>
    </table></div>` : empty('Belum ada data tamu', 'Data tamu tersimpan otomatis setiap kali reservasi dibuat.')}`,
    actions: {
      search: (form) => ctx.go(`tamu?q=${encodeURIComponent(formData(form).q)}`),
      csv: () => csvDownload('tamu.csv', [['Nama', 'HP', 'Email', 'No. identitas', 'Reservasi', 'Malam', 'Total tagihan'], ...rows.map(({ g, stays, nights, spend }) => [g.name, g.phone, g.email, g.idNo, stays, nights, spend])]),
    },
  };
}
