# Audit UI/UX Katalog Produk `/products` — 2 Desember 2026

## Temuan prioritas

1. **Empty state tidak actionable.** Ketika pencarian, promo, radius, atau filter tidak menghasilkan produk, pengguna hanya mendapat saran umum tanpa aksi untuk kembali ke katalog yang lebih luas.
2. **Mode peta bisa terasa rusak.** Peta tetap dirender ketika hasil sesuai filter kosong sehingga pengguna tidak mendapat penjelasan apakah masalahnya radius, kategori, atau lokasi.
3. **Kontrol filter dan tab kurang informatif untuk teknologi bantu.** Tombol filter hanya dibaca sebagai “Filter” dan tab tampilan belum menghubungkan panel kontrol dengan area hasil.

## Perbaikan yang diterapkan

- Menambahkan tombol hapus pencarian pada input katalog, termasuk label aksesibel dan focus ring.
- Menambahkan empty state yang menampilkan kata kunci aktif serta tombol **Hapus pencarian & filter**.
- Menambahkan empty state khusus mode peta dengan aksi **Perluas radius** dan **Lihat produk**.
- Menambahkan `aria-label` dinamis pada tombol filter dan badge jumlah filter aktif.
- Menghubungkan tab Produk/Peta ke panel hasil menggunakan `aria-controls` dan `aria-labelledby`, serta memperjelas focus keyboard.

## Batasan yang dijaga

Perubahan hanya berada di lapisan UI/UX. Route `/products`, query backend, struktur data produk, dan kontrak filter tetap dipertahankan.
