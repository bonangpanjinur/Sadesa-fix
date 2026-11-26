# Audit Desa-Wisata dan BUMDes — 26 November 2026

## Ruang lingkup

Audit dilakukan pada branch `desa-wisata` terhadap jalur menu Admin Desa, route `/desa/bumdes`, query merchant/produk/pesanan, pendaftaran merchant, RPC Supabase, RLS/trigger BUMDes, direktori publik `/bumdes`, canonical storefront, checkout, QRIS, dan route manifest.

## Temuan utama

| Prioritas | Temuan | Dampak | Keputusan |
| --- | --- | --- | --- |
| P0 | Form pendaftaran merchant belum memiliki mode BUMDes, nama legal, atau pilihan desa terkelola; RPC `register_bumdes_store_atomic` belum pernah dipanggil dari UI. | Pendaftaran BUMDes tidak dapat dilakukan dari jalur pengguna. | Diperbaiki pada branch ini. |
| P0 | Trigger hanya berjalan pada UPDATE. Insert langsung dengan `is_bumdes=true` berpotensi melewati proteksi jika jalur insert lain memiliki akses. | Risiko pemalsuan flag publik BUMDes. | Diperbaiki dengan trigger INSERT + UPDATE dan guard event INSERT. |
| P1 | Dashboard dan panel operasi desa mengambil seluruh merchant pada desa, bukan hanya merchant BUMDes. | Merchant biasa dapat tampil/tertarget pada menu BUMDes; metrik dan operasi menjadi rancu. | Diperbaiki dengan filter `is_bumdes=true` di query sumber. |
| P1 | Route `/bumdes` ada di router tetapi tidak ada di `public/manus-routes.json`. | Discovery/route inventory tidak lengkap. | Diperbaiki. |
| P2 | Copy direktori menyebut pencarian produk, tetapi query direktori hanya memuat merchant dan tidak mencari produk. | Ekspektasi pengguna tidak sesuai perilaku. | Dicatat untuk iterasi berikutnya; pencarian produk memerlukan kontrak query/RLS yang jelas. |
| P2 | Operasi perubahan status order sudah memakai RPC dan row lock, tetapi belum memiliki idempotency key eksplisit pada client. | Retry jaringan dapat menghasilkan UX ambigu walau transisi server memvalidasi state. | Direncanakan pada fase berikutnya setelah kontrak order global ditetapkan. |

## Jalur pendaftaran yang diaudit

1. Pengguna login melalui `/auth` dan masuk ke `/register/merchant`.
2. Alamat provinsi, kabupaten/kota, kecamatan, dan desa diambil dari API wilayah; detail alamat tetap diwajibkan oleh schema.
3. Untuk merchant biasa, UI tetap memanggil `register_merchant_atomic`.
4. Untuk BUMDes, UI memuat assignment `user_villages` dengan role `admin_desa`, meminta nama legal dan desa terkelola, lalu memanggil `register_bumdes_store_atomic`.
5. RPC BUMDes memeriksa `auth.uid()`, desa aktif/disetujui, assignment admin desa, memanggil pendaftaran merchant atomic, menyimpan nama legal di `bumdes_entities`, lalu menandai merchant sebagai BUMDes dalam transaksi yang sama.
6. Merchant tetap tunduk pada approval merchant. Setelah aktif dan disetujui, direktori publik `/bumdes` menampilkan toko dan mengarah ke `/s/:slug`; katalog, cart, checkout, halaman pembayaran, QRIS, dan order memakai alur marketplace existing.

## Audit kontrol akses

- Route `/desa/bumdes` hanya menerima role `admin_desa` atau `admin`.
- Query frontend kini membatasi daftar merchant, produk, dan order ke `is_bumdes=true`.
- RLS operasi produk/order tetap menggunakan `can_manage_bumdes_merchant` dan village scope.
- Mutasi order memakai `admin_desa_transition_order`, bukan update status langsung.
- Nama legal berada di tabel privat `bumdes_entities` dan tidak dipakai oleh direktori publik.
- Migration belum dijalankan ke database staging/production oleh audit ini.

## Rencana perbaikan lanjutan

1. Tambahkan test komponen untuk submit mode BUMDes, empty state tanpa assignment, dan error RPC.
2. Ganti pencarian direktori menjadi RPC/search view yang aman bila pencarian produk memang wajib.
3. Tambahkan audit trail/idempotency untuk mutasi operasi BUMDes setelah kontrak order global disepakati.
4. Jalankan migration pada staging melalui jalur resmi, validasi schema/grant/RLS, lalu smoke test dua desa dan dua merchant.
5. Uji checkout satu merchant BUMDes, mapping QRIS per merchant, settlement, dan akses silang antar desa.
6. Setelah bukti staging tersedia, review dan merge/promosikan branch sesuai proses repository.

## Bukti repository

- Branch kerja: `desa-wisata`
- Migration: `supabase/bootstrap/185_20261126070000_bumdes_store_onboarding.sql`, `186_20261126080000_bumdes_admin_operations.sql`
- UI: `src/pages/RegisterMerchantPage.tsx`, `src/pages/desa/DesaBumdesPage.tsx`, panel operasi desa
- Kontrak: `src/lib/bumdesStoreContract.test.ts`

## Revisi arsitektur setelah klarifikasi kebutuhan

Model awal yang memakai merchant sebagai pasangan satu-banding-satu BUMDes tidak dipakai sebagai alur final. Migration `187_20261126190000_bumdes_parent_and_store_flow.sql` mengubah `bumdes_entities` menjadi parent legal; kolom `merchants.bumdes_id` memungkinkan satu BUMDes memiliki banyak toko/unit usaha. Registrasi BUMDes hanya tersedia pada dashboard Admin Desa melalui `register_bumdes_atomic`. Form merchant umum tidak lagi menampilkan opsi BUMDes, sedangkan pembuatan toko dari dashboard memakai form merchant existing melalui `register_bumdes_store_atomic` dan tetap divalidasi server-side terhadap parent BUMDes serta assignment desa.
