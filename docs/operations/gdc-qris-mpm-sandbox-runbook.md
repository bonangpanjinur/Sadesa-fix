# Runbook GDC QRIS MPM — Sandbox

Panduan ini untuk memasang dan menguji QRIS dinamis GDC pada **Supabase sandbox/staging**. Jangan gunakan QR uji untuk pembayaran. Jangan menerapkan secret sandbox ke production.

## 1. Prasyarat dan batas aman

- Pastikan project ref berasal dari Supabase Dashboard → Project Settings → General dan environment-nya memang staging/sandbox.
- Pastikan URL Supabase yang dipakai frontend cocok dengan project ref tersebut. `supabase/config.toml` mencantumkan project ref repo, tetapi jangan anggap itu bukti bahwa production/staging yang aktif sama.
- Siapkan kredensial sandbox dari portal atau petugas GDC. Jangan memasukkan kredensial produksi.
- Pastikan perubahan database GDC sudah diterapkan ke project yang sama. Migration source GDC ada di bootstrap `134`, `140`, `141`, `142`, dan `143`, sesuai urutan bootstrap. Workflow `scripts/deploy-supabase-staging.sh` menerapkan semua bootstrap, bukan hanya migration GDC; tinjau target dan prosedur database sebelum menjalankannya.
- Jangan menaruh GDC private key, client secret, service-role key, atau token pada frontend, variabel `VITE_*`, Vercel/Railway, Git, tiket, atau log.

### Batas environment: Vercel vs Supabase

| Lokasi | Yang boleh disimpan | Yang dilarang |
|---|---|---|
| Vercel/frontend | `VITE_SUPABASE_URL`, publishable/anon key, dan konfigurasi UI non-rahasia | Semua `GDC_*`, `ALLOWED_ORIGINS`, `GDC_ADMIN_PREVIEW_ENABLED`, service-role key, private key, client secret, access token, dan signature |
| Supabase Edge Functions | Semua `GDC_*`, `ALLOWED_ORIGINS`, `GDC_ADMIN_PREVIEW_ENABLED`, `CRON_SECRET`, serta secret runtime Supabase melalui Secret Manager/Vault | Menyalin secret ke source code, browser, Vercel, Git, atau log |

`ALLOWED_ORIGINS` berisi daftar origin yang dipisahkan koma dan sudah disetujui. `GDC_ADMIN_PREVIEW_ENABLED=true` hanya untuk preview sandbox; production harus `false`.

`gdc-qris-reconcile` adalah worker service-role-backed yang menerima hanya header `x-cron-secret` dengan nilai `CRON_SECRET` khusus. Worker mengambil maksimal 20 payment `PENDING` per run, query GDC satu per satu, memvalidasi reference/nominal, lalu memanggil `settle_gdc_qris_mpm_payment`. Payment baru boleh di-expire setelah masa tenggang 15 menit dan setelah kesempatan query worker. Migration `147` menjadwalkannya melalui `pg_cron` + `pg_net`; URL Supabase dan `GDC_RECONCILE_CRON_SECRET` harus tersedia di Supabase Vault.

### 1a. Jadwal rekonsiliasi (pg_cron + pg_net + Vault)

Migration `147` menyediakan jadwal worker yang kompatibel, sedangkan migration `148` bersifat **fail-fast**: migration akan gagal jika `pg_cron`, `pg_net`, Vault, atau secret wajib belum tersedia. Buat secret lebih dulu, terapkan migration `148`, lalu jadwal **harus tetap diverifikasi** setelah migration.

Dua secret Vault harus dibuat manual (SQL Editor project staging; ganti placeholder, jangan simpan nilai asli di Git):

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'SUPABASE_URL');
select vault.create_secret('<nilai-acak-panjang>', 'GDC_RECONCILE_CRON_SECRET');
```

Nilai `GDC_RECONCILE_CRON_SECRET` di Vault **harus sama persis** dengan Edge Function secret `CRON_SECRET` (nama berbeda, nilai sama). Jika berbeda, worker membalas 401 setiap run.

Urutan yang disarankan: buat kedua secret Vault, set Edge Function secret `CRON_SECRET` dengan nilai yang sama, deploy `gdc-qris-reconcile`, apply bootstrap sampai migration `148`, lalu jalankan query verifikasi di bawah. Jangan menganggap migration sukses sebagai bukti job sudah berjalan.

Verifikasi (tidak mencetak secret):

```sql
select jobname, schedule, active from cron.job where jobname = 'gdc-qris-mpm-reconcile-worker';
select status, return_message, start_time from cron.job_run_details
  where jobid = (select jobid from cron.job where jobname = 'gdc-qris-mpm-reconcile-worker')
  order by start_time desc limit 5;
select id, status_code, error_msg, created from net._http_response order by created desc limit 5;
```

Respons yang diharapkan: `status_code = 200`. `401` berarti secret tidak sama; `NULL`/error URL berarti secret Vault `SUPABASE_URL` belum dibuat.

### 1b. Pembayaran yang terlambat

Worker memeriksa payment `PENDING` (paling lama dulu, maksimal 20 per run) dan payment `EXPIRED` karena deadline selama 24 jam terakhir (maksimal 10 per run).

- Jika GDC melaporkan status `00` dan order masih memenuhi syarat, pembayaran dilunasi lewat `settle_gdc_qris_mpm_payment` seperti biasa.
- Jika GDC melaporkan `00` tetapi order sudah dibatalkan/kedaluwarsa/di-refund, settlement ditolak dan payment ditandai `error_code = 'PAID_AFTER_EXPIRY_NEEDS_REVIEW'`. Dana sudah diterima merchant: admin harus memutuskan refund manual atau menghidupkan kembali order. Cari dengan:

```sql
select order_id, merchant_id, amount, reference_no, updated_at
from public.gdc_qris_mpm_payments
where error_code = 'PAID_AFTER_EXPIRY_NEEDS_REVIEW' order by updated_at desc;
```

Tambahkan skenario ini ke uji staging: bayar QR setelah deadline + masa tenggang, lalu pastikan payment ditandai (atau dilunasi jika order masih hidup).

## 2. Konfigurasi gateway dan deploy function

`supabase/config.toml` menetapkan `functions.gdc-qris-mpm` dengan `verify_jwt = false` agar handler dapat menerima user login maupun guest checkout. Handler memvalidasi sendiri access token user melalui `auth.getUser()` dan memvalidasi token akses guest; preview admin juga memeriksa RPC `is_admin()`. Jangan mengubah pengamanan ini tanpa meninjau ulang kontrak autentikasi kedua alur.

Di mesin tepercaya yang sudah login Supabase CLI, set ref yang telah diverifikasi:

```sh
supabase login
export SUPABASE_PROJECT_REF="<project-ref-staging-yang-sudah-diverifikasi>"
supabase functions deploy gdc-qris-mpm --project-ref "$SUPABASE_PROJECT_REF"
```

Pastikan deployment selesai tanpa error dan function tersebut tercatat pada project staging yang sama dengan frontend. Deploy website saja tidak mendeploy Edge Function.

## 3. Pasang credential GDC sandbox sebagai Edge Function Secrets

Gunakan Supabase Edge Function Secrets pada project staging. Dari CLI, cara repo yang konsisten dengan runbook secrets lain adalah memakai env-file di luar repo:

```sh
mkdir -p "$HOME/.config/sadesa"
chmod 700 "$HOME/.config/sadesa"
umask 077
$EDITOR "$HOME/.config/sadesa/gdc-sandbox.env"
```

Isi **nilai yang benar-benar diberikan GDC untuk sandbox**, dengan nama variabel berikut:

```dotenv
GDC_CLIENT_KEY=<client-key-sandbox>
GDC_CLIENT_SECRET=<client-secret-sandbox>
GDC_PRIVATE_KEY_PEM=<PKCS8-PEM-sandbox-dengan-baris-baru-di-escape-sebagai-\n>
GDC_PARTNER_ID=<partner-id-UUID-sandbox>
GDC_API_BASE_URL=https://neo-sandbox-api.gdc.co.id/snap
# GDC_CHANNEL_ID=<nilai-resmi-jika-dikonfirmasi-oleh-GDC>
# GDC_DEVICE_ID=<nilai-resmi-jika-dikonfirmasi-oleh-GDC>
```

`GDC_API_BASE_URL` bersifat opsional karena source memakai host sandbox tersebut sebagai default. Credential utama (`GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, dan `GDC_PARTNER_ID`) tetap wajib. Kunci privat harus berupa PEM PKCS#8 private-key envelope; kode mengubah escape literal `\\n` menjadi baris baru. Hindari format PEM RSA legacy kecuali GDC memberi instruksi dan source disesuaikan secara teruji.

### Header opsional dan mapping merchant (audit dokumentasi GDC, 2026-12-04)

Pada tabel header QRIS MPM Generate, GDC menandai `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature` sebagai wajib. `CHANNEL-ID` serta `X-DEVICE-ID` tidak ditandai wajib. Source mengirim `CHANNEL-ID` hanya bila `GDC_CHANNEL_ID` berisi nilai resmi untuk partner ini. Untuk request Generate, source juga mengirim `X-DEVICE-ID` hanya bila `GDC_DEVICE_ID` telah dikonfigurasi; Query dan preview admin tetap tidak mengirim header tersebut. Jangan gunakan nilai fallback/placeholder `95223`. `GDC_CHANNEL_ID` bukan credential inti dan tidak wajib menurut tabel publik; pertahankan kosong kecuali GDC mengonfirmasi nilai partner yang benar. Nilai `GDC_DEVICE_ID` juga harus berasal dari konfigurasi resmi, bukan nilai tebakan.

Ada bukti yang bertentangan dan belum terselesaikan: log staging tertanggal 2026-12-02 mencatat Generate tanpa `CHANNEL-ID` ditolak dengan `4004702 / Invalid Mandatory Field Channel-Id`. Source mendukung pengiriman `CHANNEL-ID` terkonfigurasi dan akan menyertakan `X-DEVICE-ID` pada Generate bila nilainya dikonfigurasi; jika `GDC_CHANNEL_ID` kosong, header itu tetap dihilangkan. Sebelum UAT provider atau production, minta GDC mengonfirmasi secara tertulis apakah partner ini memerlukan `CHANNEL-ID` atau `X-DEVICE-ID` dan nilai resminya, lalu uji sandbox terkontrol. Jangan menyimpulkan nilai dari placeholder.

Untuk Generate, request body mengikuti contoh GDC: `partnerReferenceNo`, `amount`, `merchantId`, dan `additionalInfo.accountNumber`. Aplikasi mengambil `merchantId` dari `qris_applications.gdc_merchant_id` serta `accountNumber` dari `qris_applications.gdc_account_number` milik merchant pada order. `nmid` disimpan sebagai identifier QRIS terpisah dan tidak dikirim sebagai `merchantId`; rekening bank untuk payout juga bukan `accountNumber` GDC. Body tidak mengirim `terminalId`, `validityPeriod`, atau `feeAmount` karena tidak tercantum dalam request schema.

Contoh status Callback menyebut `00` sukses dan `06` gagal. Bila environment provider secara aktual menolak request karena header yang dokumentasi tandai opsional, catat kode respons tanpa secret dan minta konfirmasi nilai/kontrak resmi GDC; jangan mengaktifkan nilai tebakan atau menambahkan header global tanpa perubahan teruji.

Kirim env-file ke project staging yang sama:

```sh
supabase secrets set --project-ref "$SUPABASE_PROJECT_REF" \
  --env-file "$HOME/.config/sadesa/gdc-sandbox.env"
supabase secrets list --project-ref "$SUPABASE_PROJECT_REF"
```

Verifikasi hanya **nama** secret yang muncul; jangan menyalin nilai secret ke terminal output, chat, atau log. Setelah dipastikan tersimpan pada secret manager yang disetujui, hapus salinan lokal dengan aman sesuai kebijakan organisasi.

Handler juga menggunakan runtime variables Supabase `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, dan `SUPABASE_ANON_KEY` untuk memvalidasi user dan membaca mapping. Ini berbeda dari credential GDC. Jangan menyalin service-role key ke env frontend atau memasukkannya ke Git. Jika handler mengatakan konfigurasi runtime Supabase belum lengkap, periksa project deployment/runtime dengan administrator Supabase—jangan menebak atau menggandakan secret managed.

## 4. Diagnosis “Unauthorized” setelah deploy

Gunakan browser DevTools → Network saat menekan tombol uji, lalu buka `POST .../functions/v1/gdc-qris-mpm`. Jangan menyalin header `Authorization`, cookies, atau token. Periksa project ref URL, HTTP status, dan response body saja.

- **401, body menyebut sesi tidak ditemukan:** request tiba tanpa `Authorization: Bearer <user access token>`. Masuk ulang, pastikan sesi Supabase browser aktif, lalu uji lagi.
- **401, body menyebut sesi tidak valid/kedaluwarsa:** token pengguna ditolak oleh Supabase Auth. Refresh halaman atau logout/login ulang. Jangan mengganti token dengan publishable/anon key.
- **500, body menyebut runtime Supabase belum lengkap:** deployment/runtime function tidak memiliki salah satu konfigurasi Supabase yang dibutuhkan. Periksa project URL dan runtime variables melalui Dashboard/log dengan admin Supabase.
- **403, akses admin diperlukan:** sesi valid, tetapi user tersebut tidak lolos RPC `is_admin()` pada database project itu.
- **404, preview belum diaktifkan atau host bukan sandbox:** set `GDC_ADMIN_PREVIEW_ENABLED=true` hanya pada project staging dan pastikan `GDC_API_BASE_URL` menunjuk ke host sandbox. Function tetap menolak preview jika host bukan sandbox, sekalipun flag diaktifkan.
- **409, mapping belum tersimpan:** simpan mapping MID/account number yang benar pada record pengajuan berstatus menunggu aktivasi.
- **502 / pesan konfigurasi GDC:** baru pada tahap ini periksa nama dan kelengkapan GDC secrets, status credential sandbox, format PKCS#8 PEM, dan log provider yang hanya mencatat status/kode respons tanpa secret.
- **Gateway error seperti “Invalid JWT” tanpa body JSON dari handler:** gateway menolak token sebelum function berjalan. Periksa sesi browser, project URL, dan `verify_jwt`; jangan mematikan pemeriksaan JWT.

## 5. Tes penerimaan sandbox

1. Login sebagai admin pada staging dan konfirmasi mapping GDC tersimpan.
2. Klik **Buat QR Uji Sandbox · Rp1.000** sekali.
3. Pastikan respons sukses bertanda `PREVIEW`, nominal `1000` IDR, QR content dan reference terisi.
4. Pastikan fungsi memakai endpoint sandbox dan tidak membuat order Sadesa atau mengubah status aktivasi. Source preview memang tidak menulis ke `orders` atau `gdc_qris_mpm_payments`.
5. **Jangan bayar QR uji.** Hentikan pengujian bila QR ternyata memakai host/credential production.

Simpan bukti hasil (waktu, project ref non-rahasia, HTTP status, response code provider, deployment version) tanpa token, signature, account secret, atau isi private key. Uji checkout transaksi nyata dan settlement tetap membutuhkan rencana staging terpisah.

### 5a. Uji pemisahan mapping dua toko (wajib sebelum sign-off)

Uji ini harus dilakukan pada project Supabase staging dan credential GDC sandbox yang sama. Jangan menjalankannya pada production. Gunakan dua toko sintetis/khusus UAT, dua mapping yang sudah dicocokkan admin dengan dashboard GDC, dan pastikan MID serta account number keduanya berbeda.

1. Catat secara privat `merchant_id` kedua toko dan pastikan masing-masing memiliki tepat satu aplikasi QRIS `ACTIVE` dengan `gdc_mpm_enabled = true`. Jangan menyalin MID/account number ke tiket atau log.
2. Buat satu order checkout pengguna login untuk toko A dan satu untuk toko B. Pastikan request browser hanya menyertakan `order_id`; jangan kirim nominal, MID, account number, atau reference provider.
3. Buat QR dinamis untuk setiap order melalui halaman pembayaran. Di dashboard transaksi GDC sandbox, verifikasi transaksi A memakai pasangan MID/account toko A dan transaksi B memakai pasangan toko B. Pastikan nominal masing-masing sama dengan `orders.total`.
4. Pastikan payment record masing-masing menyimpan `merchant_id` yang sama dengan order, reference provider berbeda, status awal `PENDING`, dan QR content tidak tertukar. Jangan membayar QR kecuali sandbox transaksi/settlement memang sedang diuji sesuai izin GDC.
5. Ulangi create pada order A dan pastikan QR/reference yang sama dipakai kembali, bukan membuat transaksi baru. Coba sesi buyer yang salah untuk order lawan; function harus menolak akses.
6. Simpan bukti berupa waktu, project ref non-rahasia, order ID, merchant ID internal, HTTP status, reference yang disamarkan, nominal, status, dan hasil pencocokan MID di dashboard GDC. Jangan simpan QR content, access token, signature, private key, atau nilai secret.

Query pemeriksaan record internal (isi dua order ID staging; jangan jalankan ke production):

```sql
select o.id as order_id, o.merchant_id as order_merchant_id, o.total as order_total,
       p.merchant_id as payment_merchant_id, p.amount as payment_amount,
       p.currency, p.status, p.reference_no
from public.orders o
join public.gdc_qris_mpm_payments p on p.order_id = o.id
where o.id in ('<order-a-uuid>', '<order-b-uuid>')
order by o.id;
```

Kriteria lulus: query menghasilkan dua record; pada masing-masing record `order_merchant_id = payment_merchant_id`, `order_total = payment_amount`, dan `currency = 'IDR'`. MID/account yang terlihat di portal GDC harus cocok dengan toko yang diharapkan. Hasil uji source/repository atau unit test tidak menggantikan langkah provider sandbox ini. Tahap ini **belum dijalankan** sampai bukti staging dan pencocokan dashboard tersedia.


## 6. Webhook callback — status implementasi dan syarat aktivasi

[Dokumentasi callback QRIS resmi GDC](https://neo-docs.gdc.co.id/documentation#terminologies) mencantumkan header `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature` berformat Base64. Payload callback mewajibkan `originalPartnerReferenceNo`, `originalReferenceNo`, `latestTransactionStatus` (`00` sukses atau `06` gagal), `transactionStatusDesc`, `paidAmount`, `feeAmount`, serta `additionalInfo.paymentDate`, `paymentMethod`, dan `transactionType`. Respons sukses yang dicontohkan adalah `2000000`. Dokumentasi itu **tidak** menjelaskan algoritme signature callback, tepatnya byte/string yang harus ditandatangani, toleransi timestamp, atau mekanisme replay protection.

Parser repository sekarang fail-closed terhadap seluruh field payload wajib tersebut. Handler masih mengikuti kontrak implementasi sementara: HMAC-SHA256 atas raw request body, Base64 pada `X-Signature`, kunci dari `GDC_WEBHOOK_SECRET`, dan kecocokan identitas partner dengan `GDC_PARTNER_ID`. Handler mewajibkan format `Authorization: Bearer ...`, tetapi belum memvalidasi autentisitas token Bearer; asumsi HMAC belum boleh dianggap sebagai kontrak provider sampai dikonfirmasi tertulis oleh GDC. Handler juga mencocokkan `X-EXTERNAL-ID`, `originalPartnerReferenceNo`, `originalReferenceNo`, mata uang `IDR`, serta nominal minor-unit secara tepat dengan ledger pembayaran. Status `00` diproses melalui `settle_gdc_qris_mpm_payment`, lalu jembatan kredit merchant yang idempoten; status `06` hanya mengubah pembayaran berstatus `PENDING` menjadi `FAILED`. Yang disimpan hanya digest body SHA-256 dan kaitan status/pembayaran minimal; raw callback tidak disimpan atau dicatat ke log.

**Jangan aktifkan atau deploy handler ini dahulu.** `GDC_WEBHOOK_ENABLED` harus tetap tidak disetel/false dan `GDC_WEBHOOK_PROVIDER_CONTRACT_CONFIRMED` tidak boleh disetel ke `true` sampai GDC mengonfirmasi tertulis algoritme signature, canonical input, timestamp/replay protection, serta cara memvalidasi Bearer token callback. Handler kini memvalidasi format ISO 8601 `X-TIMESTAMP`, keberadaan `X-EXTERNAL-ID`, partner ID, dan signature, tetapi validasi timestamp tidak menerapkan batas usia karena toleransi waktunya belum didokumentasikan. Signature HMAC-SHA256 raw-body dan pemeriksaan format Bearer yang ada tetap asumsi sementara, bukan kontrak GDC terverifikasi. `supabase/config.toml` menonaktifkan verifikasi JWT Supabase untuk route ini karena callback provider tidak membawa JWT Supabase; autentikasi wajib dilakukan oleh handler. Setelah GDC mengonfirmasi kontrak, sesuaikan implementasi kriptografi/token dan uji vector resmi sebelum kedua gate diaktifkan. Runtime juga memerlukan `GDC_PARTNER_ID`, URL/service-role Supabase, serta migration `199`–`201` pada environment yang tepat. Worker rekonsiliasi QRIS tetap menjadi fallback.
Pada tabel header QRIS MPM Generate, GDC menandai `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature` sebagai wajib. `CHANNEL-ID` serta `X-DEVICE-ID` tidak ditandai wajib. Source mengirim `CHANNEL-ID` hanya bila `GDC_CHANNEL_ID` berisi nilai resmi untuk partner ini. Untuk request Generate, source juga mengirim `X-DEVICE-ID` hanya bila `GDC_DEVICE_ID` telah dikonfigurasi; Query dan preview admin tetap tidak mengirim header tersebut. Jangan gunakan nilai fallback/placeholder `95223`. `GDC_CHANNEL_ID` bukan credential inti dan tidak wajib menurut tabel publik; pertahankan kosong kecuali GDC mengonfirmasi nilai partner yang benar. Nilai `GDC_DEVICE_ID` juga harus berasal dari konfigurasi resmi, bukan nilai tebakan.
Ada bukti yang bertentangan dan belum terselesaikan: log staging tertanggal 2026-12-02 mencatat Generate tanpa `CHANNEL-ID` ditolak dengan `4004702 / Invalid Mandatory Field Channel-Id`. Source mendukung pengiriman `CHANNEL-ID` terkonfigurasi dan akan menyertakan `X-DEVICE-ID` pada Generate bila nilainya dikonfigurasi; jika `GDC_CHANNEL_ID` kosong, header itu tetap dihilangkan. Sebelum UAT provider atau production, minta GDC mengonfirmasi secara tertulis apakah partner ini memerlukan `CHANNEL-ID` atau `X-DEVICE-ID` dan nilai resminya, lalu uji sandbox terkontrol. Jangan menyimpulkan nilai dari placeholder.
