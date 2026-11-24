# Sprint 4 — Fase 4: Runbook Deployment Production Terkendali

**Tanggal:** 25 November 2026  
**Status:** **TOOLING READY / RUNTIME BLOCKED**  
**Scope:** migration 180 untuk operasi jasa; tidak mencakup alert channel, pilot, load test, atau backup/restore penuh.

## Perubahan repository

Repository sekarang memiliki `scripts/deploy-supabase-production.sh` sebagai jalur deployment production yang migration-scoped. Script ini tidak memakai `deploy-supabase-staging.sh`, tidak me-replay seluruh bootstrap bundle, dan tidak mendeploy Edge Function. Script hanya menjalankan migration `180_20261125005500_service_operations_audit_actions.sql` dengan `psql --single-transaction`, lalu menjalankan pemeriksaan read-only pada `scripts/verify-service-operations-runtime.sql`.

Sebelum apply, script menolak eksekusi bila tidak ada semua bukti dan kontrol berikut:

- persetujuan deployment production eksplisit;
- label target `production` dan konfirmasi target yang eksplisit;
- backup/recovery telah diverifikasi;
- recovery plan tertulis yang tidak kosong;
- commit SHA release sama dengan `HEAD` dan working tree bersih;
- checksum migration 180 sama dengan artifact yang disetujui;
- change/ticket ID tersedia;
- lock deployment tidak sedang dipakai proses lain.

Database connection string tidak ditulis ke output. Evidence log hanya memuat project ref, SHA, checksum, change ID, hasil preflight, identitas database yang diberikan PostgreSQL, hasil apply, dan hasil verifikasi.

## Verifikasi pasca-apply

Query verifikasi read-only memeriksa keberadaan tabel, function, unique index idempotency, RLS pada acknowledgement, serta privilege `anon` dan `authenticated`. Query ini tidak memanggil RPC mutasi dan tidak melakukan `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `ALTER`, atau `DROP`.

## Cara menjalankan setelah gate operasional siap

Jalankan hanya dari lingkungan deployment yang sudah disetujui dan dengan secret manager yang sesuai. Contoh berikut sengaja memakai placeholder shell; jangan commit nilainya atau menaruh secret di repository.

```sh
export SUPABASE_PRODUCTION_DB_URL="..."
export SUPABASE_PRODUCTION_PROJECT_REF="..."
export SUPABASE_TARGET_LABEL=production
export PRODUCTION_DEPLOY_APPROVED=true
export PRODUCTION_BACKUP_VERIFIED=true
export PRODUCTION_TARGET_CONFIRMATION=I_HAVE_VERIFIED_PRODUCTION_TARGET
export PRODUCTION_RECOVERY_PLAN="/secure/change-record/recovery-plan.md"
export PRODUCTION_RELEASE_SHA="$(git rev-parse HEAD)"
export PRODUCTION_MIGRATION_SHA256="$(sha256sum supabase/bootstrap/180_20261125005500_service_operations_audit_actions.sql | awk '{print $1}')"
export PRODUCTION_CHANGE_ID="CHANGE-..."

bash scripts/deploy-supabase-production.sh
```

Persetujuan pada environment dan variabel di atas bukan pengganti review go/no-go. Operator tetap harus membuktikan target, backup, recovery path, prerequisite schema, risiko lock index, compatibility, dan stop criteria sebelum menjalankan script.

## Yang masih belum selesai

Fase 4 belum lulus runtime. Sandbox ini tidak memiliki `supabase`, `psql`, `SUPABASE_PRODUCTION_DB_URL`, atau bukti backup/recovery. Karena itu tidak ada migration yang diterapkan ke staging/production dan tidak ada klaim bahwa RPC berjalan dengan identitas autentikasi nyata.

Masih diperlukan di environment terisolasi yang disetujui:

1. rehearsal migration 180 pada staging baru dan staging dengan data legacy;
2. validasi RPC sebagai admin, authenticated non-admin, dan anon;
3. pengujian payload RPC lama/baru, idempotency, acknowledgement, dan redaction dengan fixture sintetis;
4. pengukuran durasi/index lock serta query latency;
5. evidence backup/restore dan object-storage restore;
6. keputusan go/no-go production, lalu observasi read-only sesuai threshold;
7. Fase 5 alert channel/on-call dan Fase 6 E2E, load test, serta pilot.

Sampai evidence tersebut tersedia, status yang benar tetap **BLOCKED / NOT RUN**.
