# Status implementasi integrasi Biteship — Sadesa-fix

**Pembaruan:** 25 Desember 2026
**Repository/worktree:** `/home/ubuntu/Sadesa-staging-worktree`
**Branch:** `staging`
**HEAD yang menjadi dasar pekerjaan:** `b06c1ece`
**Status perubahan tahap ini:** lokal, belum di-commit atau di-push
**Deployment/database live:** tidak dilakukan

## Ringkasan

Integrasi marketplace Biteship kini mencakup alur tarif/checkout, pembuatan shipment melalui Orders API, inbox webhook dan tracking, pencatatan clearing biaya pengiriman, settlement selisih ongkir ke payout ledger, serta panel rekonsiliasi admin. Implementasi ini mengikuti keputusan merchant yang disetujui: **ongkir yang dibayar pembeli masuk clearing untuk menutup biaya carrier aktual; merchant menanggung hanya kekurangannya, dan saldo merchant dikredit jika ongkir pembeli melebihi biaya aktual.**

Semua perubahan lanjutan masih berupa perubahan lokal di branch `staging`. Migrasi belum diterapkan ke Supabase, Edge Functions belum di-deploy, secret belum dipasang, tidak ada request ke Biteship, dan belum ada push untuk tahap ini.

## Implementasi yang tersedia di kode

| Area | Status dan perilaku | Berkas utama |
|---|---|---|
| Katalog layanan, quote, dan checkout | Merchant memilih layanan dari katalog yang diizinkan; tarif diambil server-side; quote bertoken dan berumur pendek diverifikasi kembali saat checkout. | `src/pages/CheckoutPage.tsx`, `supabase/functions/biteship-shipping/`, bundle 297–300 |
| Pembuatan shipment | Edge Function memanggil `POST /v1/orders` sesudah aksi merchant. Claim database unik per order dan reference ID tetap mencegah pembuatan ganda. Jika respons provider ambigu, status menjadi `UNKNOWN`; retry otomatis dicegah dan operator diarahkan untuk mencocokkan reference ID. | `supabase/functions/biteship-shipment/index.ts`, migration dan bundle 301 |
| Webhook/tracking | Inbox mendeduplikasi `X-Biteship-Delivery-Id`, menerima event status, harga dan waybill, membatasi URL tracking ke HTTPS, serta mendukung variasi ejaan biaya `shipment_fee`/`shippment_fee`/`shipping_fee`. Probe POST kosong menjawab 2xx tanpa memproses event. Biaya aktual yang hilang/tidak valid ditandai `FAILED` agar terlihat di antrean rekonsiliasi. | `supabase/functions/biteship-webhook/index.ts`, migration dan bundle 301 |
| Merchant | Aksi membuat shipment menggunakan kontrak layanan order. Selama kontrak masih loading atau gagal dibaca, kontrol handoff manual tidak ditampilkan. Jika status shipment gagal dibaca, pembuatan shipment dinonaktifkan. Handoff manual lama tetap ada hanya untuk order non-Biteship. | `src/pages/merchant/MerchantOrdersPage.tsx` |
| Buyer | Nama kurir/layanan tampil dari snapshot order meskipun nomor resi belum diterbitkan. Nomor resi dan link tracking tampil saat tersedia. | `src/pages/OrderTrackingPage.tsx` |
| Keuangan dan payout | Ongkir pembeli dicatat sebagai kredit clearing; biaya carrier aktual sebagai debit clearing. Target perubahan saldo merchant adalah `ongkir pembeli − biaya carrier aktual`: selisih negatif dibebankan, positif mengkredit merchant. Settlement memakai versi/idempotency key; koreksi biaya berikutnya dicatat sebagai delta. | `archive/supabase/migrations/20261224234000_biteship_orders_webhooks_finance.sql`, bundle 301 |
| Cadangan payout | Cadangan hanya sebesar `max(estimasi biaya carrier − ongkir pembeli, 0)`. HOLD tersebut mengurangi saldo tersedia di payout ledger; tidak ada pemblokiran semua withdrawal hanya karena suatu shipment memiliki cadangan. Saat settlement, cadangan dilepas. Validasi idempotency payload dan masa matang saldo payout yang sudah ada tetap dipertahankan. | Migration dan bundle 301 |
| Rekonsiliasi admin | Panel baca-saja menampilkan shipment belum selesai/settle dan event webhook `UNMATCHED`/`FAILED`. Panel memperingatkan agar shipment dengan hasil tidak pasti tidak dibuat ulang; operator tidak dapat mengubah angka keuangan dari panel ini. | `src/components/admin/BiteshipReconciliationPanel.tsx`, `src/pages/admin/AdminFinancePage.tsx` |
| Bootstrap database | Migration 301 adalah salinan byte-identik dari migration sumber. Manifest diperbarui menjadi **519 migrasi dalam 310 bundle**, tanpa membangun ulang bundle lama. | `supabase/bootstrap/301_20261224234000_biteship_orders_webhooks_finance.sql`, `supabase/bootstrap/manifest.json` |

### Contoh aturan settlement

- Ongkir pembeli Rp10.000, biaya aktual Rp12.000 → clearing menutup Rp10.000; saldo merchant berubah **−Rp2.000**.
- Ongkir pembeli Rp15.000, biaya aktual Rp12.000 → clearing membayar Rp12.000; saldo merchant dikredit **Rp3.000**.
- Jika estimasi awal Rp13.000 dan ongkir pembeli Rp10.000, hanya **Rp3.000** yang ditahan sementara. Saldo lain tetap dapat dipakai sepanjang saldo matang yang tersedia mencukupi.

## Pemeriksaan yang sudah dijalankan

| Pemeriksaan | Hasil |
|---|---|
| Test kontrak/regresi Biteship baru | Lulus, 4/4: idempotensi shipment, hasil provider ambigu, deduplikasi webhook/URL tracking, formula settlement/cadangan, status harga tidak valid, serta keterhubungan UI buyer/merchant/admin. |
| Seluruh Vitest | Lulus: **352 test file**, **1.674 passed**, **27 skipped**, tidak ada test gagal. Kontrak lama untuk jumlah manifest dan tampilan ekspedisi diperbarui agar sesuai dengan status repository saat ini. |
| ESLint file terkait | Lulus tanpa error. |
| TypeScript aplikasi | Lulus melalui `pnpm exec tsc --noEmit -p tsconfig.app.json`. |
| Production frontend build | Lulus melalui `pnpm build`. |
| Sintaks/transpilasi Edge Functions | Kedua entrypoint berhasil ditranspilasi oleh esbuild. Ini hanya cek sintaks/transpilasi, bukan `deno check`. |
| Validasi bootstrap | Lulus: manifest menyatakan 519 migrasi/310 bundle; hash dan urutan bundle valid. Bundle 301 sama byte demi byte dengan migration sumber. |
| `git diff --check` | Lulus pada pemeriksaan terakhir. |

Deno dan `psql` tidak tersedia di lingkungan kerja. Oleh karena itu Edge Function belum menjalani pemeriksaan tipe Deno, dan migration belum diuji dengan menjalankannya pada instance Postgres lokal maupun Supabase staging. Test SQL yang ada memeriksa kontrak sumber; bukan pengujian transaksi nyata.

## Yang belum dilakukan / syarat aktivasi

- Menerapkan migration/bundle 301 ke Supabase staging.
- Deploy atau menguji Edge Functions `biteship-shipment` dan `biteship-webhook` di Supabase.
- Menyetel `BITESHIP_API_KEY`, `BITESHIP_SHIPMENTS_ENABLED=true`, secret webhook `BITESHIP_WEBHOOK_SECRET`/header yang disepakati, serta `BITESHIP_RATES_ENABLED=true` untuk tarif.
- Sinkronisasi katalog Biteship dan verifikasi konfigurasi merchant/admin di staging.
- Uji provider sandbox/live untuk Rates API, Orders API, callback webhook, harga aktual, label/pickup, dan tracking.
- Uji end-to-end pembayaran → shipment → webhook → clearing/settlement → saldo/payout pada database staging.
- Commit, push ke `origin/staging`, atau deployment frontend.

Jangan mengaktifkan alur operasional hanya dengan menyalakan flag: migration, Function, secrets, katalog, pengujian webhook, dan validasi keuangan staging harus disiapkan lebih dahulu. Belum ada klaim bahwa integrasi sudah aktif di staging atau bahwa saldo/biaya provider sudah direkonsiliasi secara live.
