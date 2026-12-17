# Audit alignment GDC SNAP payout — 17 Desember 2026

Implementasi callback dan payout GDC pada branch `fix/gdc-transfer-uat-callback-contract` sudah mengikuti field callback withdraw SNAP yang diwajibkan, tetapi staging belum siap membuat withdrawal live karena rekening merchant nomor 1 belum diverifikasi oleh GDC. Satu regression pada UI admin staging ditemukan dan diperbaiki.

## Temuan dan tindakan

### 1. Contract test UI admin staging gagal — diperbaiki

Migration `235_20261213224000_staging_payout_simulation_queue.sql` dan UI merchant sudah menyediakan antrean simulasi staging. Halaman `AdminWithdrawalsPage` belum menampilkan antrean tersebut. Akibatnya, satu contract test gagal karena admin tidak dapat meninjau permintaan simulasi.

Perbaikannya menambahkan panel yang hanya aktif pada hostname `staging.sadesa.id`. Panel tersebut membaca `staging_payout_simulation_requests` dan memanggil `review_staging_payout_simulation_request`. Panel hanya menyimpan hasil review simulasi. Panel tidak membuat row `payout_withdrawals`, tidak menulis `payout_ledger`, tidak membuat transfer attempt, dan tidak memanggil GDC.

Hasil setelah perbaikan:

```text
4 test files passed
39 tests passed
AdminWithdrawalsPage ESLint: passed
```

### 2. Callback withdraw sesuai dokumentasi GDC SNAP

Dokumentasi GDC mensyaratkan header `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature` pada callback withdraw. Payload wajib membawa `partnerReferenceNo`, nominal IDR, rekening dan nama beneficiary, kode bank, rekening sumber, tanggal transaksi, serta metadata `paymentDate`, `paymentMethod`, `transactionType`, status, deskripsi status, dan `transactionId`.[1]

Handler `gdc-withdraw-webhook` sekarang:

- memvalidasi bearer callback token dan RSA signature dari public key GDC;
- memvalidasi partner ID, timestamp, external ID, dan batas ukuran body;
- mewajibkan `additionalInfo.transactionId` sebagai provider reference;
- mencocokkan nominal, rekening sumber, kode bank, rekening tujuan, nama beneficiary, dan withdrawal attempt;
- mencatat event secara idempotent sebelum rekonsiliasi;
- menyimpan evidence yang sudah direduksi;
- memetakan status provider yang tidak dikenal ke status ambigu dan tidak mengirim ulang transfer.

Callback hanya mengembalikan `2000000` setelah event, evidence, dan rekonsiliasi berhasil dicatat. Callback tetap fail-closed sampai `GDC_WITHDRAW_WEBHOOK_ENABLED=true` dan `GDC_WITHDRAW_WEBHOOK_PROVIDER_CONTRACT_CONFIRMED=true`.

### 3. Access-token B2B callback sesuai kontrak SNAP

Dokumentasi ASPI menetapkan signature access-token B2B dengan algoritma SHA256withRSA dan string-to-sign `client_ID + "|" + X-TIMESTAMP`. Dokumentasi GDC juga menetapkan `grantType=client_credentials`, response code sukses `2007300`, token Bearer, dan masa berlaku 900 detik.[2] [3]

Endpoint `gdc-callback-access-token` sudah memvalidasi client key, timestamp, RSA signature, dan grant type. Token yang diterbitkan berumur 900 detik dan endpoint sudah dikonfigurasi tanpa verifikasi JWT Supabase agar GDC dapat memanggilnya langsung.

### 4. Outbound SNAP menggunakan endpoint dan header yang benar

Adapter memakai base URL sandbox GDC, endpoint bank list `/v1.0/bank/list`, inquiry `/v1.0/emoney/bank-account-inquiry`, transfer `/v1.0/emoney/transfer-bank`, serta endpoint history untuk rekonsiliasi. Request transaksi membawa bearer token, `Content-Type`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, `X-Signature`, dan `CHANNEL-ID`.

Bank code yang disimpan untuk payout harus berupa kode tiga digit dari katalog GDC. Nama bank tampilan tidak boleh dipakai sebagai `destination_provider` pada withdrawal.

### 5. Penyebab withdrawal merchant nomor 1 ditolak

Penolakan database sesuai safety contract, bukan bug RPC. Trigger `enforce_merchant_gdc_payout_contract()` mewajibkan rekening merchant memiliki `bank_account_verified_at`, `bank_account_verified_bank_code` tiga digit, dan snapshot tujuan yang sama persis dengan rekening terverifikasi.

Data staging merchant nomor 1 saat audit:

```text
Saldo payout matang: Rp5.700
Nominal uji: Rp5.000
bank_account_verified_bank_code: NULL
bank_account_verified_at: NULL
```

Saldo mencukupi. Rekening tetap ditolak karena belum melewati bank-account inquiry GDC. Verifikasi tidak boleh diisi manual karena akan melewati bukti provider yang diwajibkan oleh trigger dan runbook.

### 6. Gate staging tetap aman

Percobaan membuat withdrawal Rp5.000 gagal dan rollback. Verifikasi setelah rollback menunjukkan:

```text
gdc_payout_enabled: false
matching withdrawal: 0
matching HOLD ledger: 0
```

Tidak ada transfer, inquiry provider, atau callback provider yang dibuat oleh percobaan tersebut.

## Error repository yang masih terbuka

TypeScript masih memiliki dua error lama di luar area GDC:

- `src/pages/ServiceProviderHistoryPage.tsx:157`
- `src/pages/ServiceProviderRequestDetailPage.tsx:82`

Keduanya berasal dari fallback query yang tidak memiliki field service seperti `work_start_time`, `work_start_date`, `work_end_date`, dan `work_scope`. Error tersebut tidak dipicu oleh perubahan payout dan belum diubah dalam audit ini.

Lint pada `AdminWithdrawalsPage.tsx` lulus. Contract test payout, callback, bank catalog, dan safety contract lulus 39/39.

## Status kesiapan staging

Staging belum boleh membuat withdrawal merchant live sebelum rekening uji melewati bank-account inquiry GDC. Setelah inquiry berhasil, sistem akan menyimpan kode bank dan waktu verifikasi pada merchant. Barulah RPC `create_payout_withdrawal` dapat membuat status `PENDING` melalui jalur normal dan membuat HOLD ledger sesuai invariant saldo.

Gate transfer tetap harus terpisah dari gate request withdrawal. Status `PENDING` bukan bukti transfer dan tidak boleh memicu `gdc-payout` submit.

## Referensi

[1]: https://neo-docs.gdc.co.id/documentation%23snap-callback-withdraw "GDC API Documentation — Callback Withdraw"
[2]: https://neo-docs.gdc.co.id/documentation%23snap-access-token "GDC API Documentation — SNAP Access Token"
[3]: https://apidevportal.aspi-indonesia.or.id/api-services/keamanan "ASPI API Keamanan — SNAP Header dan Signature"
