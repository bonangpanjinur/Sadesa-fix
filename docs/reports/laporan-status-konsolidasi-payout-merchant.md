# Laporan Status Konsolidasi Payout Merchant

**Repository:** `bonangpanjinur/Sadesa-fix`
**Branch:** `feat/payout-consolidation`
**Tanggal laporan:** 24 November 2026
**Email Git author:** `bopan86@gmail.com`
**Status deployment:** Belum diterapkan ke production; safety switch payout tetap nonaktif.

## Ringkasan

Tahap 1 dan Tahap 2 sudah selesai diimplementasikan dan dipush ke branch fitur. Branch terbaru berisi commit `4bd02c5b10b0d43de2af0c9817b9ec184736087f` untuk fondasi ledger/formula dan `57dc76b6199c1c2db245b5d84f1b86d3314b8eee` untuk migrasi UI merchant/admin. Kedua commit fitur menggunakan email author `bopan86@gmail.com`.

Implementasi belum berarti payout sudah aktif di production. Migration baru belum dijalankan ke database production, provider payout GDC belum terintegrasi, dan flag `earning_credit_enabled` serta `withdrawal_requests_enabled` masih fail-closed.

## Checklist tahap implementasi

### Tahap 0 — Audit dan rencana

- [x] Audit repository dan mencocokkan kondisi implementasi dengan analisis pembayaran, saldo, riwayat, dan withdraw.
- [x] Mengidentifikasi pemisahan Commission Wallet dan Payout Earnings.
- [x] Mengidentifikasi risiko komisi terpotong dua kali.
- [x] Menyusun rencana konsolidasi di `docs/plans/rencana-konsolidasi-payout-merchant.md`.
- [x] Membuat branch terpisah; tidak mengubah `main`.

### Tahap 1 — Fondasi payout ledger dan formula komisi

- [x] Menambahkan migration `160_20261124070000_repair_payout_earning_commission_basis.sql`.
- [x] Menggunakan kontrak `CREDIT +gross`, `COMMISSION -commission`, sehingga saldo net adalah `gross - commission`.
- [x] Mempertahankan safety switch default `false`.
- [x] Mempertahankan ledger append-only; migration tidak mengubah jurnal historis.
- [x] Menambahkan test komisi 5%, komisi 0%, idempotensi earning, hold, release, dan paid.
- [x] Commit dan push dengan email `bopan86@gmail.com`.

### Tahap 2 — Migrasi UI merchant dan admin

- [x] Merchant membaca `get_my_payout_summary`.
- [x] Merchant membaca riwayat dari `payout_withdrawals`.
- [x] Merchant membuat request melalui `create_payout_withdrawal` dengan idempotency key.
- [x] Merchant menampilkan available, held/pending, paid, status payout, masked destination, dan transfer reference.
- [x] Admin membaca queue dari `payout_withdrawals`.
- [x] Admin memproses status melalui `process_payout_withdrawal`.
- [x] Admin mendukung alur approve, process, paid, reject, dan retry failed.
- [x] Admin badge queue tidak lagi membaca `withdrawal_requests`.
- [x] QuickStats merchant tidak lagi membaca `merchants.available_balance` dan `pending_balance` untuk payout.
- [x] `/merchant/wallet` diberi label **Commission Wallet**.
- [x] `/merchant/withdrawal` diberi label **Payout Earnings**.
- [x] Menambahkan migration `161_20261124071000_fix_payout_paid_hold_release.sql` agar status `PAID` tidak mengurangi saldo dua kali.
- [x] Menambahkan UI contract test untuk mencegah regresi ke RPC/tabel legacy.

### Validasi yang sudah selesai

- [x] Full test suite: **965 passed, 20 skipped**.
- [x] Contract test payout/UI: **23 passed**.
- [x] Build Vite production: **sukses**.
- [x] Lint: **tanpa error**; masih ada 4 warning Fast Refresh lama di `artifacts/mockup-sandbox`.
- [x] Migration validation: **163 SQL deployment files tervalidasi**.
- [x] `git diff --check`: **lulus**.
- [x] Working tree: **bersih**.
- [x] Branch remote terverifikasi di GitHub.

## Selesai sebagian atau masih memiliki batasan

- [ ] UI courier belum dimigrasikan ke payout ledger pada tahap ini; perubahan Tahap 2 berfokus pada merchant dan admin.
- [ ] Hold/release sudah dikoreksi untuk alur withdrawal `PAID`, `REJECTED`, dan `CANCELLED`, tetapi policy hold bisnis untuk fulfillment, POD, masa komplain, dispute, dan fraud belum lengkap.
- [ ] Refund belum sepenuhnya menghasilkan reversal ledger payout yang idempoten.
- [ ] Validasi reference transfer sudah diwajibkan oleh process function dan UI sebelum `PAID`, tetapi bukti transfer dan verifikasi Finance masih manual.
- [ ] History payment/order belum seluruhnya disatukan dengan payout history dan reconciliation report.
- [ ] Migration sudah tersedia di repository, tetapi belum dieksekusi pada database staging atau production.

## Belum selesai

### Tahap 3 — Held, release, refund, dan reversal

- [ ] Menentukan release policy server-side berdasarkan fulfillment, POD/tracking, masa komplain, dispute, fraud hold, dan refund.
- [ ] Menambahkan reversal ledger untuk refund dengan idempotency key dan relasi ke order/payment/refund.
- [ ] Menghentikan mutasi langsung kolom saldo legacy untuk alur refund/payout baru.
- [ ] Menambahkan rekonsiliasi shortfall dan recovery case.

### Tahap 4 — Destination dan withdraw manual Finance

- [ ] Menambahkan payout destination terverifikasi.
- [ ] Menambahkan bank inquiry atau SOP verifikasi rekening.
- [ ] Menambahkan status `NEEDS_REVIEW` untuk transfer ambigu.
- [ ] Menambahkan bukti transfer privat dan audit trail Finance.
- [ ] Menambahkan unique provider/bank reference serta notifikasi status payout.

### Tahap 5 — Integrasi GDC payout

- [ ] Mengonfirmasi kontrak resmi GDC untuk bank-account inquiry.
- [ ] Mengimplementasikan adapter transfer-bank server-only.
- [ ] Mengimplementasikan callback atau status query payout.
- [ ] Mengimplementasikan transaction history provider dan rekonsiliasi.
- [ ] Menambahkan retry aman, dedup event, timeout handling, dan exception queue.
- [ ] Mengaktifkan e-wallet hanya setelah dukungan provider dikonfirmasi.

### Tahap 6 — Migrasi legacy dan aktivasi bertahap

- [ ] Rekonsiliasi data `withdrawal_requests`, `courier_withdrawal_requests`, dan kolom saldo legacy.
- [ ] Membekukan insert baru ke jalur withdrawal legacy.
- [ ] Menguji migration dan payout flow di staging.
- [ ] Melakukan pilot merchant terbatas.
- [ ] Mendapatkan sign-off Engineering, Finance, Operations, Security, dan owner.
- [ ] Baru setelah itu mengaktifkan `earning_credit_enabled` dan `withdrawal_requests_enabled` secara bertahap.

## Langkah berikutnya yang direkomendasikan

1. Terapkan migration 160 dan 161 di staging, bukan production.
2. Jalankan rekonsiliasi saldo dan cek bahwa tidak ada payout historis yang terdampak double deduction.
3. Implementasikan Tahap 3 untuk refund/reversal dan policy release.
4. Setelah staging stabil, lanjutkan verifikasi destination dan kontrak GDC sebelum membangun automatic payout.
5. Jangan mengaktifkan safety switch production sebelum seluruh checklist Tahap 3 sampai Tahap 6 memiliki approval.
