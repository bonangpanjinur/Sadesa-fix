# Runbook UAT staging — GDC wisata SaDesa

**Status:** siap dijalankan setelah staging credential dan akses database tersedia. Dokumen ini tidak mengaktifkan production, tidak mengubah scheduler production, dan tidak memuat nilai secret.

## Tujuan dan batasan

UAT ini memverifikasi booking wisata, beneficiary per desa, QRIS dinamis GDC sandbox, recovery asynchronous, settlement idempoten, audit trail, dan isolasi dari marketplace Merchant. Semua transaksi hanya memakai endpoint GDC sandbox dan amount uji yang disetujui Finance/Ops.

Jangan menjalankan langkah mutasi sebelum migration 209 tersedia di staging, mapping beneficiary sandbox diverifikasi, dan owner UAT menyetujui test amount. Jangan pernah memakai `orders`, `gdc_qris_mpm_payments`, ledger Merchant, atau settlement marketplace untuk fixture wisata.

## Prasyarat wajib

1. Staging Supabase project dan branch commit `7d4dc25f90fd4e1464af00e83a2bbadf532eda80` sudah dideploy.
2. Migration bootstrap tervalidasi dan migration `209_20261129141000_tourism_gdc_beneficiary_policy.sql` sudah dijalankan di staging. Catat migration result dan timestamp.
3. Edge Functions `gdc-tourism-payment` dan `gdc-tourism-reconcile` sudah dideploy dari commit yang sama.
4. Secret staging diset pada Edge Functions, bukan di frontend atau repository: `GDC_API_BASE_URL` ke host sandbox, `GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY`, `GDC_PARTNER_ID`, `SUPABASE_SERVICE_ROLE_KEY`, dan `CRON_SECRET`.
5. `TOURISM_GDC_SANDBOX_ENABLED=false` sampai mapping desa uji aktif dan smoke test GDC selesai. Function payment juga mensyaratkan `tourism_gdc_settings.enabled=true` sebelum create QR.
6. Satu desa uji, satu paket aktif, satu tanggal inventory mendatang, satu buyer staging, satu admin/Ops reviewer, dan GDC sandbox account/MID yang disetujui tersedia.
7. Finance/Ops menyetujui amount uji, expected beneficiary, prosedur reversal/refund sandbox, serta kontak eskalasi.

## Persiapan dan bukti awal

Catat hanya identifier yang aman: `village_id`, `package_id`, `booking_id`, `payment_id`, reference GDC, timestamp, status, dan hasil verifikasi. Jangan menyalin private key, client secret, account number, QR content, access token, atau bearer token ke tiket UAT.

```sql
-- Read-only baseline. Jalankan memakai role staging yang berwenang.
select singleton, enabled, environment, updated_at
from public.tourism_gdc_settings;

select village_id, environment, status, verified_by, verified_at
from public.tourism_gdc_village_accounts
where village_id = '<TEST_VILLAGE_UUID>';

select id, booking_id, village_id, attempt, status, amount, currency,
       reference_no, expires_at, paid_at, review_reason, refund_status
from public.gdc_tourism_payments
where village_id = '<TEST_VILLAGE_UUID>'
order by created_at desc
limit 20;
```

Sebelum enable sandbox, pastikan mapping memakai environment `SANDBOX`, status `ACTIVE`, `verified_by` dan `verified_at` terisi. Enable hanya melalui admin RPC setelah mapping dan smoke test disetujui; jangan melakukan direct update pada tabel mapping/settings.

## Test matrix

| ID | Skenario | Langkah inti | Expected result | Bukti |
|---|---|---|---|---|
| UAT-01 | Beneficiary isolation | Buat booking desa uji dan create payment tanpa mengirim MID/account dari browser | Payment menyimpan `village_id` booking; function mengambil mapping desa tersebut; response browser tidak memuat MID/account | request redacted, payment row |
| UAT-02 | QR create dan buyer menutup halaman | Create QR, simpan `payment_id`/reference, tutup halaman tanpa polling; panggil worker dengan cron secret | Payment tetap `PENDING`; worker dapat query/settle; tidak ada attempt kedua otomatis | worker summary, audit event |
| UAT-03 | QR 15 menit vs booking 24 jam | Biarkan QR attempt expired tetapi booking deadline belum lewat; create ulang | Attempt lama `EXPIRED`; booking tidak expired; create menghasilkan attempt baru; expiry tidak melewati booking deadline | booking/payment rows |
| UAT-04 | Unknown recovery | Simulasikan timeout setelah create atau set fixture `UNKNOWN` dengan reference yang valid; jalankan worker | Tidak ada duplicate QR; worker query identity yang sama; valid paid menjadi settlement, hasil tidak pasti tetap `UNKNOWN` | payment history, worker summary |
| UAT-05 | Provider failure | Gunakan sandbox transaction yang provider laporkan status gagal | `PENDING`/`UNKNOWN` menjadi `FAILED`; tidak ada tiket; tidak ada attempt otomatis baru | payment row, audit |
| UAT-06 | Valid paid | Bayar amount uji dari channel sandbox yang disetujui; jalankan status/worker | Currency `IDR`, amount, identity cocok; RPC settlement membuat payment `PAID`, booking `PAID`; tiket hanya terbit lewat alur tiket yang sah | GDC reference, payment/booking/ticket |
| UAT-07 | Duplicate settlement | Jalankan worker dua kali pada payment paid yang sama atau retry request | Tidak menggandakan booking paid, tiket, audit settlement, atau attempt; hasil RPC tetap idempoten | dua worker summaries, counts |
| UAT-08 | Amount mismatch | Gunakan response/fixture provider dengan amount berbeda | Tidak menjadi `PAID`; payment `PAID_REVIEW`; tidak menerbitkan tiket; review reason tercatat | payment row, audit |
| UAT-09 | Currency mismatch | Gunakan response/fixture currency selain `IDR` | Tidak menjadi `PAID`; payment `PAID_REVIEW`; tidak ada tiket | payment row, audit |
| UAT-10 | Identity mismatch | Gunakan reference/partner reference/external id/service code yang berbeda | Tidak menjadi `PAID`; provider success masuk `PAID_REVIEW`; tidak ada tiket | logs redacted, payment/audit |
| UAT-11 | Late payment | Setelah QR/booking deadline, gunakan provider success dengan `paidTime` terlambat; jalankan worker | Settlement mengembalikan `PAID_REVIEW`; tidak menerbitkan tiket otomatis; owner Finance/Ops menerima case | payment row, audit, case |
| UAT-12 | Booking expired | Biarkan hold 24 jam lewat atau gunakan controlled staging clock/fixture | Booking `EXPIRED`, kapasitas dilepas, attempt non-paid ditutup; late provider success tetap review | booking/inventory/payment rows |
| UAT-13 | Admin guard | Coba akses mark-paid/refund sebagai admin desa dan buyer | Ditolak; hanya Finance/Ops workflow yang dapat menyelesaikan review/refund | API/RPC error |
| UAT-14 | Merchant isolation | Jalankan seluruh UAT dan bandingkan snapshot tabel Merchant sebelum/sesudah | Tidak ada row baru/perubahan pada `orders`, `gdc_qris_mpm_payments`, ledger/settlement Merchant akibat UAT wisata | before/after hashes/counts |

## Menjalankan worker secara manual di staging

Scheduler belum perlu diaktifkan untuk UAT. Jalankan satu request manual dari runner yang memiliki secret melalui secret store; jangan menaruh secret pada shell history atau log CI.

```bash
curl -sS -X POST "$STAGING_RECONCILE_URL" \
  -H 'Content-Type: application/json' \
  -H "x-cron-secret: $CRON_SECRET"
```

Expected response memiliki `status` `OK` atau `PARTIAL`, serta `checked`, `claimed`, `settled`, `failed`, `review`, `pending`, `skipped`, `errors`, dan `errorCategories`. Untuk timeout/query error, row `PENDING` harus dipertahankan atau diubah menjadi `UNKNOWN`; worker tidak boleh membuat attempt baru.

## Verifikasi audit dan isolasi

```sql
select event_type, from_status, to_status, payment_id, booking_id,
       village_id, created_at, metadata
from public.tourism_gdc_audit_events
where village_id = '<TEST_VILLAGE_UUID>'
order by created_at desc
limit 100;

-- Jalankan sebelum dan sesudah UAT; hanya untuk membuktikan isolasi.
select 'orders' as table_name, count(*) as row_count from public.orders
union all
select 'gdc_qris_mpm_payments', count(*) from public.gdc_qris_mpm_payments;
```

Jangan memasukkan MID, account number, QR content, credential, atau token ke `metadata`, screenshot, test report, atau issue tracker.

## Kriteria lulus dan rollback

UAT lulus bila seluruh skenario UAT-01 sampai UAT-14 memiliki bukti, tidak ada payment valid yang salah menjadi `PAID_REVIEW`, tidak ada payment ambiguous yang menjadi `PAID`, tidak ada tiket ganda, mapping beneficiary konsisten dengan desa booking, dan snapshot Merchant tidak berubah.

Jika ada kegagalan: matikan `tourism_gdc_settings.enabled` melalui admin RPC, hentikan scheduler staging, simpan identifier payment yang terdampak, jangan mengubah row payment secara manual, dan eskalasikan ke Finance/Ops/Engineering. Semua payment `UNKNOWN` atau `PAID_REVIEW` harus tetap berada di antrean review; jangan mengulang pembayaran customer.

Setelah UAT lulus, minta approval tertulis untuk mengaktifkan pilot terbatas. Jangan menggunakan hasil staging sebagai persetujuan production dan jangan mengaktifkan production endpoint/credential melalui runbook ini.
