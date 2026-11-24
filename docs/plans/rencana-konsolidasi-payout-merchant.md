# Rencana Konsolidasi Payout Merchant, Saldo, Riwayat, dan Withdraw

**Status:** Tahap 1 dan Tahap 2 diimplementasikan pada branch `feat/payout-consolidation`
**Tujuan:** menjadikan payout earning sebagai satu sumber kebenaran, tanpa mencampurnya dengan commission wallet atau saldo legacy merchant.

## Prinsip yang tidak boleh dilanggar

1. `payout_ledger` bersifat append-only. Jurnal lama tidak diubah atau dihapus; koreksi dibuat melalui jurnal reversal/adjustment yang tertaut.
2. `commission_wallets` adalah wallet untuk tagihan/top-up komisi, bukan saldo pendapatan yang dapat ditarik.
3. Nominal pembayaran, komisi, fee provider, hold, release, refund, dan withdraw dihitung server-side menggunakan integer rupiah.
4. Semua event provider, earning credit, reserve, release, refund, dan paid-out harus idempoten.
5. Browser tidak boleh menentukan status `PAID`, saldo, nominal payout final, atau status transfer.
6. Migration baru harus fail-closed dan tidak mengaktifkan earning/withdraw secara otomatis.

## Tahapan implementasi

### Tahap 1 — Fondasi ledger dan formula

- Perbaiki formula earning agar saldo owner tidak terkena potongan komisi dua kali.
- Pertahankan safety switch default `false`.
- Tambahkan contract test untuk memastikan ledger mencatat gross credit dan commission debit secara eksplisit.
- Dokumentasikan kontrak dan acceptance criteria.

### Tahap 2 — Konsolidasi UI merchant dan admin

- Ganti `WithdrawalManager` agar membaca `get_my_payout_summary`, `payout_ledger`, dan `payout_withdrawals`.
- Ganti RPC submit dari `create_merchant_withdrawal` ke `create_payout_withdrawal` dengan idempotency key.
- Buat admin queue berbasis `payout_withdrawals` dan `process_payout_withdrawal`.
- Ubah menu `/merchant/wallet` agar membedakan `Payout Earnings` dari `Commission Wallet`.
- Tampilkan held, available, pending withdrawal, paid out, fee, dan masked destination.

**Implementasi:** `WithdrawalManager` sekarang menggunakan `get_my_payout_summary`, `payout_withdrawals`, dan `create_payout_withdrawal` dengan idempotency key. Queue admin menggunakan `payout_withdrawals` dan `process_payout_withdrawal` dengan transisi `APPROVE`, `PROCESS`, `PAID`, dan `REJECT`. Tujuan payout ditampilkan secara masked. QuickStats dan badge queue admin tidak lagi membaca saldo merchant atau `withdrawal_requests` legacy. Route `/merchant/wallet` tetap menjadi Commission Wallet, sedangkan `/merchant/withdrawal` diberi label Payout Earnings.

Migration `161_20261124071000_fix_payout_paid_hold_release.sql` juga memperbaiki settlement `PAID`: hold negatif yang dibuat saat request dilepas terlebih dahulu, lalu debit withdrawal final dicatat, sehingga payout tidak mengurangi saldo dua kali.

### Tahap 3 — Held/release/refund

- Tambahkan jurnal held/release atau release policy server-side yang memeriksa fulfillment, POD/tracking, masa komplain, dispute, fraud hold, dan refund.
- Hentikan mutasi langsung `merchants.available_balance` untuk refund/payout baru.
- Tambahkan reversal ledger yang idempoten dan shortfall/recovery case.

### Tahap 4 — Tujuan payout dan withdraw manual Finance

- Tambahkan payout destination terverifikasi, bank inquiry/SOP verifikasi, masking, dan snapshot tujuan.
- Tambahkan `NEEDS_REVIEW` untuk status transfer ambigu.
- Wajibkan reference transfer atau bukti sebelum status `PAID`.
- Tambahkan unique provider/bank reference, audit trail, dan notifikasi status payout.

### Tahap 5 — Integrasi payout GDC dan rekonsiliasi

- Tambahkan adapter server-only untuk bank-account inquiry, transfer-bank, callback/status query, dan transaction-history.
- Provider menerima `withdrawal_id`, bukan nominal bebas dari browser.
- Tambahkan retry aman, reconciliation run, exception queue, dan provider event deduplication.
- E-wallet hanya diaktifkan setelah dukungan GDC dikonfirmasi tertulis.

### Tahap 6 — Migrasi legacy dan aktivasi bertahap

- Rekonsiliasi data `withdrawal_requests` dan kolom saldo legacy.
- Bekukan insert baru ke jalur legacy.
- Aktifkan earning/withdraw safety switch hanya di staging, lalu pilot merchant terbatas.
- Produksi hanya setelah sign-off Engineering, Finance, Operations, Security, dan owner.

## Acceptance criteria keseluruhan

- Satu earning order menghasilkan saldo net yang benar tepat satu kali.
- Callback/query pembayaran duplikat tidak menggandakan earning.
- Komisi tidak terpotong dua kali.
- Withdraw bersamaan tidak dapat memakai saldo yang sama dua kali.
- Transfer timeout tidak otomatis di-retry sebagai transfer kedua.
- Refund tidak mengubah saldo dengan UPDATE langsung tanpa jurnal.
- Merchant hanya melihat ledger, withdrawal, dan destination miliknya.
- Admin dapat merekonsiliasi order, payment reference, ledger, refund, withdrawal, dan bank/provider reference.
- Tidak ada janji same-day/T+2 atau e-wallet sebelum dikonfirmasi provider.

## Perubahan Tahap 1

Migration `160_20261124070000_repair_payout_earning_commission_basis.sql` mengganti fungsi earning credit yang dipakai trigger aktif. Kontrak yang dipilih adalah:

```text
CREDIT      +gross
COMMISSION  -commission
NET          gross - commission
```

Jurnal historis tidak diubah. Karena safety switch default nonaktif, data earning sebelum migration ini tidak boleh diasumsikan telah dikoreksi otomatis; sebelum aktivasi, lakukan pemeriksaan saldo dan rekonsiliasi.
