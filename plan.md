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

## Penyegaran homepage — menu layanan utama

Homepage mempertahankan lima tujuan utama: **Makanan & Minuman**, **Ojek**, **Belanja**, **Wisata**, dan **Jasa**. Panel layanan menggunakan pendekatan marketplace lokal yang tenang dan ramah: satu surface putih yang ringan, ikon berbentuk lingkaran dengan kontras hijau SaDesa, pembatas vertikal yang membantu pemindaian, serta state hover/focus/active yang terasa langsung tanpa mengubah route.

Prinsip implementasi:
- Hierarki visual mengutamakan ikon lalu label layanan; deskripsi konteks menjadi bantuan tambahan pada layar yang lebih lebar dan tetap tersedia untuk pembaca layar di mobile.
- Ukuran ikon dan padding dikurangi secara terukur pada viewport sempit agar lima pilihan tidak saling bertabrakan, sementara target sentuh tetap cukup besar.
- Kontrak route dan sumber ikon remote tetap sama; kegagalan gambar remote selalu kembali ke ikon Lucide.
- Jarak atas konten dipadatkan agar menu utama muncul lebih cepat setelah header dan alamat pengantaran.
- Aksen pastel pada ikon dibedakan per layanan—oranye untuk kuliner, hijau untuk ojek, amber untuk belanja, cyan untuk wisata, dan violet untuk jasa—agar pilihan mudah dipindai tanpa menambah garis dekoratif di atas menu.

## Navigasi Jelajah dan katalog wisata

Menu bawah hanya menampilkan **Beranda**, **Jelajah**, **Pesanan**, dan **Akun**; Wisata tidak lagi menjadi item navigasi terpisah karena sudah tersedia sebagai layanan utama di homepage. Hub **Jelajah** pada `/products` menampilkan kartu **Wisata Desa** bersama kategori produk dan mengarah ke route wisata yang sudah ada.

Halaman `/tourism` mempertahankan pencarian, filter desa, filter fasilitas, radius GPS, sorting, loading, dan empty state dengan tata letak filter responsif. Sorting **Terbaru** memakai timestamp `created_at`; kartu `TourismCardCompact` menampilkan fasilitas/lokasi dan tidak mengarang rating. Tampilan memiliki tab aksesibel **Destinasi** dan **Peta**; mode Peta memakai `TourismMap` berbasis OpenStreetMap, marker lokal yang membuka detail, serta marker pusat desa bila tersedia.

Form admin desa menyimpan tautan Google Maps dan koordinat destinasi. URL Google Maps lengkap mengekstrak koordinat ke database lalu langsung memperbarui marker preview; short link yang tidak membawa koordinat meminta admin memasang pin pada peta sebelum penyimpanan, tanpa memperluas pilot Google Maps checkout ke permukaan peta lain.
