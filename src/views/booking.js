// Halaman pemesanan untuk tamu. Tidak meminta data kartu atau pembayaran.
import { esc, money, dateLong, field, formData } from '../ui/kit.js';
import { addDays, diffDays } from '../core/dates.js';
import { availability, estimate, createReservation } from '../domain/frontoffice.js';
import { paymentLink, amountDue } from '../domain/integrations.js';

const waNumber = (phone) => { const d = String(phone || '').replace(/\D/g, ''); return d.startsWith('0') ? `62${d.slice(1)}` : d; };

export function page(ctx, params) {
  const s = ctx.store;
  const h = s.settings.hotel;
  const min = s.settings.businessDate;
  const arrival = params.in && params.in >= min ? params.in : min;
  const departure = params.out && params.out > arrival ? params.out : addDays(arrival, 1);
  const guests = Math.max(1, +params.g || 2);
  const nights = diffDays(arrival, departure);
  const types = s.all('roomTypes').filter((t) => (t.capacity || 2) >= guests);
  const offers = types.map((t) => ({ t, left: availability(s, t.id, arrival, departure), est: estimate(s, t.rate, arrival, departure) }));
  const done = params.done ? s.all('reservations').find((r) => r.code === params.done) : null;

  const header = `<header class="pub-head"><span class="mark" aria-hidden="true">W</span><div><b>${esc(h.name || 'Hotel')}</b><small>${esc(h.address || '')}</small></div></header>`;
  const demoNote = '<p class="pub-note">Versi tanpa server: pesanan disimpan di browser ini dan perlu dikirim ke hotel lewat WhatsApp agar diterima. Pembayaran dicek staf hotel sebelum pesanan dikonfirmasi.</p>';

  if (done) {
    const g = s.find('guests', done.guestId);
    const t = s.find('roomTypes', done.roomTypeId);
    const est = estimate(s, done.rate, done.arrival, done.departure);
    const pay = s.settings.payment;
    const due = amountDue(pay, est.total);
    const link = paymentLink(pay.payLink, { code: done.code, total: due, name: g?.name });
    const payBlock = pay.enabled ? `<div class="pay-box"><h2>Pembayaran</h2>
      <p>${pay.depositPct ? `Uang muka ${pay.depositPct}%` : 'Jumlah yang dibayar'}: <b>${money(due)}</b>. Cantumkan kode <b>${esc(done.code)}</b> pada berita transfer.</p>
      ${pay.bankAccounts ? `<pre class="pre">${esc(pay.bankAccounts)}</pre>` : ''}
      ${pay.qrisImage ? `<img src="${pay.qrisImage}" alt="QRIS ${esc(h.name || 'hotel')}" class="qris-preview" width="200" height="200">` : ''}
      ${link ? `<p><a class="btn" href="${esc(link)}" target="_blank" rel="noopener">Bayar online</a></p>` : ''}
      ${pay.note ? `<p class="muted">${esc(pay.note)}</p>` : ''}</div>` : '';
    const msg = `Halo ${h.name || ''}, saya ingin memesan kamar.\nKode: ${done.code}\nNama: ${g?.name}\nTipe: ${t?.name}\nTanggal: ${done.arrival} s.d. ${done.departure} (${est.nights} malam)\nTamu: ${done.adults} orang\nPerkiraan total: ${money(est.total)}${pay.enabled && pay.depositPct ? `\nUang muka: ${money(due)}` : ''}`;
    return {
      html: `${header}<main class="pub-main"><section class="panel">
        <h1>Pesanan ${esc(done.code)} tercatat</h1>
        <p>${esc(t?.name)} · ${dateLong(done.arrival)} sampai ${dateLong(done.departure)} · ${est.nights} malam</p>
        <p class="pub-total">Perkiraan total ${money(est.total)} <small class="muted">termasuk pajak${s.settings.payment.enabled ? '' : ', dibayar di hotel'}</small></p>
        <p>Status: <b>menunggu konfirmasi hotel</b>. Kamar belum dijamin sampai hotel mengonfirmasi.</p>
        ${payBlock}
        ${h.phone ? `<a class="btn primary big" href="https://wa.me/${waNumber(h.phone)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Kirim pesanan lewat WhatsApp</a>` : `<p class="muted">Hubungi hotel dan sebutkan kode ${esc(done.code)}.</p>`}
        <p><a href="#/booking">Pesan kamar lain</a></p>
      </section>${demoNote}</main>`,
    };
  }

  const pick = params.type ? offers.find((o) => o.t.id === params.type && o.left > 0) : null;

  return {
    html: `${header}<main class="pub-main">
      <form class="panel search" data-form="search">
        <div class="form-grid four">
          ${field('Datang', `<input type="date" name="in" min="${min}" value="${arrival}" required>`)}
          ${field('Pulang', `<input type="date" name="out" min="${addDays(min, 1)}" value="${departure}" required>`)}
          ${field('Tamu', `<input type="number" name="g" min="1" max="12" value="${guests}">`)}
          <div class="field"><span class="field-label">&nbsp;</span><button class="btn primary">Cek kamar</button></div>
        </div>
      </form>
      <h1 class="pub-h">${nights} malam, ${dateLong(arrival)} – ${dateLong(departure)}</h1>
      ${!s.all('roomTypes').length ? '<p class="empty">Hotel belum membuka pemesanan online.</p>' : !offers.length ? `<p class="empty">Tidak ada tipe kamar untuk ${guests} orang. Kurangi jumlah tamu atau hubungi hotel.</p>` : `
      <div class="offers">${offers.map(({ t, left, est }) => `<article class="offer ${left ? '' : 'soldout'}">
        <div><h2>${esc(t.name)}</h2><p class="muted">${esc(t.description || '')}</p><p class="muted small">Maks. ${t.capacity || 2} orang</p></div>
        <div class="offer-price">${left ? `<b>${money(est.total)}</b><small>${money(est.perNight.total)} / malam termasuk pajak</small>
          ${left <= 3 ? `<small class="warn-text">Sisa ${left} kamar</small>` : ''}
          <a class="btn ${pick?.t.id === t.id ? 'primary' : ''}" href="#/booking?in=${arrival}&out=${departure}&g=${guests}&type=${t.id}">Pilih</a>` : '<b class="muted">Penuh</b>'}</div>
      </article>`).join('')}</div>`}
      ${pick ? `<form class="panel" data-form="book" id="book-form">
        <h2>Data pemesan · ${esc(pick.t.name)}, ${money(pick.est.total)}</h2>
        <div class="form-grid">
          ${field('Nama lengkap', '<input name="name" required autocomplete="name">')}
          ${field('No. WhatsApp', '<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="08…">')}
          ${field('Email', '<input name="email" type="email" autocomplete="email">')}
          ${field('Perkiraan jam tiba', `<input name="eta" type="time" value="${s.settings.checkInTime}">`)}
          <div class="span-2">${field('Permintaan khusus', '<textarea name="notes" rows="2" placeholder="mis. kamar bebas asap rokok, kasur tambahan"></textarea>')}</div>
        </div>
        <p class="muted small">Data hanya dipakai hotel untuk pesanan ini. Check-in ${s.settings.checkInTime}, check-out ${s.settings.checkOutTime}.</p>
        <div class="form-actions"><button class="btn primary big">Pesan sekarang</button></div>
      </form>` : ''}
      ${demoNote}
    </main>`,
    mount: () => { if (pick) document.getElementById('book-form')?.scrollIntoView({ block: 'start' }); },
    actions: {
      search: (form) => { const d = formData(form); location.hash = `#/booking?in=${d.in}&out=${d.out}&g=${d.g}`; },
      book: (form) => {
        const d = formData(form);
        try {
          const r = s.tx(() => {
            const g = s.insert('guests', { name: d.name, phone: d.phone, email: d.email, idNo: '', createdAt: new Date().toISOString() });
            return createReservation(s, { guestId: g.id, roomTypeId: pick.t.id, arrival, departure, adults: guests, status: 'tentative', source: 'Website', notes: [d.eta && `Tiba sekitar ${d.eta}`, d.notes].filter(Boolean).join('. ') });
          });
          location.hash = `#/booking?done=${r.code}`;
        } catch (e) { ctx.toast(e.message, 'error'); }
      },
    },
  };
}
