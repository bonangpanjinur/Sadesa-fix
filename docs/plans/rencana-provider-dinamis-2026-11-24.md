# Audit dan rencana pengembangan penyedia jasa dinamis

## Temuan audit

Repository sudah memiliki `service_categories`, `service_subcategories`, `service_profiles`, `service_skills`, alur pendaftaran profil, direktori admin, serta review provider. Namun form pendaftaran sebelumnya hanya meminta nama, headline, bio, nomor telepon, harga minimum, dan keahlian. Belum ada kontrak data untuk KTP, nomor KTP, foto peralatan, sertifikat, aturan per kategori, bucket dokumen privat, atau gate review berdasarkan kelengkapan dokumen.

Risiko utama adalah aturan verifikasi akan tertanam di kode frontend, provider bisa memilih keahlian baru tanpa persyaratan yang sesuai, dan admin harus meminta dokumen tambahan secara manual. Data identitas juga tidak boleh masuk direktori publik atau bucket publik.

## Arsitektur target

```text
Admin taxonomy + requirement builder
        │ category_id / field_type / required / file rules
        ▼
Provider onboarding → pilih subkategori → union requirements kategori + global
        │ text values + private files scoped to user/profile
        ▼
service_profiles + service_provider_requirement_values/files
        │
        ▼
Admin/verifikator review → service_provider_requirements_ready(profile_id)
        │ lengkap + keputusan VERIFIED
        ▼
service_provider role + profile aktif + katalog publik
```

Aturan default yang dipasang: nomor KTP dan foto/scan KTP wajib untuk semua jasa; nomor handphone wajib; foto peralatan kerja wajib untuk elektronik dan instalasi rumah; sertifikat/bukti kompetensi tersedia sebagai field opsional untuk kategori teknis dan dapat diubah admin. Jasa bersih-bersih tidak diberi persyaratan teknis tambahan.

## Kategori awal yang disarankan

Kategori awal yang aman untuk pilot adalah elektronik (TV, kulkas, kipas, pompa air), instalasi rumah (tukang listrik, tukang ledeng, teknisi AC), pertukangan (kayu, atap, plafon, pengecatan), kendaraan, kebun, angkut/pengiriman, sewa, kesehatan/perawatan, dan pendidikan. Kategori serta subkategori tetap dikelola admin dan dapat dinonaktifkan tanpa menghapus histori.

## Implementasi tahap ini

- Migration `171_20261124173000_dynamic_service_provider_requirements.sql` menambah konfigurasi field per kategori, values, file metadata, private bucket, RLS, seed kategori teknis, dan gate `service_provider_requirements_ready`.
- Form provider membaca konfigurasi aktif, menampilkan field sesuai keahlian, memvalidasi field wajib, mengunggah dokumen ke bucket privat, dan menyimpan metadata.
- Halaman admin `/admin/services/requirements` memungkinkan penambahan/edit field, tipe, kategori, wajib/opsional, format file, ukuran, urutan, dan status aktif.
- Review provider tetap mempertahankan kontrol admin/verifikator, exclusive role, dan pembuatan role; approval `VERIFIED` ditolak bila requirement wajib belum lengkap.

## Tahap berikutnya

1. Tambahkan viewer dokumen privat pada detail review provider dengan signed URL dan audit log akses.
2. Tambahkan versi persyaratan agar perubahan aturan tidak mengubah kewajiban pengajuan lama secara retroaktif.
3. Tambahkan validasi format NIK, deteksi dokumen kedaluwarsa, dan pemeriksaan duplikasi hash secara server-side.
4. Tambahkan SLA, alasan penolakan per field, resubmission parsial, dan notifikasi provider.
5. Buat acceptance test staging: provider elektronik lengkap/tidak lengkap, provider bersih-bersih tanpa dokumen teknis, admin menambah kategori baru tanpa deploy frontend, dan kontrol RLS bucket.

## Batasan rilis

Migration belum diterapkan ke Supabase production dalam perubahan source ini. Setelah review migration dan staging test, jalankan bootstrap/validation, uji RLS dengan akun provider dan admin, baru deploy. Dokumen KTP dan nomor KTP bersifat sensitif; jangan tampilkan di katalog publik, log aplikasi, atau URL publik permanen.
