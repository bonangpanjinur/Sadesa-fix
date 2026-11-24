# TODO marketplace jasa

- [x] Hilangkan pilihan **Per selesai** dari katalog publik, form listing provider, detail request, dan review admin.
- [x] Jadikan **Per proyek** sebagai default listing baru provider.
- [x] Tambahkan filter rating **5+** dan label yang membedakan provider baru dari provider yang memiliki ulasan.
- [x] Tambahkan guard database agar offering baru tidak dapat menggunakan unit per selesai; offering lama diarsipkan aman.
- [ ] Tahap lanjutan: tabel review jasa dan RPC submit review setelah request COMPLETED, dengan moderasi admin dan agregasi rating provider.

## Penyedia jasa — katalog publik dan promosi
- [x] Tampilkan direktori provider terverifikasi sebagai kartu profil meski provider belum memiliki listing aktif, tanpa menampilkan profil nonaktif.
- [x] Tampilkan seluruh kategori jasa aktif dengan urutan stabil dan empty state yang tetap memberi akses ke profil provider.
- [x] Ubah label kartu layanan homepage menjadi kategori promosi lokal: Makanan & Minuman, Transportasi, UMKM Lokal, Wisata Desa, dan Jasa & Sewa.

## Homepage — menu layanan utama

- [x] Pertahankan lima menu utama dengan tujuan yang jelas: **Makanan & Minuman**, **Ojek**, **Belanja**, **Wisata**, dan **Jasa**.
- [x] Perbaiki panel menu utama dengan ukuran ikon/padding responsif, label dua baris yang tidak bertabrakan, deskripsi konteks pada layar lebar, serta state hover/focus/active yang accessible.
- [x] Padatkan spacing awal homepage agar menu layanan terlihat lebih cepat tanpa mengubah alur katalog, ojek, wisata, atau jasa.
- [x] Tambahkan aksen warna pastel pada ikon per layanan dan highlight interaksi agar panel menu terasa lebih hidup namun tetap ringan, tanpa garis dekoratif di atas menu.

## Jelajah dan halaman wisata

- [x] Hapus Wisata dari navbar bawah dan pertahankan Wisata sebagai menu utama homepage.
- [x] Masukkan akses Wisata Desa ke hub Jelajah `/products` tanpa mengubah route `/tourism` dan detail wisata.
- [x] Gunakan `TourismCardCompact` sebagai kartu global pada daftar wisata.
- [x] Tambahkan tab tampilan Destinasi/Peta pada halaman wisata dengan marker wisata dan dukungan pusat desa terpilih.
- [x] Tambahkan filter radius 1/3/5/10 km untuk katalog UMKM/produk lokal dengan lokasi pengguna dan sorting terdekat.
- [x] Tambahkan filter radius 1/3/5/10 km untuk Wisata Desa dengan guard GPS, empty state, dan tombol reset filter.
- [x] Tambahkan filter radius penyedia jasa menggunakan titik koordinat desa publik sebagai pendekatan aman; provider tanpa kecocokan koordinat tetap dapat dicari lewat filter area teks.
- [x] Jadikan alamat provider bersumber dari alamat lengkap Profil Akun yang sudah ada, termasuk titik dan link Google Maps bila tersedia; form provider tidak menggandakan input alamat.
- [x] Turunkan alamat destinasi dari desa wisata terkait dan wajibkan link Google Maps per destinasi untuk koordinat, peta, dan tombol navigasi.
