# Panduan Admin BUMDes: Produk Oleh-oleh Desa

## Tujuan

Panduan ini membantu Admin BUMDes menambahkan, memperbarui, mengaktifkan, dan memantau produk yang termasuk kategori **Oleh-oleh Desa** di SaDesa.

Kategori ini adalah kategori katalog global. Artinya, kategori **Oleh-oleh Desa** dapat digunakan oleh toko BUMDes maupun merchant/UMKM biasa. Toko BUMDes tetap memiliki penanda BUMDes pada direktori dan storefront, tetapi tidak memakai katalog produk yang terpisah.

## Prasyarat

Sebelum mengelola produk, pastikan:

1. Toko BUMDes sudah terdaftar, berstatus **ACTIVE**, dan pendaftaran merchant sudah **APPROVED**.
2. Akun yang digunakan adalah akun pengelola toko BUMDes yang terhubung ke merchant tersebut.
3. Kategori **Oleh-oleh Desa** sudah tampil pada pilihan kategori produk. Jika kategori belum muncul, hubungi administrator platform untuk memastikan seed kategori global sudah diterapkan ke database.
4. Siapkan foto produk yang jelas, harga, stok, berat pengiriman, serta deskripsi singkat.

## Membuka halaman produk

1. Masuk ke SaDesa menggunakan akun pengelola BUMDes.
2. Buka **Admin BUMDes**.
3. Pada kartu **Produk**, pilih **Kelola produk**. Alternatifnya, buka alamat `/bumdes/admin/products`.
4. Halaman ini menggunakan workspace katalog merchant yang sama, tetapi data yang ditampilkan dibatasi pada toko BUMDes yang terhubung ke akun.

## Menambahkan produk Oleh-oleh Desa

1. Pilih tombol **Tambah Produk**.
2. Pada bagian **Gambar Produk**, unggah foto utama produk.
   - Foto wajib diisi saat membuat produk baru.
   - Gunakan gambar persegi atau rasio 1:1 agar tampil baik di katalog.
   - Ukuran unggahan mengikuti batas yang ditampilkan pada komponen upload.
3. Isi **Nama Produk** dengan nama yang mudah dicari, misalnya `Keripik Pisang Original 250 gram`.
4. Pada **Kategori produk**:
   - Pilih kategori utama **Oleh-oleh Desa**.
   - Jika tersedia pilihan turunan, pilih subkategori yang paling spesifik.
   - Jangan memilih kategori induk jika kategori tersebut memiliki subkategori; sistem meminta pilihan subkategori agar produk lebih mudah ditemukan.
5. Isi **Harga (Rp)** dengan harga jual per satuan produk.
6. Isi **Stok** dengan jumlah yang siap dijual. Gunakan `0` jika produk belum memiliki stok, tetapi produk dengan stok nol akan tampil sebagai **Habis** dan tidak dapat dipesan seperti produk tersedia.
7. Isi **Berat pengiriman (kg)** dengan berat satu unit produk setelah dikemas.
   - Nilai harus lebih dari 0.
   - Nilai maksimal adalah 1.000 kg.
   - Data ini dipakai untuk perhitungan quote ekspedisi berbasis berat.
8. Isi **Deskripsi** dengan informasi yang membantu pembeli, seperti bahan, ukuran/berat bersih, masa simpan, cara penyimpanan, asal desa, dan cara penyajian.
9. Pada **Pengaturan**:
   - Aktifkan **Produk Aktif** jika produk siap ditampilkan dan dijual.
   - Aktifkan **Sedang Promo** hanya jika harga atau program promo memang sedang berlaku.
10. Pilih **Simpan Produk**.

## Rekomendasi isi produk oleh-oleh

Gunakan format informasi yang konsisten agar pembeli mudah membandingkan produk:

- **Nama:** jenis produk + varian + ukuran.
- **Asal:** nama desa atau kelompok pengolah.
- **Komposisi:** bahan utama dan informasi alergi bila relevan.
- **Ukuran:** berat bersih, jumlah isi, atau dimensi.
- **Masa simpan:** terutama untuk makanan dan minuman.
- **Penyimpanan:** suhu ruang, lemari pendingin, atau instruksi khusus.
- **Pengiriman:** apakah aman dikirim, perlu perlindungan tambahan, atau memiliki batas waktu pengiriman.

Contoh deskripsi:

> Oleh-oleh khas Desa Sukamaju berupa keripik pisang manis gurih, diproduksi oleh kelompok perempuan desa. Berat bersih 250 gram. Simpan dalam keadaan tertutup dan kering. Baik dikonsumsi sebelum 30 hari sejak produksi.

## Mengedit produk

1. Pada daftar produk, cari nama produk melalui kolom **Cari nama produk...** atau gunakan filter kategori.
2. Buka menu aksi produk, lalu pilih **Edit**.
3. Perbarui kategori, harga, stok, berat, foto, deskripsi, atau status aktif sesuai kebutuhan.
4. Pilih **Simpan Produk**.

Jika produk sudah terhubung ke POS:

- Perubahan data inti tertentu mengikuti batasan POS.
- Stok produk tertaut POS harus diubah dari halaman stok POS.
- Jika sistem menampilkan pesan bahwa produk tertaut POS hanya dapat diubah dari POS, ikuti sumber data tersebut agar stok tidak berbeda antara katalog dan kasir.

## Mengelola status tampil dan stok

Ringkasan katalog menyediakan filter cepat:

- **Semua:** seluruh produk toko.
- **Aktif:** produk yang dapat ditampilkan di marketplace.
- **Nonaktif:** produk yang disembunyikan sementara.
- **Stok habis:** stok bernilai nol.
- **Stok menipis:** stok berada pada atau di bawah batas peringatan.
- **Promo:** produk yang ditandai sedang promo.

Untuk menyembunyikan produk sementara tanpa menghapus histori, gunakan menu aksi lalu pilih **Nonaktifkan**. Aktifkan kembali dengan memilih **Aktifkan** setelah stok, foto, atau informasi produk siap.

Jangan menghapus produk hanya karena stok habis. Lebih aman mempertahankan produk dan memperbarui stok atau menonaktifkannya sementara agar histori produk tetap mudah dilacak.

## Memastikan produk tampil di publik

Setelah produk disimpan, lakukan pemeriksaan berikut:

1. Status produk menunjukkan **Aktif**.
2. Stok lebih dari 0 jika produk ingin langsung dipesan.
3. Foto produk tampil pada daftar.
4. Label kategori pada baris produk menunjukkan **Oleh-oleh Desa**.
5. Cari produk dari katalog publik `/products` menggunakan kategori atau nama produk.
6. Periksa homepage. Produk dapat muncul pada section **Oleh-oleh Desa** setelah cache homepage diperbarui dan produk masuk dalam pool discovery homepage.
7. Buka storefront toko BUMDes untuk memastikan nama, foto, harga, deskripsi, dan status stok sudah benar.

Homepage mengelompokkan produk oleh-oleh secara terpisah dari **Belanja**. Produk yang memakai kategori ini tidak seharusnya tampil sebagai produk Belanja umum.

## Jika kategori Oleh-oleh Desa tidak muncul

Jangan membuat kategori baru dengan nama atau slug berbeda. Lakukan langkah berikut:

1. Muat ulang halaman katalog.
2. Pastikan akun mengakses toko yang benar.
3. Periksa apakah kategori aktif dapat dilihat pada filter **Kategori**.
4. Jika tetap tidak muncul, kirimkan kepada administrator platform:
   - nama toko BUMDes;
   - nama akun pengelola;
   - waktu kejadian;
   - tangkapan layar pilihan kategori;
   - nama produk yang ingin dibuat.

Administrator perlu memastikan bundle seed kategori global sudah diterapkan. Kategori kanonis yang digunakan sistem adalah:

- Nama: `Oleh-oleh Desa`
- Slug: `oleh-oleh`

Hindari membuat variasi seperti `oleh oleh`, `oleh-oleh desa`, atau `souvenir` sebagai kategori baru karena dapat memecah filter dan laporan katalog.

## Checklist sebelum publikasi

- [ ] Foto produk sudah jelas dan sesuai isi.
- [ ] Nama produk menyebut jenis dan ukuran/varian.
- [ ] Kategori utama adalah **Oleh-oleh Desa**.
- [ ] Subkategori dipilih jika tersedia.
- [ ] Harga sudah benar.
- [ ] Stok sudah diperbarui.
- [ ] Berat pengiriman sudah diisi dengan berat setelah kemasan.
- [ ] Deskripsi mencantumkan asal desa dan informasi penting produk.
- [ ] Produk Aktif sudah dinyalakan jika siap dijual.
- [ ] Status produk sudah diperiksa di katalog publik.
- [ ] Jika produk sedang promo, penanda promo sudah sesuai periode yang berlaku.

## Batas kewenangan Admin Desa

Pada alur BUMDes, Admin Desa dapat menerima atau menindaklanjuti permintaan koreksi katalog sesuai hak akses yang diberikan. Admin Desa tidak mengubah harga, stok, foto, varian, atau kepemilikan produk secara langsung melalui workspace pengelola toko. Perubahan tersebut dilakukan oleh akun pemilik/pengelola toko BUMDes.

## Referensi teknis internal

- Route pengelolaan produk: `/bumdes/admin/products`
- Route katalog publik: `/products`
- Kategori kanonis: `oleh-oleh`
- Seed kategori global: `supabase/bootstrap/221_20261202090000_global_village_souvenir_category.sql`
- Workspace produk: `src/pages/merchant/MerchantProductsPage.tsx`
- Portal admin BUMDes: `src/pages/bumdes/BumdesAdminPage.tsx`
