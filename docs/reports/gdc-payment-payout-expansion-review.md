# Tinjauan Tambahan Integrasi GDC, Checkout, dan Payout

Tanggal: 4 Desember 2026
Repository: `/tmp/Sadesa-fix`, branch `feat/gdc-transaction-history`
Acuan awal: [Audit Integrasi Pembayaran GDC — Sadesa-fix](/home/ubuntu/Sadesa-fix_gdc-payment-audit.md)

## Ringkasan

Audit awal benar bahwa QRIS MPM dan adapter GDC payout merchant/kurir sebagian besar sudah tersedia di source. Tinjauan ini menambahkan pemetaan per aktor dan memperjelas bahwa empat jenis angka tidak boleh dicampur: transaksi rekening GDC, pembayaran/settlement internal Sadesa, earning yang menjadi hak pemilik, dan request/transfer payout.

Perubahan checkout yang aman sudah dibuat: error polling lama dihapus setelah pemeriksaan status berikutnya berhasil; polling berhenti ketika tenggat pembayaran tercapai; pesan kedaluwarsa mengingatkan agar tidak membayar ulang jika saldo sudah terpotong; dan QR dengan status gagal dari provider tidak lagi menawarkan tombol buat ulang yang akan ditolak server. Tes checkout mencakup regresi polling.

Keputusan pengguna (4 Desember 2026): payout desa wisata tetap **report-only** sampai aturan payable ditetapkan; earning ojek yang boleh dicairkan dibatasi pada delivery yang sudah masuk ledger settlement. Pendapatan ride tidak dicairkan tanpa ledger settlement-backed. Untuk penyedia jasa, pengguna memilih **GDC account inquiry saja**; payout bank tetap manual melalui approval dan maker-checker.

## Status dan celah per aktor

| Aktor / alur | Yang sudah ada di source | Batas / celah yang perlu ditangani |
|---|---|---|
| Pembeli / QRIS MPM | Checkout memakai quote/order RPC server-side; QR dibuat dan status diperiksa melalui Edge Function `gdc-qris-mpm`; settlement memvalidasi identitas, nominal dan currency; QR dirender dari `qr_content`. | Hasil pembuatan QR yang ambigu karena timeout atau kegagalan persistensi perlu dibahas bersama kontrak idempotensi GDC sebelum mengubah state machine. Jangan menganggap exception pasti berarti provider tidak membuat transaksi. |
| Admin / histori transaksi GDC | Halaman admin dan Edge Function baru mengambil daftar histori provider, membatasi tanggal/page, menyimpan cache ter-normalisasi dan tidak membuka nomor rekening. | Query memakai satu akun sumber dari `GDC_PAYOUT_CUSTOMER_NUMBER`; ini bukan histori seluruh QR MPM per merchant. Kontrak account-based/history perlu diuji dengan kredensial sandbox GDC partner Sadesa. |
| Histori/payment internal | `financial_transaction_events` dan reversal merekam settlement/reversal aplikasi; laporan pembayaran internal terpisah dari payout. | Ini bukan rekening koran GDC. Perlu rekonsiliasi referensi/nominal/waktu, bukan penjumlahan mentah dengan histori GDC. |
| Merchant | Dapat melihat saldo payout, mengajukan withdrawal sendiri melalui `create_payout_withdrawal`, dan membaca riwayat. Pengaturan rekening merchant sudah memiliki GDC bank inquiry. Admin memeriksa destination, menyetujui, lalu payout GDC hanya melalui gate server dan rekonsiliasi. | Form request bersama belum melakukan inquiry mandiri atas destination sebelum request; admin tetap melakukan inquiry sebelum transfer dan inquiry ulang menjelang transfer. Bank e-wallet tidak didukung adapter GDC transfer-bank sehingga tidak boleh ditampilkan seolah-olah otomatis ke GDC. |
| Kurir / ojek | Kurir memakai model payout/withdrawal merchant-courier dan approval admin. Earning delivery yang memenuhi syarat dapat masuk ke ledger payout; trigger tidak mengkredit ride. | Cakupan yang disetujui pengguna: delivery settlement-backed saja. Jangan membuka payout untuk ride dengan menambah UI. Owner-facing bank-account inquiry belum setara dengan merchant; admin inquiry tetap wajib. |
| Desa wisata / desa | Ada laporan booking berstatus PAID dan mapping beneficiary/payment GDC wisata pada jalur tertentu. | Sesuai keputusan pengguna, payout tetap report-only: tidak ada saldo payable atau withdrawal request. Gross PAID booking tidak sama dengan hak bersih desa setelah komisi, pembatalan, refund, pajak/biaya dan settlement; jangan tampilkan sebagai saldo yang dapat dicairkan. |
| Penyedia jasa | Ada metode payout dan lifecycle terpisah: PENDING → APPROVED → PROCESSING → TRANSFERRED → RECONCILED; maker-checker, akses destination ber-audit, dan riwayat payout dari pekerjaan. Inquiry nama rekening GDC sekarang tersedia bagi pemilik untuk metode BANK setelah profil aktif/terverifikasi; metode QRIS tetap review manual. | Sesuai pilihan pengguna, transfer tetap manual. Inquiry GDC hanya pemeriksaan nama rekening, tidak mengubah status verifikasi admin, tidak menyimpan rekening lain, dan tidak memulai transfer. Eksekusi manual tetap memerlukan approval/checker dan pencatatan/rekonsiliasi yang terpisah. |

## Model tampilan yang direkomendasikan

1. **Histori akun GDC (admin finance):** data eksternal untuk akun sumber yang dikonfigurasi, dengan alias/nomor akun tersamarkan. Angka ini tidak boleh disebut sebagai pendapatan merchant atau saldo payout pemilik.
2. **Pembayaran QRIS dan order internal:** gunakan payment events, settlement, fee dan reversal Sadesa. Cocokkan ke GDC melalui `partner_reference_no`, `reference_no`, order ID, amount dan currency.
3. **Earning/withdrawal pemilik:** saldo dan status request dari ledger kanonis, policy fee, hold, serta event withdrawal. Setiap role hanya melihat data miliknya melalui RPC/Edge Function yang mengikat owner ke auth session.
4. **Rekonsiliasi:** tampilkan `MATCHED`, `INTERNAL_ONLY`, `PROVIDER_ONLY`, `AMOUNT_MISMATCH`, `REFERENCE_MISMATCH`, `STATUS_MISMATCH`, `DUPLICATE` atau `NEEDS_REVIEW`. Hasil transfer ambigu tidak boleh di-retry otomatis dan tidak boleh ditandai lunas tanpa rekonsiliasi.

## Urutan implementasi yang aman

- Pertahankan QR MPM sebagai server-side flow dan jalankan UAT sandbox untuk timeout create, recovery dari QR yang tersimpan, polling, status gagal, pembayaran terlambat dan settlement.
- Pertahankan self-service request merchant/kurir sebagai **request**, bukan eksekusi transfer. Approval dan eksekusi tetap admin; pertahankan attempt tunggal, checker terpisah, payout feature gate dan rekonsiliasi.
- Inquiry owner-facing rekening BANK provider jasa sudah ditambahkan sebagai pemeriksaan informasional yang memeriksa ownership akun dan profil provider aktif. Kurir masih memakai inquiry sebelum transfer di sisi admin; perlu alur owner-facing tersendiri bila diminta.
- Pertahankan transfer provider jasa secara manual sesuai pilihan pengguna; jangan menambah GDC transfer attempt untuk `service_payouts` tanpa keputusan baru. Maker-checker, reveal audit, pencatatan transfer aktual dan rekonsiliasi tetap wajib.
- Desa wisata tetap laporan-only untuk payout sampai finance menentukan payable neto, pembagian merchant/platform, penanganan refund/cancel, dan cadence settlement. Ride income ojek tetap di luar payout sampai ada settlement-backed ledger.
- Jangan menganggap deployment source/migration atau halaman baru sebagai bukti bahwa Supabase Staging telah berubah. Deployment DB dan function harus divalidasi terpisah pada target staging.

## Berkas yang sudah berubah dalam branch kerja

- Checkout/payment confirmation: `src/pages/PaymentConfirmationPage.tsx` dan `src/pages/PaymentConfirmationPage.test.tsx`.
- Histori provider GDC admin: `src/pages/admin/AdminGdcTransactionHistoryPage.tsx`, `supabase/functions/gdc-transaction-history/index.ts`, migration dan bootstrap SQL.
- Inquiry GDC rekening provider jasa: `src/pages/ServiceProviderPayoutPage.tsx`, action owner-scoped di `supabase/functions/gdc-payout/index.ts`, dan kontrak tes `src/test/serviceProviderPayoutControls.contract.test.ts`.
- Route, sidebar, registry akses admin, serta tes kontrak history.

Tidak ada migration, Edge Function atau credential yang diterapkan pada project Supabase selama tinjauan ini.
