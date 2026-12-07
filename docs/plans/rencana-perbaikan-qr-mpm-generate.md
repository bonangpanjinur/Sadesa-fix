# Rencana Perbaikan QR MPM Generate

**Scope:** integrasi payment gateway GDC untuk endpoint `qr-mpm-generate` pada Sadesa.
**Target branch:** `staging`
**Mode:** rencana berjalan; P0 database guard sudah diterapkan di Supabase staging.

## Status eksekusi per 2026-12-07

- [x] Migration P0 integritas merchant-profile diterapkan di Supabase project `Sadesa-Staging` (`oinpwkiztwthtefsrvdo`).
- [x] Migration P0 provider-validation gate diterapkan di Supabase staging.
- [x] Foreign key komposit `(profile_id, merchant_id)` aktif.
- [x] Unique index `(order_id, idempotency_key)` aktif.
- [x] RPC `reserve_gdc_qris_attempt(uuid, text)` aktif, fail-closed, dan terbatas ke `service_role`.
- [x] Contract test P0 lulus: 5/5.
- [x] Bootstrap manifest dan checksum diperbarui; validator bootstrap lulus.
- [x] Commit dibuat dan didorong pada branch `staging`: `99a7cf1ff5f2127ed92a98c1ccc2936862b3d8b9`.
- [x] Commit didorong ke GitHub repository `bonangpanjinur/Sadesa-fix`, branch `staging`, menggunakan akun GitHub yang terkait dengan email `bopan86@gmail.com`.
- [x] Error TypeScript pada `src/pages/GuestOrderStatusPage.tsx:128` diperbaiki dengan memakai state `token` yang sudah divalidasi sebelum render.
- [x] Perbaikan TypeScript didorong ke GitHub dalam commit `4449b76870c141d532e0f0174de36f65d7bf07bc`.
- [x] Pemeriksaan lanjutan `pnpm exec tsc --noEmit` lulus tanpa error TypeScript berikutnya.
- [x] Jalur checkout MPM menandai hasil Generate ambigu sebagai `UNKNOWN`, mempertahankan identitas attempt, dan memblokir Generate ulang otomatis; UI memperingatkan pembeli agar tidak meminta QR kedua.
- [x] Tes regresi terfokus lulus: 43/43 pada delapan file QR MPM.
- [ ] Run lebih luas mencakup 106 tes, 103 lulus dan 3 gagal pada dua contract test Checkout/merchant mapping yang tidak disentuh oleh perubahan ini; gate penuh belum dinyatakan lulus.
- [ ] Migration bootstrap `223_20261207193000_gdc_qris_mpm_unknown_outcome.sql` dan perubahan Edge Function belum diterapkan/deploy ke Supabase staging; perlu validasi operator dan sandbox sebelum rollout.
- [ ] Rekonsiliasi provider untuk outcome `UNKNOWN` tetap belum tersedia pada jalur MPM legacy; jangan retry sebelum status transaksi diverifikasi.
- [ ] `pnpm validate:change-safety` masih belum lulus pada tahap test suite umum: 301 test lulus, 33 gagal dalam 24 file; kegagalan tersebut bukan berasal dari perubahan token ini.
- [ ] Validasi provider GDC untuk `MomToast` belum dilakukan; status tetap `NOT_CHECKED` dan merchant tetap fail-closed.
- [ ] Tidak ada merchant baru yang diaktifkan dan belum ada perubahan production.

## Sasaran akhir

1. Setiap order hanya memiliki satu alur QR MPM yang canonical.
2. Kredensial GDC selalu diambil dari profil merchant yang benar.
3. Retry aman dan dapat dideduplikasi.
4. Generate, callback/query, reconciliation, dan settlement memakai referensi transaksi yang sama.
5. Merchant hanya dapat menggunakan QR MPM setelah mapping lokal dan validasi provider berhasil.
6. Aktivasi dilakukan bertahap, dimulai dari `MomToast` dan tidak langsung untuk semua merchant.

## Prioritas eksekusi

| Prioritas | Area | Hasil yang harus dicapai |
|---|---|---|
| P0 | Freeze dan pilih alur canonical | Tidak ada order baru yang masuk ke dua model pembayaran berbeda |
| P0 | Validasi MomToast | Penyebab 32 kegagalan diketahui dan mapping provider terverifikasi |
| P0 | Integritas merchant-profile | `merchant_id` dan `profile_id` tidak dapat tertukar |
| P1 | Idempotensi dan retry | Request yang sama menghasilkan attempt yang sama dan timeout tidak menggandakan QR |
| P1 | State machine pembayaran | Status generate, paid, failed, expired, dan unknown konsisten |
| P1 | Callback/query/reconciliation | Semua settlement diverifikasi nominal dan referensinya |
| P2 | Onboarding merchant lain | Merchant baru diaktifkan satu per satu setelah lolos checklist |

## Fase 0 — Freeze perubahan berisiko

**Tujuan:** mencegah masalah bertambah selama perbaikan.

### Pekerjaan

1. Jangan menambahkan fitur QR MPM baru ke dua jalur yang ada secara paralel.
2. Catat jalur yang sedang dipakai oleh UI, Edge Function, webhook, scheduler, laporan finansial, dan settlement.
3. Tetapkan feature flag untuk membedakan merchant yang memakai jalur legacy dan jalur canonical.
4. Simpan metrik baseline:
   - jumlah generate berhasil/gagal;
   - jumlah `PENDING`, `FAILED`, `UNKNOWN`, dan `EXPIRED`;
   - rejection code provider;
   - waktu generate sampai QR tampil;
   - waktu QR dibuat sampai settlement.
5. Pastikan retry manual tidak dilakukan pada transaksi yang status provider-nya masih tidak diketahui sebelum query/reconciliation.

### Kriteria selesai

- Daftar seluruh caller dan worker sudah terdokumentasi.
- Tidak ada perubahan perilaku production/staging tanpa feature flag.
- Metrik baseline tersedia untuk dibandingkan setelah rollout.

## Fase 1 — Pilih dan tetapkan sumber kebenaran

**Rekomendasi:** gunakan `gdc_qris_payment_attempts` sebagai model canonical karena sudah menyimpan `profile_id`, request/response payload, QR, expiry, dan status provider.

### Pekerjaan database

1. Tetapkan `gdc_qris_payment_attempts` sebagai sumber kebenaran untuk generate dan status payment.
2. Tambahkan atau pastikan kolom berikut tersedia:
   - `request_key`;
   - `provider_external_id`;
   - `provider_reference_no`;
   - `expires_at`;
   - `provider_code`;
   - `provider_message`;
   - `last_error`;
   - `requested_at` dan `responded_at`.
3. Pertahankan `gdc_qris_mpm_payments` sementara sebagai read model atau compatibility layer.
4. Tambahkan relasi `legacy_payment_id` atau correlation reference jika dua tabel harus hidup selama masa migrasi.
5. Pastikan financial event, audit, webhook, dan reconciliation dapat menunjuk ke attempt canonical.

### Pekerjaan aplikasi

1. Ubah UI dan API agar generate, status, callback, dan query memanggil satu endpoint canonical.
2. Hentikan penulisan langsung ke model legacy setelah semua caller berpindah.
3. Buat job backfill hanya bila diperlukan; jangan membuat attempt baru untuk histori yang sudah final.
4. Tandai data legacy sebagai `legacy` atau `migrated`, bukan menghapusnya.

### Kriteria selesai

- Satu order tidak dapat memiliki pembayaran aktif di dua model.
- Semua status baru dapat ditelusuri melalui attempt canonical.
- Webhook dan reconciliation tidak lagi hanya membaca tabel legacy.

## Fase 2 — Perkuat integritas merchant dan profile (P0 sebagian selesai)

### Pekerjaan database

1. Tambahkan unique constraint komposit pada profile, misalnya:

```sql
UNIQUE (id, merchant_id)
```

2. Tambahkan foreign key komposit pada attempt:

```sql
FOREIGN KEY (profile_id, merchant_id)
REFERENCES gdc_payment_profiles (id, merchant_id)
```

3. Pastikan hanya ada satu profile GDC aktif untuk satu merchant.
4. Pastikan `provider_merchant_id` dan `provider_account_number` tidak boleh kosong atau whitespace.
5. Tambahkan validasi format dan panjang untuk `store_id`, `terminal_id`, dan `service_code` bila field tersebut diwajibkan oleh GDC.
6. Buat RPC administratif transaksional untuk mengaktifkan atau menangguhkan mapping. RPC harus memperbarui secara konsisten:
   - status aplikasi QRIS;
   - `gdc_mpm_enabled`;
   - status profile GDC;
   - hasil validasi provider.

**Status:** item 1 dan 2 sudah diterapkan di staging. Gate provider `VERIFIED`, kecocokan merchant/account, serta akses RPC juga sudah diterapkan. Item 3–6 masih harus diselesaikan melalui hardening workflow dan validasi provider nyata.

### Pekerjaan aplikasi

1. Endpoint generate hanya boleh membaca profile berdasarkan `attempt.profile_id`.
2. Endpoint tidak boleh menerima `merchantId` atau `accountNumber` dari input klien.
3. Jika profile suspended, validation gagal, atau mapping tidak lengkap, tolak generate dengan status yang jelas.
4. Tampilkan status onboarding yang berbeda dari status merchant umum. Merchant `ACTIVE` belum berarti QR MPM siap.

### Kriteria selesai

- Attempt dengan merchant-profile yang tidak cocok ditolak oleh database.
- Merchant hanya dapat generate bila aplikasi QRIS, flag MPM, profile, dan provider validation semuanya aktif.
- Perubahan kredensial GDC tercatat dalam activity log.

## Fase 3 — Idempotensi, retry, dan timeout (P0/P1 sebagian selesai)

### Pekerjaan database

1. Simpan `request_key` pada setiap attempt.
2. Tambahkan unique index sesuai kontrak bisnis:

```sql
UNIQUE (order_id, request_key)
```

3. Pertahankan unique constraint untuk `partner_reference_no`.
4. Simpan attempt dengan status `UNKNOWN` ketika timeout terjadi setelah request kemungkinan diterima provider.
5. Jangan mengubah `UNKNOWN` menjadi attempt baru sebelum query provider atau proses rekonsiliasi selesai.

**Status:** penyimpanan request key, unique index `(order_id, idempotency_key)`, dan reserve idempotent sudah diterapkan di staging. Perubahan kode lokal kini menjaga outcome Generate ambigu pada jalur MPM checkout sebagai `UNKNOWN` dan mencegah pengiriman ulang; migration `223` belum diterapkan di staging, dan query/reconciliation untuk transaksi `UNKNOWN` masih perlu implementasi serta validasi kontrak GDC.

### Pekerjaan aplikasi

1. Gunakan `Idempotency-Key` dari request bila tersedia.
2. Jika tidak tersedia, buat key deterministik berbasis order dan operasi, bukan random pada setiap retry.
3. Bedakan empat kondisi:
   - request belum terkirim;
   - provider menolak;
   - provider menerima tetapi respons hilang;
   - respons sukses tetapi penyimpanan lokal gagal.
4. Untuk retry setelah timeout, query menggunakan referensi yang sama bila kontrak GDC mendukungnya.
5. Buat external ID baru hanya bila GDC mengharuskan retry sebagai transaksi provider baru dan attempt lama sudah ditandai aman.

### Kriteria selesai

- Request ulang dengan key sama mengembalikan attempt yang sama.
- Timeout tidak menghasilkan QR ganda.
- Setiap retry dapat menjelaskan apakah menggunakan referensi lama atau transaksi baru.

## Fase 4 — Implementasi dan validasi `qr-mpm-generate`

### Payload

Payload harus dibentuk server-side dari order dan profile:

```json
{
  "partnerReferenceNo": "<unique-partner-reference>",
  "amount": {
    "value": "50000.00",
    "currency": "IDR"
  },
  "merchantId": "<profile.provider_merchant_id>",
  "additionalInfo": {
    "accountNumber": "<profile.provider_account_number>"
  }
}
```

### Pekerjaan

1. Konfirmasi kepada GDC:
   - apakah format `SADESA-...` valid untuk `partnerReferenceNo`;
   - apakah `accountNumber` harus bertipe `account` atau `active_account`;
   - apakah `storeId` dan `terminalId` wajib dikirim;
   - bagaimana expiry QR dikembalikan dan berapa batas waktunya;
   - apakah `serviceCode` wajib untuk generate dan query.
2. Pastikan semua request memakai HTTPS, timestamp UTC, partner ID, external ID, channel ID, dan signature sesuai kontrak GDC.
3. Validasi respons sukses dengan seluruh syarat berikut:
   - HTTP response berhasil;
   - `responseCode=2004700`;
   - `partnerReferenceNo` sama dengan request;
   - `referenceNo` tersedia;
   - minimal satu dari `qrContent`, `qrUrl`, atau `qrImage` dapat digunakan.
4. Simpan response code dan pesan provider yang telah disanitasi.
5. Jangan mengembalikan QR ke klien bila penyimpanan lokal gagal.
6. Jangan menulis token, signature, private key, atau payload sensitif mentah ke log.

### Kriteria selesai

- Dua merchant dengan profile berbeda menghasilkan payload `merchantId` dan `accountNumber` yang berbeda sesuai mapping masing-masing.
- Nilai credential dari klien diabaikan.
- Respons sukses parsial tidak dianggap sebagai QR siap bayar.

## Fase 5 — Callback, query, expiry, dan settlement

### Callback

1. Autentikasi callback dengan mekanisme yang disepakati GDC.
2. Buat digest/event key unik untuk deduplikasi.
3. Cari attempt berdasarkan `partnerReferenceNo` dan validasi provider reference.
4. Validasi merchant/order, currency, dan nominal.
5. Callback duplikat harus menghasilkan no-op, bukan settlement kedua.

### Query dan reconciliation

1. Jika callback tidak masuk, query memakai `referenceNo`, `partnerReferenceNo`, external ID, dan service code yang asli.
2. Mismatch identitas atau nominal harus masuk status review.
3. Jangan mengubah order menjadi `PAID` hanya berdasarkan status provider tanpa nominal yang cocok.
4. Tentukan state machine tunggal:
   - `CREATING`;
   - `PENDING`;
   - `UNKNOWN`;
   - `SUCCEEDED`/`PAID`;
   - `FAILED`;
   - `EXPIRED`;
   - `REVIEW_REQUIRED` bila model memungkinkan.
5. Selaraskan tiga waktu:
   - expiry provider;
   - `confirmation_deadline` order;
   - late-payment window untuk rekonsiliasi.
6. Pembayaran setelah order expired tidak boleh langsung dikonfirmasi; masuk review/refund sesuai kebijakan.

### Kriteria selesai

- Callback duplikat tidak menggandakan settlement.
- Mismatch nominal/referensi tidak mengubah order menjadi `PAID`.
- Reconciliation dapat menemukan semua transaksi `PENDING` dan `UNKNOWN` tanpa starvation.
- Semua settlement memiliki audit trail.

## Fase 6 — Perbaikan khusus MomToast

MomToast adalah merchant pertama yang harus diperbaiki karena sudah memiliki mapping dan histori transaksi nyata.

### Urutan tindakan

1. Ambil 32 baris `QR_CREATE_FAILED` dan kelompokkan berdasarkan waktu serta correlation ID.
2. Periksa log ter-sanitasi untuk membedakan:
   - `merchant_rejected`;
   - `account_rejected`;
   - `channel_rejected`;
   - `signature_rejected`;
   - `external_id_or_duplicate_rejected`;
   - timeout/provider unavailable.
3. Jalankan provider validation di sandbox untuk pasangan mapping MomToast.
4. Konfirmasi tipe account number dan kebutuhan store/terminal dengan GDC.
5. Periksa satu pembayaran `PENDING` menggunakan query provider sebelum menganggapnya aman untuk settlement.
6. Pastikan tidak ada attempt aktif pada order yang sama di model canonical dan legacy.
7. Setelah validasi berhasil, jadikan MomToast pilot merchant.

### Kriteria selesai

- Penyebab 32 kegagalan diketahui atau dikategorikan secara actionable.
- Mapping MomToast mendapat status provider `VALIDATED` atau status ekuivalen.
- Minimal satu transaksi sandbox berhasil generate, query, dan settlement end-to-end.

## Fase 7 — Onboarding lima merchant lain

Merchant berikut belum boleh diaktifkan langsung: `coba`, `Dapur Emak`, `Kerajinan Mandiri`, `Kopi Desa`, dan `Warung Bu Siti`.

Untuk setiap merchant, lakukan checklist berikut:

1. Buat aplikasi QRIS dan verifikasi data merchant.
2. Isi `gdc_merchant_id` dan `gdc_account_number` melalui admin RPC.
3. Validasi mapping ke provider.
4. Buat profile GDC aktif hanya setelah validasi berhasil.
5. Set `gdc_mpm_enabled=true` melalui workflow transaksional.
6. Jalankan generate QR nominal kecil di sandbox.
7. Uji query, callback, expiry, dan settlement.
8. Aktifkan feature flag per merchant.
9. Pantau minimal satu periode operasi sebelum merchant berikutnya diaktifkan.

## Matriks pengujian wajib

| Skenario | Ekspektasi |
|---|---|
| Merchant tanpa aplikasi QRIS | Generate ditolak dengan status onboarding belum siap |
| Aplikasi aktif tanpa account number | Aktivasi ditolak oleh database |
| Profile `PENDING_VALIDATION` | Reserve ditolak |
| Profile `SUSPENDED` | Attempt baru ditolak |
| Dua merchant dengan mapping berbeda | Payload provider memakai credential masing-masing |
| Request dengan idempotency key sama | Attempt yang sama dikembalikan |
| Dua request paralel untuk order sama | Hanya satu attempt live |
| Timeout setelah provider menerima request | Status `UNKNOWN`, tidak langsung membuat QR kedua |
| Respons `2004700` tanpa QR | Generate dianggap gagal/unknown |
| `partnerReferenceNo` mismatch | Respons ditolak dan diaudit |
| `referenceNo` mismatch saat query | Tidak settlement; masuk review |
| Nominal/currency mismatch | Tidak settlement; masuk review |
| Callback duplikat | No-op dan tercatat sebagai duplicate |
| Pembayaran setelah expiry | Masuk review/refund flow |
| Provider rejection | Kode terklasifikasi dan credential tidak bocor ke log |

## Rollout dan rollback

### Rollout

1. [x] Deploy migration dan database guard code path canonical ke staging.
2. Jalankan seluruh contract test dan integration test.
3. Validasi MomToast di sandbox.
4. Aktifkan MomToast saja.
5. Pantau metrik selama periode pilot.
6. Aktifkan merchant berikutnya satu per satu.
7. Setelah semua merchant stabil, matikan penulisan jalur legacy.
8. Setelah masa observasi dan rekonsiliasi selesai, arsipkan compatibility layer legacy.

### Rollback

Rollback harus dilakukan dengan feature flag, bukan dengan menghapus data. Jika provider rejection meningkat, settlement mismatch muncul, atau status `UNKNOWN` menumpuk:

1. hentikan onboarding merchant baru;
2. nonaktifkan flag canonical untuk merchant terdampak;
3. biarkan transaksi existing menyelesaikan query/reconciliation;
4. jangan membuat QR baru dari order yang masih memiliki attempt `PENDING` atau `UNKNOWN`;
5. lakukan rekonsiliasi dan review manual;
6. simpan audit event dan bukti provider.

## Definition of Done (status saat ini: belum selesai)

Rencana dianggap selesai bila:

- satu model canonical menjadi sumber kebenaran;
- constraint merchant-profile aktif;
- request key tersimpan dan unik sesuai cakupan;
- generate memvalidasi `responseCode`, partner reference, provider reference, dan data QR;
- callback/query/reconciliation memakai state machine yang sama;
- nominal, currency, merchant, dan referensi diverifikasi sebelum settlement;
- expiry konsisten;
- MomToast berhasil melalui pilot end-to-end;
- lima merchant lainnya diaktifkan hanya setelah checklist onboarding lulus;
- dashboard operasional menampilkan success rate, rejection category, pending age, unknown count, mismatch, dan settlement lag;
- tidak ada credential sensitif di log atau response klien.
