# Catatan audit withdrawal staging — 2026-12-18

## Sumber eksternal

- GDC API docs: https://neo-docs.gdc.co.id/documentation#snap-callback-withdraw
  - Callback Withdraw POST ke CALLBACK_URL partner.
  - Header wajib: Authorization Bearer accessToken, X-TIMESTAMP, X-PARTNER-ID, X-EXTERNAL-ID, X-Signature; X-DEVICE-ID dan CHANNEL-ID tercantum.
  - Body wajib: partnerReferenceNo, amount, beneficiaryAccountNo, beneficiaryAccountName, beneficiaryBankCode, sourceAccountNo, transactionDate, additionalInfo.paymentDate, additionalInfo.paymentMethod, additionalInfo.remarks, additionalInfo.transactionType, additionalInfo.latestTransactionStatus (00 SUCCESS / 06 FAILED), additionalInfo.transactionStatusDesc, additionalInfo.transactionId.
  - Response sukses contoh: responseCode 2000000, responseMessage Successful.
- GDC API docs: https://neo-docs.gdc.co.id/documentation#terminologies
  - partnerReferenceNo = ID transaksi milik partner.
  - referenceNo / trxId = ID transaksi milik GDC.
  - Transfer Bank adalah dua tahap: API menghasilkan URL, user mengakses URL untuk memasukkan PIN emoney.
  - Transfer Bank response sukses menggunakan 2004300 dan mengembalikan partnerReferenceNo serta additionalInfo.url.
  - Withdrawal transaction history memakai status SUCCESS/PENDING dan type WITHDRAWAL; detail memakai partnerReferenceNo dan referenceNo.
  - Balance inquiry membedakan availableBalance (settled), floatAmount, dan holdAmount.

## Temuan repository branch staging

1. `staging_payout_simulation_requests` memang sengaja tidak masuk `payout_withdrawals`, `payout_ledger`, atau workflow GDC. RPC `review_staging_payout_simulation_request` hanya UPDATE status/admin_note/reviewed_by/reviewed_at. Tidak ada tabel event/history untuk simulasi. Karena itu approval simulasi tidak akan muncul di `payout_withdrawal_events` dan tidak punya timeline.
2. Admin live UI memuat `payout_withdrawal_events` hanya saat tombol detail withdrawal live dibuka. Merchant `WithdrawalManager` menampilkan status card dan `admin_note`, tetapi tidak query/render `payout_withdrawal_events` atau provider events. Jadi merchant tidak bisa melihat timeline approval, processing, callback, failed/retry, atau paid.
3. Live `process_payout_withdrawal` (migration 228 final definition) meng-insert event transition. Secara database history seharusnya tercipta untuk live payout, tetapi UI merchant belum menampilkannya. Perlu verifikasi RLS/policy `payout_withdrawal_events` di deployment staging bila admin detail juga kosong.
4. Admin UI melakukan APPROVE melalui `process_payout_withdrawal`, lalu PROCESS melalui RPC yang sama; setelah PROCESS, browser memanggil `gdc-payout submit`. Ini memisahkan status internal dan provider attempt, tetapi UX tidak menampilkan audit event/provider event pada merchant.
5. GDC callback edge function memverifikasi partner ID, timestamp freshness, bearer JWT, RSA signature, payload identity, amount, bank, beneficiary name, and source account; records provider event/evidence and calls reconcile RPC. Need verify deployed callback configuration/actual GDC contract, especially signature/auth assumptions and callback URL.
6. GDC Transfer Bank is explicitly two-step and returns an authorization URL; the code has an authorization-state path but `startAuthorization` calls transfer-bank and records authorization state. Main admin UI currently exposes `submitToGdc` / `gdc-payout submit` and displays provider reference, but does not visibly expose the authorization URL flow in the reviewed page. This should be reconciled with GDC's required customer PIN step before enabling production payouts.
7. Current staging merchant simulation intentionally bypasses GDC inquiry and live transfer. Testing staging simulation cannot prove real GDC bank-transfer callback/reconciliation works.
