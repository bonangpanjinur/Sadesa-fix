# BUMDes payout GDC SNAP — readiness dan audit (22 Desember 2026)

## Definisi saldo authoritative

Saldo treasury BUMDes **bukan** saldo merchant, `payout_ledger` merchant/courier, order settlement, QRIS settlement, atau hasil rekonsiliasi read-only. Saldo yang dapat dicairkan hanya dihitung dari jumlah `amount_delta_rupiah` pada `public.bumdes_payout_ledger` untuk account BUMDes tersebut. Entry harus memiliki `entry_type`, `source_type`, `source_id`, dan `idempotency_key`; kredit hanya boleh dibuat oleh RPC server-side eksplisit. Migration ini tidak melakukan backfill historis.

Pembuatan request mengunci HOLD secara atomik setelah account treasury dikunci dan saldo ledger mencukupi. Rekonsiliasi sukses menulis RELEASE dan WITHDRAWAL secara idempoten. Outcome provider gagal tidak menghapus hold secara otomatis; outcome ambigu tetap `PROCESSING`/`NEEDS_REVIEW` dan tidak boleh disubmit ulang.

## Scope dan privasi

`bumdes_payout_accounts`, ledger, request, dan attempt GDC adalah tabel private dengan mutation service-role only. Raw account number tidak dikembalikan melalui tabel publik atau webhook evidence; request menyimpan destination snapshot/hash untuk verifikasi transfer. Tidak ada perubahan pada `payout_withdrawals`, `payout_ledger`, atau flow payout merchant/courier.

## NO-GO runtime caveats

Status runtime tetap **NO-GO** sampai operator menyelesaikan seluruh kontrol berikut: `payout_operations_settings.gdc_payout_enabled` harus tetap `false` secara default dan baru dibuka melalui change approval; `GDC_PAYOUT_CUSTOMER_NUMBER`, `GDC_PAYOUT_ACCOUNT_TYPE`, credential SNAP, callback secret, dan bank catalog harus diverifikasi di environment target; deployment function harus cocok dengan source migration; beneficiary inquiry dan callback identity (beneficiary, bank, amount, source account) harus diuji di GDC Sandbox; dan maker-checker operator harus terverifikasi pada staging.

Tidak ada retry otomatis. Timeout, response tidak dikenal, mismatch, atau kegagalan menyimpan evidence harus masuk `NEEDS_REVIEW`. Jangan menganggap request `SUBMITTED` sebagai uang berpindah sampai callback atau rekonsiliasi authoritative provider mengonfirmasi reference dan nominal yang tepat. Migration dan kode ini tidak dengan sendirinya mengaktifkan transfer live.
