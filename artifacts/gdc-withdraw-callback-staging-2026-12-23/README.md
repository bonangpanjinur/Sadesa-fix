# Paket deployment GDC Withdrawal Callback — staging

Tanggal: 2026-12-23
Repository: `bonangpanjinur/Sadesa-fix`
Branch: `staging`
Commit aplikasi saat paket dibuat: `4a4d053a`

## URL yang dimasukkan ke dashboard GDC

Untuk project Supabase staging `oinpwkiztwthtefsrvdo`:

- **URL Token B2B**
  `https://oinpwkiztwthtefsrvdo.supabase.co/functions/v1/gdc-callback-access-token`
- **Withdrawal (Transfer)**
  `https://oinpwkiztwthtefsrvdo.supabase.co/functions/v1/gdc-withdraw-webhook`
- **QRIS Payment Notification** tetap menggunakan endpoint QRIS, bukan endpoint withdrawal:
  `https://oinpwkiztwthtefsrvdo.supabase.co/functions/v1/gdc-webhook`

`gdc-payout` bukan URL callback provider. Function tersebut hanya dipanggil oleh UI/admin untuk inquiry, submit, dan reconcile.

## File function yang harus ter-deploy

- `supabase/functions/gdc-withdraw-webhook/index.ts`
- `supabase/functions/gdc-callback-access-token/index.ts`
- `supabase/functions/_shared/gdcCallbackAuth.ts`
- `supabase/functions/_shared/gdcWebhook.ts`
- `supabase/config.toml` dengan `verify_jwt = false` untuk ketiga endpoint callback/token.

## Environment variable wajib

Set di Supabase project staging; nilai rahasia tidak disimpan dalam paket ini:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GDC_PARTNER_ID`
- `GDC_CALLBACK_CLIENT_KEY`
- `GDC_CLIENT_SECRET`
- `GDC_CALLBACK_TOKEN_SECRET`
- `GDC_PUBLIC_KEY_PEM`
- `GDC_PAYOUT_CUSTOMER_NUMBER`
- `GDC_WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS` (opsional, default `300`)

Token callback hanya berlaku singkat. Endpoint callback memvalidasi `Authorization: Bearer`, `X-Signature`, `X-TIMESTAMP`, `X-PARTNER-ID`, dan `X-EXTERNAL-ID` sebelum membaca atau menulis data.

## Migration database yang harus sudah diterapkan

Minimal migration berikut harus sudah ada di database staging, sesuai urutan migration repository:

- `162_20261124080000_gdc_payout_transfer_adapter.sql`
- `205_20261128103000_gdc_payout_fee_reconciliation_fix.sql`
- `226_20261208103000_gdc_payout_phase6_8_evidence.sql`
- `275_20261218190000_to_20261218233000.sql`
- `286_20261222100000_staging_payout_callback_simulation.sql`
- `289_20261222180000_service_provider_gdc_payout_adapter.sql`
- `290_20261222200000_bumdes_payout_gdc_adapter.sql`

Migration tersebut menyediakan attempt payout, `payout_provider_events`, evidence callback, dan RPC rekonsiliasi. Callback akan mengembalikan error `503` bila RPC atau tabel pencatatan belum ada.

## Deploy dari repository

```bash
supabase link --project-ref oinpwkiztwthtefsrvdo
supabase functions deploy gdc-callback-access-token --no-verify-jwt
supabase functions deploy gdc-withdraw-webhook --no-verify-jwt
supabase functions deploy gdc-webhook --no-verify-jwt
supabase db push
```

Jalankan perintah dari root repository dan pastikan project yang ter-link benar-benar `oinpwkiztwthtefsrvdo`, bukan project production.

## Verifikasi setelah deploy

1. Buka URL function dengan method `GET`; `405 Method not allowed` berarti function reachable, bukan berarti callback valid.
2. Gunakan fitur test callback dari dashboard GDC atau minta GDC mengirim callback test yang ditandatangani.
3. Pastikan response sukses berisi `responseCode: "2000000"`.
4. Cari `partnerReferenceNo` dari attempt payout yang dikirim, lalu cek:
   - `gdc_payout_transfer_attempts`
   - `payout_provider_events`
   - `payout_withdrawal_events`
5. Jika tidak ada riwayat, cek log function. Error penting yang membedakan masalah:
   - `Signature atau access-token callback tidak valid.` → URL token/secret/signature belum cocok.
   - `Reference payout tidak ditemukan.` → callback datang sebelum attempt tercatat atau memakai partnerReferenceNo yang berbeda.
   - `Event callback belum dapat dicatat.` → migration/RPC database belum ter-deploy.
   - `Identitas callback withdraw tidak cocok.` → nominal, rekening, bank, nama, atau source account berbeda.

Callback tidak dapat mencatat history hanya karena URL dimasukkan; function, secret callback, dan migration database harus aktif bersamaan.
