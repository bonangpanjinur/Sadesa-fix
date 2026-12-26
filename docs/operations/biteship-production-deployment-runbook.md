# Runbook Deploy dan Migrasi Biteship ke Production

Dokumen ini adalah panduan eksekusi untuk membawa fitur pengiriman Biteship (quote tarif, pembuatan shipment, webhook, UX pedagang/pembeli/admin, dan rekonsiliasi) dari staging ke production. Dokumen ditulis berdasarkan keadaan nyata per 26 Desember 2026: staging sudah ter-deploy dan lolos smoke test, production belum memiliki skema Biteship sama sekali.

Dokumen ini tidak menggantikan review kode. Perubahan kode Biteship masuk lewat branch `staging` seperti biasa. Dokumen ini mengatur apa yang dilakukan setelah kode dinyatakan siap: urutan migrasi database, deploy Edge Function, penyetelan secret, aktivasi bertahap, verifikasi, dan rollback.

## Ringkasan keadaan saat ini

| Lingkungan | Project Supabase | Ref | Status Biteship |
|---|---|---|---|
| Staging | `Sadesa-Staging` | `oinpwkiztwthtefsrvdo` | Bundle 297–301, 304, 305 terpasang. Fungsi `biteship-shipping` v10, `biteship-shipment` v7, `biteship-webhook` v7 ACTIVE. Smoke test lengkap lolos 26 Desember 2026. |
| Production | `Sadesa` | `xqdbnlcvboelvkdotilj` | Belum ada tabel, view, maupun fungsi Biteship. Belum ada Edge Function Biteship. |

Commit acuan staging saat dokumen ini ditulis: `41702a83392a7240cdef8805f592412f9f41243e` (`origin/staging`). Commit fitur UX: `58400069`. Commit perbaikan replay-safety bundle 305: `41702a83`.

## Ruang lingkup migrasi production

Karena production belum memiliki fondasi Biteship, migrasi production harus menerapkan tujuh bundle secara berurutan. Jangan melompat langsung ke 304/305. Bundle 304 mengasumsikan tabel dari 297–301 sudah ada. Bundle 305 mengasumsikan 304 sudah jalan.

| Urutan | File bundle | SHA-256 | Isi utama |
|---|---|---|---|
| 1 | `297_20261224230000_biteship_marketplace_rate_quotes.sql` | `7eaa2a0c7a996918c256905024520686edd7b1524d27a81ef7e1ce030c33bdf6` | Tabel quotes, katalog kurir, layanan merchant, RPC quote & rate limit. |
| 2 | `298_20261224231000_biteship_rate_controls.sql` | `7ea4cf0716085dd470245a866c819382c68a9b969bf17a760b5d2b4a756edff7` | Kontrol rate (bucket rate-limit, guard aktivasi). |
| 3 | `299_20261224232000_biteship_quote_checkout_guard.sql` | `5f3120dc564525c676a657b078f44be4ef244b39a834f5042a66c8b679324b45` | Guard checkout: quote hanya bisa dikonsumsi bila cocok dan belum kedaluwarsa. |
| 4 | `300_20261224233000_biteship_admin_catalog_control.sql` | `03f5ccae8cde978067cb81585e39dac1526a0a98c3b745378f98c30f3a3fd032` | Kontrol katalog kurir oleh admin. |
| 5 | `301_20261224234000_biteship_orders_webhooks_finance.sql` | `442f9ee3bcc0abab8bd9935cabbec11c371b2d7c3a54c2d42d80514ffbd77ce1` | Claim/complete shipment, tabel webhook events, settlement clearing & reserve, RPC webhook awal. |
| 6 | `304_20261226150000_biteship_shipment_ux_operations.sql` | `ee7c6999f349b72d648d866eeef49ae5baa4bd3b0635e6bb706e242830f07ca1` | Kolom fulfillment & timestamp provider, tabel audit attempts, RPC ready/handed/rekonsiliasi, view margin awal. |
| 7 | `305_20261226160000_biteship_shipment_ux_fixes.sql` | `447d8dff42a152d9b2dae9c5a67fed7e5deefff7fe047b46ce24804d306eb51d` | Ledger notifikasi idempotent, `collection_method` pada quote, mapping status webhook resmi, view margin admin-only. |

Catatan urutan: penomoran bundle melompat dari 301 ke 304. Itu disengaja dari urutan canonical repository. Jangan membuat bundle 302/303 baru untuk deploy ini.

Ketujuh bundle bersifat forward-only dan idempotent. Bundle 305 sudah diperbaiki agar aman di-replay: di awal transaksi terdapat `DROP FUNCTION IF EXISTS` / `DROP VIEW IF EXISTS` karena production dan staging lama bisa memiliki nama parameter fungsi atau urutan kolom view yang berbeda. Perbaikan itu sudah terverifikasi di staging pada 26 Desember 2026.

## Yang tidak dilakukan dokumen ini

- Dokumen ini tidak menjalankan deploy production. Eksekusi production hanya dilakukan setelah semua gerbang di bagian Prasyarat terpenuhi dan ada persetujuan eksplisit dari pemilik perubahan.
- Skrip `scripts/deploy-supabase-production.sh` tidak dipakai untuk Biteship. Skrip itu sengaja dikunci hanya untuk migrasi 180 (`service_operations_audit_actions`) dan menolak replay bootstrap. Untuk Biteship, ikuti prosedur manual terkendali di dokumen ini, atau buat skrip production khusus Biteship dengan pengaman setara sebelum eksekusi.
- Skrip `scripts/deploy-supabase-staging.sh` menerapkan seluruh 312 bundle dari manifest. Jangan menjalankannya melawan production. Skrip itu untuk staging saja dan juga tidak men-deploy fungsi Biteship (daftar fungsinya hanya berisi worker notifikasi dan fungsi GDC).

## Prasyarat dan gerbang sebelum menyentuh production

Semua item berikut harus selesai sebelum jendela deploy dibuka. Jika satu item belum selesai, deploy ditunda.

**Kode dan validasi**

- Branch `staging` bersih dan HEAD-nya sama dengan commit yang akan di-promote. Catat SHA lengkap. Jangan deploy dari working tree kotor.
- Validasi lolos dari root repo: `python3 scripts/validate-bootstrap-bundles.py` (harus mencetak `521 migrations in 312 ordered bundles`), `bash scripts/validate-migrations.sh`, dan test terkait Biteship: `src/lib/biteshipShipmentStatus.test.ts`, `src/lib/biteshipShipmentUxContract.test.ts`, `src/lib/biteshipShippingContract.test.ts`, `src/lib/biteshipOrdersWebhookFinanceContract.test.ts`.
- Build production frontend lolos: `npm run build` atau perintah build yang dipakai pipeline.
- Ketujuh SHA-256 bundle pada tabel di atas sama dengan hasil `sha256sum` di mesin deploy. Jika berbeda, hentikan deploy dan cari tahu file mana yang berubah.

**Staging**

- Staging sudah menjalankan commit yang sama persis dengan yang akan di-promote, bukan hanya commit fitur lama. Setelah perbaikan `41702a83`, staging database dan fungsi sudah sesuai. Jika ada commit baru setelah dokumen ini ditulis, deploy ulang ketiganya ke staging dulu.
- Smoke test staging terbaru lolos: skema 304/305, RPC guard, katalog kurir terisi, dan HTTP probe ketiga fungsi. Prosedur smoke test ada di Lampiran B.
- Jalur sukses end-to-end di staging sudah pernah diuji dengan akun merchant/admin uji dan kredensial Biteship sandbox/test: checkout dengan quote, pembayaran terkonfirmasi, tombol Siap dikirim, shipment tercipta, resi tampil, webhook `picked`/`delivered` masuk. Smoke test otomatis pada Lampiran B hanya menguji jalur negatif dan guard. Jalur sukses tetap perlu satu kali uji manual di staging sebelum production.

**Biteship (provider)**

- Akun Biteship production siap: API key production tersedia, saldo mencukupi untuk tarif dan order uji, kurir yang akan dipakai sudah diaktifkan di sisi Biteship. Kegagalan aktivasi kurir di provider memunculkan error yang ditangani fungsi sebagai `courier_not_activated` dan menempatkan shipment di antrean exception admin.
- Webhook URL production sudah bisa didaftarkan: `https://xqdbnlcvboelvkdotilj.supabase.co/functions/v1/biteship-webhook`. Pendaftaran webhook dilakukan setelah fungsi live dan secret terpasang (lihat Fase 4).
- Nilai `BITESHIP_API_BASE_URL` production dipastikan `https://api.biteship.com`, bukan host sandbox.

**Akses dan bukti**

- Kredensial deploy production tersedia di mesin deploy: URL koneksi database production, access token Supabase CLI untuk project production, dan izin deploy Edge Function. Nilai tidak pernah dicetak ke log, dokumen, atau tiket.
- Backup/snapshot production terbaru sudah dibuat dan dapat dipulihkan. Bukti backup dicatat (ID snapshot atau waktu backup) sebelum migrasi dimulai.
- Rencana recovery tertulis ada di file terpisah dan sudah di-review. Isi minimalnya ada di bagian Rollback.
- Jendela deploy disepakati, dan orang yang memegang tombol rollback hadir selama jendela berlangsung.

## Variabel lingkungan dan secret

### Variabel untuk mesin deploy (tidak disimpan di repo)

| Variabel | Contoh nilai | Dipakai untuk |
|---|---|---|
| `SUPABASE_PRODUCTION_PROJECT_REF` | `xqdbnlcvboelvkdotilj` | Target production. Wajib cocok dengan host pada URL database. |
| `SUPABASE_PRODUCTION_DB_URL` | connection string Postgres production | Menerapkan bundle dengan `psql`. Jangan pernah di-echo. |
| `SUPABASE_ACCESS_TOKEN` | token CLI | `supabase link` dan deploy Edge Function. |
| `PRODUCTION_CHANGE_ID` | ID tiket perubahan | Bukti audit deploy. |
| `PRODUCTION_RELEASE_SHA` | SHA commit yang di-promote | Memastikan kode yang di-deploy sama dengan yang divalidasi. |

### Secret Edge Function production (disetel di project, bukan di repo)

| Secret | Fungsi yang membutuhkan | Catatan |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Semua fungsi Biteship | Disediakan otomatis oleh Supabase untuk setiap Edge Function. Jangan disetel manual kecuali platform memerlukannya. |
| `BITESHIP_API_KEY` | `biteship-shipping`, `biteship-shipment` | Kunci production. Berbeda dari kunci staging/sandbox. |
| `BITESHIP_API_BASE_URL` | `biteship-shipping`, `biteship-shipment` | `https://api.biteship.com`. Bila tidak disetel, fungsi memakai default yang sama. |
| `BITESHIP_RATES_ENABLED` | `biteship-shipping` | `false` saat deploy awal. Diubah ke `true` hanya pada Fase 6. |
| `BITESHIP_SHIPMENTS_ENABLED` | `biteship-shipment` | `false` saat deploy awal. Diubah ke `true` hanya pada Fase 7. |
| `BITESHIP_WEBHOOK_SECRET` | `biteship-webhook` | Secret bersama untuk header webhook. Buat nilai acak baru untuk production; jangan memakai ulang secret staging. |
| `BITESHIP_WEBHOOK_HEADER_NAME` | `biteship-webhook` | Boleh kosong (default `X-Biteship-Secret`). Isi hanya bila Biteship mengirim nama header lain. |
| `ALLOWED_ORIGINS` | `biteship-shipping`, `biteship-shipment` | Origin frontend production yang diizinkan CORS selain default `https://sadesa.id`. |

Jangan pernah menaruh secret Biteship di frontend atau variabel `VITE_*`. Ketiga fungsi membaca secret hanya dari environment server.

## Fase 0 — Persiapan dan verifikasi target

Tujuan fase ini: memastikan mesin deploy benar-benar mengarah ke production yang benar dan tidak ada ambiguitas target.

1. Ambil kode pada commit yang akan di-promote dan pastikan working tree bersih.

```bash
cd /home/ubuntu/Sadesa-fix   # sesuaikan dengan path mesin deploy
git status --short          # harus kosong
git rev-parse HEAD          # catat sebagai PRODUCTION_RELEASE_SHA
```

2. Pasang alat yang kurang. Mesin deploy minimal membutuhkan `git`, `python3`, `psql`, `supabase` CLI, `flock`, dan `sha256sum`.

```bash
supabase --version
psql --version
```

3. Tetapkan variabel target di sesi shell deploy. Jangan menulis nilainya ke file yang ter-commit.

```bash
export SUPABASE_PRODUCTION_PROJECT_REF="xqdbnlcvboelvkdotilj"
export SUPABASE_TARGET_LABEL="production"
export PRODUCTION_RELEASE_SHA="<SHA dari langkah 1>"
export PRODUCTION_CHANGE_ID="<ID tiket perubahan>"
```

4. Verifikasi bahwa URL database memang menunjuk project production yang sama dengan ref. Pemeriksaan ini meniru guard pada `scripts/deploy-supabase-production.sh`: host harus `db.<ref>.supabase.co` (direct) atau host pooler yang username-nya berakhiran `.<ref>`.

```bash
python3 - "$SUPABASE_PRODUCTION_DB_URL" "$SUPABASE_PRODUCTION_PROJECT_REF" <<'PY'
import sys
from urllib.parse import unquote, urlparse
parsed = urlparse(sys.argv[1])
project_ref = sys.argv[2]
host = (parsed.hostname or '').lower()
username = unquote(parsed.username or '')
direct_host = host == f'db.{project_ref}.supabase.co'
pooler_host = host.endswith('.pooler.supabase.com') and username.endswith(f'.{project_ref}')
if not (direct_host or pooler_host):
    print('Refusing deployment: database URL does not identify the approved Supabase project ref.', file=sys.stderr)
    raise SystemExit(2)
print('Target production terverifikasi:', project_ref)
PY
```

5. Jalankan validasi repo dan cocokkan checksum ketujuh bundle dengan tabel di dokumen ini.

```bash
python3 scripts/validate-bootstrap-bundles.py
bash scripts/validate-migrations.sh
sha256sum supabase/bootstrap/297_*.sql supabase/bootstrap/298_*.sql \
  supabase/bootstrap/299_*.sql supabase/bootstrap/300_*.sql \
  supabase/bootstrap/301_*.sql supabase/bootstrap/304_*.sql \
  supabase/bootstrap/305_*.sql
```

6. Buat backup production dan catat buktinya. Di Supabase, backup dapat berupa snapshot project atau backup database terjadwal yang terverifikasi. Jangan lanjut sebelum bukti backup tercatat.

7. Konfirmasi keadaan awal production (harus menunjukkan Biteship belum ada):

```sql
SELECT to_regclass('public.marketplace_biteship_shipments') AS shipments,
       to_regclass('public.marketplace_biteship_quotes') AS quotes;
-- hasil yang diharapkan: keduanya NULL
```

## Fase 1 — Migrasi database production

Tujuan fase ini: membuat fondasi Biteship 297–301, lalu lapisan UX 304–305, di production. Urutan tidak boleh diubah.

1. Aktifkan lock dan log deploy. Semua output diarahkan ke satu file log bertanda waktu. URL database tidak boleh masuk ke log.

```bash
mkdir -p artifacts/production-deployments && chmod 700 artifacts/production-deployments
exec 9>/tmp/sadesa-biteship-production-deploy.lock
flock -n 9 || { echo "Deploy production lain sedang berjalan."; exit 1; }
LOG_FILE="artifacts/production-deployments/biteship-$(date -u +%Y%m%dT%H%M%SZ).log"
```

2. Terapkan ketujuh bundle satu per satu, masing-masing dalam satu transaksi (`psql --single-transaction` dengan `ON_ERROR_STOP=1`). Bundle di repo sudah membuka `BEGIN; ... COMMIT;`, jadi `--single-transaction` adalah pengaman tambahan, bukan pengganti. Jika satu bundle gagal, hentikan deploy. Jangan lanjut ke bundle berikutnya dan jangan mencoba memperbaikinya dengan SQL manual di tengah jalan; masuk ke bagian Rollback.

```bash
for bundle in \
  supabase/bootstrap/297_20261224230000_biteship_marketplace_rate_quotes.sql \
  supabase/bootstrap/298_20261224231000_biteship_rate_controls.sql \
  supabase/bootstrap/299_20261224232000_biteship_quote_checkout_guard.sql \
  supabase/bootstrap/300_20261224233000_biteship_admin_catalog_control.sql \
  supabase/bootstrap/301_20261224234000_biteship_orders_webhooks_finance.sql \
  supabase/bootstrap/304_20261226150000_biteship_shipment_ux_operations.sql \
  supabase/bootstrap/305_20261226160000_biteship_shipment_ux_fixes.sql
do
  echo "Applying $bundle" | tee -a "$LOG_FILE"
  psql -X --single-transaction -v ON_ERROR_STOP=1 -v VERBOSITY=terse \
    "$SUPABASE_PRODUCTION_DB_URL" -f "$bundle" 2>&1 | tee -a "$LOG_FILE" \
    || { echo "MIGRASI GAGAL pada $bundle — hentikan deploy, lihat Rollback." | tee -a "$LOG_FILE"; exit 1; }
done
```

3. Verifikasi skema setelah semua bundle selesai. Query ini harus mengembalikan tabel-tabel ada, RLS aktif, 9 kolom 304, kolom `collection_method`, dan view margin dengan kolom versi 305.

```sql
SELECT c.relname, c.relkind, c.relrowsecurity AS rls
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('marketplace_biteship_shipments','marketplace_biteship_quotes',
    'marketplace_biteship_shipment_attempts','biteship_shipment_notifications',
    'marketplace_biteship_webhook_events','biteship_courier_services',
    'merchant_biteship_services','biteship_shipping_margin_report')
ORDER BY c.relname;

SELECT count(*) AS cols_304
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'marketplace_biteship_shipments'
  AND column_name IN ('fulfillment_mode','provider_handed_at','provider_delivered_at',
    'last_provider_event_at','last_reconciled_at','reconciled_by',
    'merchant_marked_handed_at','label_url','cost_bearer');

SELECT count(*) AS col_305_quote
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'marketplace_biteship_quotes'
  AND column_name = 'collection_method';
```

Hasil yang diharapkan: 8 objek (7 tabel `r` dengan `rls=true`, 1 view `v`), `cols_304 = 9`, `col_305_quote = 1`.

4. Verifikasi fungsi dan grant view margin:

```sql
SELECT string_agg(proname, ', ' ORDER BY proname) AS functions
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE '%biteship%';

SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name = 'biteship_shipping_margin_report'
ORDER BY grantee, privilege_type;
```

Hasil yang diharapkan: fungsi Biteship lengkap (claim, complete, settle, notify, ready, handed, reconcile, webhook, quote, rate limit) dan view margin tidak memiliki grant untuk `authenticated` atau `anon`.

Fase 1 berhenti di sini bila verifikasi gagal. Tabel yang terbuat tidak berbahaya selama tidak ada fungsi yang membaca atau menulisnya, tetapi jangan lanjut ke deploy fungsi sebelum skema benar.

## Fase 2 — Deploy Edge Function ke production

Tujuan fase ini: membuat ketiga fungsi Biteship live di production dalam keadaan non-aktif (flag `false`). Urutan deploy mengikuti urutan ketergantungan: `biteship-shipping`, `biteship-shipment`, `biteship-webhook`.

Prasyarat: Fase 1 selesai dan terverifikasi. Jangan deploy fungsi sebelum tabel dan RPC ada, karena fungsi akan gagal saat pertama dipanggil.

1. Link CLI ke project production.

```bash
supabase link --project-ref "$SUPABASE_PRODUCTION_PROJECT_REF"
supabase projects list   # pastikan ref production yang terpilih benar
```

2. Setel secret production dengan flag aktivasi masih `false`. Gunakan `supabase secrets set` dari mesin deploy; nilai dibaca dari environment sesi, bukan dari argumen yang tercatat di shell history bila memungkinkan.

```bash
supabase secrets set BITESHIP_API_KEY="$BITESHIP_API_KEY_PRODUCTION"
supabase secrets set BITESHIP_API_BASE_URL="https://api.biteship.com"
supabase secrets set BITESHIP_RATES_ENABLED=false
supabase secrets set BITESHIP_SHIPMENTS_ENABLED=false
supabase secrets set BITESHIP_WEBHOOK_SECRET="$BITESHIP_WEBHOOK_SECRET_PRODUCTION"
```

`BITESHIP_WEBHOOK_HEADER_NAME` hanya disetel bila Biteship production mengirim nama header selain `X-Biteship-Secret`. `ALLOWED_ORIGINS` disetel bila origin frontend production berbeda dari default repo.

3. Deploy ketiga fungsi dengan `verify_jwt=false` sesuai `supabase/config.toml`. Perhatikan: `biteship-shipping` dan `biteship-shipment` mengimpor `../_shared/cors.ts`. Bila memakai Supabase CLI dari folder repo, CLI menangani file tersebut sebagai bagian dari bundel fungsi. Bila memakai jalur deploy lain (misalnya MCP `deploy_edge_function`), sertakan file `_shared/cors.ts` sebagai file tambahan pada kedua fungsi itu.

```bash
supabase functions deploy biteship-shipping
supabase functions deploy biteship-shipment
supabase functions deploy biteship-webhook
supabase functions list
```

Hasil yang diharapkan: ketiga fungsi berstatus ACTIVE dengan `verify_jwt=false`.

4. Smoke HTTP production (jalur negatif saja, sama seperti staging). Pengujian ini tidak membuat order dan tidak memanggil provider:

```bash
BASE="https://xqdbnlcvboelvkdotilj.supabase.co/functions/v1"
# webhook probe kosong -> 200 {"ok":true,"probe":true}
curl -s -X POST "$BASE/biteship-webhook" -H "apikey: $SUPABASE_ANON_KEY_PRODUCTION" -d ''
# webhook tanpa secret -> 401
curl -s -X POST "$BASE/biteship-webhook" -H "apikey: $SUPABASE_ANON_KEY_PRODUCTION" \
  -H "X-Biteship-Delivery-Id: deploy-probe-001" \
  -d '{"event":"order.status","order_id":"probe","status":"picked"}'
# shipping aksi tidak dikenal -> 400
curl -s -X POST "$BASE/biteship-shipping" -H "apikey: $SUPABASE_ANON_KEY_PRODUCTION" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY_PRODUCTION" \
  -d '{"action":"__ping__"}'
# shipment tanpa sesi merchant valid -> 401
curl -s -X POST "$BASE/biteship-shipment" -H "apikey: $SUPABASE_ANON_KEY_PRODUCTION" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY_PRODUCTION" \
  -d '{"action":"create_shipment","order_id":"00000000-0000-0000-0000-000000000000"}'
```

Hasil yang diharapkan sama persis dengan staging: probe webhook `200`, webhook tanpa secret `401`, shipping aksi tak dikenal `400`, shipment tanpa sesi `401`. Hasil lain berarti fungsi belum benar; jangan lanjut ke Fase 3.

## Fase 3 — Sinkronisasi katalog kurir

Tujuan fase ini: mengisi `biteship_courier_services` di production. Di staging katalog berisi 84 layanan aktif. Production mulai dari tabel kosong, jadi quote akan selalu kosong sampai sinkronisasi pertama berhasil.

1. Panggil aksi `admin_list_couriers` lebih dulu untuk memastikan tabel terbaca (hasil awal: daftar kosong, bukan error).
2. Panggil aksi `admin_sync_couriers` dari sesi admin production. Aksi ini memanggil `GET /v1/couriers` Biteship dengan `BITESHIP_API_KEY` production lalu upsert ke katalog.

```bash
curl -s -X POST "$BASE/biteship-shipping" \
  -H "Authorization: Bearer <JWT admin production>" \
  -H "apikey: $SUPABASE_ANON_KEY_PRODUCTION" \
  -H "Content-Type: application/json" \
  -d '{"action":"admin_sync_couriers"}'
# hasil yang diharapkan: {"synced": <jumlah>, "synced_at": "<waktu>"}
```

3. Verifikasi isi katalog:

```sql
SELECT count(*) AS total, count(*) FILTER (WHERE is_active) AS active
FROM public.biteship_courier_services;
```

Hasil yang diharapkan: ratusan baris terbaca dan ter-upsert; jumlah aktif > 0. Bila `synced` kecil atau nol, periksa log fungsi untuk status HTTP provider. Penyebab paling umum adalah API key production belum aktif atau kurir belum diaktifkan di akun Biteship.

Catatan: sinkronisasi katalog hanya memuat katalog. Layanan per merchant (`merchant_biteship_services`) tetap diatur admin lewat panel, sama seperti di staging.

## Fase 4 — Registrasi webhook di Biteship

Tujuan fase ini: memberi tahu Biteship ke mana callback status dikirim.

1. Di dashboard Biteship production, daftarkan webhook URL `https://xqdbnlcvboelvkdotilj.supabase.co/functions/v1/biteship-webhook` untuk event `order.status`, `order.price`, dan `order.waybill_id`.
2. Pastikan header secret yang dikirim Biteship sama dengan `BITESHIP_WEBHOOK_SECRET` production dan nama headernya sama dengan `BITESHIP_WEBHOOK_HEADER_NAME` (default `X-Biteship-Secret`).
3. Kirim satu event uji dari dashboard Biteship (bila tersedia) atau tunggu event pertama dari order uji Fase 6. Event yang cocok dengan provider order yang tidak ada harus tersimpan sebagai `UNMATCHED`, bukan error:

```sql
SELECT delivery_id, processing_status, error_code, processed_at
FROM public.marketplace_biteship_webhook_events
ORDER BY created_at DESC LIMIT 5;
```

Hasil yang diharapkan untuk event uji yang tidak dikenal: satu baris dengan `processing_status = 'UNMATCHED'`. Bila tidak ada baris sama sekali, webhook belum mencapai fungsi; periksa URL dan header secret.

## Fase 5 — Promosi frontend

Tujuan fase ini: membuat UI Biteship tersedia di production tanpa mengaktifkannya untuk transaksi.

1. Promosikan commit yang sama ke branch production (`main` atau branch produksi yang dipakai pipeline, sesuai kebiasaan repo) melalui jalur review yang biasa. Jangan cherry-pick sebagian file Biteship; frontend, fungsi, dan bundle harus berasal dari SHA yang sama.
2. Deploy frontend dari SHA tersebut lewat pipeline yang biasa (Vercel atau penyedia yang dipakai). Pastikan environment frontend production menunjuk ke project Supabase production (`xqdbnlcvboelvkdotilj`), bukan staging.
3. Verifikasi cepat: halaman detail order dan halaman pesanan merchant tampil tanpa error konsol, dan kartu pengiriman Biteship tidak muncul pada order non-ekspedisi.

Pada titik ini fitur sudah terlihat di kode production tetapi masih non-aktif: `BITESHIP_RATES_ENABLED=false` membuat quote tarif membalas `503`, dan `BITESHIP_SHIPMENTS_ENABLED=false` membuat pembuatan shipment membalas `503`. Itu keadaan yang disengaja.

## Fase 6 — Aktivasi quote tarif (bertahap)

Tujuan fase ini: membuka perhitungan ongkir tanpa membuka pembuatan shipment.

1. Setel `BITESHIP_RATES_ENABLED=true` di project production, lalu redeploy atau tunggu fungsi membaca ulang secret. Di Supabase, perubahan secret berlaku untuk pemanggilan berikutnya tanpa redeploy kode.

```bash
supabase secrets set BITESHIP_RATES_ENABLED=true
```

2. Uji quote dari frontend production dengan satu merchant uji yang sudah mengaktifkan layanan kurirnya di panel admin. Checkout harus menampilkan tarif dari katalog yang disinkronkan pada Fase 3.
3. Pantau log `biteship-shipping` selama beberapa jam pertama: kegagalan provider per kurir dicatat sebagai warning, dan respons kosong dari semua kurir menghasilkan `422`/`502` yang aman bagi pembeli.

Bila quote bermasalah, kembalikan flag ke `false`. Pembeli kembali ke perilaku lama dan tidak ada shipment yang tercipta pada fase ini.

## Fase 7 — Aktivasi pembuatan shipment (bertahap)

Tujuan fase ini: membuka pembuatan shipment untuk merchant pilot, bukan semua merchant sekaligus.

1. Setel `BITESHIP_SHIPMENTS_ENABLED=true`.

```bash
supabase secrets set BITESHIP_SHIPMENTS_ENABLED=true
```

2. Aktifkan layanan Biteship hanya untuk merchant pilot lewat panel admin (`merchant_biteship_services.is_enabled`). Merchant lain belum melihat jalur ekspedisi Biteship.
3. Jalankan satu order pilot end-to-end: pembayaran terkonfirmasi → pedagang menekan **Pesanan siap dikirim** → shipment tercipta dengan AWB → webhook `picked` masuk → status pembeli berubah → webhook `delivered` menyelesaikan order. Catat provider order ID, AWB, dan waktu tiap tahap.
4. Periksa settlement: ongkir pembeli, biaya estimasi, biaya aktual dari webhook `order.price`, selisih, dan margin clearing pada view `biteship_shipping_margin_report` lewat akses service/admin.

```sql
SELECT shipment_id, shipment_status, provider_status, fulfillment_mode,
       buyer_shipping_cost_rupiah, provider_cost_initial, provider_cost_final,
       cost_delta_rupiah, clearing_margin_rupiah, settled_at
FROM public.biteship_shipping_margin_report
ORDER BY created_at DESC LIMIT 10;
```

5. Setelah pilot stabil, aktifkan merchant berikutnya secara bertahap. Tidak ada flag global per-merchant selain `is_enabled` pada layanan merchant, jadi aktivasi bertahap dilakukan per merchant.

## Verifikasi pasca-deploy (checklist)

- [ ] Ketujuh bundle terpasang: 8 objek skema ada, RLS aktif, `cols_304 = 9`, `collection_method` ada.
- [ ] View margin tidak memiliki grant `authenticated`/`anon`.
- [ ] Ketiga Edge Function ACTIVE dengan `verify_jwt=false`.
- [ ] Smoke HTTP negatif sama seperti staging (probe webhook `200`, tanpa secret `401`, aksi tak dikenal `400`, tanpa sesi `401`).
- [ ] Katalog kurir terisi dan `admin_sync_couriers` membalas `synced > 0`.
- [ ] Webhook uji tercatat (`UNMATCHED` untuk order tak dikenal, atau `PROCESSED` untuk order pilot).
- [ ] Satu order pilot end-to-end selesai termasuk settlement dan margin.
- [ ] Log deploy, SHA release, ID perubahan, dan bukti backup tersimpan di tiket.

## Rollback

Rollback dibagi menjadi tiga tingkat. Pilih tingkat paling kecil yang menyelesaikan masalah. Jangan menjalankan rollback tingkat database untuk masalah yang cukup diselesaikan dengan flag. Urutan langkah di dalam tiap tingkat penting dan tidak boleh dibalik.

Prinsip yang berlaku untuk semua tingkat:

- Webhook yang sudah masuk selalu boleh selesai diproses. Mematikan flag tidak menghentikan webhook, dan itu disengaja. Shipment yang sudah tercipta di Biteship tetap harus bisa menerima status `picked`/`delivered` dan settlement agar uang pedagang dan pembeli tidak menggantung.
- Data settlement tidak pernah dihapus saat rollback. Biaya aktual, clearing ledger, dan reserve yang sudah terbentuk adalah catatan keuangan. Rollback menghentikan fitur ke depan, bukan menghapus sejarah keuangan.
- Trigger pada tabel `orders` tetap aktif selama rollback flag dan fungsi. Ketiga trigger itu (`orders_consume_marketplace_biteship_quote`, `orders_capture_biteship_shipping`, `orders_prevent_manual_biteship_handoff`) tidak berbahaya selama tidak ada order ekspedisi Biteship baru yang masuk, dan trigger handoff justru melindungi order Biteship lama yang belum selesai agar tidak ditandai terkirim manual.

### Tingkat 1 — Hentikan arus baru (paling sering)

Lakukan ketiga langkah berikut secara berurutan. Langkah 1 harus selesai sebelum langkah 2.

1. Hentikan webhook di sisi provider bila masalahnya berasal dari webhook. Nonaktifkan pendaftaran webhook di dashboard Biteship, atau rotasi `BITESHIP_WEBHOOK_SECRET` production ke nilai acak baru sehingga callback lama ditolak `401`. Rotasi secret lebih cepat daripada menunggu perubahan dashboard, tetapi callback sah yang sedang dalam perjalanan juga ikut tertolak. Event yang tertolak tidak hilang permanen bila provider melakukan retry setelah secret dipulihkan; bila provider tidak retry, status shipment dipulihkan lewat rekonsiliasi admin (`admin_reconcile_status`).
2. Setel `BITESHIP_RATES_ENABLED=false` dan `BITESHIP_SHIPMENTS_ENABLED=false` di project production. Quote tarif dan pembuatan shipment berhenti menerima permintaan baru dan membalas `503`.
3. Nonaktifkan layanan Biteship per merchant untuk merchant pilot bila masalah hanya terjadi pada merchant tertentu: setel `is_enabled=false` pada `merchant_biteship_services` milik merchant tersebut. Langkah ini menutup jalur checkout ekspedisi merchant itu tanpa mematikan merchant lain.

Keadaan akhir Tingkat 1: tidak ada quote atau shipment baru, shipment lama tetap bisa menerima webhook dan settlement, tabel dan trigger Biteship tetap ada dan tidak diubah.

### Tingkat 2 — Cabut Edge Function

Dipakai hanya bila fungsi itu sendiri bermasalah (misalnya loop error di log, respons menyimpang, atau kebocoran perilaku auth). Lakukan langkah berikut secara berurutan:

1. Lakukan Tingkat 1 sampai selesai. Fungsi tidak boleh dicabut selagi flag masih `true`, karena frontend dan checkout akan terus memanggil fungsi yang sedang dicabut.
2. Cabut hanya fungsi yang bermasalah. Urutan pencabutan yang aman adalah `biteship-shipping` dan `biteship-shipment` lebih dulu. Fungsi `biteship-webhook` dicabut paling akhir dan hanya bila webhook adalah sumber masalah, karena mencabut webhook menghentikan satu-satunya jalur status provider untuk shipment yang sudah tercipta.
3. Bila `biteship-webhook` dicabut, shipment yang sudah ada tidak menerima update status sampai fungsi dipulihkan atau admin melakukan rekonsiliasi manual. Catat daftar shipment terbuka pada saat pencabutan (query di bawah) untuk tindak lanjut rekonsiliasi setelah rollback.

```sql
SELECT id, order_id, status, provider_status, provider_order_id, waybill_id, updated_at
FROM public.marketplace_biteship_shipments
WHERE status IN ('CREATING', 'UNKNOWN', 'CREATED', 'NEEDS_REVIEW')
ORDER BY updated_at;
```

Keadaan akhir Tingkat 2: fungsi yang bermasalah tidak lagi melayani request, flag tetap `false`, data shipment dan settlement tetap utuh. Frontend menampilkan keadaan tidak pasti tanpa tombol kirim ulang untuk order Biteship yang terdampak, sesuai desain kartu pengiriman.

### Tingkat 3 — Pulihkan database

Dipakai hanya bila migrasi Fase 1 gagal di tengah atau meninggalkan skema tidak konsisten yang tidak bisa diperbaiki dengan migrasi lanjutan. Karena ketujuh bundle berjalan dalam transaksi terpisah per bundle, kegagalan pada bundle ke-n meninggalkan bundle 1 s.d. n−1 yang sudah terpasang dan bundle ke-n yang rollback penuh. Pilihan pemulihan, sesuai urutan preferensi:

1. Perbaiki penyebab kegagalan lalu jalankan ulang bundle yang gagal dan bundle sesudahnya. Ketujuh bundle idempotent, jadi menjalankan ulang bundle yang sudah sukses aman. Ini satu-satunya jalur Tingkat 3 yang boleh dijalankan tanpa persetujuan tambahan di luar jendela deploy.
2. Bila perbaikan tidak memungkinkan dalam jendela deploy, pulihkan snapshot production yang dibuat pada Fase 0. Konsekuensi: semua perubahan data sejak snapshot ikut hilang, termasuk transaksi non-Biteship yang tidak ada hubungannya dengan Biteship. Keputusan ini membutuhkan persetujuan tertulis pemilik perubahan, dicatat di tiket, dan hanya diambil bila dampak kehilangan data sejak snapshot sudah dihitung dan diterima.

Dilarang sebagai rollback: men-drop tabel, view, atau fungsi Biteship secara manual. Alasannya konkret. Drop tidak membersihkan tiga trigger pada tabel `orders`, sehingga `orders` tetap menunjuk fungsi Biteship yang sudah hilang. Drop juga menghapus clearing ledger dan reserve yang sudah terbentuk untuk shipment yang sudah dibayar, sehingga catatan keuangan rusak tanpa jalur pemulihan. Bila suatu saat skema Biteship benar-benar harus dicabut permanen, itu adalah pekerjaan dekomisioning terpisah yang membutuhkan migrasi khusus (drop trigger lebih dulu, selesaikan settlement terbuka, baru drop tabel), bukan langkah rollback dalam jendela deploy.

Setelah rollback tingkat berapa pun, dokumentasikan di tiket: waktu, tingkat yang dipakai, alasan, status flag dan secret terakhir, daftar shipment terbuka bila Tingkat 2 atau 3 dipakai, dan hasil verifikasi keadaan akhir dengan query Fase 1. Jangan menyatakan rollback selesai sebelum verifikasi itu cocok dengan keadaan akhir yang diharapkan pada tingkat yang dipakai.

## Perbedaan penting staging vs production

| Aspek | Staging | Production |
|---|---|---|
| Project ref | `oinpwkiztwthtefsrvdo` (`Sadesa-Staging`) | `xqdbnlcvboelvkdotilj` (`Sadesa`) |
| Skema Biteship awal | Fondasi 297–301 sudah ada sebelum bundle 304/305 | Kosong. Wajib 297–301 lalu 304–305. |
| Katalog kurir | 84 layanan aktif (hasil sinkronisasi staging) | Kosong sampai Fase 3 dijalankan. |
| API key Biteship | Kunci sandbox/test | Kunci production, saldo dan aktivasi kurir terpisah. |
| Webhook secret | Nilai staging | Nilai baru khusus production. |
| Flag aktivasi | Mengikuti konfigurasi staging yang ada | Mulai `false`, dibuka bertahap pada Fase 6 dan 7. |
| Cara deploy DB | `scripts/deploy-supabase-staging.sh` (semua bundle) | Prosedur Fase 1 dokumen ini (hanya 7 bundle Biteship, satu per satu). |
| Cara deploy fungsi | MCP/CLI ke ref staging | CLI ke ref production; skrip staging tidak men-deploy fungsi Biteship sama sekali. |

## Masalah yang pernah terjadi dan pelajarannya

Pengalaman deploy staging 26 Desember 2026 memberikan tiga pelajaran yang sudah tercermin di prosedur ini:

1. Bundle 305 ditolak `CREATE OR REPLACE` karena nama parameter fungsi lama (`marketplace_expedition_shipping_quote`) berbeda dan urutan kolom view margin berbeda dari definisi baru. Perbaikan: `DROP ... IF EXISTS` di awal bundle 305 dan pembaruan hash manifest. Production yang masih kosong justru tidak terkena masalah ini untuk pembuatan pertama, tetapi replay bundle tetap aman karena perbaikan itu sudah ada.
2. Skrip deploy staging resmi tidak men-deploy fungsi Biteship. Deploy fungsi harus dilakukan eksplisit per fungsi. Dokumen ini mempertahankan langkah eksplisit itu untuk production.
3. RPC `consume_biteship_rate_limit` menolak bucket key yang bukan hex 64 karakter. Itu perilaku yang benar (fungsi menghitung bucket dengan HMAC SHA-256). Jangan melonggarkan validasi ini saat production.

## Lampiran A — Perintah verifikasi cepat

Validasi repo:

```bash
python3 scripts/validate-bootstrap-bundles.py
bash scripts/validate-migrations.sh
sha256sum supabase/bootstrap/305_20261226160000_biteship_shipment_ux_fixes.sql
# harus sama dengan 447d8dff42a152d9b2dae9c5a67fed7e5deefff7fe047b46ce24804d306eb51d
```

Status fungsi production:

```bash
supabase functions list --project-ref xqdbnlcvboelvkdotilj
```

## Lampiran B — Smoke test staging (prosedur yang dipakai 26 Desember 2026)

Prosedur ini dijalankan terhadap `Sadesa-Staging` untuk membuktikan kesiapan sebelum production. Semuanya non-destruktif: uji RPC dibungkus transaksi `BEGIN; ... ROLLBACK;`.

1. Skema: 7 tabel + 1 view ada, RLS aktif, 9 kolom 304, `collection_method` ada, isi fungsi `notify_*`/`process_*`/`marketplace_expedition_shipping_quote` versi 305.
2. Grant: view margin hanya `service_role`/`postgres`, tanpa `authenticated`/`anon`. Policy: shipments oleh pihak terkait, attempts dan ledger khusus admin.
3. Data: katalog kurir terisi (staging: 84 aktif), layanan merchant aktif terhitung.
4. RPC guard (rollback): `notify_biteship_shipment_event` → `shipment_not_found`; `process_marketplace_biteship_webhook` order tak dikenal → `matched:false`, delivery sama → `duplicate:true`; `consume_biteship_rate_limit` bucket valid → `true`, tidak valid → `false`; `merchant_confirm_biteship_ready` tanpa profil → `42501`; `admin_reconcile_biteship_shipment` non-admin → `42501`; `marketplace_expedition_shipping_quote` payload kosong → `22023`.
5. HTTP: `biteship-shipping` GET `405`, aksi tak dikenal `400`, payload rates invalid `400`, admin tanpa sesi `403`; `biteship-shipment` tanpa/invalid bearer `401`; `biteship-webhook` probe kosong `200`, tanpa secret `401`, secret salah `401`.

Hasil staging 26 Desember 2026: semua lolos. Jalur sukses end-to-end dengan sesi merchant/admin asli tetap merupakan uji manual terpisah di staging sebelum production (lihat Prasyarat).

## Lampiran C — Referensi file

- Fitur dan konfigurasi: `docs/biteship-shipment-ux.md`
- Bundle: `supabase/bootstrap/297_*.sql` s.d. `301_*.sql`, `304_*.sql`, `305_*.sql`, `supabase/bootstrap/manifest.json`
- Fungsi: `supabase/functions/biteship-shipping/index.ts`, `supabase/functions/biteship-shipment/index.ts`, `supabase/functions/biteship-webhook/index.ts`, `supabase/functions/_shared/cors.ts`
- Konfigurasi fungsi: `supabase/config.toml` (entri `biteship-shipping`, `biteship-shipment`, `biteship-webhook`, semuanya `verify_jwt = false`)
- Skrip staging: `scripts/deploy-supabase-staging.sh`, `scripts/validate-bootstrap-staging.sh`, `scripts/validate-bootstrap-bundles.py`, `scripts/validate-migrations.sh`
- Skrip production yang ada (khusus migrasi 180, bukan untuk Biteship): `scripts/deploy-supabase-production.sh`
- Frontend: `src/components/order/BiteshipShipmentCard.tsx`, `src/components/admin/BiteshipOperationsPanel.tsx`, `src/lib/biteshipShipmentStatus.ts`, `src/pages/OrderTrackingPage.tsx`, `src/pages/merchant/MerchantOrdersPage.tsx`, `src/pages/admin/AdminFinancePage.tsx`
