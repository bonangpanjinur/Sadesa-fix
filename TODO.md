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
