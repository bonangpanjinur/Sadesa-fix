# Audit kode payout GDC pada branch staging

**Tanggal:** 18 Desember 2026  
**Branch:** `staging`  
**Scope:** kode, migration, UI admin/merchant, dan regression contract test. Tidak ada transfer GDC atau perubahan gate yang dilakukan.

> **Pembaruan kebijakan (22 Desember 2026):** payout B2B tidak memakai PIN internal admin Sadesa. Migration 280 sudah mengembalikan RPC tanpa PIN; migration 287 di branch ini menghapus helper dan tabel hash PIN. Migration 287 belum diterapkan ke database. Temuan berikutnya tentang PIN merekam kondisi saat audit 18 Desember, bukan prasyarat aktif.

## Status staging

Branch `staging` memiliki pemisahan yang benar antara simulasi dan payout live. Migration `236_20261218100000_disable_staging_live_withdrawal_requests.sql` memaksa `withdrawal_requests_enabled=false` dan `gdc_payout_enabled=false`. Script `deploy-supabase-staging.sh` hanya mengaktifkan `staging_simulation_requests_enabled=true` dan tidak membuka live withdrawal.

Simulasi merchant masuk ke `staging_payout_simulation_requests`. Request tersebut tidak membuat row `payout_withdrawals`, tidak menulis `payout_ledger`, dan tidak memanggil GDC. Riwayat simulasi ditulis ke `staging_payout_simulation_events` melalui trigger.

## Hasil regression suite

Perintah yang dijalankan:

```bash
bash scripts/test-payout-staging.sh --dry-run
```

Pada pemeriksaan awal terdapat **58 test lulus dan 2 test gagal** dari 9 test file. Dua copy UI yang tidak sinkron kemudian diselaraskan tanpa mengubah alur payout. Regression suite diulang dan sekarang menghasilkan **60/60 test lulus** dari 9 test file. `pnpm build`, migration validation, dan bootstrap validation juga lulus.

Dua kegagalan berada di `src/test/payoutUiMigration.contract.test.ts`:

1. Test katalog bank masih mencari teks `Pilihan bank diambil dari katalog resmi`, sementara UI memakai wording lain.
2. Test inquiry masih mencari teks `Pemeriksaan ini tidak mengirim transfer.`, sementara UI memakai wording yang berbeda pada mode simulasi dan mode live.

Kedua kegagalan tersebut adalah ketidaksesuaian contract test dengan copy UI, bukan bug pada gate atau bukti request GDC. Copy katalog bank dan inquiry kini eksplisit serta contract test sudah green.

Test authorization terpisah juga menghasilkan **27 lulus dan 2 gagal**. Kegagalannya menunjukkan bahwa `AdminWithdrawalsPage.tsx` belum memiliki action `start_authorization` dan instruksi `Masukkan PIN hanya pada halaman resmi GDC`. Ini menjadi blocker hanya jika staging akan menguji flow B2B2C customer authorization. Flow tersebut belum terhubung ke UI admin.

## Temuan kode staging

### 1. Live gate staging tertutup

`gdc_payout_enabled` dan `withdrawal_requests_enabled` dipaksa `false` oleh migration staging. Ini sesuai tujuan staging aman. `gdc-payout` juga memiliki gate environment `GDC_PAYOUT_SUBMIT_ENABLED`, sehingga membuka UI tidak cukup untuk mengirim transfer.

### 2. Simulasi memiliki batas data yang baik

RPC simulasi hanya menyimpan empat digit terakhir rekening. RLS mengizinkan merchant melihat request miliknya dan admin melihat antrean. RPC review hanya menerima `APPROVE` atau `REJECT`, menolak review ulang, dan membutuhkan alasan 5–300 karakter saat menolak.

### 3. Alur admin live belum dipakai oleh staging

`AdminWithdrawalsPage.tsx` tetap memuat tabel `payout_withdrawals` dan menyediakan action live `APPROVE`, `PROCESS`, inquiry, submit, dan reconciliation. Di staging, database gate mencegah proses live. UI simulasi memakai RPC yang berbeda dan ditampilkan pada kartu antrean terpisah.

### 4. Maker-checker dan kontrol PIN lama (temuan historis)

Pada saat audit 18 Desember, migration `228_20261216180000_admin_payout_pin_security.sql` mengharuskan PIN enam digit untuk `APPROVE` dan `PROCESS`, menyimpan bcrypt hash, dan mengunci PIN setelah lima kegagalan selama 15 menit. Ketentuan tersebut disupersesi oleh migration `280_20261220150000_process_payout_without_admin_pin.sql`; migration `287_20261222100800_admin_payout_pin_cleanup.sql` menghapus helper dan tabel hash PIN. Cleanup masih berupa perubahan repository dan belum diterapkan ke database. Maker-checker tetap dicatat oleh migration `225_20261208090000_merchant_gdc_payout_safety_contract.sql` dan guard trigger terkait.

### 5. `PAID` tetap dibatasi evidence provider

Trigger merchant menolak status `PAID` jika tidak ada attempt GDC berstatus `SUCCEEDED` dengan nominal dan reference provider yang cocok. RPC reconciliation menulis ledger dengan idempotency key. Source ini aman untuk staging karena gate live tetap tertutup.

### 6. Admin UI tidak mengambil nomor rekening penuh

Query admin withdrawal hanya mengambil metadata tujuan tanpa `destination_account`. Detail UI menggunakan label `Nomor rekening disembunyikan`. Webhook dan Edge Function tetap membutuhkan nomor rekening server-side untuk validasi provider.

## Temuan yang perlu diperbaiki sebelum staging dinyatakan green

| Prioritas | Temuan | Tindakan |
|---|---|---|
| Selesai | Regression suite gagal 2 test karena contract test dan copy UI tidak sinkron. | Copy UI diselaraskan. `bash scripts/test-payout-staging.sh --dry-run` sekarang lulus 60/60. |
| P1 jika B2B2C diuji | Authorization flow belum memiliki action admin `start_authorization` dan instruksi customer action. | Implementasikan flow UI dan continuation sebelum menguji B2B2C. Jika staging hanya memakai direct B2B sandbox, tandai flow authorization sebagai out of scope dan ubah test agar tidak mengklaim flow tersebut tersedia. |
| P1 untuk runtime staging | Belum ada bukti pada pemeriksaan ini bahwa migration terbaru, function version, secret, dan RLS target staging cocok dengan branch. | Jalankan `--db-smoke` pada project staging yang sudah diverifikasi dan lakukan verifikasi metadata function read-only. |
| P2 | Deploy staging hanya mendeploy worker notification, bukan function payout dan webhook. | Tambahkan langkah deploy eksplisit `gdc-payout`, `gdc-withdraw-webhook`, dan callback function jika staging memang digunakan untuk sandbox provider. |
| P2 | Tidak ada scheduler payout reconciliation. | Untuk simulasi tidak diperlukan. Untuk sandbox payout live terkontrol, siapkan worker dan alert sebelum membuka gate staging. |

## Keputusan staging

Staging aman untuk **simulasi payout tanpa transfer** setelah dua contract test UI diselaraskan. Staging belum siap untuk **sandbox Transfer Bank end-to-end** karena function deployment, secret/runtime verification, callback contract, dan authorization flow belum lengkap.

Gate berikut harus tetap tertutup pada staging sampai ada persetujuan uji provider yang terpisah:

- `payout_operations_settings.withdrawal_requests_enabled=false`
- `payout_operations_settings.gdc_payout_enabled=false`
- `GDC_PAYOUT_SUBMIT_ENABLED` unset atau `false`
- `GDC_PAYOUT_LIVE_APPROVED` unset atau `false`
