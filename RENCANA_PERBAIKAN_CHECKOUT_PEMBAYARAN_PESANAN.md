# Rencana Perbaikan Checkout, Pembayaran, dan Pesanan Sadesa

**Tanggal:** 22 November 2026  
**Repository:** `bonangpanjinur/Sadesa-fix`  
**Branch:** `main`  
**Commit baseline:** `e9c95663`

## 1. Tujuan

Rencana ini bertujuan memperkuat alur checkout sampai pesanan selesai, khususnya pembayaran QRIS Dinamis GDC. Fokus utamanya adalah memastikan status pembayaran cepat, akurat, aman, tidak menghasilkan notifikasi ganda, dan mudah dipahami oleh buyer maupun merchant.

Target pengalaman pengguna:

- Setelah pembayaran berhasil, status order berubah ke `PAID` dan tampil di halaman buyer serta merchant tanpa refresh manual.
- Buyer menerima satu notifikasi pembayaran yang jelas.
- Merchant menerima informasi bahwa order sudah dibayar dan siap diproses.
- Pembayaran tidak gagal hanya karena notifikasi atau push notification bermasalah.
- User tidak terdorong melakukan pembayaran dua kali ketika status provider masih dalam proses sinkronisasi.
- Admin memiliki audit trail yang cukup untuk menangani komplain pembayaran.

## 2. Kondisi yang Sudah Berjalan

Perbaikan berikut sudah diterapkan:

- Halaman QRIS GDC melakukan polling setiap 5 detik selama status masih `PENDING`.
- Halaman payment user login memiliki Supabase Realtime untuk order terkait.
- Worker rekonsiliasi GDC dijadwalkan setiap 1 menit sebagai fallback ketika halaman pembayaran ditutup.
- Settlement menggunakan RPC `settle_gdc_qris_mpm_payment` dengan validasi identity, nominal, currency, deadline, reservasi stok, row lock, dan duplicate settlement.
- Trigger notifikasi khusus pembayaran sudah dibuat untuk buyer dan merchant.
- QRIS universal dan download QR tetap tersedia.
- Shortcut DANA, ShopeePay, GoPay, OVO, dan LinkAja tetap disembunyikan sampai deep link resmi tersedia.
- Guest checkout tetap tidak menggunakan QRIS Dinamis GDC karena function GDC membutuhkan sesi login.

Status item lanjutan berdasarkan source dan contract test repository:

- [x] Menghindari notifikasi ganda secara deterministik untuk settlement marketplace.
- [x] Membuat notifikasi fail-safe agar tidak menggagalkan settlement.
- [x] Menambahkan deduplication key khusus untuk push notification pembayaran.
- [x] Menambahkan countdown dan state pembayaran yang lebih jelas pada halaman pembayaran.
- [x] Menampilkan waktu pembayaran pada seluruh halaman order buyer dan merchant.
- [x] Menambahkan status verifikasi untuk pembayaran yang belum terdeteksi serta peringatan agar tidak membayar ulang.
- [x] Menambahkan audit log settlement marketplace sesuai field P2.1 pada jalur polling, reconcile, dan webhook handler (source-level; belum diverifikasi di runtime).
- [ ] Mengintegrasikan webhook resmi GDC; source handler, parser, idempotency ledger, audit, dan contract test sudah tersedia, tetapi aktivasi tetap menunggu kontrak signature/replay protection tertulis dari GDC serta uji staging.

> Status di atas adalah status code-level. Migration, scheduler, credential provider, transaksi sandbox, dan UAT staging/production belum dianggap selesai hanya karena source dan test repository tersedia.

## 3. Prinsip Teknis

### 3.1 Settlement adalah sumber kebenaran pembayaran

Browser tidak boleh menentukan bahwa pembayaran berhasil. Status `PAID` hanya boleh ditetapkan oleh jalur server yang telah memvalidasi response GDC dan memanggil settlement RPC.

### 3.2 Notifikasi tidak boleh menggagalkan pembayaran

Jika insert notifikasi, push queue, atau provider push gagal, transaksi settlement tetap harus dapat berhasil. Kegagalan notifikasi harus dicatat dan diproses ulang secara terpisah.

### 3.3 Semua event pembayaran harus idempotent

Query provider, webhook, worker, retry, dan refresh browser dapat terjadi berkali-kali. Semua jalur harus aman apabila menerima event pembayaran yang sama lebih dari satu kali.

### 3.4 Jangan menebak kontrak webhook GDC

Webhook hanya boleh diaktifkan setelah GDC memberikan dokumentasi resmi mengenai URL callback, signature, header, payload, response code, retry behavior, dan timestamp tolerance.

## 4. Prioritas Implementasi

## P0 — Keamanan dan konsistensi pembayaran

### P0.1 Hilangkan notifikasi ganda

**Masalah:** Settlement mengubah `payment_status` menjadi `PAID` dan `status` menjadi `PROCESSED`. Trigger generic order status dapat mengirim notifikasi `Sedang Diproses`, sementara trigger pembayaran mengirim `Pembayaran Diterima`.

**Perubahan:**

- Ubah trigger `notify_order_change()` agar tidak mengirim notifikasi generic ketika:
  - `OLD.payment_status` bukan `PAID`;
  - `NEW.payment_status = 'PAID'`;
  - perubahan status yang sama terjadi dalam transaksi settlement.
- Buyer menerima notifikasi khusus `Pembayaran Diterima` sebagai notifikasi utama.
- Merchant menerima notifikasi `Pembayaran Diterima` dan order siap diproses.
- Perubahan status berikutnya, seperti `SENT` atau `DONE`, tetap mengirim notifikasi generic.

**Kriteria selesai:**

- Satu settlement normal menghasilkan paling banyak satu notifikasi pembayaran buyer.
- Satu settlement normal menghasilkan paling banyak satu notifikasi pembayaran merchant.
- Perubahan status non-pembayaran tetap menghasilkan notifikasi status order.

### P0.2 Buat trigger notifikasi fail-safe

**Masalah:** Trigger database berjalan dalam transaksi yang sama dengan update order. Jika `notification_delivery_jobs` atau insert notification gagal, settlement berpotensi ikut rollback.

**Perubahan:**

- Settlement payment tidak boleh bergantung pada keberhasilan push queue.
- Gunakan pola outbox yang aman atau blok `EXCEPTION` terkontrol pada bagian notifikasi.
- Jika notifikasi gagal, tulis error ke tabel/log observability tanpa melempar error ke transaksi settlement.
- Sediakan retry worker untuk job notifikasi yang gagal.

**Catatan:** Jangan menangkap error settlement. Hanya error pengiriman notifikasi yang boleh dibuat fail-safe.

**Kriteria selesai:**

- Simulasi kegagalan insert push job tidak membatalkan perubahan `orders.payment_status = 'PAID'`.
- Error notifikasi dapat ditemukan oleh admin/monitoring.
- Settlement tetap idempotent.

### P0.3 Tambahkan deduplication key

**Masalah:** Retry atau trigger yang dieksekusi ulang dapat membuat push notification ganda.

**Perubahan:**

Gunakan key deterministik:

```text
payment_received:buyer:{order_id}
payment_received:merchant:{order_id}
```

- Tambahkan unique constraint atau unique index pada scope deduplication yang sesuai dengan struktur tabel.
- Gunakan `ON CONFLICT DO NOTHING` saat enqueue.
- Jangan menggunakan timestamp sebagai bagian dari deduplication key.

**Kriteria selesai:**

- Repeated settlement atau repeated worker tidak membuat push job pembayaran baru.
- Buyer dan merchant tetap menerima maksimal satu event pembayaran untuk satu order.

## P1 — UX pembayaran dan status order

### P1.1 [Selesai] Tambahkan countdown pembayaran

**File terkait:**

- `src/pages/PaymentConfirmationPage.tsx`
- komponen status pembayaran terkait

**Perubahan:**

- Tampilkan waktu tersisa berdasarkan `confirmation_deadline`.
- Tampilkan state:
  - `Menunggu pembayaran`;
  - `Sedang memeriksa pembayaran`;
  - `Pembayaran diterima`;
  - `Pembayaran gagal`;
  - `QRIS kedaluwarsa`;
  - `Pembayaran sedang diverifikasi`.
- Hentikan polling ketika deadline terlewati.
- Tampilkan tombol `Cek Status Sekarang`.
- Tampilkan tombol retry hanya untuk error pembuatan QR yang aman diulang.
- Jangan menampilkan retry pembayaran yang dapat membuat user membayar dua kali.

**Kriteria selesai:**

- User dapat melihat sisa waktu pembayaran.
- User memahami kapan QR tidak lagi valid.
- User mendapat peringatan untuk tidak membayar ulang ketika transaksi sedang diverifikasi.

### P1.2 [Selesai] Tampilkan waktu update dan waktu pembayaran

**Perubahan:**

- Tambahkan `payment_paid_at` pada query detail/list order yang relevan.
- Tampilkan waktu pembayaran dalam format lokal Indonesia.
- Tampilkan `Terakhir diperiksa pada ...` pada halaman payment.
- Tampilkan status koneksi realtime atau fallback polling jika subscription terputus.

**Kriteria selesai:**

- Buyer dapat melihat kapan pembayaran diterima.
- Merchant dapat melihat kapan pembayaran diterima.
- Timestamp tidak berasal dari waktu browser sebagai sumber kebenaran.

### P1.3 [Selesai] Pisahkan status pembayaran dan status proses order

**Perubahan:**

Gunakan dua badge berbeda:

```text
Pembayaran: Sudah Dibayar
Pesanan: Sedang Diproses
```

Status pembayaran yang disarankan:

- `UNPAID` / `PENDING_TRANSFER` — Belum dibayar;
- `PENDING_VERIFICATION` — Sedang diverifikasi;
- `PAID` — Sudah dibayar;
- `FAILED` — Pembayaran gagal;
- `EXPIRED` — Batas pembayaran lewat;
- `REFUNDED` — Dana dikembalikan.

**Kriteria selesai:**

- User tidak perlu menebak status pembayaran dari status proses order.
- Merchant dapat memfilter order berdasarkan status pembayaran.

### P1.4 [Selesai] Perbaiki status “sudah bayar tetapi belum terdeteksi”

**Perubahan copy:**

> Pembayaran sedang diverifikasi. Jangan melakukan pembayaran ulang. Status akan diperbarui otomatis setelah konfirmasi dari penyedia pembayaran.

**Perubahan teknis:**

- Jika query GDC timeout atau provider mengembalikan status belum final, jangan ubah order menjadi `FAILED`.
- Pertahankan state `PENDING` atau `PENDING_VERIFICATION`.
- Sediakan retry query, bukan retry payment creation.

## P2 — Observability dan dukungan admin

### P2.1 Tambahkan audit log settlement

**Status (27 November 2026):** migration `gdc_qris_mpm_observability_20261127210000` telah diterapkan ke project production `Sadesa`. Migration korektif `gdc_qris_observability_append_only_grants` mencabut hak `UPDATE`, `DELETE`, dan `TRUNCATE` dari `service_role` lalu memberi hanya `SELECT`/`INSERT`; verifikasi read-only mengonfirmasi kedua tabel memiliki RLS aktif dan privilege tersebut sesuai. Polling, reconcile, dan handler webhook menulis hasil settlement melalui helper dengan error code allow-list. Belum ada settlement live yang dijalankan; runtime end-to-end belum diverifikasi.

Catat minimal:

- `order_id`;
- `payment_id`;
- `partner_reference_no`;
- `reference_no`;
- `external_id`;
- nominal yang diminta;
- nominal dari provider;
- currency;
- response code GDC;
- transaction status GDC;
- `provider_paid_at`;
- waktu query;
- waktu settlement;
- sumber event: `polling`, `reconcile`, atau `webhook`;
- hasil settlement;
- kode error;
- ringkasan error yang tidak membocorkan secret.

**Keamanan:**

- Jangan menyimpan access token, private key, client secret, atau payload sensitif yang tidak diperlukan.
- Batasi akses audit log ke admin/service role.
- Gunakan retention policy sesuai kebutuhan operasional.

### P2.2 Tambahkan metric operasional

**Status (27 November 2026):** source-level metric worker rekonsiliasi GDC dan enam skenario runtime settlement lokal/mock tersedia. Perubahan lokal Fase 4 menambahkan tabel append-only `notification_worker_runs`, agregat admin `get_notification_queue_metrics(...)`, jumlah/umur/status antrean dan hasil delivery, serta pencatatan worker `OK`/`PARTIAL`/`FAILED` dengan kategori error allow-list dan counter numerik saja. Pencatatan run bersifat best-effort agar kegagalan metrik tidak menghentikan delivery. Dashboard admin memberi alert lokal untuk backlog/umur, dead-letter, processing stale, worker tak tercatat/stale, dan run parsial/gagal. Ambang dashboard masih nilai awal; tidak ada channel alert eksternal.

Migration/bootstrap, worker, dashboard, dan tes Fase 4 ini masih perubahan source lokal; migration belum diterapkan dan worker/dashboard belum di-deploy. Tidak tersedia parser atau runtime PostgreSQL lokal, sehingga validasi SQL hanya statis/bootstrap. Scheduler HTTP 200 bukan bukti antrean terkuras atau run metric tertulis. Pemeriksaan read-only production sebelumnya melihat 7.937 job push berstatus `queued`, semua sudah due; 7.717 berumur lebih dari 24 jam dan yang tertua dibuat 28 September 2026. Tidak ada job diproses/diubah/dihapus, dan jangan drain backlog lama sebelum ada keputusan operasional eksplisit.

Metric yang disarankan:

- waktu rata-rata dari `provider_paid_at` ke `orders.payment_paid_at`;
- jumlah payment query per order;
- jumlah settlement duplicate;
- jumlah amount mismatch;
- jumlah payment expired;
- jumlah paid-after-expiry;
- jumlah notification queue failure;
- jumlah order yang masih `PENDING` lebih dari batas normal;
- keberhasilan worker rekonsiliasi per eksekusi.

### P2.3 Tambahkan monitoring worker

**Status:** metric reconcile GDC tersedia pada source. Untuk worker notifikasi, source kini menyimpan hasil per eksekusi dan dashboard admin menampilkan hasil, durasi, counter, status stale, dan alert lokal. Bukti write metric di production belum ada; scheduler HTTP 200 tidak membuktikan antrean terproses.

Worker setiap menit perlu memiliki:

- log jumlah order yang diperiksa;
- jumlah pembayaran berhasil disettle;
- jumlah error provider;
- durasi eksekusi;
- status HTTP function;
- alert jika worker gagal berulang;
- alert jika tidak ada eksekusi selama periode tertentu.

## P3 — Integrasi webhook resmi GDC

Webhook menjadi target akhir untuk mengurangi ketergantungan pada polling dan worker.

### Prasyarat dari GDC

Minta dokumentasi resmi berikut:

- URL, HTTP method, content type, dan persyaratan TLS/IP allowlist;
- autentikasi callback serta nama/header signature dan algoritma yang tepat;
- byte yang ditandatangani, canonicalization (termasuk urutan/encoding), encoding signature, dan cara memverifikasi raw request body;
- cara memperoleh, menyimpan, merotasi, dan membedakan key sandbox/production secara aman;
- timestamp, toleransi clock skew, nonce/event identifier, dan aturan proteksi replay;
- schema payload lengkap: merchant, order/reference, payment/transaction ID, external ID, nominal, currency, status, waktu provider, dan field wajib/opsional;
- definisi idempotency key, perilaku event duplicate/out-of-order, dan pemetaan semua status provider ke state internal;
- format ACK (HTTP status dan body), timeout, jadwal/jumlah retry, backoff, dan kapan GDC berhenti retry;
- sandbox dan production endpoint serta prosedur aktivasi;
- contoh resmi event sukses, pending, failed, expired/cancelled bila tersedia, duplicate, malformed, signature tidak valid, retry, dan event terlambat.

### Implementasi setelah kontrak tersedia

1. Buat Edge Function webhook khusus.
2. Validasi signature sebelum membaca event sebagai valid.
3. Validasi merchant, reference, external ID, nominal, currency, dan order mapping.
4. Simpan event idempotency sebelum settlement.
5. Panggil RPC settlement yang sama dengan polling.
6. Kembalikan response sesuai kontrak GDC.
7. Pertahankan polling dan worker sebagai fallback.
8. Tambahkan test signature valid, signature invalid, replay, duplicate, mismatch, dan event terlambat.

**Larangan:** Jangan mengaktifkan endpoint legacy `gdc-webhook` hanya karena endpoint tersebut sudah ada. Endpoint legacy tetap dianggap non-canonical sampai kontrak resmi GDC diverifikasi.

## 5. Rencana Perubahan File

### Frontend

- `src/pages/PaymentConfirmationPage.tsx`
  - countdown;
  - last checked timestamp;
  - state pending verification;
  - error/retry copy;
  - proteksi agar user tidak membayar ulang.

- `src/pages/OrdersPage.tsx`
  - badge payment status;
  - `payment_paid_at`;
  - filter/status copy;
  - toast khusus payment received.

- `src/pages/merchant/MerchantOrdersPage.tsx`
  - badge payment status;
  - filter PAID/UNPAID/FAILED/EXPIRED;
  - waktu pembayaran;
  - highlight order yang baru dibayar.

- `src/hooks/useRealtimeOrders.ts`
  - pastikan perubahan `payment_status` dan `payment_paid_at` selalu meng-update row;
  - fallback refetch ketika realtime offline.

### Backend dan database

- `supabase/functions/gdc-qris-mpm/index.ts`
  - pertahankan settlement server-side;
  - bedakan error provider sementara dan payment failed;
  - teruskan sumber event jika audit log sudah tersedia.

- `supabase/functions/gdc-qris-reconcile/index.ts`
  - tambahkan observability;
  - pastikan retry dan duplicate event aman.

- migration/bootstrap settlement GDC
  - hilangkan duplicate notification;
  - fail-safe notification;
  - dedupe push jobs;
  - audit log settlement.

- `supabase/bootstrap/147_20261121112000_gdc_qris_mpm_worker_schedule.sql`
  - pertahankan worker setiap menit sampai webhook resmi aktif;
  - tambahkan monitoring keberhasilan schedule.

### Test

- `src/pages/PaymentConfirmationPage.test.tsx`
  - countdown;
  - polling fixed interval;
  - pending verification;
  - tidak retry payment setelah provider timeout.

- test RPC/SQL
  - settlement sukses;
  - duplicate settlement;
  - amount mismatch;
  - expired payment;
  - notification failure tidak rollback payment;
  - dedupe buyer dan merchant.

- test realtime
  - buyer menerima update `payment_status`;
  - merchant menerima update `payment_status`;
  - fallback refetch ketika subscription gagal.

## 6. Urutan Eksekusi

### Fase 1 — Konsistensi dan keamanan

1. [x] Hilangkan notifikasi ganda.
2. [x] Buat notification trigger fail-safe.
3. [x] Tambahkan deduplication key.
4. Jalankan migration pada staging terlebih dahulu.
5. Uji settlement normal, duplicate, mismatch, dan notification failure.

### Fase 2 — UX pembayaran

1. [x] Tambahkan countdown.
2. [x] Tambahkan last checked timestamp pada halaman pembayaran.
3. [x] Tambahkan pending verification state.
4. [x] Tambahkan waktu `payment_paid_at` pada halaman pembayaran dari data server.
5. [x] Tambahkan warning jangan membayar ulang dan guard terminal ketika provider sudah `PAID`.

### Fase 3 — Halaman order

1. [x] Tambahkan payment badge buyer.
2. [x] Tambahkan payment badge merchant.
3. [x] Tambahkan filter payment status merchant.
4. [x] Tambahkan fallback refetch realtime.
5. [x] Tambahkan highlight order baru dibayar.

### Fase 4 — Observability

1. [x] Tambahkan tabel audit settlement dan pencatatan source-level untuk polling, reconcile, serta webhook handler; migration diterapkan ke production dan ACL append-only diverifikasi read-only.
2. [x] Tambahkan source metric worker notification dan antrean, dengan tabel append-only, agregasi admin, counter per run, serta kategori error allow-list; migration Fase 4 dan bukti penulisan metric production masih menunggu.
3. [x] Tambahkan dashboard admin dan alert lokal berambang awal untuk queue/worker; deployment production dan konfigurasi alert eksternal belum dilakukan.
4. [x] Uji jalur settlement runtime lokal/mock untuk sukses, amount/currency mismatch, order expired yang ditolak RPC, error RPC, provider failed/pending, dan event kredit yang tidak ada (tanpa jaringan atau DB nyata).
5. [ ] Uji provider timeout, worker failure, serta settlement end-to-end pada staging terpisah; runtime production tidak diuji. Contract/mock test lokal sudah lulus, tetapi tidak menggantikan transaksi provider/staging.
6. [ ] Terapkan migration Fase 4 dan deploy worker/dashboard setelah persetujuan eksplisit; verifikasi ACL/RPC serta bukti metrik run tertulis. Jangan drain antrean push lama tanpa keputusan operasional terpisah.

### Fase 5 — Webhook resmi GDC

1. [x] Verifikasi field/header callback resmi GDC melalui dokumentasi provider; algoritme signature, canonical input, timestamp tolerance, dan replay protection belum dijelaskan provider dan tetap menjadi gate aktivasi.
2. [x] Implementasikan webhook terpisah secara fail-closed; parser mewajibkan field callback resmi dan handler tetap disabled tanpa konfigurasi eksplisit.
3. [x] Tambahkan contract test signature, payload required fields, duplicate digest, identity, amount/currency mismatch, serta status failed/pending; uji provider nyata belum dilakukan.
4. [ ] Jalankan webhook bersama polling/worker sebagai fallback setelah kontrak signature, secret, deployment, dan UAT staging disetujui.
5. [ ] Setelah stabil, evaluasi apakah interval worker dapat dikurangi berdasarkan metrik runtime dan bukti settlement provider.

## 7. Acceptance Checklist

Sebuah perubahan dianggap selesai apabila:

- [x] Pembayaran sukses mengubah `orders.payment_status` menjadi `PAID` melalui settlement server-side.
- [x] `payment_paid_at` terisi dari waktu provider atau waktu server yang tervalidasi.
- [x] Buyer menerima satu notifikasi pembayaran.
- [x] Merchant menerima satu notifikasi pembayaran.
- [x] Push notification tidak menggagalkan settlement.
- [x] Retry tidak menghasilkan notifikasi ganda.
- [x] Halaman pembayaran berubah tanpa refresh manual melalui realtime dan polling fallback.
- [x] Daftar order buyer berubah tanpa refresh manual melalui realtime update.
- [x] Daftar order merchant berubah tanpa refresh manual melalui realtime update dan refetch.
- [x] User melihat pesan jelas ketika pembayaran masih diverifikasi.
- [x] User melihat countdown dan status expired.
- [x] User diperingatkan untuk tidak membayar ulang ketika status belum final.
- [x] Duplicate settlement tidak mengubah hasil menjadi tidak konsisten.
- [x] Amount mismatch ditolak dan dicatat sebagai mismatch untuk review.
- [x] Payment after expiry ditolak dan dicatat untuk review.
- [ ] Worker rekonsiliasi memiliki log dan monitoring runtime (source-level run metrics tersedia; scheduler/alert remote belum diverifikasi).
- [ ] Metric notification queue dan dashboard admin aktif di production (source/bootstrap tersedia; deployment dan penulisan metrik runtime belum diverifikasi).
- [x] Audit log tidak menyimpan secret provider pada source/schema contract (runtime belum diverifikasi).
- [x] Semua test terkait yang dijalankan untuk perubahan ini lulus.
- [x] Build production lulus.
- [x] Bootstrap dan migration validation lulus.
- [x] Perubahan dokumentasi ini sudah dicommit dan dipush ke `main`.

### Bukti validasi repository terbaru

- [x] Contract/runtime test GDC dan notification monitoring: **43/43 lulus**.
- [x] `pnpm validate:migrations`: **209 SQL deployment files tervalidasi**; hanya warning duplicate timestamp historis.
- [x] `pnpm validate:db-bootstrap`: **415 migration dalam 209 ordered bundles tervalidasi**.
- [x] Lint, production build, dan `git diff --check` lulus pada perubahan sebelumnya.
- [ ] Bukti staging/provider, scheduler remote, deployment Edge Function, secret Vault, transaksi settlement, dan alert production belum tersedia di repository/session ini.

> Catatan Fase 5: source dan contract test sudah disiapkan, tetapi webhook tidak boleh diaktifkan sebelum GDC mengonfirmasi algoritme signature callback dan mekanisme replay protection secara tertulis. Verifikasi staging/provider, deployment migration, konfigurasi secret, dan evaluasi interval worker tetap merupakan pekerjaan operasional terpisah.

> Checklist ini membedakan bukti source/test repository dari verifikasi runtime. Item notifikasi, monitoring, audit log, dan UAT staging/production tetap terbuka sampai ada bukti implementasi dan/atau observability yang sesuai.

## 8. Risiko dan Mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| GDC query timeout | Status terlambat | Pertahankan `PENDING`, retry query, jangan membuat payment baru |
| Worker gagal | Settlement terlambat | Monitoring, retry, webhook resmi sebagai target akhir |
| Notification queue gagal | Notifikasi tidak terkirim | Fail-safe trigger dan retry queue |
| Trigger menghasilkan duplikasi | User menerima spam | Deterministic dedupe key dan unique constraint |
| Pembayaran setelah deadline | Order tidak dapat diproses aman | Validasi settlement, tandai untuk review admin |
| Realtime terputus | UI tidak berubah otomatis | Fallback polling/refetch dan indikator koneksi |
| Webhook signature salah | Settlement palsu | Jangan aktifkan tanpa kontrak resmi dan test signature |
| Perbedaan migration production/repository | Perilaku tidak konsisten | Catat migration runtime dan lakukan verification read-only |

## 9. Keputusan yang Harus Dipertahankan

- Deep link DANA, ShopeePay, GoPay, OVO, dan LinkAja tetap kosong sampai ada deep link resmi.
- QRIS universal dan QR download tetap tersedia.
- Guest checkout tetap menggunakan transfer/manual payment sampai alur autentikasi guest untuk GDC dirancang dan diamankan.
- Settlement tetap dilakukan server-side.
- Webhook legacy tidak diaktifkan tanpa validasi signature resmi GDC.
- Worker satu menit dipertahankan sebagai fallback sampai webhook resmi terbukti stabil.
