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

## Sprint 4 — Fase 2: dashboard operasi admin read-only
- [x] Buat halaman dashboard operasi yang hanya dapat diakses admin; frontend membaca snapshot melalui RPC `service_admin_get_operations_snapshot` dan tidak menghitung metrik ulang dari raw records.
- [x] Sediakan filter window 1 jam, 24 jam, 7 hari, dan 31 hari; query key harus memuat window yang dipilih.
- [x] Tampilkan KPI payment review, refund SLA, webhook failure, webhook duplicate, requirement approval, document inventory/growth, payout, reconciliation backlog, dan security denied; tampilkan severity, oldest age, owner-role, SLA, tren atau rincian agregat yang disediakan RPC, serta bedakan `count: null`/`NOT_INSTRUMENTED`/`CURRENT_COUNTS_ONLY` dari hitungan nol.
- [x] Pada lingkup Fase 2, tampilkan daftar alert snapshot dengan severity, usia, owner-role, SLA, dan tautan ke antrean yang tersedia; acknowledge serta aksi operasional ditambahkan terpisah pada Fase 3.
- [x] Tampilkan `generated_at` dan umur snapshot, berikan refresh manual, serta state loading, error dengan retry, empty alert state, dan stale-data state.
- [x] Gunakan komponen dan token global; susun metric card dalam grid 1/2/4 kolom, jaga responsivitas tanpa overflow, dan tinjau aksesibilitas/visual pada desktop, tablet, serta mobile.

## Sprint 4 — Fase 3: tindakan operasional dan audit trail
- [x] Acknowledge alert admin-only per alert dan bucket waktu; deduplikasi RPC, tampilkan actor/time, dan jangan menghapus atau menutup alert/case.
- [x] Pastikan claim, retry, perubahan status, dan resolution tercatat atomik dalam audit; retry/status membawa idempotency key yang stabil saat pengulangan jaringan.
- [x] Tambahkan tab inventory dokumen yang admin-only, paginated, redacted, dan non-destruktif.
- [x] Tautkan alert hanya ke tab yang benar-benar tersedia; exception backlog membuka antrean `status=ALL`.
- [x] Tambahkan contract/component test untuk authorization, audit/idempotency, redaction, success/error path, dan deep link.
- [x] Luluskan test terarah, TypeScript, lint, build, validator migration/bootstrap, dan `git diff --check`; tinjau responsivitas UI.


## UI/UX penyedia jasa — hasil implementasi audit

- [x] Reset katalog membersihkan kata kunci, kategori, satuan, area, batas harga, rating, radius, dan konteks filter provider; kontrol reset tersedia di area filter, dengan label pencarian yang aksesibel.
- [x] Copy kartu beranda tidak lagi menjanjikan penyewaan yang belum dapat dipesan; listing sewa tetap menjelaskan bahwa alurnya belum tersedia.
- [x] Profil provider mengarahkan ke katalog jasa umum, sehingga profil tanpa listing aktif tidak membawa pembeli ke hasil kosong yang terkunci.
- [x] Detail jasa menampilkan satuan dan tarif minimum, jumlah minimum, batas bahwa tarif bukan harga final, estimasi minimum yang transparan, serta label dan validasi field request termasuk field yang tampil menurut satuan.
- [x] Dialog QRIS mengulang pembuatan/memperoleh QR dan menginisialisasi ulang polling setelah retry, dengan cleanup timer pada pergantian request atau penutupan dialog.
- [x] Status `PAID_TO_ADMIN`, `APPROVED_TO_START`, dan progres berikutnya dibedakan pada aksi dan timeline: pembayaran yang ditahan admin bukan pekerjaan selesai atau payout cair.
- [x] Form buyer, onboarding/listing provider, quote, payout, unggah bukti, chat, sengketa, dan pembatalan diberi label yang terlihat atau nama aksesibel; ringkasan aktivitas request dapat dibuka/tutup untuk mengurangi kepadatan tanpa menyembunyikan aksi transaksi.
- [x] Tambahkan tes regresi untuk reset seluruh filter katalog, retry/polling QRIS, status dan timeline pembayaran jasa, serta label onboarding dan ringkasan request.


## Audit katalog wisata dan input lokasi desa — 26 November 2026

- [x] Halaman `/tourism` menampilkan peta dan destinasi yang berfungsi; marker mengarah ke detail, dan state tanpa koordinat menjelaskan titik yang belum tersedia.
- [x] Kartu destinasi memiliki hierarki visual yang rapi, responsif, dan hanya menampilkan data fasilitas/kunjungan yang benar; jangan menampilkan rating statis yang tidak bersumber dari ulasan.
- [x] Filter pencarian, desa, radius, urutan, dan fasilitas tertata responsif serta aksesibel; pilihan **Terbaru** mengurutkan menggunakan waktu pembuatan data.
- [x] Admin desa dapat menempel tautan Google Maps lengkap untuk mengisi koordinat, melihat pin destinasi pada peta, dan memilih titik manual bila short link tidak membawa koordinat; titik valid wajib tersimpan bersama tautannya.


## BUMDes sebagai parent toko/unit usaha
- [x] **Model data dan keamanan:** `bumdes_entities` menjadi entitas induk legal privat; satu BUMDes dapat memiliki banyak merchant melalui `merchants.bumdes_id`; flag `is_bumdes` hanya menjadi penanda turunan yang dijaga trigger; deployment database masih menunggu staging terotorisasi.
- [x] **Pendaftaran dari dashboard:** BUMDes hanya didaftarkan melalui RPC `register_bumdes_atomic` dari dashboard Admin Desa. Form merchant umum tidak lagi memiliki checkbox/nama legal BUMDes.
- [x] **Pembuatan toko BUMDes:** dashboard menyediakan tambah toko/unit usaha melalui alur merchant existing dengan `bumdes_id`; toko memakai katalog, produk, pesanan, checkout, QRIS, dan laporan merchant existing.
- [x] **Direktori dan etalase publik:** `/bumdes` tetap hanya menampilkan toko BUMDes berstatus `ACTIVE` dan `APPROVED`, dengan route manifest tersinkronkan.
- [ ] **Kategori dan pembayaran:** gunakan `categories` sebagai sumber admin untuk katalog produk; seed “Oleh-oleh Desa” secara idempoten hanya bila belum ada dan tetap gunakan kategori existing untuk kerajinan, makanan tradisional/khas, dan hasil tani. Jangan membuat checkout/payment gateway baru: keranjang tetap satu merchant, `/checkout` membuat order marketplace, dan `/payment/:orderId` memakai GDC QRIS MPM setelah aplikasi, MID/account mapping, dan aktivasi merchant disetujui admin.
- [ ] **Kontrak dan rollout:** kontrak akses, privasi legal, flag anti-bypass, filter direktori, canonical link, dan reuse checkout/QRIS perlu dilengkapi dengan test komponen serta smoke test staging. Validasi repository dan diff dilakukan sebelum push; migration hanya disiapkan di repo dan deployment/eksekusi Supabase membutuhkan proses staging terotorisasi.
