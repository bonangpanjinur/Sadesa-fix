# Release Notes — BUMDes Fase 7

**Tanggal:** 27 November 2026  
**Baseline:** `e106f113`  
**Status:** dokumentasi dan hardening siap ditinjau; production rollout **belum disetujui**.

## Yang disiapkan

Fase 7 menambahkan runbook operasional untuk perubahan BUMDes Fase 5–6. Runbook mencakup migration order, guard staging-only, matriks akses Admin Desa/operator merchant, UAT positif dan negatif lintas desa/toko, monitoring RPC dan audit, prosedur rollback forward-only, serta panduan operator.

Alur Fase 5 tetap menggunakan harga promosi server-authoritative dari storefront hingga checkout. Alur Fase 6 tetap membatasi Admin Desa pada moderasi katalog yang diaudit: `NEEDS_REVISION`, `TEMPORARY_DEACTIVATION` dengan alasan, dan `OWNER_CHANGE_REQUEST`. Admin Desa tidak memperoleh CRUD langsung atas harga, stok, foto, varian, atau ownership.

## Dampak operator

Operator toko BUMDes tetap menjadi pemilik perubahan katalog, harga, stok, foto, varian, promosi, dan penyelesaian permintaan. Admin Desa dapat memantau katalog dalam scope desa dan mengajukan koreksi, tetapi tidak mengambil alih kepemilikan. Pemilik menerima notifikasi dan harus acknowledge/resolve permintaan sesuai alur merchant.

Operator dan Admin Desa harus membedakan nilai transaksi/order selesai dari dana settlement. Nilai transaksi bukan saldo tersedia dan bukan bukti bahwa dana dapat dicairkan. Payout, rekening owner, dan settlement tetap berada di alur finansial terotorisasi.

## Gate sebelum pilot

Staging terisolasi harus menjalankan apply, replay/idempotency, smoke test, dan UAT dengan dua desa, dua toko, merchant non-BUMDes, akun Admin Desa, owner toko, serta anonymous. Positive path dan negative path lintas scope wajib lulus. Monitoring alert P0 untuk akses lintas tenant, perbedaan harga checkout, payout mutation, dan migration partial harus aktif sebelum pilot.

## Hasil validasi repository

`pnpm validate:db-bootstrap`, `pnpm validate:migrations`, production build, integration suite yang tidak memerlukan fixture, dan `git diff --check` lulus. Integration suite menghasilkan 30 passed dan 27 skipped karena staging belum dikonfigurasi. Suite penuh memiliki satu kegagalan contract test lama; lint penuh masih menemukan empat warning pada artifact mockup; typecheck masih memiliki tiga error baseline yang telah dikenal.

Dengan bukti tersebut, release ini berstatus **NO-GO untuk production** sampai defect baseline/contract test ditinjau, lint/typecheck gate disepakati, dan bukti staging/UAT dilampirkan pada release record.
