# GDC SNAP Transfer Bank — kontrak yang dipakai Sadesa.id

Sumber resmi: https://neo-docs.gdc.co.id/documentation#snap-transfer-bank

Kontrak Transfer Bank yang relevan:

- Endpoint: `POST /v1.0/emoney/transfer-bank`.
- Header: `Authorization`, `Authorization-Customer`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, `CHANNEL-ID`, dan `X-Signature`.
- Request wajib: `partnerReferenceNo`, `customerNumber`, `amount.value`, `amount.currency=IDR`, `beneficiaryAccountNumber`, dan `beneficiaryBankCode`.
- `additionalInfo` dapat membawa `deviceId` dan `remarks`.
- Callback wajib memuat `partnerReferenceNo`, amount, beneficiary account/name/bank, `sourceAccountNo`, transaction date, payment method/type, latest transaction status, dan transaction ID.
- Status callback: `00` berarti SUCCESS dan `06` berarti FAILED; status lain tidak boleh dianggap settlement final.
- Sadesa harus menggunakan jalur server-side B2B GDC dengan account/source Sadesa, bukan transfer manual. Semua tipe owner (MERCHANT, COURIER, SERVICE_PROVIDER, BUMDES) memakai adapter sesuai kontrak masing-masing dan tetap menggunakan ledger/request canonical masing-masing.
- Gate payout tetap fail-closed; submit tidak boleh dianggap dana berpindah sebelum callback/reconciliation memverifikasi reference, nominal, beneficiary, bank, dan source account.
