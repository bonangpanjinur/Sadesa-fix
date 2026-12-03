# BUMDes Fase 7 — Hardening, UAT, dan Rollout

**Tanggal:** 27 November 2026  
**Commit baseline:** `e106f113` (`feat: close BUMDes catalog gaps with audited moderation`)  
**Status:** quality gate repository selesai sebagian; penerapan dan UAT staging masih menunggu environment staging terisolasi.

Dokumen ini adalah runbook operasional untuk perubahan BUMDes Fase 1–6 yang sudah masuk repository. File SQL dan hasil build lokal tidak dianggap sebagai bukti bahwa migration sudah diterapkan ke database target.

## Cakupan perubahan yang harus diverifikasi

Migration BUMDes yang relevan adalah:

- `185_20261126070000_bumdes_store_onboarding.sql`
- `186_20261126110000_bumdes_village_operations.sql`
- `188_20261126161500_bumdes_financial_read_only_reporting.sql`
- `191_20261127100000_bumdes_order_fulfillment_phase2.sql`
- `192_20261127110000_bumdes_financial_reconciliation.sql`
- `193_20261127120000_bumdes_promotions_phase5.sql`
- `194_20261127121000_checkout_product_promotion.sql`
- `195_20261127130000_bumdes_catalog_moderation_phase6.sql`

Perubahan Fase 5–6 tidak boleh diaktifkan hanya dengan route frontend. RPC, privilege, RLS, audit record, dan notifikasi harus diverifikasi pada database staging.

## Matriks akses minimum

| Aktor | Resource | Operasi yang diizinkan | Scope | Enforcement | Bukti UAT |
|---|---|---|---|---|---|
| Operator/pemilik toko BUMDes | Produk dan stok toko sendiri | CRUD katalog melalui workspace merchant; penyesuaian stok melalui alur merchant | `merchant_id` milik user | ownership policy/RPC merchant | Merchant A berhasil; Merchant B ditolak |
| Operator/pemilik toko BUMDes | Promosi | Mengelola promo produknya sendiri; melihat permintaan moderasi; acknowledge/resolve permintaan | `merchant_id` milik user | owner-scoped RPC dan RLS | Promo lintas merchant ditolak; resolve tercatat |
| Admin Desa | Produk BUMDes | Read-only lintas toko pada desa yang ditugaskan; tandai revisi; minta perubahan; nonaktifkan sementara dengan alasan | `village_id` melalui `user_villages` dan `is_bumdes = true` | `admin_desa_*` RPC `SECURITY DEFINER` | Desa A tidak dapat membaca/memutasi Desa B |
| Admin Desa | Order BUMDes | Read-only detail; transisi fulfillment yang diizinkan | desa yang ditugaskan; bukan payout/cancellation/shipment mutation | RPC order dengan status/payment/method gate | Transisi ilegal ditolak dan dicatat |
| Admin Desa | Finansial/settlement/payout | Read-only report/reconciliation sesuai scope; tidak ada payout | desa yang ditugaskan | read-only RPC/RLS | Tidak ada saldo tersedia atau rekening owner yang terekspos |
| Anonymous/non-authenticated | Semua RPC protected | Tidak boleh menjalankan RPC protected | tidak ada | `REVOKE` dan auth gate | Request ditolak `42501` |

## Skenario UAT wajib

UAT harus dijalankan pada project Supabase staging terisolasi dengan minimal dua desa, dua toko BUMDes, satu merchant non-BUMDes, satu Admin Desa per desa, dan satu akun anonymous.

### Admin Desa dan katalog

1. Admin Desa A dapat membaca produk toko BUMDes yang berada di Desa A.
2. Admin Desa A tidak dapat membaca produk toko BUMDes Desa B melalui query maupun RPC.
3. Admin Desa A tidak dapat memoderasi produk non-BUMDes.
4. Admin Desa A dapat membuat `NEEDS_REVISION` dengan alasan minimal 5 karakter.
5. Alasan kosong/kurang dari 5 karakter ditolak server-side.
6. `TEMPORARY_DEACTIVATION` hanya mengubah `is_active` menjadi `false`; harga, stok, foto, varian, `merchant_id`, dan ownership tetap sama.
7. Setiap tindakan menyimpan product, merchant, village, actor, action, reason, status, dan timestamp.
8. Owner toko menerima notifikasi dan dapat melihat permintaan pada `/merchant/products`.
9. Owner dapat acknowledge lalu resolve dengan respons; perubahan status menyimpan timestamp dan respons owner.
10. Admin Desa tidak dapat menjalankan RPC lama `admin_desa_set_bumdes_product_active(uuid, boolean)` setelah migration Fase 6.

### Order, promosi, dan finansial

1. Filter/pagination order tetap terscope desa pada server, bukan hanya filter halaman frontend.
2. Transisi fulfillment ilegal, lintas merchant, unpaid non-COD, atau metode fulfillment yang tidak sesuai ditolak.
3. Harga storefront dan checkout sama untuk promo aktif, kadaluarsa, stok kampanye habis, pembatalan, dan perubahan bersamaan.
4. Owner toko A tidak dapat mengelola promo toko B.
5. Admin Desa hanya membaca laporan finansial/reconciliation dan tidak dapat membuat payout atau membaca rekening owner.
6. Nilai transaksi/order selesai tidak ditampilkan sebagai dana settlement tersedia.

## Prosedur migration staging

Gunakan hanya project staging dan label staging. Jangan memasukkan credential ke repository atau log.

```bash
export SUPABASE_TARGET_LABEL=staging
export SUPABASE_PROJECT_REF='<staging-project-ref>'
export SUPABASE_DB_URL='<isolated-staging-db-url>'

pnpm validate:migrations
pnpm validate:db-bootstrap
bash scripts/validate-bootstrap-staging.sh
pnpm test:integration
```

`validate-bootstrap-staging.sh` menerapkan seluruh bundle dalam urutan numerik, menjalankan replay idempotensi, dan melakukan smoke test schema/RLS. Simpan log timestamp hasil script sebagai artifact release. Jika `validate:db-bootstrap` menemukan mismatch manifest/archive yang sudah ada sebelumnya, hentikan rollout dan rekonsiliasi manifest sebelum migration diterapkan.

## Monitoring pascarilis

Pantau minimal selama pilot:

- error rate RPC BUMDes (`admin_desa_*`, `merchant_*bumdes*`, promo/checkout) dan kode `42501`, `22023`, `55000`;
- jumlah permintaan moderasi `OPEN`, waktu dari `OPEN` ke `ACKNOWLEDGED`/`RESOLVED`, dan kegagalan notifikasi;
- mismatch harga promo publik vs harga checkout, reservation/stock failure, dan order transition rejection;
- perubahan jumlah produk aktif/nonaktif, terutama setelah `TEMPORARY_DEACTIVATION`;
- audit row tanpa actor, village, reason, atau timestamp;
- error frontend pada `/desa/bumdes/products`, `/merchant/products`, checkout, dan order fulfillment.

Alert P0: akses lintas desa/merchant, checkout dengan harga berbeda dari storefront, payout/settlement mutation oleh Admin Desa, atau migration partial. Alert P1: backlog moderasi/notifikasi, RPC error meningkat, atau produk POS kehilangan projection.

## Rollback dan pemulihan

1. Hentikan promotion/feature exposure dan pertahankan read-only bila terjadi insiden.
2. Jangan menghapus migration atau melakukan `DROP TABLE`; migration bersifat forward-only.
3. Untuk insiden moderasi, review request/audit row, hentikan tindakan baru, dan pulihkan status produk melalui owner/admin recovery yang terotorisasi; jangan mengedit audit history.
4. Untuk promo/checkout, nonaktifkan kampanye bermasalah melalui owner-scoped cancellation dan gunakan source-of-truth checkout; jangan memperbaiki harga dengan update frontend.
5. Untuk order/stock, hentikan rollout route baru, pertahankan reservation/ledger/audit, dan gunakan prosedur reconciliation yang ada.
6. Restore hanya dari backup/snapshot staging yang diverifikasi. Production restore memerlukan approver dan incident record terpisah.
7. Setelah recovery, jalankan ulang negative-path UAT dan cocokkan audit count sebelum membuka kembali feature exposure.

## Catatan operator

- Admin Desa memantau dan mengajukan koreksi; Admin Desa bukan pemilik katalog.
- Pemilik toko tetap bertanggung jawab atas harga, stok, foto, varian, dan penyelesaian permintaan.
- “Nilai transaksi/order selesai” bukan “saldo tersedia” dan bukan bukti dana settlement sudah dapat dicairkan.
- Jangan mengaktifkan payout kolektif atau mengubah rekening hanya karena merchant memiliki `is_bumdes = true`.
- Migration belum dinyatakan applied sampai log staging menunjukkan apply, replay, smoke test, dan verifikasi object database berhasil.

## Bukti pada baseline repository

Pada commit baseline, pemeriksaan lokal yang sudah tersedia:

- contract test Fase 6: **5 passed**;
- ESLint file terdampak: **passed**;
- production build: **passed**;
- `scripts/validate-migrations.sh`: **passed**, dengan warning duplicate timestamp lama;
- `git diff --check`: **passed**;
- TypeScript: masih memiliki tiga error baseline yang tidak berasal dari Fase 5–6.

Bukti yang **belum boleh ditandai lulus** tanpa staging adalah integrasi RPC/RLS lintas user/desa, race/concurrency, migration apply/replay pada schema aktual, UAT operator/Admin Desa, dan smoke test pascarilis.

## Rekaman validasi lokal — 27 November 2026

Perintah dijalankan dari repository pada commit baseline Fase 6. Hasilnya:

- `pnpm test`: **FAIL** — 274 file test selesai; satu contract test lama gagal (`src/lib/serviceSprint4PaidReviewCaseContract.test.ts`) karena regex mendeteksi kata `transfer` pada migration yang sudah ada. Total: 1.234 passed, 27 skipped, 1 failed. Tidak ada indikasi kegagalan pada contract test BUMDes Fase 6.
- `pnpm test:integration`: **PASS dengan skip** — 30 passed, 27 skipped. Test yang membutuhkan credential/fixture staging tidak berjalan.
- `pnpm audit:rls`: **selesai dengan temuan** — 278 tabel, 274 RLS enabled, 233 memiliki policy. `bumdes_product_moderation_requests` dan beberapa tabel server-only tercatat tanpa policy client; ini harus ditinjau melalui migration/RLS staging sebelum GO.
- `pnpm validate:db-bootstrap`: **PASS** — 408 migration dalam 202 ordered bundle.
- `pnpm validate:migrations`: **PASS** — 202 file terurut; warning duplicate numeric timestamp adalah kondisi repository lama.
- `pnpm build`: **PASS** — Vite/PWA production build selesai.
- `git diff --check`: **PASS**.
- `pnpm exec eslint . --max-warnings=0`: **FAIL pada 4 warning** `react-refresh/only-export-components` di `artifacts/mockup-sandbox`; lint file Fase 5–6 sebelumnya **PASS**.
- `pnpm exec tsc --noEmit --pretty false`: **FAIL pada 3 error baseline** yang sama: `ServiceProviderRegistration.tsx:247`, `DesaBumdesFinancialPage.tsx:330`, `DesaPemanduPage.tsx:51`.

Karena suite penuh, lint penuh, typecheck, dan staging/RLS UAT belum sepenuhnya lulus, keputusan release saat ini adalah **NO-GO untuk production**. Dokumen ini tidak menyatakan migration applied pada staging atau production. Bukti staging harus dilampirkan pada [template UAT/release record](../testing/bumdes-phase7-uat-release-record.md) sebelum pilot dibuka.
