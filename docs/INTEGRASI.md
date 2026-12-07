# Integrasi & API

Menu **Integrasi & API** (peran admin) menghubungkan Wisma dengan aplikasi lain: payment gateway, otomasi (n8n, Make, Zapier), Google Sheets, aplikasi akuntansi, OTA, atau sistem kantor pusat/yayasan.

## Yang sudah berjalan (versi browser)

| Fitur | Cara kerja |
|---|---|
| Instruksi pembayaran | Rekening bank, gambar QRIS statis, dan link pembayaran (dengan `{kode}`, `{total}`, `{nama}`) tampil di halaman booking setelah tamu memesan. Bisa diatur sebagai uang muka (%). Staf mencatat pembayaran di folio setelah dana masuk. |
| Webhook keluar | Setiap peristiwa dikirim sebagai HTTP POST JSON ke URL yang Anda daftarkan, ditandatangani HMAC-SHA256. Ada riwayat pengiriman dan kirim ulang. |
| Kalender OTA (iCal) | Impor file `.ics` dari OTA/kalender menjadi reservasi (tidak dobel untuk UID yang sama). Ekspor `.ics` tanggal terisi per tipe kamar, tanpa nama tamu. |
| Ekspor data | Jurnal datar (.csv) untuk aplikasi akuntansi lain, tabel reservasi/tamu/pembayaran/inventaris/absensi/maintenance (.csv), dan seluruh data (.json). |

## Webhook

### Pesan

```json
{
  "id": "ev…",
  "event": "reservation.created",
  "createdAt": "2027-01-20T08:15:00.000Z",
  "hotel": { "name": "Wisma Contoh" },
  "data": {
    "reservation": { "id": "…", "code": "R00123", "arrival": "2027-01-21", "departure": "2027-01-23", "rate": 350000, "status": "confirmed", "source": "Website" },
    "guest": { "name": "…", "phone": "…", "email": "…" },
    "room": { "number": "201" },
    "roomType": { "code": "STD", "name": "Standar" },
    "estimate": 770000,
    "balance": 0
  }
}
```

### Peristiwa

`reservation.created`, `reservation.updated`, `reservation.cancelled`, `reservation.no_show`, `reservation.checked_in`, `reservation.checked_out`, `payment.received`, `night_audit.closed`, `work_order.created`, `work_order.completed`, `inventory.low_stock`, `attendance.recorded`, `attendance.imported`, `journal.posted`, dan `test.ping` (tombol «Kirim uji»).

Peristiwa hanya dikirim setelah transaksi berhasil disimpan; transaksi yang gagal tidak mengirim apa pun.

### Cara kirim

- **JSON** (bawaan): `Content-Type: application/json`, header `X-Wisma-Event`, `X-Wisma-Delivery`, `X-Wisma-Signature: sha256=<hex>`. Penerima harus mengizinkan CORS (`Access-Control-Allow-Origin` dan `Access-Control-Allow-Headers`) karena pesan dikirim dari browser.
- **Sederhana**: untuk penerima tanpa CORS seperti Google Apps Script. Isi pesan sama, dikirim sebagai `text/plain`; tanda tangan ada di parameter URL `wisma_signature`. Browser tidak bisa membaca balasan, jadi statusnya «terkirim».

### Verifikasi tanda tangan

`signature = hex(HMAC_SHA256(kunci_webhook, isi_pesan_mentah))`. Contoh Node.js, PHP, dan Google Apps Script ada di aplikasi: Integrasi & API → Untuk pengembang.

### Batasan

Webhook dikirim oleh browser yang sedang membuka Wisma. Jika browser tertutup atau offline saat kejadian, pesan gagal dan bisa dikirim ulang dari riwayat. Pengiriman yang andal dengan antrean dan percobaan ulang otomatis ada di tahap server.

## Payment gateway

Payment gateway (mis. Midtrans, Xendit, Duitku, DOKU, iPaymu) membuat tagihan dengan **server key** yang tidak boleh berada di browser, dan memberi tahu hotel lewat webhook saat tamu membayar. Karena itu versi browser hanya memakai **link pembayaran** yang dibuat di dashboard penyedia. Wisma tidak meminta atau menyimpan data kartu.

Rencana tahap server:

1. `POST /api/payments` membuat tagihan di penyedia untuk reservasi (jumlah = DP atau sisa folio) dan mengembalikan URL/QR pembayaran.
2. `POST /api/payments/callback/:provider` menerima notifikasi penyedia, memverifikasi tanda tangannya, lalu memanggil `addPayment()` sehingga folio, deposit, dan jurnal (Dr Bank, Cr Uang Muka/Piutang Tamu) tercatat otomatis.
3. Setiap penyedia ditulis sebagai adapter dengan antarmuka yang sama: `createCharge(reservation, amount)`, `verifyCallback(request)`, `toPayment(callback)`.

## REST API (tahap server)

Rancangan awal, memakai token per aplikasi dan izin per peran:

| Metode | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/availability?from=&to=` | Ketersediaan dan tarif per tipe kamar |
| POST | `/api/reservations` | Buat reservasi (website, kantor pusat, aplikasi lain) |
| GET | `/api/reservations/:code` | Detail reservasi dan saldo folio |
| POST | `/api/reservations/:code/payments` | Catat pembayaran |
| GET | `/api/reports/kpi?from=&to=` | Okupansi, ADR, RevPAR |
| GET | `/api/journals?from=&to=` | Jurnal untuk konsolidasi akuntansi |
| POST | `/api/attendance` | Presensi dari mesin/aplikasi lain |
| GET | `/api/ical/:roomType.ics` | URL kalender untuk OTA (sinkron otomatis) |

Semua endpoint memanggil fungsi di `src/domain/` yang sama dengan versi browser, sehingga aturan bisnis tidak ditulis dua kali.
