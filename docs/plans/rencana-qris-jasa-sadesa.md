# Rencana QRIS Dinamis untuk Marketplace Jasa SaDesa

**Status:** Rencana implementasi — belum diterapkan ke production  
**Tanggal:** 28 November 2026  
**Repository:** `bonangpanjinur/Sadesa-fix`

## 1. Keputusan arsitektur yang direkomendasikan

SaDesa menggunakan **satu akun/partner QRIS utama** sebagai jalur penerimaan pembayaran, tetapi membuat QRIS dinamis yang unik untuk setiap transaksi jasa.

Provider jasa tidak langsung menjadi merchant QRIS independen pada fase awal. Provider dicatat sebagai pemilik ekonomi transaksi di ledger internal SaDesa, kemudian menerima payout setelah transaksi memenuhi syarat.

```text
Buyer
  ↓
QRIS dinamis unik per service request
  ↓
Merchant/account QRIS utama SaDesa
  ↓
Settlement GDC ke akun SaDesa
  ↓
Ledger transaksi jasa SaDesa
  ├── gross amount
  ├── provider fee / MDR
  ├── platform fee
  ├── provider payout
  └── refund / dispute reserve
  ↓
Payout terkontrol ke provider
```

QR dinamis yang berbeda tidak otomatis berarti merchant-nya berbeda. Perbedaan transaksi dapat berasal dari `partnerReferenceNo`, nominal, dan reference transaksi, sedangkan `merchantId` dan `accountNumber` tetap menggunakan identitas utama SaDesa.

## 2. Dasar implementasi yang sudah tersedia

Repository sudah memiliki fondasi QRIS dinamis jasa:

- Tabel `service_qris_mpm_payments` untuk payment intent per request jasa.
- QR dibuat khusus untuk setiap `service_request`.
- Nominal QR berasal dari agreed quote.
- Settlement memvalidasi nominal, currency, reference, request, fee, dan batas pembayaran.
- Status pembayaran mencakup `PENDING`, `PAID`, `PAID_REVIEW`, `FAILED`, dan `EXPIRED`.
- `platform_fee`, `transfer_fee`, dan `provider_payout` sudah disimpan sebagai snapshot.
- Pembayaran yang tidak cocok masuk `PAID_REVIEW`, bukan langsung dianggap berhasil.
- Mapping QRIS jasa saat ini mengambil `gdc_merchant_id` dan `gdc_account_number` dari konfigurasi utama `admin_payment_info`.
- Provider payout sudah memiliki tabel, metode payout, dan lifecycle admin/manual.

File utama yang terkait:

- `supabase/bootstrap/174_20261124193000_service_qris_mpm_payments.sql`
- `supabase/bootstrap/181_20261125070000_qris_financial_mapping_and_balance.sql`
- `supabase/bootstrap/160_20261123200000_service_provider_payout_controls.sql`
- `supabase/functions/gdc-qris-mpm/index.ts`
- `src/components/service/ServiceQrisPaymentDialog.tsx`
- `src/lib/serviceQrisMpmApi.ts`

## 3. Konfirmasi wajib kepada GDC sebelum aktivasi penuh

Dokumentasi GDC menjelaskan endpoint `QRIS MPM Generate` dengan parameter:

- `partnerReferenceNo`
- `amount`
- `merchantId`
- `additionalInfo.accountNumber`

Dokumentasi tersebut belum secara eksplisit menjelaskan `subMerchantId`, split settlement, atau marketplace settlement. Karena itu, SaDesa harus meminta konfirmasi tertulis dari GDC sebelum menggunakan merchant ID berbeda untuk provider.

Pertanyaan yang harus dikirim ke GDC:

> Apakah SaDesa dapat menggunakan satu partner/account utama, membuat QRIS dinamis untuk banyak provider atau sub-merchant, tetapi seluruh settlement masuk ke account utama SaDesa? Apakah tersedia merchant mapping, sub-merchant identifier, dan laporan settlement per provider?

Pertanyaan lanjutan:

1. Apakah GDC mendukung struktur master merchant/aggregator dan sub-merchant?
2. Apakah provider perlu KYC dan onboarding merchant sendiri?
3. Apakah setiap provider dapat memiliki `merchantId` berbeda tetapi settlement tetap ke account utama SaDesa?
4. Apakah `merchantName` pada hasil QR dapat menampilkan nama provider atau nama SaDesa?
5. Apakah laporan settlement menyediakan `merchantId`, `accountNumber`, `partnerReferenceNo`, `referenceNo`, nominal, fee, dan waktu settlement?
6. Bagaimana prosedur refund, reversal, dan transaksi salah nominal?
7. Apakah pembayaran marketplace diperbolehkan berdasarkan kontrak produk GDC yang digunakan SaDesa?
8. Berapa batas nominal, masa berlaku QR, retry, dan rate limit untuk MPM Generate/Query?
9. Apakah webhook tersedia untuk transaksi QRIS jasa, atau SaDesa harus melakukan polling/query?
10. Bagaimana kategori merchant dan MDR yang berlaku untuk transaksi jasa?

## 4. Fase implementasi

### Fase A — Konfirmasi produk dan compliance GDC

**Tujuan:** memastikan model satu akun SaDesa secara kontraktual diperbolehkan.

Pekerjaan:

- Dapatkan jawaban tertulis dari GDC.
- Pastikan akun utama SaDesa boleh menerima pembayaran atas nama provider.
- Pastikan struktur biaya, MDR, refund, dan payout marketplace diperbolehkan.
- Tetapkan nama merchant yang tampil kepada buyer.
- Simpan bukti approval, dokumen produk, dan perubahan kontrak sebagai artefak release.

**Gate:** tidak ada implementasi production jika GDC belum mengonfirmasi model settlement yang dipilih.

### Fase B — Rapikan model domain dan ledger provider

**Tujuan:** memastikan uang yang masuk ke account utama dapat direkonsiliasi per provider.

Tambahkan atau pastikan field berikut tersimpan secara immutable pada payment intent dan financial event:

- `service_request_id`
- `provider_id`
- `service_profile_id`
- `merchant_owner = SADESA`
- `settlement_owner = SADESA`
- `provider_owner = provider_id`
- `partner_reference_no`
- `gdc_reference_no`
- `gdc_external_id`
- `gross_amount`
- `provider_fee`
- `platform_fee`
- `transfer_fee`
- `provider_payout`
- `currency`
- `paid_at`
- `settlement_status`
- `reconciliation_status`

Buat invariant database:

```text
gross_amount = provider_fee + platform_fee + transfer_fee + provider_payout
```

Aturan penting:

- Nilai payout tidak boleh dihitung ulang dari UI.
- Provider ID diambil dari `service_request`, bukan dari request body buyer.
- Satu payment intent hanya boleh memiliki satu settlement final.
- Satu GDC reference tidak boleh dipetakan ke dua request jasa.
- Payment yang sudah `PAID` tidak boleh dibuat ulang.
- Payment `PAID_REVIEW` tidak boleh menghasilkan payout otomatis.

### Fase C — Perbaiki saldo provider jasa

**Tujuan:** provider dapat melihat saldo dan riwayatnya secara benar.

Saat ini mapping financial event sudah mengenal `SERVICE_PROVIDER`, tetapi beberapa fungsi saldo masih berorientasi pada merchant. Tambahkan fungsi provider-specific:

- `get_my_service_provider_balance()`
- `get_my_service_provider_transactions()`
- `service_provider_payout_eligibility()`
- `service_provider_request_payout()` jika payout self-service akan diaktifkan

Pisahkan komponen saldo:

- `gross_settled`: nilai kotor transaksi berhasil.
- `provider_fee`: biaya PJP/MDR atau biaya transfer.
- `platform_fee`: komisi SaDesa.
- `held_amount`: dana yang masih menunggu masa konfirmasi/sengketa.
- `available_amount`: dana yang boleh masuk antrean payout.
- `paid_out_amount`: dana yang sudah ditransfer dan direkonsiliasi.
- `refund_reserve`: dana yang masih perlu dicadangkan untuk refund/dispute.

Provider hanya dapat melihat transaksi miliknya sendiri melalui fungsi `SECURITY DEFINER` yang dibatasi oleh `auth.uid()`.

### Fase D — Payout provider tetap terkontrol

**Tujuan:** QRIS utama SaDesa tidak membuat dana langsung dianggap milik provider sebelum kewajiban transaksi selesai.

Lifecycle yang disarankan:

```text
PAID
  ↓
HELD / WORK_IN_PROGRESS
  ↓
ELIGIBLE_FOR_PAYOUT
  ↓
APPROVED
  ↓
PROCESSING
  ↓
TRANSFERRED
  ↓
RECONCILED
```

Payout harus ditahan jika:

- request sedang disengketakan;
- buyer meminta refund;
- nominal settlement tidak cocok;
- payment berstatus `PAID_REVIEW`;
- request dibatalkan setelah pembayaran;
- metode payout provider belum diverifikasi;
- belum ada bukti penyelesaian pekerjaan;
- ada payout sebelumnya yang belum direkonsiliasi.

Metode payout provider dapat berupa rekening bank atau QRIS payout, tetapi QRIS payout adalah **jalur pencairan**, bukan QRIS utama buyer.

### Fase E — Hardening endpoint QRIS

**Tujuan:** mencegah pembayaran ganda, salah request, dan status palsu.

Pada Edge Function `gdc-qris-mpm`:

- Tetap buat `partnerReferenceNo` unik per request.
- Gunakan idempotency yang stabil untuk retry pembuatan QR.
- Validasi `merchantId` dan `accountNumber` hanya dari konfigurasi server.
- Jangan menerima merchant/account QRIS dari browser.
- Validasi response GDC terhadap reference yang dikirim.
- Validasi nominal paid amount sama dengan payment intent.
- Gunakan query/polling atau webhook GDC sesuai kontrak resmi.
- Simpan response provider yang diperlukan untuk audit tanpa menyimpan data rahasia.
- Terapkan rate limit per user dan request.
- Sediakan expiry yang jelas dan mekanisme pembuatan QR baru hanya setelah payment lama gagal/expired.

### Fase F — Perbaiki UX buyer

Di dialog pembayaran QRIS, tampilkan dengan jelas:

- Nama merchant penerima: SaDesa atau nama yang disetujui GDC.
- Nama provider jasa dan judul jasa.
- Nomor request/invoice.
- Total yang harus dibayar.
- Informasi bahwa pembayaran masuk melalui QRIS resmi SaDesa.
- Peringatan untuk mencocokkan nominal dan nama merchant sebelum PIN.
- Status pembayaran secara real-time atau polling.
- Instruksi “jangan membayar ulang” jika status `PAID_REVIEW`.
- Tombol bantuan jika pembayaran berhasil di aplikasi bank tetapi status belum berubah.

Contoh microcopy:

> Pembayaran diproses melalui QRIS resmi SaDesa. Dana akan dicatat untuk penyedia jasa ini dan dibayarkan sesuai status penyelesaian transaksi.

> Pastikan nama merchant dan nominal di aplikasi pembayaran sesuai sebelum menekan Bayar.

Jika GDC mengonfirmasi dukungan sub-merchant, tampilkan identitas provider hanya jika nama tersebut memang berasal dari data merchant resmi GDC, bukan sekadar teks buatan frontend.

### Fase G — Admin dan rekonsiliasi

Buat panel admin khusus QRIS jasa yang dapat memfilter berdasarkan:

- tanggal settlement;
- provider;
- request jasa;
- partner reference;
- GDC reference;
- status payment;
- status reconciliation;
- status payout;
- nominal gross/net;
- transaksi yang masuk review.

Laporan harian minimal harus memuat:

```text
Total QRIS diterima
- Total QRIS jasa settled
- Total transaksi PAID_REVIEW
- Total provider payout
- Total platform fee
- Total provider/PJP fee
- Total refund
- Total unmatched settlement
= Selisih rekonsiliasi
```

Selisih tidak boleh diabaikan. Semua transaksi unmatched masuk antrean exception dan tidak boleh otomatis dibayarkan ke provider.

## 5. Model merchant yang dipilih

### Pilihan awal yang disarankan

```text
merchantId = merchant utama SaDesa
accountNumber = account utama SaDesa
provider_id = identitas internal SaDesa
```

Setiap provider memiliki identitas internal yang berbeda, tetapi merchant QRIS GDC tetap satu. QR tetap unik per request melalui reference dan nominal.

### Pilihan lanjutan jika GDC mendukung sub-merchant

```text
provider_id
  ├── gdc_sub_merchant_id
  ├── gdc_sub_account_number
  ├── merchant_status
  ├── kyc_status
  └── settlement_owner = SADESA
```

Pilihan ini hanya digunakan jika GDC mengonfirmasi bahwa:

- sub-merchant berada di bawah partner SaDesa;
- settlement ke SaDesa diperbolehkan;
- laporan per sub-merchant tersedia;
- refund dan dispute dapat direkonsiliasi;
- compliance provider tidak mewajibkan QRIS merchant independen.

## 6. Risiko utama dan mitigasi

### Risiko dana masuk tetapi tidak terbagi ke provider

**Mitigasi:** ledger financial event wajib menyimpan provider ID sebelum settlement. Payment tanpa provider mapping masuk `PAID_REVIEW`.

### Risiko buyer membayar ke nama merchant yang membingungkan

**Mitigasi:** tampilkan nama merchant resmi dari GDC dan beri penjelasan bahwa pembayaran diproses melalui SaDesa.

### Risiko provider menganggap uang sudah cair ketika baru dibayar buyer

**Mitigasi:** bedakan status `PAID`, `HELD`, `ELIGIBLE_FOR_PAYOUT`, dan `RECONCILED`.

### Risiko payout ganda

**Mitigasi:** idempotency key berdasarkan payment/event, unique constraint pada source event, dan lifecycle payout berbasis state transition.

### Risiko refund setelah provider sudah menerima payout

**Mitigasi:** gunakan reserve/hold period dan maker-checker approval untuk payout. Refund setelah payout harus masuk proses recovery yang terdokumentasi.

### Risiko asumsi keliru bahwa merchant berbeda otomatis menjadi sub-merchant SaDesa

**Mitigasi:** jangan menambahkan `merchantId` provider sebelum GDC memberikan kontrak, endpoint, dan prosedur onboarding yang resmi.

## 7. Tahapan rollout

### Tahap 1 — Internal validation

- Gunakan sandbox GDC.
- Buat payment jasa nominal kecil.
- Uji QR dibuat satu kali untuk satu request.
- Uji retry dan request yang sama.
- Uji nominal salah.
- Uji payment expired.
- Uji status GDC berhasil tetapi request sudah dibatalkan.
- Uji payment `PAID_REVIEW`.
- Uji duplicate callback/query.

### Tahap 2 — Staging

- Gunakan konfigurasi merchant/account staging yang berbeda dari production.
- Uji dua provider dan beberapa request jasa.
- Uji rekonsiliasi harian.
- Uji refund dan dispute.
- Uji payout bank provider.
- Uji akses RLS buyer, provider, admin, dan service role.

### Tahap 3 — Pilot production terbatas

- Aktifkan untuk sejumlah provider yang disetujui.
- Tetapkan batas nominal dan volume.
- Pantau unmatched settlement dan `PAID_REVIEW` setiap hari.
- Jangan mengaktifkan payout otomatis pada tahap pertama.
- Simpan evidence log untuk setiap settlement dan payout.

### Tahap 4 — Perluasan

- Perluas provider setelah rekonsiliasi stabil.
- Aktifkan payout terjadwal jika semua invariant terpenuhi.
- Evaluasi sub-merchant GDC hanya jika kebutuhan volume dan compliance membenarkan kompleksitasnya.

## 8. Kriteria keberhasilan

Implementasi dianggap siap digunakan jika:

- Semua payment jasa menggunakan merchant/account SaDesa yang disetujui GDC.
- Setiap QR memiliki reference unik dan nominal yang benar.
- Setiap settlement dapat dipetakan ke satu request dan satu provider.
- Tidak ada payment yang menghasilkan payout ganda.
- Payment mismatch selalu masuk review.
- Provider dapat melihat saldo dan transaksi miliknya sendiri.
- Payout hanya terjadi setelah transaksi eligible.
- Refund dan dispute dapat menahan atau membalikkan payout.
- Admin dapat merekonsiliasi total settlement GDC dengan ledger SaDesa.
- Buyer melihat identitas merchant dan nominal yang konsisten.
- Tidak ada credential GDC atau database secret yang masuk ke bundle frontend.

## 9. Referensi

- [GDC API Documentation — Terminologies dan QRIS MPM Generate](https://neo-docs.gdc.co.id/documentation#terminologies)
- [Bank Indonesia — QRIS](https://www.bi.go.id/id/fungsi-utama/sistem-pembayaran/ritel/kanal-layanan/QRIS/default.aspx)
- [Bank Indonesia — MDR QRIS bagi Merchant](https://www.bi.go.id/id/publikasi/ruang-media/cerita-bi/Pages/mdr-qris.aspx)

## Kesimpulan

Model awal SaDesa sebaiknya tetap menggunakan **merchant/account QRIS utama SaDesa**, dengan QR dinamis unik per transaksi dan pencatatan provider sebagai beneficiary internal. Provider dapat memiliki metode payout sendiri, tetapi tidak perlu menjadi merchant QRIS GDC terpisah sebelum GDC mengonfirmasi dukungan resmi untuk master merchant, sub-merchant, dan settlement terpusat.
