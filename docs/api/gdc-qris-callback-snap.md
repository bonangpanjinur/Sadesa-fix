# Callback QRIS SNAP GDC

Dokumen ini menjelaskan implementasi callback QRIS untuk service QRIS MPM GDC pada SaDesa. Scope dokumen ini hanya QRIS; callback withdraw/transfer belum menjadi scope implementasi ini.

## Endpoint callback

Gunakan URL Edge Function Supabase berikut pada menu **Pengaturan > Integrasi** di dashboard GDC:

```text
https://<SUPABASE_PROJECT_REF>.supabase.co/functions/v1/gdc-callback-access-token
https://<SUPABASE_PROJECT_REF>.supabase.co/functions/v1/gdc-webhook
```

Endpoint pertama dipakai GDC untuk memperoleh access token B2B callback. Endpoint kedua menerima notifikasi final transaksi QRIS.

Kedua function diset `verify_jwt = false` karena request berasal dari GDC, bukan dari sesi user Supabase. Autentikasi dilakukan di dalam function menggunakan kontrak SNAP.

## Kontrak access-token callback

GDC mengirim `POST /gdc-callback-access-token` dengan header:

- `X-TIMESTAMP`
- `Client-Key` atau `X-CLIENT-KEY`
- `X-SIGNATURE`

Body wajib:

```json
{"grantType":"client_credentials"}
```

SaDesa memvalidasi client key, timestamp dengan toleransi lima menit, dan signature RSA SHA256 menggunakan **PublicKey GDC**. Jika valid, SaDesa menerbitkan token callback berumur 900 detik dan mengembalikan:

```json
{
  "responseCode": "2007300",
  "responseMessage": "Success",
  "accessToken": "<token>",
  "tokenType": "Bearer",
  "expiresIn": "900"
}
```

## Kontrak callback QRIS

GDC mengirim `POST /gdc-webhook` dengan header SNAP berikut:

- `Authorization: Bearer <accessToken>`
- `X-TIMESTAMP`
- `X-PARTNER-ID`
- `X-EXTERNAL-ID`
- `X-Signature`
- `X-DEVICE-ID` dan `CHANNEL-ID` jika dikonfigurasi GDC

Payload yang diterima dibatasi pada status final QRIS `00` atau `06` dan memvalidasi:

- `originalPartnerReferenceNo` dan `originalReferenceNo` berbentuk UUID;
- `paidAmount` dan `feeAmount` memiliki `value` serta `currency`;
- `additionalInfo.paymentDate`, `paymentMethod`, dan `transactionType` valid;
- mata uang pembayaran adalah `IDR`;
- referensi provider, external ID, nominal, dan payment record cocok dengan transaksi SaDesa.

Contoh payload:

```json
{
  "originalPartnerReferenceNo": "bd37f8d5-35cd-4ce2-87ad-e660d547c742",
  "originalReferenceNo": "2dc7d3c1-b4cc-4eb0-9ace-679c201fe610",
  "latestTransactionStatus": "00",
  "transactionStatusDesc": "SUCCESS",
  "paidAmount": { "value": "25000.000000", "currency": "IDR" },
  "feeAmount": { "value": "2500.000000", "currency": "IDR" },
  "additionalInfo": {
    "paymentDate": "2026-08-03T05:05:55.514Z",
    "paymentMethod": "qrisac",
    "transactionType": "deposit",
    "remarks": "notes payment"
  }
}
```

Response sukses:

```json
{
  "responseCode": "2000000",
  "responseMessage": "Successful"
}
```

## Pemrosesan dan idempotensi

Callback dicatat lebih dahulu pada `gdc_qris_mpm_webhook_events` menggunakan SHA-256 digest dari body callback. Callback duplikat yang sudah selesai diproses mengembalikan response sukses tanpa settlement kedua.

Settlement tetap dilakukan melalui RPC canonical `settle_gdc_qris_mpm_payment`, kemudian event finansial QRIS diteruskan ke `post_qris_merchant_credit`. Handler tidak mengubah saldo secara langsung dan tidak membuat ledger credit kedua.

Callback dengan nominal, currency, reference, partner reference, atau external ID yang tidak cocok ditolak. Callback sukses setelah transaksi kedaluwarsa tidak otomatis mengkredit saldo; transaksi diberi marker `PAID_AFTER_EXPIRY_NEEDS_REVIEW` untuk pemeriksaan manual.

Polling/query pada `gdc-qris-reconcile` tetap dipertahankan sebagai fallback jika callback terlambat atau tidak diterima.

## Supabase Function Secrets

Simpan nilai berikut sebagai secret server-side, bukan pada `VITE_*`, tabel yang dapat dibaca UI, atau repository:

```text
GDC_CLIENT_KEY
GDC_CLIENT_SECRET
GDC_PRIVATE_KEY_PEM
GDC_PARTNER_ID
GDC_API_BASE_URL=https://neo-sandbox-api.gdc.co.id/snap
GDC_PUBLIC_KEY_PEM=<PublicKey GDC dari dashboard Integrasi>
GDC_CALLBACK_CLIENT_KEY=<Client-Key yang dipakai GDC untuk callback token>
GDC_CALLBACK_TOKEN_SECRET=<secret acak internal SaDesa>
```

`GDC_CALLBACK_TOKEN_SECRET` harus dibuat acak, hanya diketahui oleh function access-token dan webhook, serta tidak boleh sama dengan private key atau client secret provider.

## Checklist konfigurasi UAT

1. Deploy migration callback, termasuk `gdc_qris_mpm_webhook_events` dan `provider_external_id`.
2. Deploy function `gdc-callback-access-token` dan `gdc-webhook`.
3. Set seluruh secret server-side di environment Supabase target.
4. Daftarkan kedua URL endpoint pada konfigurasi integrasi GDC.
5. Salin PublicKey GDC terbaru dari dashboard dan set sebagai `GDC_PUBLIC_KEY_PEM`.
6. Pastikan `GDC_API_BASE_URL` masih menunjuk sandbox selama UAT.
7. Buat satu transaksi QRIS sandbox dengan nominal yang diketahui.
8. Simpan evidence: partner reference, provider reference, external ID, timestamp callback, HTTP status, response code, dan status order/payment di SaDesa. Jangan simpan private key, bearer token, atau signature mentah pada dokumen UAT.

## Test case yang harus dilengkapi pada Doc UAT

| ID | Skenario | Hasil yang diharapkan |
|---|---|---|
| TC.002 | Access-token callback dengan signature valid | HTTP 200, `responseCode=2007300`, token berumur 900 detik |
| TC.003 | Access-token dengan client key/signature salah | HTTP 401, token tidak diterbitkan |
| TC.006 | Callback QRIS sukses `00` | HTTP 200, `responseCode=2000000`, payment settled satu kali |
| TC.007 | Callback QRIS gagal `06` | HTTP 200, payment menjadi failed, tidak ada credit ledger |
| TC.008 | Callback duplikat dengan body sama | HTTP 200, tidak ada settlement/credit kedua |
| TC.009 | Callback nominal atau currency mismatch | HTTP 400, tidak ada settlement/credit |
| TC.010 | Callback reference atau external ID mismatch | HTTP 400, tidak ada settlement/credit |
| TC.011 | Callback timestamp kedaluwarsa atau signature salah | HTTP 400/401, callback tidak diproses |

Transfer/disburse belum termasuk acceptance callback pada dokumen ini dan harus diuji pada fase terpisah setelah service tersebut diaktifkan oleh partner.

## File implementasi

- `supabase/functions/gdc-callback-access-token/index.ts`
- `supabase/functions/gdc-webhook/index.ts`
- `supabase/functions/_shared/gdcCallbackAuth.ts`
- `supabase/functions/_shared/gdcWebhook.ts`
- `supabase/bootstrap/199_20261127203000_gdc_qris_mpm_webhook.sql`
- `supabase/config.toml`
