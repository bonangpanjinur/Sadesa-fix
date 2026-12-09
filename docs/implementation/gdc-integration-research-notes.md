# Catatan riset integrasi GDC QR MPM

Sumber resmi:
- https://neo-docs.gdc.co.id/documentation#terminologies
- https://neo-docs.gdc.co.id/documentation#b2b-services-snap
- Dashboard sandbox: https://neo-sandbox-partner.gdc.co.id/pengaturan/integrasi

Kontrak yang diverifikasi dari dokumentasi GDC:
- Base sandbox API memakai host `neo-sandbox-api.gdc.co.id` dengan path SNAP `/snap`.
- Access token B2B: `POST /v1.0/access-token/b2b`, signature asimetris RSA SHA-256 atas `<clientKey>|<timestamp>`, timestamp ISO 8601, header `X-Timestamp`, `Client-Key`, `X-Signature`.
- QR MPM generate: `POST /v1.0/qr/qr-mpm-generate`.
- Header generate/query: `Authorization: Bearer <accessToken>`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, optional `X-DEVICE-ID`/`CHANNEL-ID`, dan `X-Signature`.
- Signature SNAP API: `payloadEncoded = hex(sha256(minify(payload)))`; `stringToSign = METHOD:fullPath:tokenB2B:payloadEncoded:timestamp`; signature HMAC-SHA512 dengan client secret, Base64.
- Request minimum: `partnerReferenceNo`, `amount.value`, `amount.currency`; implementasi Sadesa juga memakai `merchantId` dan `additionalInfo.accountNumber`.
- Success generate: response code `2004700`, field `referenceNo`, `partnerReferenceNo`, `qrContent` (juga dapat tersedia qrUrl/qrImage).
- Query: `POST /v1.0/qr/qr-mpm-query`, service code `47`, status sukses provider `latestTransactionStatus = 00`, gagal `06`.

Status Sadesa staging yang terverifikasi:
- GitHub repo: `bonangpanjinur/Sadesa-fix`, branch `staging`, HEAD `87ecf3f43f0f5c65efd312e1a3c0586d176a6b06`.
- Supabase project: `Sadesa-Staging`, ref `oinpwkiztwthtefsrvdo`, ACTIVE_HEALTHY.
- Migration staging memuat QR MPM sampai `20261204171333` dan function `gdc-qris-mpm` sudah ACTIVE.
- Vercel project `sadesa-fix`, linked ke repo yang sama.
- Credential dashboard GDC yang relevan: `sadesa test 2`, status Active. Secret tidak ditulis di file ini.

Temuan penting sebelum deployment:
- Source branch staging saat ini lebih tua daripada source Edge Function yang sedang terdeploy (runtime version 51). Runtime memiliki `admin_preview` dan parameter `includeChannelDeviceHeaders`; branch lokal tidak memilikinya.
- Jangan replace runtime dengan branch lama tanpa merge/patch fitur runtime tersebut.
- Secret GDC harus tetap di Supabase Edge Function environment, tidak di repo/frontend/log.
