# Audit Fitur Jasa dan Penyedia Jasa SaDesa

**Tanggal:** 23 November 2026  
**Repository:** `bonangpanjinur/Sadesa-fix`  
**Branch kerja:** `penyedia-jasa`  
**Basis audit:** inspeksi source React/TypeScript, route aplikasi, bootstrap migration jasa, kontrak test, dan dokumentasi operasi di repository.

## Ringkasan eksekutif

Fitur jasa SaDesa **sudah memiliki fondasi marketplace yang kuat untuk pilot terbatas**. Kode saat ini sudah menyediakan direktori kategori dinamis, profil penyedia, verifikasi admin, role `service_provider`, request pekerjaan, negosiasi harga, chat, pembayaran manual ke rekening admin, upload bukti transfer, verifikasi admin, escrow operasional, ledger transaksi, notifikasi event, dispute, refund manual, payout manual, laporan, dan sweep SLA.

Fitur ini **belum siap dinyatakan sebagai marketplace publik penuh** untuk kebutuhan yang diminta karena beberapa hal berikut belum selesai atau belum dibuktikan secara end-to-end:

1. Profil penyedia hanya menyimpan satu `min_price` tanpa unit harga (`PER_HOUR`, `PER_DAY`, `PER_PROJECT`, atau `PER_COMPLETION`).
2. Provider belum mempunyai katalog/list jasa individual yang masing-masing memiliki nama, deskripsi, unit tarif, estimasi durasi, area, dan status publikasi.
3. QRIS penyedia belum menjadi workflow tersendiri. QRIS pada alur jasa saat ini adalah URL QRIS admin di `app_settings` untuk pembayaran manual terpusat.
4. Rekening/metode payout penyedia yang tervalidasi belum dimodelkan sebagai workflow terpisah.
5. Rental/sewa masih diblokir untuk request baru; field tanggal/deposit sudah ada, tetapi lifecycle serah-terima, pengembalian, denda aktual, dan settlement deposit belum lengkap.
6. Banyak status domain sudah ada di database, tetapi UI utama masih paling banyak menampilkan `service_requests.status` tunggal.
7. Kesiapan RLS, scheduler SLA, retry, dan alur finansial belum dibuktikan dengan dynamic staging test memakai buyer/provider yang berbeda.

**Keputusan audit:** lanjutkan sebagai **pilot terbatas dengan pembayaran terpusat dan review admin**, lalu implementasikan katalog jasa + unit tarif sebagai fase pertama. Jangan mengizinkan pembeli membayar langsung ke QRIS pribadi penyedia jika SaDesa masih menjanjikan escrow/dispute/payout.

## Status implementasi berdasarkan sisi pengguna

| Area | Kondisi saat ini | Kesiapan |
|---|---|---|
| Pengunjung/pembeli menemukan jasa | `/services` membaca kategori aktif dan profil provider terverifikasi | Baik untuk MVP |
| Kategori dinamis | `service_categories` dan `service_subcategories` tersedia dan dikelola admin | Siap, perlu UI admin kategori bila belum tersentral |
| Registrasi penyedia | `ServiceProviderRegistration` memakai RPC dan review admin/verifikator | Siap untuk pilot |
| Eksklusivitas role | Database dan `ProtectedRoute` mencegah akun memiliki merchant/courier/provider sekaligus | Siap, wajib diuji di staging |
| List jasa provider | Saat ini masih berupa satu profil + kumpulan skill | Gap P0/P1 |
| Tarif | Satu `min_price`; belum ada unit tarif dan price item | Gap P0 |
| Request pekerjaan | Buyer memilih provider dan mengirim judul, deskripsi, lokasi, budget indikatif | Siap untuk job request |
| Negosiasi | Provider mengusulkan harga, buyer menyetujui melalui RPC | Siap untuk pilot |
| Pembayaran buyer | Transfer manual ke rekening/QRIS admin dan upload bukti | Bisa pilot manual; belum gateway |
| QRIS provider | Belum ada aplikasi QRIS khusus provider jasa | Gap P0 jika dimaksudkan sebagai kanal pembayaran provider |
| Payout provider | Admin melakukan transfer manual dan mencatat reference | Bisa pilot manual; perlu payout method terverifikasi |
| Dispute/refund | Ada workflow admin dan rekonsiliasi reference transfer | Bisa pilot manual |
| Rental | Request baru diblokir sampai deposit/return settlement siap | Belum siap |
| Admin | Review provider, review proof, payout, setting fee/rekening, laporan, dispute | Cukup untuk pilot; perlu queue/SLA/reconciliation |

## Flow yang disarankan

### Flow pembeli/penyewa jasa

```text
Buka /services
  -> pilih kategori/subkategori
  -> filter area, unit tarif, harga awal, rating, ketersediaan
  -> buka profil penyedia
  -> pilih salah satu list jasa provider
  -> isi kebutuhan, lokasi, jadwal, kuantitas/durasi, budget indikatif
  -> provider mengirim penawaran berdasarkan unit
  -> pembeli menyetujui scope + harga final + deadline
  -> SaDesa membuat invoice/payment intent authoritative
  -> pembeli membayar ke kanal SaDesa (QRIS platform/gateway/rekening admin)
  -> payment webhook atau review manual mengubah payment_status
  -> provider mulai setelah payment verified
  -> pekerjaan berjalan dan bukti progres/serah-terima dicatat
  -> kedua pihak mengonfirmasi selesai atau dispute dibuka
  -> admin/gateway menyelesaikan payout dan ledger
  -> pembeli memberi rating setelah completion final
```

### Flow penyedia jasa

```text
Login sebagai buyer
  -> pilih Daftar sebagai penyedia jasa
  -> isi profil, identitas kontak, area layanan, skill
  -> buat satu atau beberapa list jasa
  -> pilih unit tarif: per jam / per hari / per proyek / per selesai
  -> tetapkan harga minimum dan aturan durasi/biaya tambahan
  -> kirim untuk review admin
  -> profil/list jasa VERIFIED dan PUBLISHED
  -> menerima request yang cocok
  -> kirim penawaran: scope, unit, qty/durasi, total, masa berlaku, estimasi selesai
  -> menunggu payment verified
  -> mulai dan update status pekerjaan
  -> konfirmasi selesai
  -> menunggu payout admin/gateway
```

### Flow admin/operator

```text
Kelola kategori dan subkategori
  -> review profil/list jasa provider
  -> atur fee policy dan rekening/kanal pembayaran platform
  -> monitor request ageing, payment review, dispute, payout, refund
  -> verifikasi bukti/manual atau monitor webhook gateway
  -> pastikan ledger dan reference transfer cocok
  -> approve/reject provider, payout, refund, dispute
  -> audit log dan rekonsiliasi periodik
```

## Keputusan pembayaran dan QRIS

### Yang sudah ada

`ServiceRequestsPage` membaca `app_settings.admin_payment_info`, menampilkan rekening admin dan `qris_image_url` ketika request berada pada `WAITING_PAYMENT`. `AdminServicesPage` dapat mengubah fee platform serta informasi rekening/URL QRIS admin. Bukti transfer disimpan privat dan diverifikasi melalui RPC.

### Yang belum ada

Belum ada pengajuan QRIS yang melekat pada `service_provider`, belum ada status `SUBMITTED/IN_REVIEW/ACTIVE/REJECTED`, belum ada mapping provider ke QRIS aktif, dan belum ada settlement otomatis yang membuktikan dana masuk kepada provider tertentu.

### Rekomendasi bisnis/keamanan

Untuk model escrow, QRIS **sebaiknya milik platform/admin**, bukan QRIS pribadi provider. Pembeli membayar ke SaDesa; SaDesa menahan dana; setelah pekerjaan selesai, SaDesa membayar provider melalui payout. Jika provider menggunakan QRIS pribadi, SaDesa tidak dapat menjamin escrow, rekonsiliasi, refund, atau dispute secara konsisten.

Jika maksud bisnisnya adalah provider dapat mengajukan QRIS untuk menerima payout langsung, perlakukan itu sebagai **metode payout provider**, bukan payment method buyer. Data sensitif seperti MID/NMID/MPAN atau credential provider tidak boleh masuk frontend. Workflow minimal:

- provider mengajukan metode payout/QRIS;
- admin memverifikasi pemilik rekening/QRIS;
- status metode `PENDING`, `VERIFIED`, `REJECTED`, `SUSPENDED`;
- payout hanya memakai metode `VERIFIED`;
- setiap perubahan menyimpan audit actor dan alasan;
- payout tetap membuat ledger dan reference settlement.

Integrasi QRIS gateway/dynamic QR baru dikerjakan setelah kontrak provider, webhook signature, idempotency, expiry, refund, dan reconciliation jelas.

## Model data yang dibutuhkan untuk fase berikutnya

### `service_profiles`

Pertahankan untuk identitas penyedia, lalu tambahkan/normalisasi area layanan, status ketersediaan, dan metadata payout terverifikasi melalui tabel terpisah. Jangan menaruh credential pembayaran privat di profil publik.

### `service_listings` atau `service_offerings`

Satu provider dapat memiliki banyak list jasa:

- `id`, `profile_id`, `subcategory_id`;
- `title`, `description`, `cover_image`;
- `pricing_unit`: `PER_HOUR`, `PER_DAY`, `PER_PROJECT`, `PER_COMPLETION`;
- `min_price`, `price_step`, `minimum_quantity`;
- `estimated_duration_minutes`;
- `service_area`, `travel_fee_policy`;
- `is_active`, `verification_status`, `published_at`;
- `created_at`, `updated_at`.

Harga pada listing adalah harga mulai/indikatif. Harga final transaksi harus tetap disnapshot ke request/invoice melalui RPC server-side.

### `service_offering_prices` (opsional fase P1)

Gunakan jika satu listing perlu variasi paket, misalnya Basic/Standard/Premium atau tarif weekday/weekend. Versi policy harus disnapshot pada request agar perubahan katalog tidak mengubah transaksi lama.

### `service_provider_payout_methods`

Pisahkan rekening bank/QRIS provider dari profil publik:

- `provider_id`, `method_type`, `display_name`;
- masked account/QRIS reference untuk UI;
- encrypted/provider-managed reference, bukan secret di browser;
- `verification_status`, `verified_by`, `verified_at`;
- `is_default`, `suspended_at`, `rejection_note`.

### `service_requests`

Tambahkan snapshot transaksi:

- `offering_id`;
- `pricing_unit`;
- `quantity` atau `duration`;
- `unit_price`, `subtotal`, `travel_fee`, `platform_fee`, `deposit`, `total`;
- `offer_expires_at`, `payment_due_at`, `completion_due_at`.

Jangan menghitung ulang transaksi lama dari harga listing terbaru.

## Risiko dan kontrol wajib

| Risiko | Kontrol |
|---|---|
| Provider menawar di bawah tarif minimum | RPC membaca minimum listing/profile dan menolak harga di bawah batas |
| Pembeli membayar QRIS provider lalu sengketa | Gunakan QRIS/payment channel platform untuk transaksi escrow |
| Nominal berubah dari browser | Invoice/payment intent dibuat authoritative di backend |
| Payout salah rekening/QRIS | Hanya payout method VERIFIED, default terkunci dan diaudit |
| Kategori berubah merusak transaksi lama | Snapshot `category/listing/unit/price` pada request |
| Listing palsu/tidak sesuai kategori | Review admin + status publish + laporan pengguna |
| Request menggantung | Deadline payment, offer expiry, auto-cancel, SLA sweep terjadwal |
| Bukti transfer ganda/palsu | Unique active proof, idempotency key, private storage, reconciliation |
| Payout/refund tercatat tetapi uang belum pindah | Pisahkan `APPROVED` dari `TRANSFERRED/RECONCILED`, wajib reference aktual |
| Rental bentrok/kerusakan | Booking availability, handover/return evidence, deposit ledger, late fee server-side |
| Akses lintas akun | Dynamic RLS test buyer A/B, provider A/B, admin |

## Readiness gate

### Siap untuk pilot terbatas setelah

- flow job non-rental diuji dari request sampai payout;
- kategori dan provider diverifikasi admin;
- pembayaran masih terpusat ke rekening/QRIS admin;
- setiap payout/refund dicatat dengan reference transfer aktual;
- RLS dan RPC negative path diuji di staging;
- scheduler SLA dan owner operasional terdokumentasi;
- support memiliki SOP untuk proof ditolak, dispute, refund, dan payout.

### Belum boleh go-live publik sebelum

- unit tarif dan listing jasa diterapkan;
- payment/invoice authoritative serta idempotency tersedia;
- provider payout method tervalidasi;
- dynamic RLS/E2E lulus;
- rekonsiliasi ledger vs rekening/gateway tersedia;
- rental diselesaikan atau dinonaktifkan secara eksplisit;
- QRIS provider memiliki kontrak settlement yang aman;
- observability, alert, dan audit trail diuji.

## Kesimpulan

Repository tidak memerlukan pembangunan fitur jasa dari nol. Pekerjaan yang benar adalah **evolusi fondasi yang sudah ada**: ubah profil tunggal menjadi katalog offering, tambahkan unit tarif dan snapshot invoice, pertahankan pembayaran terpusat untuk escrow, lalu tambahkan payout method provider dan QRIS hanya sebagai workflow settlement yang terverifikasi. Branch `penyedia-jasa` menjadi tempat aman untuk fase desain dan implementasi berikutnya; `main` tidak disentuh dalam pekerjaan ini.
