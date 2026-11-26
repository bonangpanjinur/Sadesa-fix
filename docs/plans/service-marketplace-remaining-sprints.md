# Sisa Sprint Perbaikan Marketplace Penyedia Jasa

**Repository:** `bonangpanjinur/Sadesa-fix`
**Baseline Sprint 1:** commit `70ebced4326b8061d2d97a128e107f6bb25730f8`
**Status Sprint 1:** selesai dan sudah dipush ke branch `main`
**Status dokumen:** rencana kerja dan ringkasan status code-level; diperbarui 26 November 2026. Ringkasan ini tidak menyatakan staging, production, backup/restore, alert, load test, atau pilot telah lulus.

## Ringkasan status

| Sprint | Fokus | Status |
|---|---|---|
| Sprint 1 | Trusted-boundary document validation, approval review, cancel-vs-settlement QRIS | **Code-level tersedia**; runtime deployment belum dibuktikan |
| Sprint 2 | Integration test database, RLS, state machine, webhook, payout | **Implementasi/security scaffold dan test tersedia; acceptance runtime/staging belum terbukti** |
| Sprint 3 | Privacy dokumen, onboarding consistency, admin queue, payout status | **Implementasi code-level sebagian besar tersedia; lifecycle inventory dan validasi role/runtime masih terbuka** |
| Sprint 4 | Production readiness, staging validation, E2E, load test, pilot | **Fase 0–3 tersedia pada level kode; tooling Fase 4 ada, tetapi runtime BLOCKED / NOT RUN; Fase 5–6 belum dibuktikan** |
| Sprint 5 | Rental dan jadwal (dipetakan ke Fase 5 pada rencana penyedia jasa) | **Kickoff: regression contract ditambahkan; rental tetap ditutup; kalender dan booking hold belum diimplementasikan** |

> Status di atas membedakan implementasi lokal dari bukti runtime. Migration dan contract test tidak membuktikan bahwa migration sudah terpasang, RLS/role bekerja di Supabase, worker terjadwal, atau telemetry/alert terkirim. Sprint 4 acceptance tetap terbuka sampai staging, E2E/load, backup/restore, alert/on-call, dan pilot memiliki evidence yang disetujui. Telemetry yang belum tersedia harus tetap `NULL`/`NOT_INSTRUMENTED`, bukan dilaporkan sebagai nol.

Perubahan Sprint 4 telah dipush ke `main`, termasuk migration `189_20261126180000_service_paid_review_reconciliation_cases.sql` agar settlement QRIS `PAID_REVIEW` tercatat di antrean rekonsiliasi, serta penguatan verifier deployment. Perubahan tersebut belum diterapkan ke staging/production; skrip production masih terbatas pada migration `180`, sehingga migration `189` memerlukan jalur deployment/rehearsal tersendiri yang disetujui. Perubahan ini juga tidak menutup blocker owner/SLA maupun acceptance runtime.

## Sprint 5 — Rental dan jadwal (kickoff 26 November 2026)

Sprint ini memetakan pekerjaan ke **Fase 5 — rental dan jadwal** pada `rencana-implementasi-penyedia-jasa-2026-11-23.md`. Ini berbeda dari Fase 5 pada dokumen observability Sprint 4, yang membahas alert channel dan kesiapan on-call. Rental tetap **tertutup** selama seluruh kontrol lifecycle belum tersedia; kickoff ini tidak menambahkan jalur booking atau mutasi uang.

Irisan pertama menambahkan regression contract terhadap RPC efektif dari migration `163_20261124090000_service_marketplace_phase1_hardening.sql` dan entry point buyer, supaya perubahan yang akan datang tidak membuka rental secara tidak sengaja. Sebelum calendar/hold API dibangun, produk/operasi perlu memfinalkan: model inventori (satu offering satu unit atau quantity), zona waktu dan granularitas slot, lama booking hold, aturan deposit dan channel settlement, rumus/batas late fee, serta cancellation/no-show dan release/refund policy. Tanpa keputusan tersebut, konflik jadwal dan exposure finansial tidak dapat didefinisikan dengan aman.

**Status:** regression contract lokal ditambahkan; implementasi availability calendar, conflict check, booking hold, deposit, handover/return, late fee, dan cancellation/no-show masih belum dimulai. Tidak ada migration yang diterapkan ke database atau rental yang diaktifkan.

---

# Sprint 2 — Integration Test dan Runtime Security

## Tujuan

Membuktikan bahwa hardening Sprint 1 benar-benar bekerja pada database dan RLS runtime, bukan hanya melalui static contract test.

## Pekerjaan

### 2.1 Actor fixture dan environment staging

Siapkan fixture terisolasi untuk:

- buyer A;
- buyer B;
- provider A;
- provider B;
- admin;
- non-admin/authenticated biasa;
- service-role webhook worker.

Gunakan data dan payment intent khusus test. Tidak boleh memakai data produksi.

### 2.2 Test RLS dan actor isolation

Uji bahwa:

- buyer A tidak dapat membaca atau mengubah request buyer B;
- provider A tidak dapat membaca request provider B;
- provider A tidak dapat membaca dokumen provider B;
- provider tidak dapat menulis value/file untuk profile lain;
- provider tidak dapat mengubah review requirement;
- authenticated biasa tidak dapat mengubah `app_settings` sensitif;
- signed URL dokumen tidak dapat dibuat untuk object lintas tenant;
- service-role dapat menjalankan settlement sesuai kontrak;
- endpoint settlement tidak dapat dipanggil oleh `anon` atau `authenticated`.

### 2.3 Test validasi dokumen provider

Tambahkan negative test runtime untuk:

- MIME palsu;
- ukuran file melebihi `max_file_size_mb`;
- path storage di luar format canonical;
- path milik user/profile lain;
- requirement bertipe text yang dipasangkan dengan file;
- requirement bertipe file yang dipasangkan dengan value;
- requirement nonaktif;
- requirement yang tidak berlaku untuk kategori provider;
- select value di luar `validation_rules.options`;
- number value di luar min/max;
- value kosong atau hanya whitespace.

### 2.4 Test approval requirement

Uji seluruh jalur berikut:

- requirement wajib lengkap tetapi review row tidak ada → approval gagal;
- review `PENDING` → approval gagal;
- review `NEEDS_REVISION` → approval gagal;
- submission tidak valid → approval gagal;
- seluruh requirement wajib memiliki review `APPROVED` → approval berhasil;
- upload/resubmission baru mereset review menjadi `PENDING`;
- requirement baru yang diaktifkan memerlukan review ulang;
- backfill data legacy menghasilkan review `PENDING`.

### 2.5 Test QRIS settlement dan race condition

Uji secara transactional/concurrency:

- cancel sebelum payment intent dibuat;
- cancel setelah payment intent `PENDING`;
- settlement datang setelah request `CANCELLED`;
- webhook settlement datang dua kali;
- webhook nominal tidak sesuai;
- webhook currency tidak sesuai;
- webhook melewati payment deadline;
- payment intent expired;
- late settlement membuat satu reconciliation case saja;
- request `CANCELLED` tidak kembali ke `APPROVED_TO_START`;
- refund case masuk status `REFUND_REQUIRED`;
- retry reconciliation bersifat idempotent.

### 2.6 Test payout dan konfigurasi finansial

Uji:

- provider hanya dapat menyimpan payout method miliknya;
- destination sensitif selalu masked pada listing;
- audited reveal tercatat;
- maker tidak dapat menjadi checker transaksi yang sama;
- transfer reference duplicate ditolak;
- reconciliation duplicate aman;
- payout gagal dapat diproses ulang tanpa double transfer;
- perubahan fee tidak mengubah payment intent yang sudah memiliki snapshot.

## Acceptance criteria Sprint 2

- Seluruh integration test RLS lulus di staging.
- Seluruh negative test dokumen provider lulus.
- Approval tanpa review `APPROVED` tidak pernah berhasil.
- Webhook duplicate dan webhook-after-cancel idempotent.
- Tidak ada akses lintas buyer/provider.
- Tidak ada error SQL/RPC pada migration Sprint 1 saat diterapkan ke staging.

## Dependensi

- Supabase staging tersedia.
- Test credentials untuk actor fixture tersedia.
- Migration `175` sudah diterapkan ke staging.
- Provider QRIS sandbox atau mock service-role webhook tersedia.

---

# Sprint 3 — Privacy, Onboarding, dan Admin Operations

## Tujuan

Memperbaiki konsistensi onboarding, lifecycle dokumen, privacy retention, dan kemampuan admin menangani exception tanpa query manual.

## Pekerjaan

### 3.1 Transactional document replacement

Buat flow replacement dokumen yang:

1. Mengunci metadata file lama.
2. Memvalidasi file baru.
3. Menulis metadata baru.
4. Menyimpan path lama untuk audit.
5. Menghapus object lama setelah metadata baru berhasil.
6. Memasukkan cleanup failure ke queue retry.

Kegagalan menghapus object lama tidak boleh membatalkan metadata baru yang sudah valid.

### 3.2 Orphan document reconciliation

Buat fungsi/job untuk mendeteksi:

- object storage tanpa metadata;
- metadata tanpa object storage;
- object lama yang tidak lagi direferensikan;
- object yang melampaui retention policy.

Tambahkan queue dengan informasi:

- `object_path`;
- `profile_id`;
- waktu deteksi;
- jumlah retry;
- error terakhir;
- waktu berhasil dihapus.

Cleanup harus idempotent dan tidak boleh menghapus object yang masih aktif direferensikan.

### 3.3 Onboarding provider berbasis draft

Ubah onboarding agar tidak langsung terlihat sebagai submission siap review ketika profile, values, dan file belum lengkap.

State yang disarankan:

```text
DRAFT
  -> SUBMITTED
  -> PENDING_REVIEW
  -> NEEDS_CORRECTION
  -> VERIFIED
  -> REJECTED
```

Minimal implementation:

- profile tetap `DRAFT` sampai value/file valid;
- gunakan completion RPC untuk transisi ke `PENDING_REVIEW`;
- tampilkan status onboarding parsial;
- sediakan retry upload;
- cleanup object upload yang tidak memiliki metadata;
- cegah queue admin menganggap submission parsial sebagai submission lengkap.

### 3.4 Admin requirement review queue

Panel admin harus menampilkan:

- status tiap requirement: `MISSING`, `PENDING_REVIEW`, `APPROVED`, `NEEDS_REVISION`, `INVALID`;
- reviewer dan waktu review;
- catatan reviewer;
- file metadata yang sudah divalidasi server;
- riwayat perubahan dokumen;
- tombol approval disabled jika ada requirement belum `APPROVED`.

### 3.5 Admin payment/reconciliation queue

Tambahkan queue untuk:

- `PAID_REVIEW`;
- `REFUND_REQUIRED`;
- `REFUND_PROCESSING`;
- `REFUND_FAILED`;
- payment mismatch;
- webhook duplicate atau terlambat.

Queue harus memiliki:

- pagination;
- filter status;
- filter umur/SLA;
- retry action;
- error state;
- audit actor;
- timestamp update terakhir;
- catatan penyelesaian.

### 3.6 Normalisasi payout status

Tetapkan satu lifecycle sebagai sumber kebenaran:

```text
PENDING
APPROVED
PROCESSING
TRANSFERRED
RECONCILED
FAILED
```

Jika status lama seperti `RELEASED` atau `payout_status` masih digunakan, buat mapping eksplisit. UI admin dan provider tidak boleh menampilkan status lama dan baru dengan arti yang berbeda secara bersamaan.

### 3.7 Hardening `app_settings`

Validasi runtime dan migration bahwa:

- hanya admin dapat mengubah platform fee;
- hanya admin dapat mengubah rekening/payment info;
- authenticated biasa hanya dapat membaca data publik yang memang diizinkan;
- setiap perubahan menghasilkan audit log;
- payment intent yang sudah dibuat tetap memakai fee/payment snapshot lama;
- perubahan setting tidak memengaruhi settlement historis.

## Acceptance criteria Sprint 3

- Penggantian dokumen tidak meninggalkan orphan yang tidak terlacak.
- Onboarding parsial tidak dapat diverifikasi.
- Admin dapat menyelesaikan payment/refund exception dari UI.
- Seluruh status payout memiliki mapping tunggal dan konsisten.
- `app_settings` sensitif terbukti admin-only melalui integration test.
- Semua aksi review dan refund memiliki audit trail.

## Dependensi

- Hasil integration test Sprint 2.
- Keputusan final desain draft onboarding.
- Keputusan final refund provider dan SLA operasional.
- UI owner untuk panel admin dan queue operations.

---

# Sprint 4 — Production Readiness dan Pilot

## Tujuan

Memastikan marketplace aman, dapat dioperasikan, dan dapat dimonitor sebelum dibuka lebih luas.

## Pekerjaan

### 4.1 Migration staging validation

- Terapkan seluruh migration sampai `175` ke database staging baru.
- Terapkan migration pada database staging yang sudah memiliki data legacy.
- Jalankan backfill requirement review.
- Jalankan smoke test seluruh RPC jasa.
- Pastikan bootstrap manifest dan migration individual konsisten.
- Verifikasi rollback/forward recovery sesuai kebijakan deployment.

### 4.2 E2E tiga aktor

#### Admin

- review provider baru;
- review requirement individual;
- reject dan request correction;
- approve setelah semua requirement disetujui;
- review payment exception;
- proses refund/reconciliation;
- cek payout maker-checker;
- cek dispute.

#### Provider

- registrasi;
- mengisi requirement;
- upload dokumen valid;
- gagal upload dan retry;
- resubmission setelah `NEEDS_REVISION`;
- menerima request;
- membuat quote;
- menyelesaikan jasa;
- melihat payout dan statusnya.

#### Buyer

- melihat katalog;
- membuat request;
- menerima quote;
- membuat payment intent;
- menyelesaikan pembayaran;
- cancel sebelum bayar;
- menerima status refund pada late settlement;
- membuka dispute;
- menyelesaikan transaksi.

### 4.3 Webhook dan load test

Uji:

- webhook QRIS duplicate;
- webhook QRIS terlambat;
- webhook dengan nominal salah;
- banyak webhook bersamaan;
- reconciliation worker retry;
- payment queue backlog;
- admin queue dengan pagination besar;
- cleanup document queue dengan retry.

### 4.4 Observability

Tambahkan dashboard/alert untuk:

- payment `PAID_REVIEW`;
- `REFUND_REQUIRED` yang melewati SLA;
- webhook failure;
- webhook duplicate spike;
- requirement approval failure;
- orphan document growth;
- payout `FAILED`;
- reconciliation backlog;
- RLS/RPC denied event yang tidak normal.

### 4.5 Backup dan restore

Verifikasi backup/restore untuk:

- service request;
- payment intent;
- payment proof;
- reconciliation case;
- provider requirement/value/file metadata;
- review status;
- payout method dan payout snapshot;
- audit log.

Object storage dokumen provider juga harus memiliki prosedur restore dan retention yang jelas.

### 4.6 Rental guard

Rental tetap tidak boleh dibuka sebelum tersedia:

- deposit;
- reservation hold;
- start rental;
- return;
- inspection;
- late fee;
- damage claim;
- refund deposit;
- dispute deposit;
- payout setelah return.

Sebelum lifecycle lengkap:

- sembunyikan field rental dari flow baru;
- beri label “belum tersedia” pada halaman historis;
- pastikan API menolak rental request;
- tambahkan test direct RPC untuk memastikan rental tetap diblokir.

### 4.7 Pilot terbatas

Lakukan pilot dengan:

- jumlah provider terbatas;
- kategori jasa terbatas;
- admin on-call;
- payment/reconciliation monitoring aktif;
- SLA refund tertulis;
- daily review atas `PAID_REVIEW`, `REFUND_REQUIRED`, dispute, dan payout failure.

## Acceptance criteria Sprint 4

- E2E admin/provider/buyer lulus.
- Migration baru dan existing-data path lulus di staging.
- Tidak ada unresolved P1.
- Tidak ada refund/payment exception tanpa owner dan SLA.
- Webhook idempotency lulus pada load test.
- Backup/restore test lulus.
- Monitoring dan alert sudah aktif.
- Pilot terbatas selesai tanpa insiden keamanan/financial integrity.

---

# Definition of Done Production

Marketplace penyedia jasa baru dapat dinyatakan siap production jika:

- validasi dokumen seluruhnya terjadi di trusted boundary;
- provider tidak dapat membaca atau menulis data provider lain;
- approval tidak dapat dilakukan tanpa review `APPROVED` untuk semua requirement wajib;
- cancel-versus-settlement memiliki outcome refund/reconciliation yang jelas;
- webhook idempotent;
- refund memiliki lifecycle dan audit trail;
- orphan document memiliki cleanup queue;
- `app_settings` sensitif benar-benar admin-only;
- payout memiliki satu status lifecycle yang konsisten;
- integration test RLS dan state machine lulus;
- E2E tiga aktor lulus;
- staging migration dan existing-data migration lulus;
- backup/restore tervalidasi;
- `npm ci`, lint, build, contract test, dan integration test lulus;
- rental tetap diblokir sampai lifecycle rental lengkap.

# Prioritas eksekusi

1. Terapkan migration Sprint 1 ke staging.
2. Kerjakan Sprint 2 dan jadikan hasilnya gate sebelum Sprint 3.
3. Kerjakan document replacement dan admin exception queue pada Sprint 3.
4. Jalankan E2E, load test, backup/restore, lalu pilot terbatas pada Sprint 4.
5. Jangan membuka marketplace publik sebelum seluruh P1 dan acceptance criteria produksi terpenuhi.
