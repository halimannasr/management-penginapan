# Arsitektur dan rencana tahap server

## Lapisan

```
views/      tampilan; hanya memanggil fungsi domain lewat ctx.run(...)
domain/     aturan bisnis murni: frontoffice, accounting, operations, attendance
core/store  Store + adapter penyimpanan
```

Semua perubahan berjalan di dalam `store.tx(fn)`: satu transaksi, disimpan sekali, bisa diurungkan, dan dibatalkan utuh bila ada galat (misalnya jurnal tidak seimbang). Fungsi domain tidak menyentuh DOM, sehingga bisa dipakai ulang di server dan diuji dengan `node --test`.

## Koleksi data

`roomTypes, rooms, guests, reservations, charges, payments, accounts, journals, items, stockMoves, workOrders, inspections, employees, attendance, lostFound` ditambah `settings` dan `counters` (nomor urut reservasi, jurnal, order kerja).

## Tahap server (rencana)

1. **API**: endpoint per perintah domain (`POST /reservations`, `POST /reservations/:id/check-in`, `POST /night-audit`, `POST /journals`, ...). Server menjalankan fungsi domain yang sama di dalam transaksi basis data (PostgreSQL disarankan).
2. **ServerAdapter**: adapter baru untuk `Store` yang memuat data dari API dan mengirim perintah, bukan menulis seluruh state. Tampilan tidak berubah.
3. **Login & peran**: akun per pegawai; peran yang sekarang dipilih bebas menjadi izin di server.
4. **Passkey penuh**: server menyimpan kunci publik saat pendaftaran dan memverifikasi tanda tangan setiap presensi (mis. dengan pustaka SimpleWebAuthn).
5. **Kode presensi**: kunci rahasia hanya di server; verifikasi kode dan jarak GPS dilakukan server.
6. **Booking online**: pesanan langsung masuk ke server dan muncul sebagai reservasi menunggu konfirmasi; opsional integrasi payment gateway (tanpa menyimpan data kartu).
7. **Channel manager / OTA**: sinkronisasi ketersediaan lewat penyedia channel manager.
8. **Audit log**: siapa mengubah apa dan kapan.
