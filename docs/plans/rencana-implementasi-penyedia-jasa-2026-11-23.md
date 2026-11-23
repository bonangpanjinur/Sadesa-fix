# Rencana Implementasi Fitur Penyedia Jasa SaDesa

**Branch kerja:** `penyedia-jasa`
**Status:** fase 0 selesai sebagian; fase 1 selesai dengan gap minor; fase 2 berjalan dan fondasi server-side selesai sebagian; fase 3 pilot tersedia; fase 4–6 belum selesai.
**Target utama:** marketplace jasa lokal dengan kategori dinamis, listing jasa provider, tarif berbasis unit, pembayaran aman, dan payout terkontrol.

## Arah produk

SaDesa menyediakan dua sisi marketplace:

- **Penyewa/pembeli:** mencari jasa, membandingkan keahlian dan harga mulai, mengirim kebutuhan, menyetujui penawaran, membayar, memantau pekerjaan, dan memberi rating.
- **Penyedia jasa:** memiliki akun role khusus, membuat beberapa listing jasa, menentukan unit tarif dan harga minimum, menerima request, mengirim penawaran, mengerjakan order, dan menerima payout.
- **Admin:** mengatur kategori, mereview provider/listing, menetapkan fee, mengelola pembayaran, dispute, payout, refund, dan rekonsiliasi.

Akun bisnis tetap eksklusif: satu akun hanya dapat menjadi salah satu dari pedagang, ojek/kurir, atau penyedia jasa. Akun buyer tetap menjadi prasyarat untuk mendaftar sebagai provider.

## Status fase implementasi

### Fase 0 — baseline dan keputusan kontrak

**Status: SELESAI SEBAGIAN.** Keputusan keamanan pembayaran dan unit tarif sudah diterapkan. Policy operasional dan payout method masih harus difinalkan sebelum production.

- [x] Arti `PER_HOUR`, `PER_DAY`, `PER_PROJECT`, dan `PER_COMPLETION` ditetapkan.
- [x] Buyer membayar ke channel platform/admin selama escrow dipakai.
- [x] Payout provider harus melalui metode payout yang diverifikasi admin.
- [ ] Finalisasi biaya transport/kunjungan dan apakah menjadi komponen invoice terpisah.
- [ ] Finalisasi batas minimum/maksimum durasi dan pembulatan quantity.
- [ ] Finalisasi fee platform, transfer fee, masa berlaku quote, deadline pembayaran, dan cancellation policy secara produk/operasional.

### Fase 1 — katalog listing provider

**Hasil yang ditargetkan:** provider dapat membuat beberapa jasa yang dapat ditampilkan di direktori.

**Status: SELESAI DENGAN GAP MINOR.** Katalog provider sudah usable; detail listing, filter lanjutan, archive action, dan normalisasi status perlu dirapikan.

Database dan keamanan:

- [x] Tabel `service_offerings` dibuat.
- [x] Listing terhubung ke `service_profiles` dan `service_subcategories` dinamis.
- [x] `pricing_unit`, `min_price`, `minimum_quantity`, dan `estimated_duration_minutes` tersedia.
- [x] RLS read publik hanya untuk listing aktif dan terverifikasi dari provider aktif dan terverifikasi.
- [x] Create/update/review dilakukan melalui RPC dengan ownership check.
- [~] Status review saat ini menggunakan `PENDING`, `VERIFIED`, `REJECTED`, dan `ARCHIVED`; nomenklatur final `DRAFT/PUBLISHED` belum dinormalisasi.

Frontend provider:

- [x] Tab/profil provider dan halaman `Jasa saya` dipisahkan.
- [x] Form create/edit listing.
- [x] Pilihan subkategori dinamis dari database.
- [x] Pilihan unit tarif dan minimum quantity.
- [x] Status review dan catatan admin tersedia pada database/admin review.
- [~] Preview kartu jasa khusus sebelum submit belum dibuat.
- [ ] Tombol arsip belum tersedia di UI provider; hard delete listing yang pernah dipakai transaksi tetap tidak dibuka oleh RLS.

Frontend buyer:

- [x] Direktori menampilkan listing terverifikasi dan harga mulai dengan unit tarif.
- [ ] Filter unit tarif, area, harga minimum, dan rating belum lengkap.
- [ ] Route detail listing sebelum request belum dibuat.

### Fase 2 — request dan invoice berbasis unit

**Hasil yang ditargetkan:** request menyimpan snapshot listing, unit, quantity/durasi, dan breakdown harga.

**Status: BERJALAN / SELESAI SEBAGIAN.** Fondasi server-side sudah selesai. Pekerjaan terdekat adalah invoice buyer, expiry enforcement saat acceptance/payment, input biaya perjalanan, dan form dinamis per unit.

- [x] Buyer memilih listing, bukan hanya provider.
- [~] Form request sudah menerima quantity berdasarkan unit; form spesifik jadwal/durasi dan acceptance criteria belum lengkap.
- [x] Provider dapat mengirim quote `unit_price` dan `quantity`.
- [x] Total quote dihitung server-side sebagai harga-unit × quantity + biaya tambahan tervalidasi.
- [~] Biaya perjalanan sudah didukung RPC, tetapi belum tersedia sebagai input UI aktif.
- [x] Quote memiliki expiry server-side 7 hari.
- [x] RPC membuat snapshot harga/unit dan fee; client tidak menentukan total final.
- [~] Buyer menyetujui total final melalui flow lama, tetapi belum menampilkan breakdown invoice baru secara lengkap.
- [ ] Invoice buyer menampilkan harga jasa, fee platform, biaya perjalanan, deadline pembayaran, expiry quote, dan estimasi payout.
- [ ] Acceptance/payment menolak quote yang sudah kadaluarsa dan menyediakan mekanisme quote ulang.

Form dinamis yang masih harus dibuat:

- [ ] Per jam: jumlah jam dan waktu mulai.
- [ ] Per hari: jumlah hari serta tanggal mulai/selesai.
- [ ] Per proyek: scope, deliverable, dan estimasi selesai.
- [ ] Per selesai: deskripsi output dan acceptance criteria.

### Fase 3 — pembayaran aman

**Status pilot: SELESAI. Status production: BELUM SELESAI.**

Pilot manual yang sudah tersedia:

- [x] Rekening/QRIS admin terpusat.
- [x] Upload bukti pembayaran privat.
- [x] Review pembayaran oleh admin.
- [x] Escrow/ledger, notifikasi, dispute, refund, dan payout manual.
- [x] Pembayaran buyer tidak diarahkan ke QRIS pribadi provider.

Production gateway yang belum tersedia:

- [ ] Payment intent server-side.
- [ ] Idempotency key per request.
- [ ] Webhook gateway/QRIS dynamic dengan verifikasi signature.
- [ ] Status `PENDING`, `PAID`, `FAILED`, `EXPIRED`, `REFUNDED`.
- [ ] Retry aman dan reconciliation worker.
- [ ] Bukti manual menjadi fallback terbatas ketika gateway sudah aktif.

### Fase 4 — payout provider

**Status: BELUM SELESAI — PRIORITAS TERTINGGI.** Tanpa metode payout terverifikasi, provider belum memiliki alur pencairan production-ready.

- [ ] Provider mengajukan rekening/QRIS payout.
- [ ] Data payout dimasking dan raw credential tidak dikirim terbuka ke browser.
- [ ] Admin memverifikasi nama pemilik dan nomor/reference.
- [ ] Satu metode aktif/default per provider.
- [ ] Payout queue menyimpan snapshot metode payout yang digunakan.
- [ ] Status payout dipisahkan: `NOT_CREATED`, `PENDING`, `APPROVED`, `PROCESSING`, `TRANSFERRED`, `RECONCILED`, `FAILED`.
- [~] External transfer reference sudah diwajibkan pada payout manual yang ada; operator, timestamp terstruktur, snapshot metode, dan bukti transfer belum lengkap.
- [ ] Maker-checker untuk nominal di atas ambang tertentu.

QRIS provider hanya boleh dimodelkan sebagai **payout method terverifikasi**, bukan tujuan pembayaran escrow buyer.

### Fase 5 — rental dan jadwal

**Status: BELUM DIMULAI / RENTAL TETAP DITUTUP.** Jangan membuka tombol rental sebelum semua kontrol berikut tersedia:

- [ ] Availability calendar dan conflict check.
- [ ] Booking hold dengan expiry.
- [ ] Deposit terpisah dari harga jasa.
- [ ] Foto/kondisi saat handover.
- [ ] `returned_at`, kondisi akhir, dan bukti return.
- [ ] Perhitungan late fee server-side.
- [ ] Release/refund deposit.
- [ ] Cancellation dan no-show policy.

### Fase 6 — operasional dan trust

**Status: BELUM SELESAI.** Dikerjakan setelah payout method dan invoice/payment hardening stabil.

- [~] Inbox provider dan notifikasi dasar sudah tersedia, tetapi filter status/ageing dan realtime refresh belum lengkap.
- [ ] Timeline status domain untuk buyer/provider/admin.
- [ ] Dashboard SLA dan assignee admin.
- [ ] Rating/review hanya setelah completion final.
- [ ] Laporan ledger dan reconciliation export.
- [ ] Abuse/report listing dan suspend provider/listing.

## Status keseluruhan dan pekerjaan yang harus segera dikerjakan

### Sudah selesai

1. Branch kerja terpisah dan tidak mengubah `main`.
2. Audit dan rencana implementasi.
3. Role `service_provider` eksklusif.
4. Kategori/subkategori jasa dinamis.
5. Provider profile dan verifikasi provider.
6. Listing jasa multi-item per provider.
7. Unit tarif jam/hari/proyek/selesai.
8. Minimum quantity dan validasi ownership/RLS/RPC.
9. Request dari listing dengan snapshot unit dan harga minimum.
10. Quote provider berbasis harga-unit × quantity dengan fee server-side.
11. Pembayaran pilot melalui admin/escrow, bukti pembayaran, dispute, refund, dan payout manual.

### Harus segera dikerjakan — urutan prioritas

1. **Payout method provider terverifikasi:** tabel rekening/QRIS payout, masking, verifikasi admin, default method, dan snapshot ke payout queue.
2. **Invoice buyer Phase 2:** tampilkan breakdown harga-unit, quantity, biaya perjalanan, fee platform, total, deadline, expiry quote, dan estimasi payout.
3. **Enforce expiry quote:** RPC acceptance/payment harus menolak quote kadaluarsa dan menyediakan quote ulang.
4. **Form unit dinamis:** jam membutuhkan waktu mulai; hari membutuhkan tanggal mulai/selesai; project membutuhkan scope/deliverable; selesai membutuhkan acceptance criteria.
5. **Normalisasi status listing:** tetapkan kontrak final `DRAFT/PENDING/PUBLISHED/REJECTED/ARCHIVED` atau dokumentasikan resmi penggunaan `VERIFIED + is_active`.
6. **Detail listing dan filter buyer:** route detail listing, filter unit/area/harga/rating, serta archive action provider.
7. **Staging E2E/RLS test:** uji buyer/provider/admin dengan akun berbeda, termasuk ownership listing, minimum quantity, quote expiry, dan payout authorization.

### Belum boleh dibuka

- Pembayaran langsung buyer ke QRIS pribadi provider.
- Rental sebelum availability, deposit, handover, return, late fee, dan refund deposit selesai.
- Payout provider tanpa metode payout yang diverifikasi admin.
- Klaim settlement `TRANSFERRED/RECONCILED` hanya berdasarkan status `APPROVED`.

## Struktur route yang dituju

| Route | Fungsi | Status |
|---|---|---|
| `/services` | Direktori listing jasa, kategori, pencarian, filter | Sebagian selesai |
| `/services/:listingId` | Detail jasa dan profil provider | Belum |
| `/services/requests/new` | Request dari listing terpilih | Sebagian selesai melalui dialog |
| `/services/requests` | Request buyer, invoice, pembayaran, status, dispute | Sudah ada; invoice unit belum lengkap |
| `/services/provider-history` | Inbox pekerjaan dan status provider | Sudah ada; quote unit sudah ditambahkan |
| `/services/provider/listings` | CRUD listing provider | Sudah ada dengan route aktual `/services/provider-listings` |
| `/services/provider/payout` | Metode payout provider dan status verifikasi | Belum |
| `/admin/services` | Review provider, listing, payment, payout, laporan | Sebagian selesai |
| `/admin/services/categories` | Kategori/subkategori dinamis | Sebagian tersedia pada admin jasa |
| `/admin/services/disputes` | Sengketa, refund, dan keputusan admin | Sudah ada |
| `/admin/services/reconciliation` | Rekonsiliasi payment, ledger, payout, refund | Belum lengkap |

## Kontrak keamanan

- Frontend hanya memanggil RPC untuk mutasi finansial, status, provider profile, listing publish, payout, dan refund.
- RLS membatasi request, message, proof, dispute, payout, dan listing berdasarkan actor.
- `service_role` dan credential gateway hanya berada di Edge Function/secret environment.
- Data rekening/QRIS provider ditampilkan masked; raw credential tidak pernah dikirim ke browser.
- Setiap mutasi finansial memiliki idempotency key dan audit event.
- State `APPROVED` tidak berarti uang sudah transfer; `TRANSFERRED/RECONCILED` baru boleh dipakai untuk menyatakan settlement.
- Perubahan kategori/listing tidak mengubah transaksi lama karena invoice/request menyimpan snapshot.

## Definition of done keseluruhan

- [x] Provider dapat membuat lebih dari satu listing jasa.
- [x] Listing menyimpan kategori/subkategori dinamis dan unit tarif yang valid.
- [~] Buyer dapat menemukan listing berdasarkan kategori; filter unit/area/harga/rating belum lengkap.
- [x] Harga mulai ditampilkan dengan unit yang benar.
- [x] Request menyimpan listing, unit, quantity, dan snapshot harga.
- [x] RPC menolak listing provider lain, unit invalid, quantity invalid, dan harga di bawah minimum pada quote.
- [x] Existing job flow tetap kompatibel.
- [x] Rental tetap tertutup sampai settlement deposit/return tersedia.
- [x] Pembayaran pilot tetap melalui admin/platform dan tidak bocor ke QRIS pribadi provider.
- [ ] Payout provider menggunakan metode payout yang diverifikasi admin.
- [ ] Invoice unit lengkap dan expiry quote ditegakkan pada acceptance/payment.
- [ ] Dynamic staging E2E/RLS test lulus.
- [x] Tidak ada perubahan pada branch `main`.
