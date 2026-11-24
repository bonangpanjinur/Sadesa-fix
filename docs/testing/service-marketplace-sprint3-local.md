# Sprint 3 — hasil implementasi dan validasi lokal

Branch: `sprint3/onboarding-documents-operations` (berangkat dari `sprint2/runtime-security-integration-tests`). Migration baru: `176_20261124220000_service_sprint3_privacy_onboarding_admin.sql`.

## Yang tercakup

- Metadata penggantian dokumen ditulis atomik: trigger menyimpan path lama ke history dan menaruhnya di cleanup queue dalam transaksi upsert metadata. Edge Function `process-service-document-cleanup` memeriksa ulang referensi aktif sebelum menghapus object; kegagalan dicatat dengan exponential backoff. Penghapusan object yang lama tidak pernah dijalankan dari transaksi metadata.
- Profil baru/resubmission berstatus `DRAFT`; RPC `service_submit_provider_onboarding` hanya berpindah ke `PENDING_REVIEW` setelah requirement wajib memiliki metadata/value. Admin queue hanya mengambil profile `PENDING_REVIEW`, dan trigger approval mensyaratkan status tersebut serta seluruh review wajib `APPROVED`.
- Panel review menampilkan status missing/pending/approved/needs-revision, reviewer, waktu review, catatan, metadata file, dan histori path penggantian.
- Admin payment exception queue memiliki filter status/umur, pagination, update state dan catatan lewat RPC admin-only; perubahan ditulis ke audit log. Status `REFUNDED`/`RECONCILED` meminta referensi eksternal dan catatan, tetapi aksi eksternal harus dilakukan serta diverifikasi oleh operator di luar aplikasi. UI tidak mengirim refund ke provider.
- UI admin/provider memakai `payout_status` canonical bila tersedia. Nilai legacy `RELEASED` tanpa status canonical ditandai `LEGACY_RELEASED · perlu audit`; tidak diasumsikan sebagai transfer atau rekonsiliasi sukses.
- Finance settings dibaca/diubah melalui RPC admin-only. Audit trigger menangkap pula perubahan langsung pada dua key finance oleh admin, dan penghapusan key tersebut ditolak. Payment intent yang sudah dibuat tetap memakai snapshot tersimpan.

## Asumsi dan batasan

- Cleanup queue replacement langsung diproses worker hanya setelah pengecekan referensi aktif. Tidak ada bucket-wide inventory/orphan sweep untuk menemukan upload tanpa metadata, metadata yang kehilangan object, atau retensi dokumen umum; bagian tersebut masih perlu kebijakan retensi dan penerapan scanner terjadwal.
- File existence storage tidak dapat dibuktikan oleh completion RPC dari metadata saja; worker/integration test harus memvalidasi keadaan object storage pada staging.
- SLA refund, bukti eksternal, pihak yang berwenang menandai hasil akhir, dan retention umum belum diputuskan. Karena itu UI hanya mencatat status/reference operator; tidak mengklaim refund eksternal berhasil.
- `LEGACY_RELEASED` sengaja tidak dipetakan otomatis ke `TRANSFERRED`/`RECONCILED` sampai arti historis dan bukti transaksi disepakati.
- Sprint 2 belum selesai: staging dan actor fixtures tidak tersedia. Perubahan Sprint 3 tidak diterapkan ke staging/production.

## Validasi lokal

- Contract tests terkait Sprint 1–3, payout, dan service marketplace: 51 passed.
- `pnpm lint`: lulus, 0 error, 4 warning Fast Refresh yang sudah ada di `artifacts/mockup-sandbox`.
- `pnpm build`: lulus.
- `pnpm validate:migrations`: lulus, 183 file; menampilkan duplicate deployment numbers yang sudah ada (validator menyortir berdasarkan nama penuh).
- `pnpm validate:db-bootstrap`: lulus, 389 source entries dalam 183 bundles.

Tidak ada database runtime, RLS actor test, edge worker, refund provider, atau object storage staging yang diuji dalam validasi ini. Sprint 3 belum dapat dinyatakan memenuhi seluruh acceptance criteria sampai scan orphan/retention disepakati, migration diuji terhadap staging, dan seluruh alur diverifikasi dengan fixtures Sprint 2.
