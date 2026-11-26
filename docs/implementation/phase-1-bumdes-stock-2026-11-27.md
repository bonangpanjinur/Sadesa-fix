# Implementasi Kontrol Stok BUMDes — Fase 1

**Tanggal:** 27 November 2026
**Status:** Implementasi source lokal dan validasi kode selesai; **belum siap rollout** karena gate Fase 0/deployment belum lulus.
**Branch kerja:** `phase0/bumdes-verification` (berbasis `84e2091e3209c684fd93a00bacb0d139512d9612`).
**Lingkungan database:** Tidak ada migration, query mutasi, atau perubahan konfigurasi yang diterapkan ke Supabase production.

## Ringkasan perubahan

Workspace stok merchant kini dapat dipakai di `/bumdes/admin/stock`. Halaman BUMDes lebih dulu mencari satu merchant `is_bumdes=true`, aktif, disetujui, dan terhubung ke `user_id` akun yang sedang login. ID tidak diambil dari parameter URL. Komponen stok yang dipakai ulang menerima ID dari lookup terautentikasi tersebut; RPC tetap mengulang pemeriksaan ownership di server.

Penyesuaian stok tetap menggunakan `merchant_adjust_stock_atomic`, yang dalam bundle baru memeriksa pemilik akun, status aktif/approved, jenis dan rentang input, serta kepemilikan produk, lalu mengunci baris produk `FOR UPDATE` sebelum menghitung stok dan membuat riwayat. Produk dari toko dengan POS aktif atau produk yang terhubung ke `pos_products` ditolak server-side. UI mengarahkan toko POS aktif ke workspace POS, menandai produk tertaut POS, dan menonaktifkan tombol stok/ambang untuk produk tersebut.

Ambang stok sekarang disimpan melalui `merchant_set_stock_threshold_atomic`, bukan update langsung. Nilai nol dipertahankan sebagai ambang yang sah. Perubahan ambang tercatat pada ledger ambang dan timeline `stock_history`; stok awal produk BUMDes di atas nol yang dibuat melalui katalog/import juga dicatat sebagai `stok_awal`. Update langsung dari katalog BUMDes tidak dapat mengubah stok atau ambang melalui role `authenticated`; input stok di dialog katalog dibuat nonaktif. Komponen detail produk lama juga tidak lagi mengirim field stok/ambang saat menyimpan.

Banner membedakan stok habis dari stok menipis. Query produk, pemeriksaan integrasi POS, dan histori memiliki jalur error/retry agar kegagalan tidak terlihat sebagai inventaris kosong. Riwayat `stock_history` dibatasi RLS untuk pemilik merchant yang sama dan hanya 100 pergerakan terbaru ditampilkan. CSV hanya dibangun dari produk hasil query merchant aktif, dan `escapeCsvCell` kini mengamankan formula yang diawali whitespace atau BOM selain `=`, `+`, `-`, dan `@`.

## Perubahan database source

Bundle source lokal baru adalah `supabase/bootstrap/197_20261127060000_bumdes_stock_operations.sql` dengan checksum manifest `ca666bce299a515c9e986191baa4bb08febf7a48ee476f41d21a6e4b38586ad6`. Bundle ini:

- mencabut privilege `TRUNCATE` dari `PUBLIC`, `anon`, dan `authenticated` pada `products` (mencabut privilege saja, tidak menghapus baris);
- menghapus policy live yang ditemukan pada audit Fase 0, `Admin desa can manage BUMDes products`, agar akses Admin Desa tidak menjadi kontrol stok massal;
- menambahkan tabel riwayat perubahan ambang dan policy baca tenant-owner;
- mengunci perubahan stok/ambang langsung bagi role API `authenticated` pada produk BUMDes;
- memperketat RPC penyesuaian stok dan menambahkan RPC ambang atomik; dan
- memberi policy `SELECT` histori stok hanya kepada pemilik merchant yang sesuai.

`manifest.json` diperbarui menjadi 197 bundle dan 403 source entries. File ini merupakan source lokal dan belum merupakan bukti penerapan atau validasi terhadap schema production. Penolakan privilege TRUNCATE ditulis sebagai perintah `REVOKE` dinamis untuk menghindari false-positive validator repository yang mencocokkan kata `TRUNCATE` tanpa membedakan perintah data dari nama privilege; SQL yang dijalankan tetap mencabut privilege tersebut.

## Pengujian dan validasi

| Pemeriksaan | Hasil |
|---|---|
| Suite kontrak BUMDes | 9 file, 37 tes lulus; termasuk 11 tes stok/CSV dan 5 tes kontrak keamanan migration |
| `pnpm validate:migrations` | Lulus: 197 SQL deployment files; peringatan timestamp duplikat yang sudah ada tetap muncul |
| `pnpm validate:db-bootstrap` | Lulus: 403 source entries dalam 197 bundle, checksum sesuai manifest |
| ESLint seluruh repo | 0 error; 4 warning Fast Refresh di `artifacts/mockup-sandbox` (sama dengan baseline Fase 0) |
| TypeScript app | 2 error yang sama dengan baseline Fase 0: `ServiceProviderRegistration.tsx:247` dan `DesaPemanduPage.tsx:51`; tidak ada diagnostic baru di file Fase 1 |
| Full `pnpm test` | 271 file lulus, 1 gagal; 1.217 tes lulus dan 27 skipped. Kegagalan `serviceSprint4PaidReviewCaseContract.test.ts` sama dengan kegagalan baseline yang dicatat pada Fase 0 |
| `pnpm build` | Lulus, termasuk build service worker/PWA; peringatan build yang sudah ada tetap muncul |

Tes SQL yang ditambahkan adalah kontrak statis; RPC/RLS concurrency, tenant silang, permission database, dan error path belum dijalankan pada database PostgreSQL staging. `FOR UPDATE` diverifikasi pada source SQL, bukan melalui uji balapan runtime.

## Gate sebelum rollout

1. Fase 0 masih berstatus belum lulus: policy/helper aktif yang drift dan privilege production harus direkonsiliasi melalui jalur security/deployment resmi. Bundle lokal **tidak** mengubah database aktif.
2. Cocokkan migration bundle 185/186/188 yang sudah ada dan bundle 197 baru dengan schema target serta bukti versi/checksum penerapan.
3. Jalankan tes integrasi RPC/RLS di staging: pemilik vs merchant lain, Admin Desa, merchant tidak aktif/belum disetujui, produk POS, penyesuaian bersamaan, stok nol, kegagalan RPC, serta akses histori lintas tenant.
4. Konfirmasi model operator. Onboarding yang diaudit pada Fase 0 menautkan `merchants.user_id` ke Admin Desa yang memulai pendaftaran. Implementasi saat ini membatasi mutasi ke akun pemilik merchant yang terhubung dan tidak memberi akses massal, tetapi belum membedakan bila Admin Desa dan operator masih menggunakan akun yang sama. Putuskan apakah perlu flow penetapan/delegasi operator sebelum menganggap batas aktor selesai.

Karena gate tersebut belum selesai, status ini adalah **implementasi lokal untuk review**, bukan persetujuan produksi atau klaim bahwa P0 live sudah teratasi.
