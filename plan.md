# Audit dan pembaruan marketplace jasa

## Tujuan
Menyelaraskan fitur jasa untuk tiga aktor: admin, penyedia jasa, dan penyewa/pembeli. Unit tarif publik dan input provider hanya menggunakan **per jam**, **per hari**, dan **per proyek**. Model tarif **per selesai** dihentikan karena ambigu terhadap definisi unit, scope, acceptance, dan perhitungan payout.

## Keputusan produk
- **Per jam**: quantity dalam jam dan waktu mulai.
- **Per hari**: quantity dalam hari serta tanggal mulai/selesai.
- **Per proyek**: quantity proyek, scope, deliverable, dan target selesai.
- **Rating**: filter publik menyediakan semua rating, 3+, 4+, 4,5+, dan 5+. Listing tanpa ulasan tidak dipresentasikan sebagai 0,0 agar tidak menyesatkan.
- **Admin**: tetap menjadi pengendali verifikasi provider/listing, bukti bayar, escrow, payout, refund, dan laporan.
- **Penyedia**: listing dimulai dari per proyek, bisa dinegosiasikan per unit, dan dashboard menampilkan status, SLA, quote, pekerjaan, serta payout.
- **Pembeli**: melihat unit yang jelas, rating yang jujur, area, harga mulai, detail kerja sesuai unit, quote, pembayaran ke admin, dan konfirmasi selesai.

## Implementasi
Perubahan UI dipusatkan pada halaman katalog publik, detail jasa, listing provider, request buyer/provider, dan review listing admin. Migration baru menutup pembuatan/penayangan offering per selesai dan mengarsipkan offering lama tanpa mengubah histori request lama.
