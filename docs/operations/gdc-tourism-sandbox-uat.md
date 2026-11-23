# Runbook Verifikasi Sandbox dan UAT — Pembayaran GDC Wisata

**Status dokumen:** prosedur dan checklist UAT; bukan bukti bahwa sandbox provider sudah lulus.
**Implementasi acuan:** branch `desa-wisata`, commit `1c4c0c75` (cek ulang sebelum menjalankan).
**Cakupan:** transaksi booking paket wisata melalui QRIS MPM GDC di project Supabase staging dan environment GDC sandbox.
**Larangan:** jangan arahkan test ke project/provider production, jangan masukkan secret ke shell history/Git/log, dan jangan menganggap QR preview sebagai pembayaran.

## 1. Hasil readiness saat runbook ini ditulis

Belum ada UAT provider atau database yang dijalankan. Execution environment pengembangan tidak memiliki URL/kunci Supabase staging, kredensial sandbox GDC, `psql`, Supabase CLI, atau Deno. Karena itu tidak ada bukti migration 158 diterapkan, Edge Function terdeploy, QR dibuat, atau status settlement berhasil.

Implementasi saat ini menguji jalur pembayaran untuk booking `CONFIRMED` dan `UNPAID`. Settlement mengubah `tourism_bookings.payment_status` menjadi `PAID`; implementasi **belum menerbitkan tiket atau menyediakan check-in**, sehingga UAT pembayaran bukan UAT perjalanan penuh. Rekonsiliasi GDC wisata hanya berjalan saat buyer memanggil status; belum ada worker wisata untuk buyer yang menutup halaman. Timeout create yang membuat hasil provider tidak diketahui tetapi belum menyimpan `reference_no` tidak dapat direkonsiliasi otomatis. Perilaku tersebut adalah blocker produksi.

## 2. Batas aman dan kontrol environment

Semua langkah provider harus menggunakan akun/kredensial sandbox dari GDC dan project Supabase **staging yang sudah diverifikasi independen**. Fungsi wisata juga menolak host selain `neo-sandbox-api.gdc.co.id` dan mensyaratkan Edge Function secret `TOURISM_GDC_SANDBOX_ENABLED=true`; setting database `tourism_gdc_settings.enabled` default `false`. Kedua gate harus disetel hanya oleh operator staging yang berwenang, setelah persetujuan internal dan verifikasi target. Jangan set gate/secret pada production sebagai bagian UAT.

Konfirmasi sebelum test:

- Project ref dan `VITE_SUPABASE_URL` adalah staging yang sama; gunakan data sintetis dan akun buyer/admin khusus UAT.
- Database staging telah menjalankan bootstrap canonical sampai 158 **melalui prosedur staging yang disetujui**, termasuk 156–157. Script staging sekarang menerapkan seluruh bundle; jangan menjalankannya tanpa tinjauan risiko dan staging DB URL yang benar.
- `verify_jwt = true` untuk `gdc-tourism-payment`; function versi commit yang diuji sudah dideploy ke project staging.
- Runtime secret Supabase managed tersedia; secret GDC yang dipasang adalah khusus sandbox. Pastikan host di `GDC_API_BASE_URL` tetap sandbox.
- Pemilik product/finance/ops telah memilih model beneficiary sandbox dan memverifikasi MID/account sandbox melalui GDC. Jangan membuat mapping dari nama desa atau mengisi MID dummy.
- Mapping sandbox untuk desa UAT aktif dan diverifikasi melalui proses admin yang disetujui. Tidak ada UI admin mapping yang dikirim dalam implementasi ini; seeding/manual SQL adalah langkah operator staging, dicatat, dan direview dua orang.
- Aktifkan `TOURISM_GDC_SANDBOX_ENABLED` dan setting DB `enabled` hanya untuk window pengujian yang disetujui; catat siapa yang mengubah dan kapan. Matikan kembali setelah UAT.
- Jika skenario membayar QR sandbox memerlukan aplikasi/akun tester GDC, gunakan instrumen sandbox dari GDC saja. Jangan gunakan rekening, kartu, e-wallet atau dana produksi.

### Pemeriksaan database read-only

Jalankan hanya terhadap koneksi staging yang telah diverifikasi. Query ini tidak mencetak nomor akun/credential:

```sql
select singleton, enabled, environment
from public.tourism_gdc_settings;

select environment, status, count(*) as mapping_count
from public.tourism_gdc_village_accounts
group by environment, status
order by environment, status;

select to_regclass('public.gdc_tourism_payments') as tourism_ledger,
       to_regprocedure('public.start_gdc_tourism_payment(uuid,uuid,uuid,uuid)') as start_rpc,
       to_regprocedure('public.record_gdc_tourism_qr_result(uuid,text,text,text,boolean)') as qr_result_rpc,
       to_regprocedure('public.settle_gdc_tourism_payment(uuid,uuid,text,uuid,text,numeric,timestamp with time zone)') as settle_rpc;

select c.relname, c.relrowsecurity
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('gdc_tourism_payments','tourism_gdc_village_accounts','tourism_gdc_settings')
order by c.relname;

select has_function_privilege('authenticated',
  'public.settle_gdc_tourism_payment(uuid,uuid,text,uuid,text,numeric,timestamp with time zone)', 'EXECUTE')
  as authenticated_can_settle,
       has_function_privilege('service_role',
  'public.settle_gdc_tourism_payment(uuid,uuid,text,uuid,text,numeric,timestamp with time zone)', 'EXECUTE')
  as service_role_can_settle;
```

Harapan: semua relation/function ditemukan, RLS aktif pada tabel ledger/settings/mapping, `authenticated_can_settle=false`, dan `service_role_can_settle=true`. Saat gate belum disetujui, setting tetap `enabled=false`. Catat hasil tanpa connection string atau data beneficiary.

## 3. Data fixture UAT

Buat melalui UI/RPC staging yang normal, bukan insert manual status transaksi:

1. Desa dummy/UAT dengan satu mapping GDC sandbox yang telah diverifikasi.
2. Paket aktif dengan harga whole IDR, satu slot tanggal mendatang, dan kapasitas yang cukup.
3. Buyer A terautentikasi dan booking baru berstatus `PENDING`/`UNPAID`.
4. Booking kedua yang admin-konfirmasi menjadi `CONFIRMED`/`UNPAID` untuk jalur bayar.
5. Buyer B berbeda untuk tes ownership.
6. Jangan menggunakan booking produksi, PII nyata, atau tabel order marketplace sebagai fixture.

Simpan daftar ID booking, desa, waktu, versi frontend/function, dan hasil akhir secara internal dengan akses terbatas. Jangan simpan QR payload penuh, access token, authorization headers, secret, private key, atau account number lengkap pada laporan.

## 4. Matriks UAT

Untuk setiap kasus isi kolom **Hasil aktual**, **Pass/Fail**, **waktu UTC**, **operator**, dan **referensi bukti yang sudah disanitasi**. Setiap skenario provider yang tidak dijalankan harus berstatus `NOT RUN`, bukan `PASS`.

| ID | Skenario dan langkah | Hasil yang diharapkan |
|---|---|---|
| PRE-01 | Verifikasi project ref staging, URL browser, host sandbox, deployment commit, flag, mapping, serta migration objects sebelum transaksi. | Semua berasal dari staging; host bukan production; tidak ada secret ditampilkan. Jika identitas project/host meragukan, hentikan UAT. |
| AUTH-01 | Panggil function tanpa bearer token atau dengan JWT invalid. | Ditolak 401 oleh gateway/handler; tidak ada row attempt dan tidak ada call GDC. Catat status/body tanpa header. |
| OWN-01 | Buyer B mencoba create/status untuk booking Buyer A. | Tidak ada payment/QR yang dapat dibaca atau dibuat; tidak ada provider call. |
| STATE-01 | Buyer membuat QR untuk booking `PENDING`, `CANCELLED`, `EXPIRED`, atau yang sudah `PAID`. | Ditolak; ledger dan provider tidak berubah. Hanya `CONFIRMED` + `UNPAID` yang boleh create. |
| GATE-01 | Dengan persetujuan operator staging, uji setting DB disabled dan secret flag disabled secara terpisah. | Function menolak 409 sebelum provider request. Setel ulang ke keadaan disetujui sesudah test. Jangan mengubah setting production. |
| MAP-01 | Uji mapping tidak ada/nonaktif/tidak terverifikasi untuk desa test. | Create ditolak; browser tidak menerima MID/account; tidak ada provider call. |
| CREATE-01 | Create satu pembayaran untuk booking confirmed melalui halaman buyer. | Satu row ledger wisata `PENDING`; nominal IDR sama persis dengan total booking; QR dan reference berasal dari GDC sandbox; `orders` dan ledger marketplace tidak berubah. |
| IDEM-01 | Klik create dua kali cepat dan ulangi setelah refresh halaman. | Maksimal satu active attempt; response mengembalikan payment/reference/QR yang sama; tidak ada attempt provider aktif ganda. Catat apakah kontrak external-ID GDC memastikan deduplikasi saat response pertama timeout. |
| STATUS-01 | Periksa status QR yang belum dibayar. | GDC response identity/reference/service code cocok; status tetap pending; polling lebih cepat dari throttle tidak menghubungi provider berulang. |
| PAID-01 | Bayar QR menggunakan hanya metode pembayaran uji GDC sandbox yang disetujui. Query status berulang sampai terminal. | Provider melaporkan status paid (`00`), reference/external/partner ID cocok, currency IDR dan nominal tepat; ledger wisata dan booking `payment_status` berubah ke `PAID` satu kali. Ulang query tidak menduplikasi. Order marketplace tidak berubah. |
| FAIL-01 | Gunakan skenario reject/failed resmi sandbox GDC, bila tersedia. | Tidak ada status paid; tidak ada settlement marketplace; kuota/status booking mengikuti kebijakan yang disetujui dan tidak tertandai lunas. |
| EXP-01 | Biarkan QR melewati expiry tanpa membayar, lalu query status. | Status menjadi expired secara aman; booking tidak menjadi paid; UI tidak menawarkan QR baru secara otomatis. Pastikan kapan kapasitas booking/hold dilepas—flow booking hold saat ini 24 jam dan belum diselaraskan otomatis ke TTL QR 15 menit. |
| LATE-01 | Bila GDC sandbox memungkinkan: bayar sesudah window payment/hold yang disetujui, lalu query. | Payment `PAID_REVIEW`, booking tidak auto-paid/confirmed ulang, ada alasan review, buyer mendapat instruksi bantuan. Tidak ada tiket (ticket issuance belum tersedia). |
| MISMATCH-01 | Gunakan simulator/mocked response staging yang terkontrol untuk amount/currency/reference mismatch; jangan memanipulasi transaksi dana nyata. | Status tidak menjadi paid; state masuk review/error aman; booking tidak berubah; bukti mencakup log tersanitasi. |
| TIMEOUT-01 | Simulasikan provider timeout saat create dan saat query menggunakan proxy/mock yang disetujui. | Query timeout tetap `UNKNOWN`, bukan paid/failed; tidak membuat QR ganda. Jika create sukses di provider tapi response hilang, pastikan cara rekonsiliasi berdasarkan partner/external reference tersedia. **Saat ini tidak ada recovery otomatis jika reference belum tersimpan; kasus ini blocker sampai kontrak/provider lookup diuji dan runbook manual dibuat.** |
| DB-01 | Coba panggil settlement RPC sebagai authenticated user biasa dan ubah payment ledger melalui anon/authenticated API. | Ditolak karena privilege/RLS; hanya service role yang dapat menyelesaikan pembayaran atau menulis ledger. |
| LOG-01 | Review log function dan response UI untuk create, pending, paid, mismatch, dan failure. | Tidak ada Authorization/JWT, access token, client secret, private key, QR payload penuh, nomor beneficiary lengkap, atau PII. |
| REG-01 | Jalankan smoke/regression GDC marketplace staging pada fixture order yang disetujui, terpisah dari fixture tourism. | Marketplace create/status/settlement tetap normal dan memakai ledger/order marketplace; tidak mengubah booking wisata. |
| ROLLBACK-01 | Matikan flag sandbox setelah test; query status untuk payment yang sudah dibuat tetap dapat direkonsiliasi sesuai kebijakan operator. | Create baru ditolak; tidak menghapus ledger; status open diselesaikan secara aman. Jangan deploy rollback yang memutus reconciliation open references. |

## 5. Bukti yang harus disimpan

Artefak UAT yang disetujui sebaiknya mencatat:

- commit SHA, versi/deployment Edge Function dan build frontend;
- project ref staging (non-secret), tanggal/waktu UTC, operator dan reviewer;
- status hasil setiap ID kasus di atas, bukan hanya jumlah tes;
- reference provider yang dimasking, response code/provider status, amount/currency, payment ID aplikasi, dan hasil query ledger;
- output query readiness yang tidak mengandung account number;
- screenshot UI yang menutup identitas/QR, log function yang disanitasi, serta hasil test marketplace terpisah;
- daftar `NOT RUN`, exception, incident dan keputusan owner.

Jangan mengunggah QR/payment payload aktif ke issue umum, chat, dokumentasi repo, atau bukti yang dapat diakses publik. QR sandbox dapat tetap sensitif terhadap transaksi uji sampai kedaluwarsa.

## 6. Kriteria kelulusan dan keputusan go/no-go

### Lulus “Sandbox payment flow” hanya jika

- database staging menegaskan migration 156–158 dan grant/RLS/unique index sesuai;
- create, status pending, paid valid, duplicate query, expiry, failure, negative authorization, mismatch/timeout test, log redaction, dan marketplace regression selesai serta dibuktikan;
- nominal/reference/currency cocok pada database dan GDC sandbox; tidak ada settlement silang antar-domain;
- fitur flag dimatikan setelah UAT dan seluruh anomali mempunyai owner serta rencana penanganan.

### Tidak sama dengan “siap pilot/produksi”

Walaupun sandbox payment flow lulus, **jangan** nyatakan sistem siap pilot/produksi sebelum beneficiary dan aliran dana disetujui Product/Finance/Ops, reconciler asynchronous dan penanganan create-unknown siap, UI/operasi refund/manual review tersedia, tiket/check-in dibangun dan diuji, runbook support/monitoring/kill switch disetujui, serta UAT desa ditandatangani. Migration 158 dan function harus dilalui melalui deployment staging resmi; tidak ada perubahan production dari runbook ini.

## 7. Keputusan dan blocker yang terbuka

| ID | Blocker/keputusan | Owner | Status saat ini |
|---|---|---|---|
| B-01 | Environment Supabase staging, runtime deployment, dan akses PostgreSQL staging | Platform/DevOps | Tidak tersedia di execution sandbox; belum diverifikasi. |
| B-02 | Kredensial dan akun/metode GDC sandbox; dokumentasi duplicate/idempotency dan lookup setelah timeout create | Finance/GDC/Backend | Tidak tersedia; belum ada request provider. |
| B-03 | Model beneficiary per desa vs merchant/operator induk + payout | Product/Finance/Ops | Belum diputuskan; mapping dilarang diisi sebelum verifikasi. |
| B-04 | Pemilik setting DB dan secret flag sandbox, prosedur approval dan penonaktifan | Platform/Security | Belum diset; kedua gate harus tetap false sampai staging window disetujui. |
| B-05 | Worker query/reconciliation tourism dan alert backlog payment unknown | Backend/Operations | Belum ada; polling buyer saja tidak cukup untuk reliabilitas produksi. |
| B-06 | Tiket, check-in, refund, manual review workflow, dan status operasi | Product/Backend/Ops | Belum termasuk implementasi pembayaran fase ini. |
| B-07 | Masa berlaku QR 15 menit dibanding booking capacity hold 24 jam dan kebijakan rebook/refund | Product/Ops/Finance | Belum diselaraskan; perlu keputusan sebelum expiry UAT dinyatakan lulus. |

**Status keseluruhan saat ini: BLOCKED / NOT RUN.** Lingkungan pengembangan tidak memiliki akses untuk menjalankan UAT. Jangan ubah status menjadi `PASS` sampai bukti tiap kasus dan persetujuan owner tersedia.
