# GDC QRIS Payment Staging Smoke Test

Gunakan project Supabase staging `oinpwkiztwthtefsrvdo` dan URL:

```text
https://oinpwkiztwthtefsrvdo.supabase.co/functions/v1/gdc-qris-payment
```

Pengujian harus memakai **JWT user yang sedang login**, bukan `SUPABASE_SERVICE_ROLE_KEY`, `GDC_CLIENT_SECRET`, atau `GDC_PRIVATE_KEY_PEM`.

## Generate QR

```bash
export SUPABASE_URL='https://oinpwkiztwthtefsrvdo.supabase.co'
read -r -s -p 'User JWT: ' SUPABASE_USER_ACCESS_TOKEN; printf '\n'
read -r -p 'Order UUID: ' GDC_ORDER_ID

curl --fail-with-body -sS \
  "$SUPABASE_URL/functions/v1/gdc-qris-payment/generate" \
  -H "Authorization: Bearer $SUPABASE_USER_ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: gdc-qris-staging-test:$GDC_ORDER_ID" \
  --data "{\"order_id\":\"$GDC_ORDER_ID\"}"
```

Response yang diharapkan memuat `success`, `attempt.id`, `attempt.status`, dan salah satu dari `qr_content`, `qr_url`, atau `qr_image`.

## Query status

```bash
read -r -p 'Attempt UUID: ' GDC_ATTEMPT_ID
curl --fail-with-body -sS \
  "$SUPABASE_URL/functions/v1/gdc-qris-payment/query" \
  -H "Authorization: Bearer $SUPABASE_USER_ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  --data "{\"attempt_id\":\"$GDC_ATTEMPT_ID\"}"
```

Status terminal yang valid adalah `SUCCEEDED`, `FAILED`, atau `EXPIRED`. Jangan menandai order lunas hanya berdasarkan HTTP 200; server memeriksa `originalReferenceNo`, `originalPartnerReferenceNo`, amount, currency `IDR`, dan bukti provider sebelum RPC settlement mengubah order menjadi `PAID`.

## Script Node

Dari root repository, jalankan:

```bash
export SUPABASE_URL='https://oinpwkiztwthtefsrvdo.supabase.co'
export SUPABASE_USER_ACCESS_TOKEN='user-jwt-di-terminal'
export GDC_ORDER_ID='order-uuid-staging'
node scripts/test-gdc-qris-payment.mjs
```

Untuk query satu attempt yang sudah ada tanpa generate ulang:

```bash
export GDC_ATTEMPT_ID='attempt-uuid-staging'
export GDC_POLL_SECONDS=0
node scripts/test-gdc-qris-payment.mjs
```

## Frontend fetch

Helper frontend yang sudah ada di `src/lib/gdcQrisApi.ts` melakukan hal yang sama melalui session Supabase aktif:

```ts
const generated = await createGdcQrisPayment(orderId, `gdc-qris:${orderId}`);
const result = await queryGdcQrisPayment(generated.attempt.id);
```

`callback` bukan endpoint untuk frontend. Endpoint tersebut dipanggil oleh GDC sesuai callback URL dan dilindungi `GDC_CALLBACK_TOKEN`; jangan menaruh token itu di browser.

## Acceptance checklist staging

- Generate memakai order staging milik user yang sedang login.
- QR response memiliki `referenceNo` provider dan QR content/url/image.
- Query mengembalikan reference yang sama dengan attempt.
- Nominal dan currency cocok persis.
- Query status pending tidak mengubah order menjadi `PAID`.
- UAT sukses hanya dilakukan dengan akun/merchant sandbox GDC.
