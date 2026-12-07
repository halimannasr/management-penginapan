import { esc, money, opt, field, formData, empty, csvDownload, dateShort } from '../ui/kit.js';
import { addDays, monthRange } from '../core/dates.js';
import { EVENTS, saveWebhook, removeWebhook, deliver, testEvent, retryDelivery, importIcs, exportIcs, journalRows, paymentLink, amountDue, envelope } from '../domain/integrations.js';

const TABS = [['pembayaran', 'Pembayaran'], ['webhook', 'Webhook'], ['kalender', 'Kalender OTA (iCal)'], ['ekspor', 'Ekspor data'], ['developer', 'Untuk pengembang']];

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function view(ctx, params) {
  const tab = params.tab || 'pembayaran';
  const head = `<div class="toolbar"><div class="chips">${TABS.map(([k, l]) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/integrasi?tab=${k}">${l}</a>`).join('')}</div></div>`;
  const out = ({ pembayaran, webhook, kalender, ekspor, developer }[tab] || pembayaran)(ctx, params);
  return { title: 'Integrasi', html: head + out.html, actions: out.actions };
}

// ---------- Pembayaran ----------
function pembayaran(ctx) {
  const s = ctx.store;
  const p = s.settings.payment;
  const sampleLink = paymentLink(p.payLink, { code: 'R00123', total: 770000, name: 'Nama Tamu' });
  return {
    html: `<div class="split">
      <form class="panel" data-form="save">
        <h2>Instruksi pembayaran untuk tamu</h2>
        <p class="hint">Tampil di halaman booking setelah tamu memesan dan bisa disalin ke pesan WhatsApp. Staf tetap mencatat pembayaran di folio setelah dana diterima.</p>
        <label class="check"><input type="checkbox" name="enabled" ${p.enabled ? 'checked' : ''}> Tampilkan instruksi pembayaran di halaman booking</label>
        <div class="form-grid">
          ${field('Uang muka (%)', `<input name="depositPct" type="number" min="0" max="100" value="${p.depositPct || 0}">`, '0 = bayar penuh. Isi mis. 30 untuk DP 30%.')}
          <div></div>
          <div class="span-2">${field('Rekening bank', `<textarea name="bankAccounts" rows="3" placeholder="BSI 123-456-7890 a.n. PT Wisma Contoh&#10;BCA 098-765-4321 a.n. PT Wisma Contoh">${esc(p.bankAccounts)}</textarea>`)}</div>
          <div class="span-2">${field('Link pembayaran', `<input name="payLink" type="url" value="${esc(p.payLink)}" placeholder="https://…?order={kode}&amount={total}">`, 'Link pembayaran dari dashboard payment gateway atau halaman bayar Anda. {kode}, {total}, dan {nama} diganti otomatis.')}</div>
          <div class="span-2">${field('Catatan', `<input name="note" value="${esc(p.note)}" placeholder="mis. Kirim bukti transfer ke WhatsApp hotel">`)}</div>
        </div>
        <h2>QRIS statis</h2>
        ${p.qrisImage ? `<img src="${p.qrisImage}" alt="QRIS hotel" class="qris-preview" width="180" height="180"><p><button type="button" class="btn ghost sm" data-action="qrisDel">Hapus gambar QRIS</button></p>` : '<p class="muted">Belum ada. Unggah gambar QRIS dari bank/penyedia Anda (maks. 400 KB).</p>'}
        <label class="btn file-btn">Pilih gambar QRIS<input type="file" accept="image/*" data-change="qris" hidden></label>
        <div class="form-actions"><button class="btn primary">Simpan</button></div>
      </form>
      <div class="stack">
        <section class="panel"><h2>Pratinjau</h2>
          ${p.enabled ? `<p>Contoh tagihan 770.000: tamu diminta membayar <b>${money(amountDue(p, 770000))}</b>${p.depositPct ? ` (DP ${p.depositPct}%)` : ''}.</p>
            ${p.bankAccounts ? `<pre class="pre">${esc(p.bankAccounts)}</pre>` : ''}${sampleLink ? `<p>Link: <code class="wrap">${esc(sampleLink)}</code></p>` : ''}` : '<p class="muted">Instruksi pembayaran belum ditampilkan di halaman booking.</p>'}
        </section>
        <section class="panel"><h2>Payment gateway otomatis</h2>
          <p>Midtrans, Xendit, Duitku, DOKU, iPaymu, dan sejenisnya membuat tagihan lewat <b>server key</b> yang wajib dirahasiakan, lalu memberi tahu hotel lewat webhook saat tamu membayar. Keduanya butuh server, jadi belum bisa dijalankan dari versi browser ini.</p>
          <p>Sementara itu: buat link pembayaran di dashboard penyedia lalu tempel di kolom «Link pembayaran». Rencana integrasi otomatis ada di <a href="https://github.com/halimannasr/management-penginapan/blob/main/docs/INTEGRASI.md" target="_blank" rel="noopener">docs/INTEGRASI.md</a>.</p>
          <p class="muted small">Wisma tidak pernah meminta atau menyimpan nomor kartu.</p>
        </section>
      </div></div>`,
    actions: {
      save: (form) => {
        const d = formData(form);
        if (d.payLink && !/^https:\/\//.test(d.payLink)) return ctx.toast('Link pembayaran harus diawali https://', 'error');
        ctx.run((st) => Object.assign(st.settings.payment, { enabled: d.enabled, depositPct: Math.min(100, Math.max(0, +d.depositPct || 0)), bankAccounts: d.bankAccounts, payLink: d.payLink, note: d.note }), 'Pengaturan pembayaran disimpan');
      },
      qris: (el) => {
        const f = el.querySelector('input')?.files?.[0] || el.files?.[0];
        if (!f) return;
        if (f.size > 400 * 1024) return ctx.toast('Gambar terlalu besar (maks. 400 KB)', 'error');
        const rd = new FileReader();
        rd.onload = () => ctx.run((st) => { st.settings.payment.qrisImage = rd.result; }, 'Gambar QRIS disimpan');
        rd.readAsDataURL(f);
      },
      qrisDel: () => ctx.run((st) => { st.settings.payment.qrisImage = null; }, 'Gambar QRIS dihapus'),
    },
  };
}

// ---------- Webhook ----------
function webhook(ctx) {
  const s = ctx.store;
  const hooks = s.settings.integrations.webhooks;
  const log = (s.state.integrationLog || []).slice(0, 40);
  const form = (w = {}) => `<form data-form="save" class="form-grid">
    ${field('Nama', `<input name="name" value="${esc(w.name || '')}" placeholder="mis. n8n kantor pusat">`)}
    ${field('Cara kirim', `<select name="mode">${opt('json', 'JSON + tanda tangan di header (butuh CORS)', w.mode)}${opt('simple', 'Sederhana, tanpa CORS (Google Apps Script)', w.mode)}</select>`)}
    <div class="span-2">${field('URL penerima', `<input name="url" type="url" required value="${esc(w.url || '')}" placeholder="https://…">`)}</div>
    <fieldset class="span-2"><legend>Peristiwa yang dikirim</legend>
      <label class="check"><input type="checkbox" name="ev_all" ${!w.events || w.events.includes('*') ? 'checked' : ''}> Semua peristiwa</label>
      <div class="ev-grid">${Object.entries(EVENTS).map(([k, l]) => `<label class="check"><input type="checkbox" name="ev:${k}" ${w.events?.includes(k) ? 'checked' : ''}> ${l} <code>${k}</code></label>`).join('')}</div>
    </fieldset>
    <label class="check span-2"><input type="checkbox" name="active" ${w.active === false ? '' : 'checked'}> Aktif</label>
    <div class="span-2 form-actions"><button type="button" class="btn ghost" data-modal-close>Batal</button><button class="btn primary">Simpan</button></div>
  </form>`;
  const collect = (f, id) => {
    const d = formData(f);
    const events = d.ev_all ? ['*'] : Object.keys(d).filter((k) => k.startsWith('ev:') && d[k]).map((k) => k.slice(3));
    return { id, name: d.name, url: d.url, mode: d.mode, active: d.active, events };
  };
  return {
    html: `<p class="lead">Webhook mengirim kabar ke aplikasi lain setiap ada kejadian di hotel: reservasi baru, check-in, pembayaran, kerusakan, stok menipis, presensi, jurnal. Penerimanya bisa n8n, Make, Zapier, Google Apps Script (mis. menulis ke Google Sheets), server aplikasi Anda, atau sistem kantor pusat/yayasan.</p>
      <div class="toolbar"><span class="muted">${hooks.length} webhook</span><button class="btn primary" data-action="new">Tambah webhook</button></div>
      ${hooks.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Webhook</th><th>Peristiwa</th><th>Status</th><th></th></tr></thead><tbody>
        ${hooks.map((w) => `<tr><td class="wrap"><b>${esc(w.name)}</b> <small class="muted">${w.mode === 'simple' ? 'sederhana' : 'JSON'}</small><br><small class="muted">${esc(w.url)}</small></td>
          <td>${w.events.includes('*') ? 'Semua' : w.events.length}</td><td>${w.active ? '<span class="ok-text">aktif</span>' : '<span class="muted">nonaktif</span>'}</td>
          <td class="row-btns"><button class="btn sm" data-action="test" data-id="${w.id}">Kirim uji</button><button class="btn ghost sm" data-action="secret" data-id="${w.id}">Kunci</button><button class="btn ghost sm" data-action="edit" data-id="${w.id}">Ubah</button><button class="btn ghost sm" data-action="del" data-id="${w.id}">Hapus</button></td></tr>`).join('')}
      </tbody></table></div>` : empty('Belum ada webhook', 'Tambahkan URL penerima untuk menghubungkan Wisma dengan aplikasi lain.')}
      <section class="panel"><h2>Riwayat pengiriman</h2>
        ${log.length ? `<div class="table-wrap"><table class="table compact"><thead><tr><th>Waktu</th><th>Webhook</th><th>Peristiwa</th><th>Hasil</th><th></th></tr></thead><tbody>
          ${log.map((l) => `<tr><td>${new Date(l.at).toLocaleString('id-ID')}</td><td>${esc(l.webhookName)}</td><td><code>${esc(l.event)}</code></td>
            <td class="${l.ok ? 'ok-text' : 'error-text'}">${esc(l.status)}${l.error ? ` · ${esc(l.error)}` : ''}</td>
            <td class="row-btns"><button class="btn ghost sm" data-action="payload" data-id="${l.id}">Isi</button>${l.ok ? '' : `<button class="btn sm" data-action="retry" data-id="${l.id}">Kirim ulang</button>`}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Belum ada pengiriman.</p>'}
        <p class="hint">Pengiriman berjalan dari browser yang sedang membuka Wisma. Jika internet putus, kirim ulang dari sini.</p>
      </section>`,
    actions: {
      new: () => ctx.modal({ title: 'Tambah webhook', wide: true, html: form(), actions: { save: (f) => { if (ctx.run((st) => saveWebhook(st, collect(f)), 'Webhook disimpan')) ctx.closeModal(); } } }),
      edit: (el) => { const w = hooks.find((x) => x.id === el.dataset.id); ctx.modal({ title: `Ubah ${esc(w.name)}`, wide: true, html: form(w), actions: { save: (f) => { if (ctx.run((st) => saveWebhook(st, collect(f, w.id)), 'Webhook disimpan')) ctx.closeModal(); } } }); },
      del: (el) => { const w = hooks.find((x) => x.id === el.dataset.id); if (ctx.confirm(`Hapus webhook ${w.name}?`)) ctx.run((st) => removeWebhook(st, w.id), 'Webhook dihapus'); },
      secret: (el) => { const w = hooks.find((x) => x.id === el.dataset.id); ctx.modal({ title: 'Kunci tanda tangan', html: `<p>Penerima memverifikasi bahwa pesan benar dari Wisma dengan HMAC-SHA256 atas isi pesan memakai kunci ini. Lihat contoh kode di tab «Untuk pengembang».</p><p><code class="wrap big-code-sm">${esc(w.secret)}</code></p><p class="muted small">Simpan di penerima saja. Jangan dibagikan di tempat umum.</p>` }); },
      test: async (el) => {
        const w = hooks.find((x) => x.id === el.dataset.id);
        el.disabled = true; el.textContent = 'Mengirim…';
        const r = await deliver(s, w, testEvent(s));
        s.state.integrationLog = [{ id: `lg${Date.now()}`, at: new Date().toISOString(), webhookId: w.id, webhookName: w.name, event: 'test.ping', ok: r.ok, status: r.status, error: r.error || '', ev: testEvent(s) }, ...(s.state.integrationLog || [])].slice(0, 150);
        s.adapter.save(s.state);
        ctx.toast(r.ok ? `Uji terkirim (${r.status})` : `Gagal: ${r.error || r.status}. Periksa URL dan izin CORS penerima, atau pakai cara kirim «Sederhana».`, r.ok ? 'ok' : 'error');
        ctx.rerender();
      },
      retry: async (el) => {
        try { const r = await retryDelivery(s, el.dataset.id); ctx.toast(r.ok ? 'Terkirim ulang' : `Masih gagal: ${r.error || r.status}`, r.ok ? 'ok' : 'error'); } catch (e) { ctx.toast(e.message, 'error'); }
        ctx.rerender();
      },
      payload: (el) => { const l = s.state.integrationLog.find((x) => x.id === el.dataset.id); ctx.modal({ title: `Isi pesan ${esc(l.event)}`, wide: true, html: `<pre class="pre">${esc(JSON.stringify(envelope(s, l.ev), null, 2))}</pre>` }); },
    },
  };
}

// ---------- Kalender OTA ----------
function kalender(ctx) {
  const s = ctx.store;
  const types = s.all('roomTypes');
  const imported = s.all('reservations').filter((r) => r.icsUid);
  return {
    html: `<div class="split">
      <form class="panel" data-form="import">
        <h2>Impor kalender dari OTA</h2>
        <p class="hint">Unduh file .ics dari ekstranet OTA atau kalender lain (Airbnb, Booking.com, Google Calendar, dll.), lalu impor ke tipe kamar yang sesuai. Setiap tanggal terisi menjadi reservasi agar kamar tidak terjual dua kali. Acara yang sudah pernah diimpor dilewati.</p>
        ${types.length ? `${field('Tipe kamar tujuan', `<select name="roomTypeId">${types.map((t) => opt(t.id, t.name)).join('')}</select>`)}
        ${field('Sumber', `<input name="source" value="OTA" placeholder="mis. Airbnb">`)}
        ${field('Isi file .ics', '<textarea name="ics" rows="7" required placeholder="BEGIN:VCALENDAR…"></textarea>')}
        <label class="btn ghost file-btn">Pilih file .ics<input type="file" accept=".ics,text/calendar" data-change="file" hidden></label>
        <div class="form-actions"><button class="btn primary">Impor</button></div>` : '<p class="muted">Buat tipe kamar dulu di Pengaturan.</p>'}
        ${imported.length ? `<p class="muted small">${imported.length} reservasi berasal dari impor kalender.</p>` : ''}
      </form>
      <section class="panel"><h2>Ekspor kalender ketersediaan</h2>
        <p class="hint">File .ics berisi tanggal terisi per tipe kamar, tanpa nama tamu. Unggah ke OTA atau kalender lain agar tanggal yang sudah terjual di hotel ikut tertutup di sana.</p>
        <ul class="lines">${types.map((t) => `<li class="row-line"><span>${esc(t.name)}</span><button class="btn sm" data-action="export" data-id="${t.id}">Unduh .ics</button></li>`).join('')}
          <li class="row-line"><span>Semua tipe</span><button class="btn sm" data-action="export" data-id="">Unduh .ics</button></li></ul>
        <p class="muted small">Sinkron otomatis lewat URL kalender dan channel manager butuh server (lihat tab «Untuk pengembang»).</p>
      </section></div>`,
    actions: {
      file: async (el) => { const f = el.querySelector('input')?.files?.[0] || el.files?.[0]; if (f) el.closest('form').ics.value = await f.text(); },
      import: (form) => {
        const d = formData(form);
        const r = ctx.run((st) => importIcs(st, d.ics, { roomTypeId: d.roomTypeId, source: d.source || 'OTA' }));
        if (r) ctx.toast(`${r.created} reservasi dibuat, ${r.skipped} sudah ada, ${r.past} sudah lewat${r.failed.length ? `, ${r.failed.length} gagal: ${r.failed.slice(0, 3).join('; ')}` : ''}`, r.failed.length ? 'warn' : 'ok');
      },
      export: (el) => {
        const t = el.dataset.id ? s.find('roomTypes', el.dataset.id) : null;
        download(`ketersediaan-${t ? t.code.toLowerCase() : 'semua'}.ics`, exportIcs(s, { roomTypeId: t?.id || null }), 'text/calendar');
      },
    },
  };
}

// ---------- Ekspor data ----------
function ekspor(ctx, params) {
  const s = ctx.store;
  const bd = s.settings.businessDate;
  const from = params.from || monthRange(bd).start;
  const to = params.to || bd;
  const tables = [
    ['reservations', 'Reservasi', (r) => ({ kode: r.code, tamu: s.find('guests', r.guestId)?.name, tipe: s.find('roomTypes', r.roomTypeId)?.code, kamar: s.find('rooms', r.roomId)?.number || '', datang: r.arrival, keluar: r.departure, tarif: r.rate, status: r.status, sumber: r.source })],
    ['guests', 'Tamu', (g) => ({ nama: g.name, hp: g.phone, email: g.email, identitas: g.idNo })],
    ['payments', 'Pembayaran', (p) => ({ tanggal: p.date, reservasi: s.find('reservations', p.resId)?.code, metode: p.method, jumlah: p.amount, jenis: p.kind, catatan: p.note })],
    ['items', 'Inventaris', (i) => ({ sku: i.sku, nama: i.name, kategori: i.category, stok: i.stock, satuan: i.unit, min: i.min, harga_rata: Math.round(i.avgCost) })],
    ['attendance', 'Absensi', (a) => ({ tanggal: a.date, nip: s.find('employees', a.empId)?.nip, nama: s.find('employees', a.empId)?.name, masuk: a.in, pulang: a.out, status: a.status, cara: a.method })],
    ['workOrders', 'Maintenance', (w) => ({ kode: w.code, judul: w.title, kamar: s.find('rooms', w.roomId)?.number || w.area, prioritas: w.priority, status: w.status, biaya: w.cost })],
  ];
  return {
    html: `<div class="split">
      <section class="panel"><h2>Jurnal untuk aplikasi akuntansi lain</h2>
        <p class="hint">Satu baris per akun per jurnal (tanggal, nomor, keterangan, kode & nama akun, debit, kredit). Bisa dibuka di Excel/Google Sheets atau dipetakan ke fitur impor jurnal aplikasi akuntansi kantor pusat.</p>
        <form data-form="period" class="inline-form"><label class="inline-field">Dari <input type="date" name="from" value="${from}"></label><label class="inline-field">Sampai <input type="date" name="to" value="${to}"></label><button class="btn sm">Terapkan</button></form>
        <p><button class="btn primary" data-action="journal">Unduh jurnal ${dateShort(from)}–${dateShort(to)} (.csv)</button></p>
      </section>
      <section class="panel"><h2>Tabel lain (.csv)</h2>
        <ul class="lines">${tables.map(([c, l]) => `<li class="row-line"><span>${l} <small class="muted">${s.all(c).length} baris</small></span><button class="btn sm" data-action="table" data-id="${c}">Unduh</button></li>`).join('')}</ul>
      </section>
      <section class="panel"><h2>Semua data (.json)</h2>
        <p class="hint">Format lengkap yang sama dengan cadangan. Cocok untuk dipindahkan ke server atau diolah aplikasi lain; struktur dijelaskan di docs/INTEGRASI.md.</p>
        <button class="btn" data-action="json">Unduh semua data</button>
      </section></div>`,
    actions: {
      period: (f) => { const d = formData(f); ctx.go(`integrasi?tab=ekspor&from=${d.from}&to=${d.to}`); },
      journal: () => csvDownload(`jurnal-${from}-${to}.csv`, journalRows(s, from, to)),
      table: (el) => {
        const [c, , map] = tables.find((t) => t[0] === el.dataset.id);
        const rows = s.all(c).map(map);
        if (!rows.length) return ctx.toast('Tabel ini masih kosong', 'warn');
        csvDownload(`${c}.csv`, [Object.keys(rows[0]), ...rows.map((r) => Object.values(r))]);
      },
      json: () => download(`wisma-data-${bd}.json`, JSON.stringify(s.state, null, 1), 'application/json'),
    },
  };
}

// ---------- Untuk pengembang ----------
function developer() {
  const node = `// Node.js (Express): verifikasi webhook Wisma
import crypto from 'node:crypto';
app.post('/wisma', express.text({ type: '*/*' }), (req, res) => {
  const sig = crypto.createHmac('sha256', process.env.WISMA_SECRET).update(req.body).digest('hex');
  if (req.get('X-Wisma-Signature') !== 'sha256=' + sig) return res.sendStatus(401);
  const msg = JSON.parse(req.body);   // { id, event, createdAt, hotel, data }
  if (msg.event === 'reservation.created') { /* ... */ }
  res.sendStatus(200);
});`;
  const gas = `// Google Apps Script (cara kirim «Sederhana»): tulis tiap peristiwa ke Google Sheets
function doPost(e) {
  const body = e.postData.contents;
  const raw = Utilities.computeHmacSha256Signature(body, 'KUNCI_DARI_WISMA');
  const sig = raw.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
  if (sig !== e.parameter.wisma_signature) return ContentService.createTextOutput('ditolak');
  const msg = JSON.parse(body);
  SpreadsheetApp.getActive().getSheets()[0].appendRow([msg.createdAt, msg.event, JSON.stringify(msg.data)]);
  return ContentService.createTextOutput('ok');
}`;
  const php = `<?php // PHP
$body = file_get_contents('php://input');
$sig  = 'sha256=' . hash_hmac('sha256', $body, getenv('WISMA_SECRET'));
if (!hash_equals($sig, $_SERVER['HTTP_X_WISMA_SIGNATURE'] ?? '')) { http_response_code(401); exit; }
$msg = json_decode($body, true);`;
  return {
    html: `<div class="split">
      <section class="panel"><h2>Format pesan webhook</h2>
        <p>Setiap pesan berupa JSON <code>{ id, event, createdAt, hotel, data }</code>. Peristiwa reservasi menyertakan <code>guest</code>, <code>room</code>, <code>roomType</code>, <code>estimate</code>, dan <code>balance</code>. Header: <code>X-Wisma-Event</code>, <code>X-Wisma-Delivery</code>, <code>X-Wisma-Signature: sha256=…</code>. Pada cara kirim «Sederhana», tanda tangan ada di parameter URL <code>wisma_signature</code>.</p>
        <table class="table compact"><thead><tr><th>Peristiwa</th><th>Arti</th></tr></thead><tbody>${Object.entries(EVENTS).map(([k, l]) => `<tr><td><code>${k}</code></td><td>${l}</td></tr>`).join('')}<tr><td><code>test.ping</code></td><td>Tombol «Kirim uji»</td></tr></tbody></table>
      </section>
      <section class="panel"><h2>Contoh penerima</h2>
        <pre class="pre">${esc(node)}</pre><pre class="pre">${esc(gas)}</pre><pre class="pre">${esc(php)}</pre>
      </section></div>
      <section class="panel"><h2>Rencana tahap server</h2>
        <ul>
          <li><b>REST API</b> dengan token per aplikasi: baca ketersediaan & tarif, buat reservasi, catat pembayaran, ambil laporan dan jurnal.</li>
          <li><b>Payment gateway otomatis</b>: buat tagihan (Snap/Invoice/Payment Link) dari server, terima notifikasi pembayaran, lalu pembayaran tercatat otomatis di folio dan jurnal.</li>
          <li><b>Channel manager / URL iCal</b>: sinkron ketersediaan dua arah dengan OTA tanpa unduh-unggah file.</li>
          <li><b>Webhook masuk</b>: aplikasi lain (kantor pusat, website pemesanan, sistem kampus/pesantren) bisa mengirim reservasi atau data pegawai ke Wisma.</li>
        </ul>
        <p>Rinciannya ada di <a href="https://github.com/halimannasr/management-penginapan/blob/main/docs/INTEGRASI.md" target="_blank" rel="noopener">docs/INTEGRASI.md</a>.</p>
      </section>`,
  };
}

export { addDays };
