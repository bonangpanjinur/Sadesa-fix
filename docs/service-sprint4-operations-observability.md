# Rancangan Sprint 4: Service Marketplace Operations Dashboard & Alerting

**Branch:** `work/service-sprint4-operations-observability`  
**Baseline:** `origin/main` pada commit `b9667b53`  
**Status:** rancangan code-level; belum menerapkan monitoring eksternal atau runtime alert production.

## Tujuan

Menyediakan satu dashboard operasional admin untuk mendeteksi exception marketplace jasa sebelum melewati SLA, tanpa membuka data sensitif kepada browser dan tanpa melakukan refund atau transfer provider secara otomatis.

Fitur ini menutup bagian code-level dari Sprint 4.4 dan memperkuat acceptance Sprint 4 bahwa tidak ada refund/payment exception tanpa owner dan SLA. Validasi staging, load test, provider sandbox, backup/restore, dan pilot tetap menjadi pekerjaan operasional terpisah.

## Prinsip frontend dan global design system

Frontend adalah bagian wajib dari fitur, bukan lapisan tambahan setelah RPC selesai. Semua halaman baru dan perbaikan halaman existing harus memakai komponen serta token global yang sudah digunakan repository:

- `Card`, `CardHeader`, `CardTitle`, `CardContent` untuk panel dan metric card.
- `Badge` untuk severity, status, owner, dan SLA.
- `Button`, `Input`, `Textarea`, `Select`, dan komponen feedback global untuk aksi serta filter.
- Token warna semantic seperti `primary`, `muted`, `destructive`, `warning`, dan `background`; hindari warna hex baru di halaman fitur.
- Utility spacing, radius, shadow, typography, focus ring, dan responsive breakpoint yang sudah ada.

### Target visual

Mengikuti referensi visual yang diberikan: layout terasa lapang dan ringan, panel utama memiliki permukaan hijau muda/neutral yang lembut, kartu memiliki radius dan shadow global, heading mudah dipindai, serta status menggunakan badge kecil yang jelas. Kartu tidak boleh terjepit dalam kolom sempit atau melebar tanpa batas.

Untuk katalog/provider card yang ikut disentuh pada sprint ini:

- area navigasi kategori tetap jelas di sisi kiri pada desktop dan berubah menjadi horizontal scroll/select yang usable pada mobile;
- panel provider memakai `Card` global dengan minimum width yang sehat, grid responsif, dan `min-w-0` pada konten teks;
- avatar/inisial, nama provider, lokasi, status verified, kategori, dan CTA `Profil` memiliki hierarchy yang konsisten;
- teks lokasi dan nama panjang menggunakan line clamp/wrap yang disengaja, bukan memaksa card menyempit;
- jumlah provider, empty state, loading state, dan error state memakai komponen global yang sama;
- CTA utama dan secondary action mengikuti variant `Button`, bukan styling custom per halaman.

Untuk operations dashboard:

- metric cards disusun dalam grid `1/2/4` kolom sesuai breakpoint, dengan satu hierarchy visual untuk label, angka, trend, dan oldest age;
- alert card memakai `Badge` severity dan border semantic, bukan warna dekoratif yang tidak bermakna;
- queue detail memakai `Card` atau row surface global dengan status, owner, SLA, retry, dan link action yang sejajar;
- dashboard tidak menggunakan tabel padat yang memaksa horizontal scroll pada mobile tanpa fallback card/list;
- setiap action memiliki hover, focus, disabled, loading, success, dan error state yang terlihat.

### Frontend quality gate

Sebelum fase frontend dinyatakan selesai, halaman harus diperiksa pada desktop lebar, tablet, dan mobile. Wajib lulus pemeriksaan visual terhadap overflow, card width, truncation, contrast, focus keyboard, loading/error/empty state, serta konsistensi dengan global design system. Screenshot referensi digunakan sebagai arah visual, tetapi implementasi tetap mengikuti komponen dan token repository yang sudah ada.

## Indikator yang dipantau

Dashboard harus menampilkan jumlah, tren, usia tertua, dan daftar kasus untuk:

1. **Payment review:** payment berstatus `PAID_REVIEW`, termasuk late settlement dan mismatch nominal/currency/deadline.
2. **Refund SLA:** kasus `REFUND_REQUIRED`, `REFUND_PROCESSING`, dan `REFUND_FAILED`; tandai overdue berdasarkan `sla_due_at`.
3. **Webhook health:** jumlah failure, duplicate, dan retry pada window waktu terpilih.
4. **Requirement approval:** kegagalan approval provider karena requirement missing, pending, invalid, atau needs revision.
5. **Dokumen:** jumlah orphan candidate, metadata tanpa object, cleanup queue gagal, dan pertumbuhan kandidat retention.
6. **Payout:** payout `FAILED`, `PROCESSING` terlalu lama, dan transfer yang belum direkonsiliasi.
7. **Reconciliation backlog:** jumlah case aktif, overdue, retry terbanyak, dan case tanpa owner.
8. **Security signal:** agregasi RLS/RPC denied event yang abnormal; dashboard hanya menampilkan count dan kategori, bukan payload rahasia.

## Arsitektur yang diusulkan

### 1. Read model admin-only

Tambahkan fungsi atau view agregasi yang hanya dapat dipanggil admin, misalnya `service_admin_get_operations_snapshot(p_from, p_to)`. RPC mengembalikan payload terstruktur:

```json
{
  "generated_at": "timestamp",
  "window": { "from": "timestamp", "to": "timestamp" },
  "cards": {
    "paid_review": { "count": 0, "oldest_at": null },
    "refund_overdue": { "count": 0, "oldest_at": null },
    "webhook_failures": { "count": 0 },
    "webhook_duplicates": { "count": 0 },
    "approval_failures": { "count": 0 },
    "orphan_growth": { "count": 0 },
    "payout_failed": { "count": 0 },
    "reconciliation_backlog": { "count": 0 },
    "security_denied_spike": { "count": 0 }
  },
  "alerts": [],
  "capabilities": { "auto_refund": false, "provider_transfer": false }
}
```

RPC harus melakukan role check dengan `auth.uid()` dan `public.is_admin()`, menggunakan `SECURITY DEFINER` dengan `search_path` terbatas, membatasi window maksimum 31 hari, dan tidak mengembalikan raw payment destination, document path, signed URL, atau provider payout snapshot.

### 2. Alert policy deterministik

Alert dihitung dari threshold yang disimpan sebagai konstanta/migration, bukan dari keputusan frontend:

- `REFUND_REQUIRED` overdue: `now() > sla_due_at`.
- Reconciliation backlog: active case lebih dari threshold atau ada case tanpa owner.
- Payout failed: setiap case baru berstatus `FAILED` menjadi alert high priority.
- Orphan growth: pertumbuhan harian melewati baseline yang ditentukan setelah retention policy disetujui.
- Webhook duplicate/failure spike: jumlah pada window pendek melewati threshold operasional.

Alert level:

- `INFO`: monitoring normal atau backlog dalam batas.
- `WARNING`: mendekati SLA atau threshold.
- `CRITICAL`: overdue, payout failed, webhook failure spike, atau security denied spike.

### 3. Admin UI

Buat halaman `AdminServiceOperationsPage` atau tab Operations pada `AdminServicesPage` dengan:

- filter window: 1 jam, 24 jam, 7 hari, 31 hari;
- kartu KPI dengan count, oldest age, level alert, dan link ke queue terkait;
- daftar alert yang dapat diurutkan berdasarkan severity, age, dan owner;
- refresh manual dan timestamp `generated_at`;
- empty, loading, error, dan stale-data state;
- link ke queue existing untuk mengambil case, retry, atau menyelesaikan manual;
- penjelasan jelas bahwa refund/transfer eksternal tetap dilakukan di provider/kanal operasional.

Frontend tidak boleh menghitung ulang status finansial dari raw rows. Frontend hanya mempresentasikan response RPC dan menggunakan query key yang memuat window.

### 4. Audit dan observability

Setiap perubahan threshold, acknowledge alert, assign owner, retry, dan resolution harus memiliki audit actor serta timestamp. Acknowledge tidak boleh menghilangkan case dari queue; hanya menandai bahwa alert sudah dilihat. Semua RPC admin harus menolak `anon` dan authenticated non-admin.

Untuk production, integrasikan hasil snapshot dengan scheduler/alert channel yang telah disetujui. Integrasi eksternal tidak menjadi bagian dari migration default dan tidak boleh menanamkan secret di frontend.

## Urutan implementasi

1. Audit sumber data dan tetapkan definisi kolom untuk setiap indikator.
2. Tambahkan migration RPC snapshot admin-only dan contract test keamanan.
3. Tambahkan tipe response serta helper normalisasi severity/age.
4. Implementasikan halaman/kartu dashboard menggunakan RPC snapshot.
5. Tambahkan deep link ke payment exception, document inventory, payout, dan provider review queue.
6. Tambahkan audit acknowledge dan contract test untuk authorization, window limit, redaction, serta empty/error state.
7. Jalankan TypeScript, lint, build, migration validation, contract tests, dan `git diff --check`.
8. Setelah code review, lakukan runtime validation di production secara bertahap; jangan mengklaim alert aktif sebelum scheduler/channel benar-benar dikonfigurasi.

## Rencana perbaikan per fase

### Fase 0 — Baseline, scope, dan safety gate

**Tujuan:** memastikan pekerjaan dimulai dari baseline production yang diketahui dan tidak membuka fitur berisiko secara tidak sengaja.

**Pekerjaan:**

- Pastikan branch berasal dari `origin/main` dan seluruh migration hingga `178` tercatat di manifest.
- Inventarisasi sumber data untuk setiap metrik: payment, reconciliation, webhook, requirement review, document cleanup, payout, dan audit/RLS.
- Tetapkan owner bisnis untuk refund, payout, document cleanup, dan security event.
- Tetapkan SLA awal yang eksplisit, termasuk refund default 24 jam dan escalation path.
- Pastikan rental tetap diblokir dan tidak ada auto-refund atau auto-transfer baru.
- Bekukan definisi severity: `INFO`, `WARNING`, dan `CRITICAL`.

**Output:** metric dictionary, owner/SLA matrix, daftar data sensitif, serta checklist safety gate.

**Exit criteria:** setiap indikator memiliki sumber data, owner, SLA, severity, dan redaction rule.

### Fase 1 — Trusted-boundary snapshot dan contract test

**Tujuan:** menyediakan satu sumber data dashboard melalui RPC admin-only, bukan query raw dari browser.

**Pekerjaan:**

- Tambahkan migration RPC `service_admin_get_operations_snapshot`.
- Batasi role ke authenticated admin dan validasi maksimum window 31 hari.
- Kembalikan agregat count, oldest timestamp, overdue count, trend, severity, dan `generated_at`.
- Redaksi payment destination, payout snapshot, document path, signed URL, dan payload webhook.
- Tambahkan query index seperlunya berdasarkan status, `created_at`, `sla_due_at`, dan `updated_at`.
- Tambahkan contract test authorization, window limit, redaction, empty dataset, dan deterministic severity.

**Output:** migration snapshot, tipe response, metric dictionary yang teruji, dan contract suite.

**Exit criteria:** RPC lulus static/security contract test dan tidak mengubah lifecycle finansial.

### Fase 2 — Dashboard admin read-only

**Tujuan:** memberi admin visibilitas terpusat tanpa menambahkan aksi eksternal otomatis.

**Pekerjaan:**

- Buat `AdminServiceOperationsPage` atau tab Operations pada halaman admin services.
- Rancang hierarchy visual terlebih dahulu: page header, summary metric cards, alert strip, queue sections, lalu detail actions.
- Gunakan card dari global design system untuk setiap metric dan queue surface; jangan membuat div card baru dengan radius/shadow/warna bespoke.
- Tambahkan filter window 1 jam, 24 jam, 7 hari, dan 31 hari.
- Tampilkan kartu KPI untuk seluruh indikator Sprint 4.4.
- Tambahkan severity, oldest age, owner, SLA, dan link ke queue detail.
- Implementasikan loading, error, empty, stale-data, refresh, dan retry state.
- Tampilkan `generated_at` dan umur snapshot.
- Pastikan frontend hanya menampilkan response RPC dan tidak menghitung ulang metrik dari raw records.
- Pastikan responsive layout tidak menghasilkan card provider/metric yang menyempit, teks terpotong tanpa affordance, atau action yang keluar dari viewport.

**Output:** dashboard read-only yang dapat digunakan untuk daily operations review.

**Exit criteria:** TypeScript, lint, build, component/contract test, accessibility smoke check, dan visual responsive review lulus menggunakan global design system.

### Fase 3 — Operational actions dan audit trail

**Tujuan:** menghubungkan alert dengan tindakan operasional yang sudah diizinkan, tanpa melakukan pembayaran eksternal secara otomatis.

**Pekerjaan:**

- Tambahkan acknowledge alert tanpa menghapus case dari queue.
- Gunakan owner/SLA/retry yang sudah tersedia pada reconciliation queue.
- Tambahkan deep link ke payment exception, document integrity inventory, payout control, dan provider review.
- Pastikan claim, retry, status update, dan resolution mencatat actor serta timestamp.
- Tambahkan deduplication key untuk alert berbasis case dan time window.
- Sediakan error state bila RPC action gagal; jangan menampilkan aksi berhasil secara optimistis.

**Output:** alur dashboard-to-queue yang auditable dan dapat diulang dengan aman.

**Exit criteria:** setiap aksi memiliki audit trail, authorization check, idempotency behavior, dan test negative-path.

### Fase 4 — Runtime validation production

**Tujuan:** membuktikan snapshot dan dashboard membaca data nyata tanpa mengganggu transaksi production.

**Pekerjaan:**

- Terapkan migration melalui prosedur deployment production yang digunakan repository.
- Jalankan smoke test RPC sebagai admin dan authenticated non-admin.
- Verifikasi redaction pada response dan tidak adanya akses lintas tenant/provider.
- Cocokkan sample count dashboard dengan query read-only yang diaudit.
- Buat synthetic atau test-safe case untuk overdue SLA dan retry jika mekanisme production mengizinkan.
- Pantau error RPC, latency, query cost, dan refresh rate.

**Output:** runtime evidence, query performance record, dan daftar incident/rollback signal.

**Exit criteria:** tidak ada P1 security/financial integrity issue, RPC stabil, dan metrik tidak menunjukkan drift yang tidak dijelaskan.

### Fase 5 — Alert channel dan on-call readiness

**Tujuan:** mengubah dashboard pasif menjadi monitoring operasional yang memiliki jalur eskalasi.

**Pekerjaan:**

- Hubungkan snapshot/scheduler ke channel alert yang disetujui.
- Konfigurasi secret hanya melalui secret manager, bukan source code atau frontend.
- Atur deduplication, cooldown, escalation, dan quiet hours bila diperlukan.
- Uji alert untuk refund overdue, payout failed, webhook failure spike, orphan growth, dan security denied spike.
- Dokumentasikan runbook: siapa menerima alert, tindakan pertama, batas eskalasi, dan bukti penyelesaian.
- Simulasikan alert tanpa mengirim refund atau transfer nyata.

**Output:** alert policy production, runbook, channel ownership, dan evidence delivery.

**Exit criteria:** setiap alert CRITICAL memiliki owner, channel, SLA, acknowledgement path, dan escalation fallback.

### Fase 6 — E2E, load, backup/restore, dan pilot terbatas

**Tujuan:** memenuhi gate Sprint 4 yang tidak dapat dibuktikan hanya dengan code-level test.

**Pekerjaan:**

- Jalankan E2E admin/provider/buyer untuk registration, requirement review, payment review, refund case, payout, dan dispute.
- Jalankan load test webhook duplicate/late/mismatch, reconciliation retry, payment queue backlog, admin pagination, dan document cleanup queue.
- Validasi backup/restore untuk service request, payment, proof, reconciliation case, requirement metadata, payout snapshot, audit log, serta object storage.
- Pastikan tidak ada exception tanpa owner dan SLA.
- Jalankan pilot dengan provider/kategori terbatas, admin on-call, monitoring aktif, dan daily review.
- Catat unresolved P1 dan hentikan perluasan pilot bila financial integrity atau security gate gagal.

**Output:** E2E report, load report, restore evidence, pilot decision, dan go/no-go record.

**Exit criteria:** seluruh acceptance Sprint 4 terpenuhi atau blocker terdokumentasi dan marketplace tidak dibuka lebih luas.

### Urutan gate antar fase

Fase 0 harus selesai sebelum Fase 1. Fase 1 harus lulus sebelum Fase 2. Fase 3 dapat dikerjakan paralel dengan hardening UI, tetapi harus lulus sebelum Fase 4. Fase 4 menjadi prasyarat Fase 5. Fase 5 dan seluruh validasi Sprint 2 runtime menjadi prasyarat Fase 6.

Kegagalan pada security, authorization, webhook idempotency, refund ownership/SLA, atau financial integrity menghentikan promosi fase. Build dan contract test yang lulus tidak boleh dipakai sebagai pengganti runtime, load, backup/restore, atau pilot acceptance.

## Acceptance criteria code-level

- Admin dapat melihat seluruh KPI operasi jasa pada satu dashboard.
- Non-admin tidak dapat membaca snapshot atau detail alert melalui RPC.
- Snapshot tidak memuat secret, raw payment destination, signed URL, atau document object path.
- Refund overdue dihitung dari `sla_due_at`, bukan dari waktu browser.
- Payout failed, reconciliation backlog, orphan growth, dan webhook failure/duplicate memiliki indikator terpisah.
- Dashboard memiliki loading, error, empty, stale-data, window filter, dan refresh state.
- Acknowledge, assign, retry, dan resolution memiliki audit actor serta timestamp.
- Semua test lokal, build, lint, dan migration validation lulus.

## Non-goals dan blocker eksternal

- Tidak melakukan refund otomatis.
- Tidak melakukan transfer payout otomatis.
- Tidak menggantikan integration test RLS Sprint 2.
- Tidak membuktikan webhook idempotency pada load test.
- Tidak membuktikan backup/restore atau object-storage restore.
- Tidak mengaktifkan alert channel production tanpa konfigurasi scheduler/secret dan owner on-call.
- Tidak membuka pilot publik sebelum acceptance Sprint 4 lainnya terpenuhi.

## Risiko dan mitigasi

- **Definisi metrik berbeda antar tabel:** buat query contract test dan dokumentasikan sumber setiap kartu.
- **Dashboard menjadi jalur bocor data finansial:** gunakan RPC aggregate dan redaction server-side; jangan select `*` dari payout/payment.
- **Alert fatigue:** mulai dari threshold konservatif, tampilkan severity dan deduplikasi berdasarkan case/window.
- **Data snapshot stale:** tampilkan `generated_at`, umur data, dan tombol refresh; tandai snapshot stale bila melewati batas.
- **Operasional tidak memiliki owner:** pertahankan field owner dan SLA sebagai syarat penyelesaian acceptance.
