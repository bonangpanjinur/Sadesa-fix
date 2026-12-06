# Runbook QRIS MPM Dinamis GDC

**Repository:** `bonangpanjinur/Sadesa-fix`
**Flow canonical:** `gdc-qris-mpm`
**Endpoint provider:** `POST /v1.0/qr/qr-mpm-generate` dan `POST /v1.0/qr/qr-mpm-query`

Dokumen ini menggantikan catatan lama yang memakai `gdc-qris-payment`, `GDC_ACCESS_TOKEN`, `GDC_SIGNATURE_SECRET`, HMAC-SHA256, dan endpoint `/generate`/`/query`. Catatan tersebut tidak boleh dipakai untuk konfigurasi staging maupun production.

## Alur canonical

Checkout membuat order dengan `payment_method = 'TRANSFER'` untuk kompatibilitas schema historis dan `payment_channel = 'QRIS_MPM_GDC'`. Setelah RPC checkout berhasil, frontend memanggil Edge Function `gdc-qris-mpm` dengan action `create`. Function memverifikasi sesi buyer atau token guest, memuat order yang dimiliki caller, lalu memilih satu mapping aktif dari `qris_applications` berdasarkan `orders.merchant_id`.

Provider identity tidak pernah berasal dari browser. `merchantId` dan `additionalInfo.accountNumber` selalu dibaca dari baris mapping merchant yang sama. Mapping harus berstatus `ACTIVE` dan `gdc_mpm_enabled = true`. Jika mapping tidak ada, generate dihentikan tanpa request ke provider.

Payload Generate yang dikirim adalah payload minimum berikut:

```json
{
  "partnerReferenceNo": "<uuid internal>",
  "amount": { "value": "125000.00", "currency": "IDR" },
  "merchantId": "<gdc merchant id>",
  "additionalInfo": { "accountNumber": "<gdc account number>" }
}
```

Response sukses harus memiliki `responseCode = 2004700`, `referenceNo`, `partnerReferenceNo` yang sama, dan `qrContent`. QR disimpan pada `gdc_qris_mpm_payments.qr_content` dan dirender sebagai QR SVG pada `PaymentConfirmationPage`. `qrContent` adalah sumber utama yang durable; `qrUrl` atau `qrImage` dari provider tidak diperlukan untuk checkout saat ini.

Query memakai `originalReferenceNo`, `originalPartnerReferenceNo`, `originalExternalId`, `serviceCode = '47'`, dan memvalidasi kembali seluruh identity sebelum status diterapkan. Status sukses provider harus melewati RPC settlement canonical, pemeriksaan nominal, serta audit polling sebelum order menjadi `PAID`.

## Konfigurasi Edge Function

`gdc-qris-mpm` hanya membutuhkan credential provider berikut pada runtime Edge Function:

```text
GDC_API_BASE_URL=https://neo-sandbox-api.gdc.co.id/snap
GDC_CLIENT_KEY=<API key GDC>
GDC_CLIENT_SECRET=<API secret GDC>
GDC_PRIVATE_KEY_PEM=<private key partner untuk SNAP>
GDC_PARTNER_ID=<partner UUID>
```

Dokumentasi endpoint menampilkan `CHANNEL-ID` sebagai header tanpa label wajib, tetapi uji checkout pada GDC Sandbox Sadesa mengembalikan `4004702 Invalid Mandatory Field Channel-Id` ketika header ini dihilangkan. Karena itu, konfigurasi `GDC_CHANNEL_ID` perlu tersedia sebagai Supabase Edge Function secret dan dikirim oleh flow MPM. `GDC_DEVICE_ID` tetap opsional dan tidak dikirim oleh flow MPM. Jangan mengisi atau menghapus secret global payout/tourism/legacy sebelum inventarisasi function yang menggunakannya.

Supabase runtime variables yang dibutuhkan function tetap dikelola platform: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, dan `SUPABASE_SERVICE_ROLE_KEY`. Semua secret berada di Edge Function dan tidak boleh ditaruh di frontend, Postman collection, database merchant, log, atau URL browser.

## Kontrak signature SNAP

Access-token B2B memakai `X-Signature` RSA-SHA256 atas string `<clientKey>|<X-TIMESTAMP>`, dikirim ke `/v1.0/access-token/b2b` dengan `grantType = client_credentials`. Request transaksi memakai `X-Signature` HMAC-SHA512 dengan client secret atas:

```text
<METHOD>:<full path>:<B2B token>:<hex lowercase sha256(minified JSON body)>:<X-TIMESTAMP>
```

Adapter `supabase/functions/_shared/gdcSnap.ts` mengimplementasikan formula ini dan memaksa base URL HTTPS. Header wajib transaksi yang digunakan adalah `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature`. Untuk alur QR MPM ini, `CHANNEL-ID` dikirim bila secret tersedia, sedangkan `X-DEVICE-ID` tetap dikecualikan.

## Deployment dan pengujian staging

Migration additive harus diterapkan lebih dahulu jika ada perubahan schema. Deploy hanya function canonical:

```sh
supabase functions deploy gdc-qris-mpm --project-ref "$SUPABASE_PROJECT_REF"
```

Health/auth test tanpa bearer harus menghasilkan HTTP 401. Generate provider tidak boleh dijalankan terhadap order nyata selama audit. Uji end-to-end memerlukan satu fixture order staging aktif, mapping merchant GDC yang cocok, dan persetujuan eksplisit sebelum request provider dibuat. Setelah generate berhasil, pastikan QR yang tampil berasal dari `qr_content`, nominal sama dengan order, dan merchant mapping yang dipakai sama dengan merchant order.

Function legacy `gdc-qris-payment` dan schema `gdc_payment_profiles`/`gdc_qris_payment_attempts` masih dipertahankan sementara untuk kompatibilitas historis. Keduanya tidak dipanggil oleh checkout canonical. Penghapusan function/schema dilakukan sebagai retirement terpisah setelah inventarisasi route dan data historis selesai.

## Referensi

[1]: https://neo-docs.gdc.co.id/documentation "Dokumentasi resmi GDC"
