# Audit GDC QRIS MPM — 2026-12-06

## Sumber resmi

- Dokumentasi GDC: https://neo-docs.gdc.co.id/documentation#terminologies
- Dashboard sandbox: https://neo-sandbox-partner.gdc.co.id/pengaturan/integrasi

## Fakta kontrak QRIS MPM Generate dari dokumentasi resmi

Endpoint: `POST /v1.0/qr/qr-mpm-generate`.

Body yang ditandai required:

- `partnerReferenceNo`
- `amount.value`
- `amount.currency`
- `merchantId` (ditampilkan sebagai field request)
- `additionalInfo.accountNumber` (dokumentasi menjelaskan additionalInfo berisi accountNumber)

Response sukses: `responseCode=2004700`, dengan `referenceNo`, `partnerReferenceNo`, dan `qrContent`; `qrUrl`/`qrImage` dapat tersedia tetapi contoh dokumentasi mengosongkannya.

Header yang ditampilkan untuk Generate dan Query:

- `Authorization` required
- `X-TIMESTAMP` required
- `X-PARTNER-ID` required
- `X-EXTERNAL-ID` required
- `X-Signature` required
- `X-DEVICE-ID` dan `CHANNEL-ID` tercantum tetapi tidak ditandai required

Query endpoint: `POST /v1.0/qr/qr-mpm-query`, body wajib `originalReferenceNo`, `originalPartnerReferenceNo`, `originalExternalId`, dan `serviceCode` (contoh `47`). Success response `2005100` dan status pembayaran ada pada `latestTransactionStatus`.

Dokumentasi GDC juga menyatakan API token/secret harus dijaga, koneksi HTTPS minimal TLS 1.2, dan secret tidak boleh dipindahkan ke frontend/Postman.

## Audit repository awal

Branch `staging` bersih dan berada pada commit `46067226`.

Ada dua implementasi marketplace GDC QRIS yang hidup bersamaan:

1. `supabase/functions/gdc-qris-mpm/index.ts` + `src/lib/gdcQrisMpmApi.ts` + `PaymentConfirmationPage.tsx`.
2. Implementasi lama `supabase/functions/gdc-qris-payment/index.ts` + `src/lib/gdcQrisApi.ts` + `GdcQrisPaymentPage.tsx`.

Checkout saat ini memakai `payment_method='TRANSFER'` dan `payment_channel='QRIS_MPM_GDC'`, lalu memanggil `gdc-qris-mpm` pada halaman checkout. Halaman PaymentConfirmation juga membuat/query QR dinamis.

`gdc-qris-mpm` telah memiliki proteksi penting: validasi JWT/guest token di handler, pencocokan buyer/order, pencocokan merchant mapping, idempotensi row payment, validasi nominal dan identity query, canonical settlement RPC, audit settlement, dan tidak mengirim channel/device pada MPM staging.

`gdcSnap.ts` saat ini meminta empat credential utama:

- `GDC_CLIENT_KEY`
- `GDC_CLIENT_SECRET`
- `GDC_PRIVATE_KEY_PEM`
- `GDC_PARTNER_ID`

`GDC_CHANNEL_ID` dan `GDC_DEVICE_ID` bersifat opsional dan adapter hanya mengirim header jika diset; endpoint MPM memanggil adapter dengan `includeChannelDeviceHeaders:false`.

## Gap dan risiko yang harus diperbaiki

- Dokumentasi internal `dokumentasi-qris-dinamis-gdc.md` masih mendeskripsikan implementasi lama `/gdc-qris-payment`, HMAC-SHA256, `GDC_ACCESS_TOKEN`, dan secret lama yang tidak sesuai adapter SNAP aktif.
- Repository menyimpan dua flow marketplace sehingga maintenance dan konfigurasi secret membingungkan.
- `gdc-qris-mpm` mengirim `feeAmount` pada Generate, padahal field itu tidak diperlukan dalam contoh QR-MPM Generate resmi; sebaiknya dihapus dari payload minimum.
- Migration/bootstrap memiliki banyak lapisan historical repair. Refactor harus memakai migration baru yang additive/compatible, bukan menghapus migration historis.
- Secret yang tidak dipakai marketplace MPM (payout, tourism, legacy QRIS, sandbox preview) tidak boleh dibutuhkan oleh function marketplace.
- Penghapusan function lama harus menunggu verifikasi referensi runtime dan deployment; lebih aman memutus route frontend dari flow lama terlebih dahulu, kemudian retire secara terkontrol.

## Batas perubahan yang aman

- Tidak mengubah secret Supabase selama audit.
- Tidak membuat transaksi provider tanpa fixture order aktif dan persetujuan eksplisit.
- Secret tetap hanya pada Edge Function runtime.
- Merchant identity harus selalu berasal dari mapping merchant aktif di database, bukan input browser atau global MID.
