import { esc, money, dateShort, dayLabel, empty } from '../ui/kit.js';
import { addDays, eachDay } from '../core/dates.js';
import { roomStatus, arrivalsDepartures, folio, nightAudit, ACTIVE_STATUSES, checkIn, checkOut, freeRooms } from '../domain/frontoffice.js';
import { openReservation, openNewReservation, guestName } from './reservations.js';

export const STATUS_CLASS = { VC: 'st-vc', VCI: 'st-vci', VD: 'st-vd', OC: 'st-oc', OD: 'st-od', OOO: 'st-ooo' };

// ---------- Hari ini: siapa yang harus di-check-in / check-out sekarang ----------
export function today(ctx) {
  const s = ctx.store;
  const bd = s.settings.businessDate;
  const { arrivals, departures, inHouse, pending } = arrivalsDepartures(s, bd);
  const rooms = s.all('rooms');
  if (!rooms.length) return { title: 'Hari ini', html: empty('Belum ada kamar', 'Tambahkan tipe kamar dan nomor kamar di Pengaturan untuk mulai menerima tamu.', '<a class="btn primary" href="#/pengaturan">Buka Pengaturan</a>') };
  const st = rooms.map((r) => roomStatus(s, r, bd));
  const count = (c) => st.filter((x) => x.code === c).length;
  const ready = count('VC') + count('VCI');

  const arrivalRow = (r) => {
    const room = r.roomId ? s.find('rooms', r.roomId) : null;
    const rs = room ? roomStatus(s, room, bd) : null;
    const f = folio(s, r.id);
    const type = s.find('roomTypes', r.roomTypeId);
    const blocker = !room ? 'Belum ada kamar' : rs.occupied ? `Kamar ${room.number} masih terisi` : rs.code === 'VD' ? `Kamar ${room.number} belum dibersihkan` : rs.code === 'OOO' ? `Kamar ${room.number} rusak` : '';
    return `<li class="task">
      <button class="task-main" data-action="open" data-id="${r.id}">
        <b>${esc(guestName(s, r.guestId))}</b>
        <span>${esc(type?.name || '')} · ${r.adults + r.children} org · ${dateShort(r.arrival)}–${dateShort(r.departure)}${r.status === 'tentative' ? ' · <em class="warn-text">belum dikonfirmasi</em>' : ''}</span>
        ${f.totalPaid ? `<span class="muted">Deposit ${money(f.totalPaid)}</span>` : ''}
      </button>
      <div class="task-side">
        ${room ? `<span class="room-tag ${STATUS_CLASS[rs.code]}">${esc(room.number)}</span>` : ''}
        ${blocker ? `${!room ? `<button class="btn sm" data-action="assign" data-id="${r.id}">Pilih kamar</button>` : `<span class="blocker">${blocker}</span>`}` : `<button class="btn primary sm" data-action="checkin" data-id="${r.id}">Check-in</button>`}
      </div></li>`;
  };

  const departureRow = (r) => {
    const room = s.find('rooms', r.roomId);
    const f = folio(s, r.id);
    return `<li class="task">
      <button class="task-main" data-action="open" data-id="${r.id}">
        <b>${esc(guestName(s, r.guestId))}</b>
        <span>Kamar ${esc(room?.number)} · keluar ${dateShort(r.departure)}${r.departure < bd ? ' · <em class="warn-text">lewat jadwal</em>' : ''}</span>
      </button>
      <div class="task-side">
        ${f.balance > 0 ? `<span class="due">Tagihan ${money(f.balance)}</span><button class="btn sm" data-action="open" data-id="${r.id}">Folio</button>` : `<button class="btn primary sm" data-action="checkout" data-id="${r.id}">Check-out</button>`}
      </div></li>`;
  };

  const inHouseRows = inHouse.filter((r) => !departures.includes(r)).map((r) => {
    const room = s.find('rooms', r.roomId);
    const f = folio(s, r.id);
    return `<li class="row-line"><button class="linkish" data-action="open" data-id="${r.id}"><span class="room-num">${esc(room?.number)}</span>${esc(guestName(s, r.guestId))}</button><span class="muted">s.d. ${dateShort(r.departure)}</span><span class="${f.balance > 0 ? 'due' : 'muted'}">${money(f.balance)}</span></li>`;
  }).join('');

  const auditBlocked = departures.length > 0;
  return {
    title: 'Hari ini',
    html: `
    <section class="today-head">
      <p class="lead">Kamar siap dijual: <b>${ready}</b> dari ${rooms.length}. Perlu dibersihkan: <b>${count('VD') + count('OD')}</b>. Tidak bisa dijual: <b>${count('OOO')}</b>.</p>
      <div class="actions">
        <button class="btn primary" data-action="new">Reservasi baru</button>
        <button class="btn" data-action="walkin">Tamu walk-in</button>
        <button class="btn ghost" data-action="audit" title="Posting tarif kamar malam ini, tandai tamu tidak datang, lalu ganti ke tanggal berikutnya">Tutup hari (night audit)</button>
      </div>
    </section>
    ${pending.length ? `<p class="notice">Ada <b>${pending.length}</b> reservasi menunggu konfirmasi, termasuk pesanan dari halaman booking. <a href="#/reservasi?status=tentative">Lihat</a></p>` : ''}
    <div class="today-grid">
      <section class="panel">
        <header class="panel-head"><h2>Kedatangan</h2><span class="count">${arrivals.length}</span></header>
        ${arrivals.length ? `<ul class="tasks">${arrivals.map(arrivalRow).join('')}</ul>` : empty('Tidak ada kedatangan hari ini', 'Tamu walk-in bisa langsung dicatat dengan tombol «Tamu walk-in».')}
      </section>
      <section class="panel">
        <header class="panel-head"><h2>Keberangkatan</h2><span class="count">${departures.length}</span></header>
        ${departures.length ? `<ul class="tasks">${departures.map(departureRow).join('')}</ul>` : empty('Tidak ada keberangkatan hari ini', 'Tamu yang jadwal keluarnya hari ini akan muncul di sini.')}
      </section>
      <section class="panel span-2">
        <header class="panel-head"><h2>Sedang menginap</h2><span class="count">${inHouse.length - departures.length}</span><span class="muted head-note">kamar · tamu · sampai · saldo folio</span></header>
        ${inHouseRows ? `<ul class="lines">${inHouseRows}</ul>` : empty('Belum ada tamu menginap', 'Tamu yang sudah check-in tampil di sini.')}
      </section>
    </div>`,
    actions: {
      open: (el) => openReservation(ctx, el.dataset.id),
      new: () => openNewReservation(ctx, {}),
      walkin: () => openNewReservation(ctx, { arrival: bd, departure: addDays(bd, 1), source: 'Walk-in', walkIn: true }),
      assign: (el) => openReservation(ctx, el.dataset.id, { focus: 'room' }),
      checkin: (el) => ctx.run((st) => checkIn(st, el.dataset.id), 'Tamu sudah check-in'),
      checkout: (el) => ctx.run((st) => checkOut(st, el.dataset.id), 'Tamu sudah check-out, kamar ditandai kotor'),
      audit: () => {
        if (auditBlocked && !ctx.confirm(`${departures.length} tamu dijadwalkan keluar tetapi belum check-out. Tarif malam ini tidak diposting untuk mereka. Tetap tutup hari?`)) return;
        if (!ctx.confirm(`Tutup tanggal ${bd}? Tarif kamar malam ini akan diposting ke folio dan reservasi yang tidak datang ditandai «Tidak datang».`)) return;
        const r = ctx.run((st) => nightAudit(st));
        if (r) ctx.toast(`Night audit selesai: ${r.posted.length} tarif kamar diposting, ${r.noShows.length} tidak datang. Tanggal operasional sekarang ${r.next}.`, 'ok');
      },
    },
  };
}

// ---------- Rak kamar: kamar × tanggal ----------
export function rack(ctx, params) {
  const s = ctx.store;
  const start = params.from || s.settings.businessDate;
  const days = eachDay(start, addDays(start, 14));
  const rooms = [...s.all('rooms')].sort((a, b) => a.number.localeCompare(b.number, 'id', { numeric: true }));
  if (!rooms.length) return { title: 'Rak kamar', html: empty('Belum ada kamar', 'Tambahkan kamar di Pengaturan.', '<a class="btn primary" href="#/pengaturan">Buka Pengaturan</a>') };
  const types = new Map(s.all('roomTypes').map((t) => [t.id, t]));
  const res = s.all('reservations').filter((r) => ACTIVE_STATUSES.has(r.status) || r.status === 'checked_out');
  const unassigned = s.all('reservations').filter((r) => ACTIVE_STATUSES.has(r.status) && !r.roomId && r.departure > start && r.arrival < days.at(-1));

  const rows = rooms.map((room) => {
    const st = roomStatus(s, room, s.settings.businessDate);
    const cells = [];
    for (let i = 0; i < days.length; i++) {
      const d = days[i];
      const r = res.find((x) => x.roomId === room.id && x.arrival <= d && d < x.departure);
      if (r && (r.arrival === d || i === 0)) {
        const span = Math.min(days.length - i, days.indexOf(r.departure) === -1 ? days.length - i : days.indexOf(r.departure) - i);
        cells.push(`<td colspan="${span}" class="bar-cell"><button class="bar s-${r.status}" data-action="open" data-id="${r.id}" title="${esc(guestName(s, r.guestId))} ${dateShort(r.arrival)}–${dateShort(r.departure)}">${esc(guestName(s, r.guestId))}</button></td>`);
        i += span - 1;
      } else if (!r) {
        cells.push(`<td class="${dayLabel(d).weekend ? 'we' : ''}"><button class="cell-add" data-action="new" data-room="${room.id}" data-date="${d}" aria-label="Reservasi kamar ${esc(room.number)} tanggal ${dateShort(d)}"></button></td>`);
      }
    }
    return `<tr><th scope="row"><span class="room-tag ${STATUS_CLASS[st.code]}" title="${st.label}">${esc(room.number)}</span><small>${esc(types.get(room.typeId)?.code || '')}</small></th>${cells.join('')}</tr>`;
  }).join('');

  return {
    title: 'Rak kamar',
    html: `
    <div class="toolbar">
      <div class="seg">
        <a class="btn sm" href="#/rak-kamar?from=${addDays(start, -7)}">‹ 7 hari</a>
        <a class="btn sm" href="#/rak-kamar">Hari ini</a>
        <a class="btn sm" href="#/rak-kamar?from=${addDays(start, 7)}">7 hari ›</a>
      </div>
      <div class="legend" aria-label="Keterangan warna">
        <span><i class="room-tag st-vc"></i>Kosong bersih</span><span><i class="room-tag st-vci"></i>Siap (diinspeksi)</span><span><i class="room-tag st-vd"></i>Kosong kotor</span>
        <span><i class="room-tag st-oc"></i>Terisi</span><span><i class="room-tag st-od"></i>Terisi kotor</span><span><i class="room-tag st-ooo"></i>Rusak</span>
      </div>
    </div>
    ${unassigned.length ? `<p class="notice">${unassigned.length} reservasi belum mendapat nomor kamar: ${unassigned.slice(0, 6).map((r) => `<button class="linkish" data-action="open" data-id="${r.id}">${esc(guestName(s, r.guestId))} (${dateShort(r.arrival)})</button>`).join(', ')}</p>` : ''}
    <p class="hint">Klik sel kosong untuk membuat reservasi pada kamar dan tanggal itu. Klik nama tamu untuk membuka reservasinya.</p>
    <div class="rack-wrap"><table class="rack"><colgroup><col class="c-room">${days.map(() => '<col class="c-day">').join('')}</colgroup>
      <thead><tr><th class="corner">Kamar</th>${days.map((d) => { const l = dayLabel(d); return `<th class="${l.weekend ? 'we' : ''} ${d === s.settings.businessDate ? 'today' : ''}"><small>${l.wd}</small>${l.d}<small>${l.mon}</small></th>`; }).join('')}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`,
    actions: {
      open: (el) => openReservation(ctx, el.dataset.id),
      new: (el) => {
        const room = s.find('rooms', el.dataset.room);
        const free = freeRooms(s, room.typeId, el.dataset.date, addDays(el.dataset.date, 1)).some((r) => r.id === room.id);
        if (!free) return ctx.toast('Kamar ini tidak tersedia pada tanggal tersebut', 'error');
        openNewReservation(ctx, { roomTypeId: room.typeId, roomId: room.id, arrival: el.dataset.date, departure: addDays(el.dataset.date, 1) });
      },
    },
  };
}
