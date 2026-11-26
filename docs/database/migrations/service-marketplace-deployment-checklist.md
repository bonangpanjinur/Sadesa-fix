# Service Marketplace — Deployment Readiness Checklist

Dokumen ini adalah checklist Tahap 3 untuk migration dan frontend service marketplace. Perubahan pada branch ini bersifat repository-only; tidak ada SQL yang diterapkan ke Supabase live.

## Scope dan versi

- Tahap 1: migration `163_20261124090000_service_marketplace_phase1_hardening.sql`.
- Tahap 2: migration `164_20261124093000_service_marketplace_phase2_transitions.sql`.
- Bootstrap manifest harus menunjukkan **372 migration** dan **166 bundle** setelah kedua migration terdaftar.
- Branch/PR harus direview berurutan: Tahap 1 → Tahap 2 → Tahap 3.

## Gate sebelum staging

- [ ] PR Tahap 1 dan PR stacked Tahap 2 sudah direview; tidak ada konflik dengan `main`.
- [ ] `corepack pnpm run validate:db-bootstrap` lulus.
- [ ] `corepack pnpm run validate:migrations` lulus; duplicate timestamp yang tercatat lama tidak boleh bertambah.
- [ ] `python3 scripts/audit-service-marketplace-readiness.py` lulus.
- [ ] Contract tests service marketplace lulus.
- [ ] `corepack pnpm run lint` lulus tanpa error.
- [ ] `corepack pnpm run build` lulus.
- [ ] `python3 scripts/audit-rls-static.py` lulus untuk server-only invariants.
- [ ] Tersedia backup/snapshot staging yang dapat dipulihkan dan project ref staging sudah diverifikasi.
- [ ] `SUPABASE_TARGET_LABEL=staging` dan `SUPABASE_DB_URL` menunjuk ke database staging, bukan production.

## Apply dan validasi staging

Gunakan hanya deployment script repository dari environment yang memiliki `supabase`, `psql`, project ref, dan database URL staging:

```bash
SUPABASE_PROJECT_REF=<staging-ref> \
SUPABASE_DB_URL=<staging-db-url> \
SUPABASE_TARGET_LABEL=staging \
./scripts/deploy-supabase-staging.sh
```

Setelah apply, catat commit SHA, project ref, waktu apply, dan hasil setiap smoke test. Jangan melewati script dengan replay manual atau mengganti target label untuk menghindari guard.

### Smoke test database/RLS

- [ ] Anonymous tidak dapat membaca `app_settings` mentah atau payment-proof object.
- [ ] Authenticated buyer dapat memanggil `get_public_service_payment_info()` dan hanya menerima field allowlist.
- [ ] Anonymous/authenticated dapat membaca `service_provider_directory`, tetapi nomor telepon/referral/audit metadata tidak ada pada hasil.
- [ ] Provider `PENDING`, `REJECTED`, atau nonaktif tidak muncul pada directory.
- [ ] Buyer hanya dapat membuat request melalui `service_create_request_v2`; skill yang tidak dimiliki provider ditolak.
- [ ] Provider tanpa role `service_provider` aktif atau profile yang bukan `VERIFIED + active` tidak dapat membuat proposal harga.
- [ ] Pesan kosong/whitespace atau >2000 karakter ditolak oleh database.
- [ ] Requester dapat membatalkan hanya pada `NEGOTIATING`/`WAITING_PAYMENT` dengan alasan valid.
- [ ] Provider hanya dapat menolak request `NEGOTIATING` miliknya sendiri.
- [ ] Cross-user/cross-tenant read dan transition ditolak dengan SQLSTATE yang sesuai.
- [ ] Trigger notification dan immutable ledger tetap menghasilkan event yang diharapkan.

## Rollback/recovery

Migration forward-only tidak boleh dihapus atau diedit setelah apply. Jika staging smoke test gagal:

1. Hentikan promotion dan simpan log/error SQLSTATE.
2. Pulihkan staging dari snapshot bila diperlukan.
3. Perbaiki migration baru dengan migration kompensasi forward-only; jangan rewrite file yang sudah applied.
4. Jalankan ulang seluruh validation dan smoke test.
5. Production hanya boleh dipromosikan setelah staging evidence, backup, dan approval tercatat.

## Production gate

- [ ] Staging smoke test ditandatangani reviewer database dan frontend.
- [ ] Tidak ada perubahan secrets, Edge Function, webhook, atau provider eksternal pada Tahap 1–3.
- [ ] Downtime/impact window dan operator rollback sudah disepakati.
- [ ] Backup production tervalidasi dan recovery owner ditentukan.
- [ ] Deployment dijalankan melalui proses authorized production, bukan `deploy-supabase-staging.sh`.
- [ ] Post-deploy query/RLS smoke test dan monitoring error selesai.
- [ ] PR merge order didokumentasikan: Tahap 1, kemudian Tahap 2, kemudian checklist Tahap 3.

## Batasan yang masih terbuka

- Environment saat ini tidak menyediakan `psql`, `SUPABASE_DB_URL`, atau database staging, sehingga SQL compatibility dan RLS runtime belum terbukti di database nyata.
- Review jasa, onboarding completeness/resubmit, upload MIME/size enforcement trusted-boundary, dan integrasi Edge Function/provider eksternal tetap di luar Tahap 3 ini.
