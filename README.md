# Wisma

Aplikasi manajemen hotel open source untuk hotel kecil, wisma, guest house, dan penginapan pesantren/kampus. Berjalan di browser tanpa instalasi dan tanpa server.

## Coba langsung

| Halaman | Link | Untuk |
|---|---|---|
| Aplikasi staf | https://halimannasr.github.io/management-penginapan/ | Resepsionis, housekeeping, teknisi, gudang, HRD, akuntan, manajer |
| Booking tamu | https://halimannasr.github.io/management-penginapan/#/booking | Tamu memesan kamar sendiri |
| Presensi pegawai | https://halimannasr.github.io/management-penginapan/#/presensi | Dibuka pegawai di HP |
| Integrasi & API | https://halimannasr.github.io/management-penginapan/#/integrasi | Pembayaran, webhook, kalender OTA, ekspor data |
| Kode presensi | https://halimannasr.github.io/management-penginapan/#/presensi/kode | Ditampilkan di monitor/tablet meja resepsionis |
| Kinerja hotel | https://halimannasr.github.io/management-penginapan/#/laporan | Okupansi, ADR, RevPAR, ringkasan operasional |
| Laporan keuangan | https://halimannasr.github.io/management-penginapan/#/laporan-keuangan | Posisi keuangan, laba rugi, arus kas, neraca saldo |

Cara mencoba:

1. Buka link aplikasi staf, lalu tekan **Muat data contoh**. Isinya hotel rekaan dengan 22 kamar, 10 pegawai, dan riwayat sejak awal bulan lalu.
2. Ganti peran lewat pilihan **Masuk sebagai** di bawah menu kiri untuk melihat tampilan tiap bagian.
3. Untuk mencoba presensi kode, buka layar kode di satu tab dan layar presensi di tab/HP lain. PIN pegawai contoh = 4 angka terakhir NIP-nya (misalnya NIP 1001 → PIN 1001).

Data yang Anda isi hanya tersimpan di browser Anda sendiri, tidak terlihat orang lain.

## Yang bisa dilakukan

| Bagian | Isi |
|---|---|
| Front office | Daftar hari ini (kedatangan, keberangkatan, tamu menginap), rak kamar 14 hari, reservasi, tamu walk-in, folio, deposit, pembayaran tunai/transfer/kartu/QRIS, check-out ke piutang usaha (city ledger), cetak folio, night audit |
| Halaman booking tamu | Tamu memilih tanggal dan tipe kamar, melihat harga termasuk pajak, lalu mengirim pesanan ke WhatsApp hotel. Tidak meminta data kartu |
| Housekeeping | Status kamar (kosong bersih, siap diinspeksi, kotor, terisi, rusak), penugasan petugas, inspeksi dengan checklist, barang temuan |
| Maintenance | Order kerja dengan prioritas, kamar otomatis tidak bisa dijual selama diperbaiki, biaya perbaikan masuk jurnal |
| Inventaris | Stok masuk/keluar/opname dengan harga rata-rata tertimbang, stok minimum, nilai persediaan, semua masuk jurnal |
| Absensi pegawai | Sidik jari/Face ID perangkat (passkey WebAuthn), selfie + GPS dengan radius, kode QR berganti tiap menit di meja resepsionis, impor log mesin fingerprint (CSV), input manual izin/sakit/cuti, rekap bulanan keterlambatan |
| Keuangan | Jurnal berpasangan otomatis dari semua transaksi, transaksi cepat untuk non-akuntan, jurnal manual, jurnal pembalik, buku besar, neraca saldo, Laporan Posisi Keuangan, Laba Rugi, dan Arus Kas metode langsung |
| Laporan manajemen | Okupansi, ADR, RevPAR, pendapatan per sumber dan tipe kamar, pembatalan, piutang, deposit, PBJT terutang, maintenance, stok, kehadiran |
| Integrasi & API | Instruksi pembayaran (rekening, QRIS, link payment gateway, uang muka), webhook bertanda tangan ke n8n/Make/Zapier/Google Sheets/server lain, impor-ekspor kalender iCal untuk OTA, ekspor jurnal dan data. Lihat [docs/INTEGRASI.md](docs/INTEGRASI.md) |
| Peran | Admin, manajer, resepsionis, housekeeping, teknisi, gudang, HRD, akuntan; masing-masing melihat menu yang relevan |

## Catatan akuntansi

- Bagan akun disederhanakan dari USALI (Uniform System of Accounts for the Lodging Industry).
- Nama laporan mengikuti SAK EP (Standar Akuntansi Keuangan Entitas Privat, berlaku 1 Januari 2025).
- Pendapatan kamar diakui per malam saat night audit, bukan saat dibayar. Deposit dicatat sebagai uang muka (liabilitas) sampai tamu check-in.
- Pajak hotel memakai PBJT jasa perhotelan (UU 1/2022, paling tinggi 10%, tarif mengikuti perda). Service charge dan PBJT dicatat sebagai utang, bukan pendapatan.
- Laporan ini alat bantu pembukuan. Laporan resmi tetap perlu ditinjau akuntan.

## Batasan versi ini

- Data tersimpan di browser satu perangkat (localStorage). Unduh cadangan dari Pengaturan → Data secara rutin.
- Pemilihan peran tanpa login. Cocok untuk satu komputer resepsionis atau untuk mencoba; untuk banyak perangkat dan login per pegawai, lihat rencana server di [docs/ARSITEKTUR.md](docs/ARSITEKTUR.md).
- Presensi passkey diverifikasi oleh perangkat; tanda tangan kriptografisnya baru diperiksa server pada tahap server.
- Pesanan dari halaman booking baru sampai ke hotel setelah tamu menekan tombol WhatsApp (atau lewat webhook yang dikirim dari browser yang sama).
- Payment gateway otomatis dan REST API butuh server; versi ini memakai link pembayaran dan webhook keluar.

## Menjalankan

Tanpa build. Sajikan folder ini dengan server statis apa saja, misalnya:

```bash
python3 -m http.server 8000   # lalu buka http://localhost:8000
npm test                      # uji logika domain (Node 18+)
```

Struktur: `src/core` (penyimpanan, tanggal), `src/domain` (aturan hotel, akuntansi, absensi, data contoh), `src/views` (tampilan), `test` (uji).

## Lisensi

MIT © Halim Faqihuddin Annasr
