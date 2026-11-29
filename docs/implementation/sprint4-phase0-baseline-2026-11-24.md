# Sprint 4 — Hasil Fase 0: Baseline, Scope, dan Safety Gate

**Tanggal audit:** 24 November 2026  
**Branch kerja:** `work/service-sprint4-operations-observability`  
**Baseline sprint:** `origin/main` pada `b9667b53c83468e531e1459f2e2a01e1b0232a91`  
**Status fase:** exit gate code-level **LULUS** untuk memulai Fase 1. Owner ditetapkan sebagai peran operasional yang telah ada dalam SOP repo; nama/rotasi on-call tetap harus dipilih sebelum runtime production.

## Baseline dan scope

`origin/main` sesuai commit pada rancangan. Branch kerja sprint yang tersedia berasal dari baseline itu dan berisi tiga commit dokumentasi sprint. Manifest baseline memuat 185 bundle hingga migration 178. Field `migration_count` semula 390 padahal ada 391 sumber di daftar bundle; metadata dibetulkan dengan `scripts/update-bootstrap-manifest.py`. Setelah migration snapshot Fase 1 ditambahkan, manifest berisi 392 sumber migration dalam 186 bundle.

Fase 0 hanya memeriksa kode, migration, manifest, dan dokumentasi. Tidak ada koneksi/validasi staging atau production, tidak ada migration yang diterapkan, tidak ada data pengguna dibaca, dan tidak ada transaksi finansial yang diubah.

## Metric dictionary, owner, SLA, severity, dan redaction

Owner di bawah adalah peran akuntabel untuk desain dan dashboard—bukan penunjukan nama individu. Penanggung jawab manusia/rotasi penerima alert harus dikonfigurasi sebelum runtime production atau on-call.

| Indikator | Sumber dan definisi code-level | Owner / SLA awal | Severity awal | Redaction dan coverage |
|---|---|---|---|---|
| Payment review | `service_qris_mpm_payments.status='PAID_REVIEW'`; umur dari `paid_at` (fallback `created_at`). | Finance/Reconciliation; review dalam 24 jam. | `WARNING` saat ada case; `CRITICAL` jika oldest >48 jam. | Count, timestamp tertua, dan trend agregat saja; tanpa nominal, request/payment id, destination, reference, QR content atau response mentah. |
| Refund SLA | `service_payment_reconciliation_cases` dengan `REFUND_REQUIRED`, `REFUND_PROCESSING`, `REFUND_FAILED`; overdue bila `now() > sla_due_at`. Default 24 jam sudah tersimpan pada migration 178. | Finance/Reconciliation; 24 jam dari pembukaan/retry case. | `CRITICAL` saat melewati `sla_due_at`; `WARNING` untuk case aktif yang belum overdue. | Aggregate count/umur/overdue/unassigned; tanpa note, payment reference, error payload atau requester id. Refund tetap manual. |
| Webhook health | Callback GDC QRIS mendokumentasikan `X-Signature` dan status QRIS sukses (`00`) / gagal (`06`), tetapi code SaDesa menonaktifkan handler legacy dan settlement service saat ini melalui reconciliation polling. Event ledger yang ada hanya mengikat `orders`, bukan service payment. | Engineering (provider integration); monitoring coverage dinyatakan `NOT_INSTRUMENTED` sampai kontrak signature/replay dan jalur callback service dikonfirmasi. | `WARNING` untuk coverage yang belum tersedia; count failure/duplicate harus `NULL`, bukan 0. | Jangan memproses atau mempercayai callback hanya dari contoh dokumen; tidak ada payload callback pada snapshot. Dokumentasi: [GDC Neo API](https://neo-docs.gdc.co.id/documentation#terminologies). |
| Requirement approval | `service_provider_requirement_reviews`: `PENDING`, `APPROVED`, `NEEDS_REVISION`; needs-revision dihitung sebagai review failure. | Security/Admin; target review 24 jam. | `WARNING` untuk needs-revision atau pending >24 jam; `CRITICAL` jika tertua >48 jam. | Aggregate jumlah dan oldest timestamp; tanpa value, file/path, note atau identitas provider. |
| Dokumen | Inventory: `ORPHAN_STORAGE`, `MISSING_STORAGE`, `RETENTION_EXPIRED`; cleanup queue: `last_error`, `next_attempt_at`, `deleted_at`. | Operations adalah owner proses; Engineering mengoperasikan worker; review queue pada siklus 24 jam. | `WARNING` untuk kandidat integrity atau cleanup gagal/due; tidak ada penghapusan otomatis. | Count/state saja; `object_path`, profile id dan error detail tidak pernah dikembalikan. Growth trend belum tersedia karena inventory bukan histori harian. |
| Payout | `service_payouts.payout_status`; `FAILED`, `PROCESSING`, `TRANSFERRED` tanpa `reconciled_at`. Umur processing memakai `processing_at` (fallback `created_at`). | Finance/Reconciliation; status processing dievaluasi setelah 24 jam. | `CRITICAL` untuk payout failed atau processing >24 jam; `WARNING` untuk processing aktif/unreconciled transfer. | Aggregate count/age saja; tanpa snapshot rekening, payout method, nominal, reference atau proof path. Tidak memicu transfer. |
| Reconciliation backlog | `service_payment_reconciliation_cases`; open status bukan `REFUNDED`/`RECONCILED`; owner dari `assigned_admin_id`, SLA dari `sla_due_at`, retry dari `retry_count`. | Finance/Reconciliation; default 24 jam sesuai case SLA. | `WARNING` jika case tanpa owner; `CRITICAL` jika overdue; otherwise `INFO`. | Aggregate count, oldest, overdue, unassigned dan max retry; tanpa case id, note, external reference atau last_error. |
| Security signal | Tidak ditemukan event store agregat khusus RLS/RPC denied di database. `order_security_audit_log` hanya mencatat audit perubahan status order. | Security/Admin; coverage gap ditinjau pada siklus operasional harian hingga sumber observability disetujui. | `WARNING` untuk coverage `NOT_INSTRUMENTED`; count `NULL`, bukan 0. | Tidak membaca log payload; nantinya hanya count/kategori yang disetujui. |

Severity `INFO`, `WARNING`, `CRITICAL` dibekukan untuk kontrak response. Threshold awal di tabel adalah kebijakan **code-level konservatif** agar Fase 1 dapat membuat output deterministik; belum menyatakan service production/alert channel aktif. Tidak tersedia baseline harian orphan atau log denied, sehingga snapshot secara eksplisit memberi availability terbatas alih-alih mengarang count/trend.

## Safety gate

Rental tetap diblokir: tombol di halaman detail nonaktif dan RPC request pada migration 163 menolak rental sampai settlement deposit dan return handling tersedia. Tidak ada aktivasi auto-refund atau auto-transfer pada migration 175–178. Refund late-settlement tetap masuk exception queue/manual; payout submission tetap memiliki fail-closed gate default nonaktif pada migration 162.

Dokumentasi GDC yang diberikan menjelaskan callback QRIS dan field signature/status, tetapi tidak dengan sendirinya membuktikan konfigurasi callback SaDesa, cara verifikasi signature server yang lengkap, proteksi replay/idempotensi, atau kebijakan retry delivery. Karena itu Fase 1 menandai webhook service belum terinstrumentasi. Callback tidak diaktifkan dan handler legacy tidak diubah.

## Keputusan gate dan hal yang tetap menunggu sebelum production

Owner peran, sumber yang tersedia/tidak tersedia, SLA awal, severity, dan redaction rule kini terdokumentasi sehingga pekerjaan code-level Fase 1 dapat dimulai. Beberapa KPI berstatus unavailable/coverage-only dan akan ditampilkan sebagai `NULL` dengan alasan; ini bukan blocker untuk read-model yang aman.

Sebelum Fase 4/5 runtime production, owner yang berwenang perlu menunjuk nama/rotasi on-call, menyetujui ambang awal, memilih source-of-truth untuk webhook/security telemetry, serta mengonfigurasi channel dan retensi. Fase 1 tidak akan mengaktifkan scheduler, callback GDC, refund, transfer, atau cleanup.

## Validasi yang dijalankan

- `npm run validate:migrations` — lulus pada validasi Fase 0; 185 SQL deployment files, dengan peringatan timestamp numerik duplikat yang sudah ada dan urutan nama lengkap tetap deterministik. Validasi ulang setelah penambahan Fase 1 dicatat pada laporan Fase 1.
- `npm run validate:db-bootstrap` — lulus pada validasi Fase 0; 391 migration dalam 185 ordered bundles setelah manifest diperbaiki. Validasi ulang setelah penambahan Fase 1 dicatat pada laporan Fase 1.
- Pemeriksaan source rental guard serta payout/refund controls dilakukan secara statis.
- `npm run validate:change-safety` sebelumnya tidak lulus pemeriksaan TypeScript karena dependency lokal tidak tersedia (`@types/google.maps`, `@types/node`). Lint/build/test belum dijalankan.
- Tidak ada runtime/staging/production validation, load test, provider sandbox, backup/restore atau pilot; tetap menjadi gate operasional terpisah.
