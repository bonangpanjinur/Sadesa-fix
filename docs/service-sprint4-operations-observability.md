# Rancangan Sprint 4: Service Marketplace Operations Dashboard & Alerting

**Branch:** `work/service-sprint4-operations-observability`  
**Baseline:** `origin/main` pada commit `b9667b53`  
**Status:** rancangan code-level; belum menerapkan monitoring eksternal atau runtime alert production.

## Tujuan

Menyediakan satu dashboard operasional admin untuk mendeteksi exception marketplace jasa sebelum melewati SLA, tanpa membuka data sensitif kepada browser dan tanpa melakukan refund atau transfer provider secara otomatis.

Fitur ini menutup bagian code-level dari Sprint 4.4 dan memperkuat acceptance Sprint 4 bahwa tidak ada refund/payment exception tanpa owner dan SLA. Validasi staging, load test, provider sandbox, backup/restore, dan pilot tetap menjadi pekerjaan operasional terpisah.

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
