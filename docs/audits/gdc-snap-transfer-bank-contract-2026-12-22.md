# GDC SNAP Transfer Bank — kontrak yang dipakai Sadesa.id

Sumber resmi: https://neo-docs.gdc.co.id/documentation#snap-transfer-bank

Kontrak Transfer Bank yang relevan:

- Endpoint: `POST /v1.0/emoney/transfer-bank`.
- Header B2B: `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, `CHANNEL-ID` bila dikonfigurasi, dan `X-Signature`. `Authorization-Customer` tidak digunakan oleh jalur payout Sadesa B2B-only.
- Request wajib: `partnerReferenceNo`, `customerNumber`, `amount.value`, `amount.currency=IDR`, `beneficiaryAccountNumber`, dan `beneficiaryBankCode`.
- `additionalInfo` dapat membawa `deviceId` dan `remarks`.
- Callback wajib memuat `partnerReferenceNo`, amount, beneficiary account/name/bank, `sourceAccountNo`, transaction date, payment method/type, latest transaction status, dan transaction ID.
- Status callback: `00` berarti SUCCESS dan `06` berarti FAILED; status lain tidak boleh dianggap settlement final.
- Sadesa harus menggunakan jalur server-side B2B GDC dengan account/source Sadesa, bukan transfer manual. Semua tipe owner (MERCHANT, COURIER, SERVICE_PROVIDER, BUMDES) memakai adapter sesuai kontrak masing-masing dan tetap menggunakan ledger/request canonical masing-masing.
- Gate payout tetap fail-closed; submit tidak boleh dianggap dana berpindah sebelum callback/reconciliation memverifikasi reference, nominal, beneficiary, bank, dan source account.

## Verifikasi dokumentasi 22 Desember 2026

Sumber yang diverifikasi ulang: https://neo-docs.gdc.co.id/documentation#snap-transfer-bank

Untuk mode B2B Transfer Bank, dokumentasi juga mencantumkan `accountType` sebagai field request, selain `partnerReferenceNo`, `customerNumber`, beneficiary account/bank, amount IDR, dan additionalInfo. Header B2B yang relevan adalah Authorization, X-TIMESTAMP, X-PARTNER-ID, X-EXTERNAL-ID, CHANNEL-ID (bila dikonfigurasi), dan X-Signature. Authorization-Customer merupakan bagian dari contoh alur B2B2C dan tidak dipakai oleh jalur payout B2B-only Sadesa.

Callback Withdraw mendefinisikan `partnerReferenceNo`, `amount`, `beneficiaryAccountNo`, `beneficiaryAccountName`, `beneficiaryBankCode`, `sourceAccountNo`, `transactionDate`, serta `additionalInfo.paymentDate`, `paymentMethod`, `transactionType`, `latestTransactionStatus`, `transactionStatusDesc`, dan `transactionId`. Status callback `00` adalah SUCCESS dan `06` adalah FAILED. Callback memakai Authorization, X-TIMESTAMP, X-PARTNER-ID, X-EXTERNAL-ID, X-Signature, serta header opsional X-DEVICE-ID dan CHANNEL-ID.
