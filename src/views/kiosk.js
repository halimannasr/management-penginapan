// Layar presensi untuk HP pegawai, dan layar kode berputar untuk meja resepsionis.
import { esc, opt } from '../ui/kit.js';
import { today, nowTime } from '../core/dates.js';
import { clock, rotatingCode, verifyCode, passkeySupported, verifyPasskey } from '../domain/attendance.js';

export function page(ctx) {
  const s = ctx.store;
  const emps = s.all('employees').filter((e) => e.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const h = s.settings.hotel;
  let photo = null;
  let stream = null;

  const html = `
  <div class="kiosk">
    <header><span class="mark" aria-hidden="true">W</span><div><b>Presensi pegawai</b><small>${esc(h.name || 'Hotel')}</small></div></header>
    <p class="clock" id="k-clock">${nowTime()}</p>
    ${!emps.length ? '<p class="empty">Belum ada data pegawai. Minta admin menambahkan pegawai di menu Pegawai.</p>' : `
    <form id="k-form" class="kiosk-form" autocomplete="off">
      <label class="field"><span class="field-label">Nama</span><select name="empId" required>${opt('', 'Pilih nama Anda')}${emps.map((e) => opt(e.id, e.name)).join('')}</select></label>
      <label class="field"><span class="field-label">PIN</span><input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,6}" required placeholder="4–6 angka"></label>
      <div class="kiosk-methods" role="group" aria-label="Cara presensi">
        ${passkeySupported() ? '<button type="button" class="btn big" data-k="passkey">Sidik jari / wajah</button>' : ''}
        <button type="button" class="btn big" data-k="selfie">Selfie + lokasi</button>
        <button type="button" class="btn big" data-k="qr">Kode di meja resepsionis</button>
      </div>
      <div id="k-step" aria-live="polite"></div>
    </form>`}
    <p id="k-msg" class="kiosk-msg" role="status" aria-live="polite"></p>
    <p class="muted small">Masuk dan pulang memakai tombol yang sama: catatan pertama hari ini dihitung masuk, berikutnya pulang.</p>
  </div>`;

  function msg(text, kind = '') { const el = document.getElementById('k-msg'); el.textContent = text; el.className = `kiosk-msg ${kind}`; }

  function getEmp(form) {
    const d = Object.fromEntries(new FormData(form));
    const e = s.find('employees', d.empId);
    if (!e) throw new Error('Pilih nama Anda');
    if (String(e.pin || '') !== d.pin) throw new Error('PIN tidak cocok');
    return e;
  }

  function record(e, method, extra = {}) {
    try {
      const r = s.tx(() => clock(s, e.id, { date: today(), time: nowTime(), method, ...extra }));
      msg(`${r.action === 'in' ? 'Masuk' : 'Pulang'} tercatat: ${e.name}, ${r.record[r.action === 'in' ? 'in' : 'out']}. Terima kasih.`, 'ok');
      const f = document.getElementById('k-form'); f.reset(); document.getElementById('k-step').innerHTML = '';
    } catch (err) { msg(err.message, 'error'); }
  }

  function position() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Perangkat tidak mendukung lokasi'));
      navigator.geolocation.getCurrentPosition((p) => resolve(p.coords), () => reject(new Error('Izin lokasi ditolak. Aktifkan lokasi untuk presensi selfie.')), { enableHighAccuracy: true, timeout: 15000 });
    });
  }

  function stopCam() { stream?.getTracks().forEach((t) => t.stop()); stream = null; }

  return {
    html,
    mount(root) {
      const tick = setInterval(() => { const c = document.getElementById('k-clock'); if (!c) return clearInterval(tick); c.textContent = nowTime(); }, 5000);
      const form = root.querySelector('#k-form');
      if (!form) return;
      const step = root.querySelector('#k-step');
      form.addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-k]');
        if (!b) return;
        let e;
        try { e = getEmp(form); } catch (err) { return msg(err.message, 'error'); }
        msg('');
        const k = b.dataset.k;
        if (k === 'passkey') {
          if (!(e.passkeys || []).length) return msg('Perangkat ini belum didaftarkan untuk Anda. Minta HRD mendaftarkannya di menu Pegawai.', 'error');
          try { const used = await verifyPasskey(e.passkeys); if (!e.passkeys.includes(used)) throw new Error('Sidik jari terdaftar untuk pegawai lain'); record(e, 'passkey'); }
          catch (err) { msg(err.name === 'NotAllowedError' ? 'Verifikasi dibatalkan' : err.message, 'error'); }
        }
        if (k === 'selfie') {
          step.innerHTML = '<video id="k-video" autoplay playsinline muted width="320" height="240"></video><canvas id="k-canvas" width="240" height="180" hidden></canvas><button type="button" class="btn primary big" data-k="shoot">Ambil foto & catat</button>';
          try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }); step.querySelector('video').srcObject = stream; }
          catch { step.innerHTML = ''; msg('Kamera tidak bisa dibuka. Izinkan akses kamera.', 'error'); }
        }
        if (k === 'shoot') {
          const v = step.querySelector('video'); const c = step.querySelector('canvas');
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          photo = c.toDataURL('image/jpeg', 0.6);
          stopCam();
          msg('Mengambil lokasi…');
          try { const p = await position(); record(e, 'selfie', { lat: p.latitude, lng: p.longitude, photo }); }
          catch (err) { msg(err.message, 'error'); }
        }
        if (k === 'qr') {
          step.innerHTML = `<label class="field"><span class="field-label">Kode 6 angka dari layar resepsionis</span><input id="k-code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autofocus></label>
            ${'BarcodeDetector' in window ? '<button type="button" class="btn" data-k="scan">Pindai QR dengan kamera</button><video id="k-video" autoplay playsinline muted width="320" height="240" hidden></video>' : ''}
            <button type="button" class="btn primary big" data-k="submitcode">Catat</button>`;
          step.querySelector('#k-code').focus();
        }
        if (k === 'scan') {
          try {
            const video = step.querySelector('#k-video'); video.hidden = false;
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
            video.srcObject = stream;
            const det = new window.BarcodeDetector({ formats: ['qr_code'] });
            const loop = async () => {
              if (!stream) return;
              const codes = await det.detect(video).catch(() => []);
              const val = codes[0]?.rawValue?.match(/(\d{6})/)?.[1];
              if (val) { step.querySelector('#k-code').value = val; stopCam(); video.hidden = true; return; }
              requestAnimationFrame(loop);
            };
            loop();
          } catch { msg('Kamera tidak bisa dibuka; ketik kodenya saja.', 'error'); }
        }
        if (k === 'submitcode') {
          const code = step.querySelector('#k-code').value;
          if (await verifyCode(s.settings.attendanceSecret, code)) record(e, 'qr');
          else msg('Kode tidak cocok atau sudah kedaluwarsa. Lihat kode terbaru di layar resepsionis.', 'error');
        }
      });
    },
  };
}

/** Layar kode berputar untuk monitor/tablet di meja resepsionis. */
export function codeScreen(ctx) {
  const s = ctx.store;
  return {
    html: `<div class="code-screen">
      <p class="muted">${esc(s.settings.hotel.name || 'Hotel')} · Kode presensi</p>
      <p class="big-code" id="c-code" aria-live="polite">······</p>
      <div id="c-qr" class="qr" aria-hidden="true"></div>
      <p class="muted">Buka layar presensi di HP Anda, pilih «Kode di meja resepsionis», lalu ketik atau pindai kode ini. Kode berganti setiap menit.</p>
      <div class="bar"><span id="c-bar"></span></div>
    </div>`,
    async mount(root) {
      const { qrSvg } = await import('../ui/qr.js');
      const update = async () => {
        if (!document.getElementById('c-code')) return clearInterval(timer);
        const code = await rotatingCode(s.settings.attendanceSecret);
        document.getElementById('c-code').textContent = code.replace(/(\d{3})(\d{3})/, '$1 $2');
        document.getElementById('c-qr').innerHTML = qrSvg(`WISMA-${code}`);
        const left = 60 - (Math.floor(Date.now() / 1000) % 60);
        document.getElementById('c-bar').style.width = `${(left / 60) * 100}%`;
      };
      const timer = setInterval(update, 1000);
      update();
    },
  };
}
