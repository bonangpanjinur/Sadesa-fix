# Sprint 2 service marketplace tests

Repository menyediakan dua jenis test yang berbeda. `src/lib/serviceSprint2SecurityContract.test.ts` adalah kontrak statis lokal untuk memeriksa bahwa migration memuat guard/privilege yang diharapkan; ia tidak mengeksekusi SQL atau membuktikan perilaku database. `src/test/service-marketplace-sprint2.integration.test.ts` adalah probe runtime melalui Supabase Auth/Storage/PostgREST dan hanya berjalan pada staging terisolasi dengan fixtures eksplisit.

## Test lokal

Jalankan:

```sh
pnpm test:service-marketplace:sprint2
```

Kontrak statis memeriksa bentuk SQL untuk validasi dokumen dan value, review/reset/backfill/approval, cancel dan QRIS settlement/reconciliation, serta payout privacy, maker-checker, duplicate reference, dan rekonsiliasi. Test runtime di command tersebut akan skip jika `RUN_SERVICE_MARKETPLACE_SPRINT2_INTEGRATION` tidak diaktifkan. Hasil statis tidak boleh ditafsirkan sebagai RLS, trigger, RPC, concurrency, atau payout yang telah terbukti di database.

## Menjalankan probe runtime di staging

### Safety requirements

Gunakan hanya project staging khusus dengan data dan payment intent sintetis. Jangan pernah mengarahkan suite ke production. Pastikan migration sampai `175_20261124210000_service_sprint1_security_hardening.sql` telah diterapkan. Test saat ini tidak membuat atau menghapus fixtures dan tidak melakukan settlement service-role yang berhasil; jangan gunakan record nyata.

Aktifkan dengan `RUN_SERVICE_MARKETPLACE_SPRINT2_INTEGRATION=true` dan konfigurasi berikut pada secret store/environment lokal yang tidak dilacak Git:

- `SUPABASE_TEST_URL` (atau `VITE_SUPABASE_URL`) dan `SUPABASE_TEST_ANON_KEY` (atau `VITE_SUPABASE_PUBLISHABLE_KEY`);
- `SVC_S2_BUYER_A_EMAIL/PASSWORD`, `SVC_S2_BUYER_B_EMAIL/PASSWORD`;
- `SVC_S2_PROVIDER_A_EMAIL/PASSWORD`, `SVC_S2_PROVIDER_B_EMAIL/PASSWORD`;
- `SVC_S2_ADMIN_EMAIL/PASSWORD`, `SVC_S2_ORDINARY_EMAIL/PASSWORD`;
- `SVC_S2_BUYER_B_REQUEST_ID`;
- `SVC_S2_PROVIDER_B_PROFILE_ID`, `SVC_S2_PROVIDER_B_FILE_PATH`, `SVC_S2_PROVIDER_B_REQUIREMENT_ID`;
- `SVC_S2_PROVIDER_A_PROFILE_ID`.

Buyer B request harus dimiliki buyer B. Profile, requirement file metadata, dan storage object provider B harus benar-benar terkait akun provider B. Provider A dan B adalah akun terpisah; ordinary actor bukan admin; admin aktif; profile provider A dapat dibaca admin. File Provider B harus ada dalam bucket private `service-provider-documents`.

Jalankan:

```sh
RUN_SERVICE_MARKETPLACE_SPRINT2_INTEGRATION=true pnpm test:integration
```

## Acceptance yang masih perlu dibuktikan di runtime

Suite runtime saat ini mencakup sebagian kecil actor isolation: akses silang request, dokumen dan signed URL, write value/file lintas provider, perubahan requirement, pembacaan `app_settings`, dan penolakan settlement RPC oleh anon/authenticated. Akses/modify `app_settings` masih perlu diperiksa dengan probe aman terhadap fixture setting khusus test.

Sebelum Sprint 2 dapat dinyatakan selesai, tambahkan dan jalankan terhadap database staging disposable: seluruh variasi negative test dokumen (MIME, ukuran, canonical/cross-tenant path, tipe requirement, status aktif/applicability, select, number, whitespace); readiness dan approval untuk review hilang/PENDING/NEEDS_REVISION/APPROVED, submission tidak valid, reset saat resubmission, aktivasi requirement baru, dan backfill; transaksi cancel/settlement termasuk duplicate, mismatch currency/amount, deadline, late settlement, satu reconciliation case, dan idempotent retry; serta payout hanya milik provider, destination masked/audited reveal, maker-checker, duplicate transfer reference, reconciliation/retry tanpa double transfer, dan fee snapshot.

Acceptance juga mensyaratkan bukti migration 175 diterapkan ke staging tanpa error SQL/RPC. Sampai database dan fixtures khusus tersedia serta semua skenario tersebut lulus, Sprint 2 tetap berstatus **belum selesai**. Jangan menyatakan hasil test lokal sebagai kelulusan staging.
