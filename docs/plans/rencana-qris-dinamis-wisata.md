# Rencana QRIS Dinamis untuk Booking Wisata Desa

## Tujuan

Menyediakan pembayaran QRIS dinamis untuk setiap booking paket wisata, dengan pengalaman yang konsisten dengan QRIS dinamis merchant: nominal dikunci dari transaksi server, QR hanya berlaku sementara, status pembayaran dapat dipulihkan, dan pembayaran yang terlambat atau nominalnya tidak cocok masuk ke pemeriksaan admin.

Rencana ini tidak menggunakan QRIS statis desa sebagai pengganti. QRIS dinamis hanya dibuat setelah booking dikonfirmasi oleh admin desa dan mapping rekening/merchant desa telah aktif.

## Alur pengguna

1. Pengunjung memilih paket wisata, tanggal, jumlah peserta, dan pemandu opsional.
2. Sistem membuat booking melalui RPC server dan menahan kuota untuk waktu tertentu.
3. Admin desa memeriksa jadwal, kuota, pemandu, dan booking. Status berubah menjadi `CONFIRMED` jika diterima.
4. Tombol **Lanjutkan ke pembayaran QRIS** muncul pada halaman **Booking Wisata Saya**.
5. Edge Function membuat atau mengambil pembayaran QRIS untuk `booking_id` yang sama. Pengguna melihat QR, nominal, referensi, dan batas waktu pembayaran.
6. Status diperiksa otomatis dan dapat dipulihkan dengan referensi yang sama. Sistem tidak membuat pembayaran kedua hanya karena request pertama belum pasti.
7. Setelah pembayaran terverifikasi, booking menjadi lunas dan tiket grup diterbitkan. Jika terjadi mismatch nominal, pembayaran terlambat, atau hasil provider belum pasti, status masuk `PAID_REVIEW` dan pengguna diarahkan ke admin—bukan diminta membayar ulang.

## Tahap implementasi

### Tahap 1 — Fondasi dan sandbox

- Pertahankan tabel ledger khusus `gdc_tourism_payments`; jangan memakai ledger `orders` marketplace.
- Pertahankan batas `SANDBOX` dan feature flag per desa sampai kredensial, mapping beneficiary, dan rekonsiliasi teruji.
- Pastikan Edge Function hanya menerima user terautentikasi serta memverifikasi kepemilikan booking.
- Pastikan RPC booking tetap menghitung total dari harga paket dan tarif pemandu di database, bukan dari nominal yang dikirim browser.

### Tahap 2 — Aktivasi per desa

- Admin memetakan identitas merchant/beneficiary GDC untuk desa yang telah lolos verifikasi.
- Admin mengaktifkan QRIS dinamis hanya untuk desa tersebut; default tetap nonaktif.
- Halaman desa menampilkan status yang berbeda: belum tersedia, sedang disiapkan, aktif, atau perlu bantuan.
- Audit akses memastikan mapping beneficiary tidak dapat dibaca publik.

### Tahap 3 — Rekonsiliasi dan operasional

- Webhook/worker merekonsiliasi reference, amount, status, expiry, dan waktu transaksi.
- Semua event settlement dicatat append-only dan dapat ditelusuri oleh admin.
- Booking hanya menerbitkan tiket setelah status pembayaran memenuhi aturan settlement.
- Sediakan antrean review untuk mismatch, pembayaran setelah expiry, timeout provider, dan QR yang sudah kadaluarsa.
- Sediakan metrik: QR dibuat, berhasil dibayar, expired, review, unmatched, dan waktu rata-rata sampai lunas.

## Prinsip UX yang harus dipertahankan

- Jangan menampilkan QR sebelum booking `CONFIRMED`.
- Nominal QR selalu ditampilkan besar dan sama dengan total booking.
- Tampilkan batas waktu, nomor referensi, serta instruksi “jangan membayar dua kali”.
- Gunakan status yang mudah dipahami: **Menyiapkan QR**, **Menunggu pembayaran**, **Lunas**, **Perlu bantuan admin**, **Waktu pembayaran lewat**.
- Setelah lunas, tampilkan tiket grup dan instruksi check-in.
- Jika status belum pasti, sediakan aksi **Pulihkan status pembayaran**, bukan **Bayar lagi**.
- Pada detail wisata, jelaskan roadmap pembayaran tanpa mengklaim QRIS sudah aktif untuk semua desa.

## Kriteria kesiapan go-live

- Booking, total paket, tarif pemandu, dan payment ledger memiliki pengujian kontrak.
- RLS dan Edge Function memblokir akses lintas user/desa.
- Idempotensi request dan reference teruji untuk retry, refresh, dan double-click.
- Mismatch nominal, expired payment, timeout, webhook duplikat, dan `PAID_REVIEW` memiliki jalur admin yang jelas.
- Rekonsiliasi harian dapat membandingkan total booking, settlement provider, fee, dan payout desa.
- Feature flag dapat dimatikan tanpa menghapus booking atau data settlement yang sudah ada.

## Status saat ini

- UI detail wisata sudah menjelaskan alur tiga tahap: konfirmasi booking, pembuatan QR sesuai tagihan, lalu verifikasi dan penerbitan tiket.
- Modul pembayaran wisata dan halaman booking sudah memiliki jalur QRIS terpisah, tetapi masih dibatasi rollout/sandbox per desa.
- Aktivasi produksi dilakukan setelah mapping beneficiary, kredensial provider, rekonsiliasi, dan persetujuan operasional selesai.
