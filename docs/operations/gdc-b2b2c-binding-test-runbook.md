# Runbook pengujian Account Binding B2B2C GDC

Dokumen ini menjelaskan cara menguji flow Account Binding B2B2C GDC pada lingkungan lokal dan GDC Sandbox. Pengujian lokal memakai mock provider. Pengujian sandbox hanya dilakukan setelah contract test lulus.

PIN operator tidak pernah menjadi input Sadesa. Jika proses mencapai tahap PIN, Admin atau Finance memasukkan PIN langsung pada halaman resmi GDC yang dibuka dari `nextAction`.

## Tujuan pengujian

Pengujian harus membuktikan bahwa:

- `get-auth-code` dipanggil sebelum `registration-account-binding`.
- `registration-account-binding` mengirim `msisdn`, `merchantId`, `additionalData.userId`, email opsional, dan `additionalInfo.deviceId`.
- `nextAction` dikembalikan dari provider tanpa perubahan pada URL.
- Auth code disimpan sementara dalam bentuk ciphertext.
- Callback hanya dapat mencocokkan state dan auth code yang dibuat untuk binding tersebut.
- Access token dan refresh token tidak pernah dikirim ke browser.
- Action internal memerlukan sesi Admin.
- PIN tidak diterima, disimpan, dikirim, atau dicatat oleh Sadesa.
- Gate payout live tetap tertutup.

## Komponen dan endpoint

| Komponen | Lokasi atau endpoint |
| --- | --- |
| Edge Function | `supabase/functions/gdc-b2b2c-binding/index.ts` |
| Shared GDC client | `supabase/functions/_shared/gdcSnap.ts` |
| Callback publik | `/functions/v1/gdc-b2b2c-binding/callback` |
| Action internal | `/functions/v1/gdc-b2b2c-binding` |
| Vault | `public.gdc_b2b2c_bindings` |
| Migration vault | `supabase/bootstrap/231_20261212052000_gdc_b2b2c_binding_vault.sql` |
| Migration auth code | `supabase/bootstrap/232_20261212052500_gdc_b2b2c_auth_code_ciphertext.sql` |

Action `start_binding`, `status`, dan `refresh_token` hanya boleh dipanggil oleh Admin. Callback GDC tidak memakai JWT Supabase karena provider mengakses callback tersebut dari luar Sadesa.

## Persiapan lokal

Jalankan perintah berikut dari root repository:

```bash
cd /home/ubuntu/Sadesa-fix
git diff --check
pnpm exec vitest run src/test/gdcPayoutAuthorization.contract.test.ts
pnpm build
```

Jika Deno tersedia, jalankan pemeriksaan tipe Edge Function:

```bash
deno check \
  supabase/functions/gdc-b2b2c-binding/index.ts \
  supabase/functions/_shared/gdcSnap.ts
```

Jalankan Supabase lokal dan reset database hanya pada database lokal:

```bash
supabase start
supabase db reset
supabase functions serve gdc-b2b2c-binding --no-verify-jwt
```

Gunakan secret sandbox atau nilai dummy. Jangan menyalin secret produksi ke `.env`, seed, fixture, atau log lokal.

Contoh konfigurasi non-rahasia:

```env
GDC_API_BASE_URL=https://neo-sandbox-api.gdc.co.id/snap
GDC_B2B2C_MOBILE_NUMBER=6285286453230
GDC_B2B2C_DEVICE_ID=9df6463d-955c-440b-a446-59c53c56cb2d
GDC_B2B2C_MERCHANT_ID=<sandbox-merchant-id>
GDC_B2B2C_USER_ID=Sadesa Finance
```

Secret berikut harus diberikan melalui mekanisme secret lokal atau environment yang tidak di-commit:

```text
SUPABASE_URL
SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
GDC_CLIENT_KEY
GDC_CLIENT_SECRET
GDC_PRIVATE_KEY_PEM
GDC_PARTNER_ID
GDC_CHANNEL_ID
GDC_PAYOUT_AUTH_ENCRYPTION_KEY
GDC_B2B2C_MERCHANT_ID
```

`GDC_PAYOUT_AUTH_ENCRYPTION_KEY` harus berupa Base64 yang decode tepat 32 byte. Jangan membuat nilai `merchantId` dari nomor telepon atau mengisinya dengan nilai contoh.

## Contract test dengan mock provider

Mock provider harus mengembalikan respons berikut secara berurutan:

| Urutan | Request | Respons minimum |
| --- | --- | --- |
| 1 | `GET /v1.0/get-auth-code` | `responseCode: "2001300"`, `authCode`, `state` |
| 2 | `POST /v1.0/registration-account-binding` | `responseCode: "2000700"`, `nextAction` resmi sandbox |
| 3 | callback dengan `state` | callback diterima dan auth code ditukar |
| 4 | `POST /v1.0/access-token/b2b2c` | `responseCode: "2007400"`, access token, refresh token |

Test mock harus memverifikasi body request kedua. Field yang wajib diperiksa adalah `msisdn`, `merchantId`, `additionalData.userId`, dan `additionalInfo.deviceId`. Email hanya diperiksa jika konfigurasi email digunakan.

Kasus yang harus lulus sebagai penolakan:

- `merchantId` kosong sebelum request binding dikirim.
- `state` callback tidak cocok dengan hash state di database.
- Auth code callback berbeda dari auth code yang disimpan untuk state tersebut.
- State sudah melewati masa berlaku.
- Nomor bukan format Indonesia `628...`.
- Device ID bukan UUIDv4.
- Callback tidak mempunyai state.
- Action `status`, `start_binding`, atau `refresh_token` tanpa JWT Admin.
- Response provider tidak mempunyai `nextAction` yang valid.
- Response provider mencoba mengembalikan PIN, password, atau credential customer.

Test juga harus memastikan bahwa field berikut tidak pernah muncul pada response browser:

```text
accessToken
refreshToken
customerToken
pin
password
privateKey
clientSecret
```

## Smoke test endpoint lokal

Callback tanpa state harus berhenti dengan HTTP 400:

```bash
curl -i \
  http://127.0.0.1:54321/functions/v1/gdc-b2b2c-binding/callback
```

Action status tanpa JWT harus berhenti dengan HTTP 401:

```bash
curl -i \
  -X POST \
  -H 'content-type: application/json' \
  --data '{"action":"status"}' \
  http://127.0.0.1:54321/functions/v1/gdc-b2b2c-binding
```

Jangan menggunakan `curl` untuk mengirim PIN. Jangan memasukkan PIN ke JSON, query parameter, header, atau environment variable.

## Smoke test ke GDC Sandbox

Gunakan access token sesi Admin yang diperoleh dari aplikasi lokal. Jalankan satu binding pada satu waktu:

```bash
curl -i \
  -X POST \
  -H "Authorization: Bearer <admin-access-token>" \
  -H "Content-Type: application/json" \
  --data '{
    "action": "start_binding",
    "mobile_number": "6285286453230",
    "device_id": "9df6463d-955c-440b-a446-59c53c56cb2d"
  }' \
  http://127.0.0.1:54321/functions/v1/gdc-b2b2c-binding
```

Respons yang diharapkan hanya berisi status dan metadata yang aman:

```json
{
  "status": "CUSTOMER_ACTION_REQUIRED",
  "next_action": "https://neo-sandbox-partner.gdc.co.id/webview/...",
  "expires_at": "...",
  "mobile_number_masked": "6285••••230"
}
```

Buka `next_action` langsung pada halaman resmi GDC. Jangan mengubah path atau query string. Admin menyelesaikan OTP dan PIN pada halaman GDC. Merchant tidak boleh menerima URL tersebut.

Jika GDC menolak nomor karena belum terdaftar, hentikan pengujian dan gunakan nomor operator yang sudah didaftarkan pada GDC Sandbox. Nomor yang aktif di jaringan seluler belum tentu menjadi akun GDC yang dapat di-bind.

## Verifikasi callback dan database

Setelah webview resmi GDC selesai, provider akan mengakses callback. Periksa response halaman callback. Response sukses hanya boleh menyatakan bahwa binding berhasil dan tidak boleh memuat token.

Periksa metadata vault menggunakan query dengan kolom terbatas:

```sql
select
  status,
  mobile_number,
  device_id,
  auth_code_ciphertext,
  access_token_ciphertext,
  refresh_token_ciphertext,
  access_token_expires_at,
  refresh_token_expires_at
from public.gdc_b2b2c_bindings
order by created_at desc
limit 1;
```

Hasil sukses harus menunjukkan:

- `status = 'BOUND'`.
- `auth_code_ciphertext` sudah `NULL` setelah token exchange berhasil.
- Access token dan refresh token tersimpan sebagai ciphertext.
- Tidak ada nilai PIN atau credential sumber pada tabel.

Nilai ciphertext dan token tidak boleh disalin ke tiket, chat, screenshot, atau log.

## Checklist sebelum deployment

- Contract test provider lulus.
- Build frontend lulus.
- Deno type-check lulus jika Deno tersedia.
- Migration vault sudah diterapkan pada database target.
- Function dibundel dengan helper `_shared` di dalam root paket deployment.
- Callback diuji tanpa JWT dan menolak state kosong.
- Action status diuji tanpa JWT dan mengembalikan HTTP 401.
- Nomor operator dan `merchantId` berasal dari konfigurasi GDC Sandbox yang benar.
- Secret tidak dimasukkan ke repository.
- PIN tidak pernah masuk ke test payload.
- `GDC_PAYOUT_SUBMIT_ENABLED` tetap `false` atau tidak disetel.
- `GDC_PAYOUT_LIVE_APPROVED` tetap `false` atau tidak disetel.
- `payout_operations_settings.gdc_payout_enabled` tetap `false`.

Pengujian ini membuktikan flow authorization dan account binding. Pengujian ini tidak mengaktifkan payout live dan tidak membuktikan settlement transfer bank.
