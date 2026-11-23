# Rencana Implementasi Fitur Penyedia Jasa SaDesa

**Branch kerja:** `penyedia-jasa`
**Status per 23 November 2026:** Fase 0 selesai sebagian; Fase 1 selesai di branch; Fase 2 implementasinya selesai di branch tetapi belum divalidasi di staging; Fase 3 pilot manual selesai namun gateway production belum; Fase 4 dan 6 belum selesai; Fase 5 belum dimulai dan rental tetap ditutup. Perubahan kode Fase 1–2 sudah dipush ke branch ini. Migration 158/159 belum diterapkan ke production.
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

**Status: SELESAI DI BRANCH; STAGING/PRODUCTION BELUM DIVERIFIKASI.** Katalog provider, preview kartu, arsip aman, detail listing, dan filter direktori tersedia dalam implementasi branch `penyedia-jasa`.

Database dan keamanan:

- [x] Tabel `service_offerings` dibuat.
- [x] Listing terhubung ke `service_profiles` dan `service_subcategories` dinamis.
- [x] `pricing_unit`, `min_price`, `minimum_quantity`, dan `estimated_duration_minutes` tersedia.
- [x] RLS read publik hanya untuk listing aktif dan terverifikasi dari provider aktif dan terverifikasi.
- [x] Create/update/review dilakukan melalui RPC dengan ownership check.
- [x] Kontrak status memakai `PENDING`, `VERIFIED`, `REJECTED`, dan `ARCHIVED`; `VERIFIED + is_active=true` berarti ditayangkan, sedangkan arsip memakai `ARCHIVED + is_active=false`.

Frontend provider:

- [x] Tab/profil provider dan halaman `Jasa saya` dipisahkan.
- [x] Form create/edit listing.
- [x] Pilihan subkategori dinamis dari database.
- [x] Pilihan unit tarif dan minimum quantity.
- [x] Status review dan catatan admin tersedia pada database/admin review.
- [x] Preview kartu jasa khusus sebelum submit.
- [x] Provider dapat mengarsipkan listing melalui RPC ownership-checked; hard delete tidak tersedia dan snapshot request/invoice lama tetap dipertahankan.

Frontend buyer:

- [x] Direktori menampilkan listing terverifikasi dan harga mulai dengan unit tarif.
- [x] Filter unit tarif, area layanan, batas harga mulai, dan rating.
- [x] Route detail listing sebelum request: `/services/:listingId`.

### Fase 2 — request dan invoice berbasis unit

**Hasil yang ditargetkan:** request menyimpan snapshot listing, unit, quantity/durasi, dan breakdown harga.

**Status: IMPLEMENTASI SELESAI DI BRANCH; VALIDASI STAGING DAN DEPLOYMENT BELUM.** UI buyer/provider serta RPC/migration telah disiapkan untuk detail per unit, quote, invoice snapshot, biaya perjalanan, expiry, dan re-quote. Migration 158/159 belum diterapkan ke production; staging E2E/RLS juga belum diverifikasi.

- [x] Buyer memilih listing, bukan hanya provider.
- [x] Form request menerima quantity dan detail sesuai unit; RPC memvalidasi dan menyimpan snapshot pekerjaan.
- [x] Provider dapat mengirim quote `unit_price` dan `quantity`.
- [x] Total quote dihitung server-side sebagai harga-unit × quantity + biaya tambahan tervalidasi.
- [x] Provider dapat mengisi biaya perjalanan pada quote; total tetap dihitung dan fee/payout disimpan server-side.
- [x] Quote memiliki expiry server-side 7 hari.
- [x] RPC membuat snapshot harga/unit dan fee; client tidak menentukan total final.
- [x] Buyer menyetujui quote final dan melihat breakdown harga unit, quantity, perjalanan, fee, total, expiry, deadline, dan estimasi payout.
- [x] Invoice buyer menampilkan harga jasa, fee platform, biaya perjalanan, deadline pembayaran, expiry quote, dan estimasi payout dari snapshot server.
- [x] Acceptance dan pengajuan bukti pembayaran baru menolak quote kedaluwarsa; provider dapat mengirim quote ulang bila belum ada bukti aktif dan deadline pembayaran belum lewat.

Form dinamis per pricing unit:

- [x] Per jam: quantity jam dan waktu mulai.
- [x] Per hari: quantity hari serta tanggal mulai/selesai.
- [x] Per proyek: scope, deliverable, dan estimasi selesai.
- [x] Per selesai: deskripsi output dan acceptance criteria.

### Fase 3 — pembayaran aman

**Status: SELESAI SEBAGIAN — pilot manual tersedia; pembayaran gateway production BELUM SELESAI.**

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

**Status: BELUM DIMULAI — RENTAL TETAP DITUTUP.** Jangan membuka tombol rental sebelum semua kontrol berikut tersedia:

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

### Selesai pada implementasi branch

1. Branch kerja `penyedia-jasa` terpisah; `main` tidak diubah. Perubahan fitur telah dipush ke GitHub.
2. Audit dan rencana implementasi, role `service_provider` eksklusif, kategori/subkategori dinamis, serta profil dan verifikasi provider.
3. Katalog listing multi-item, unit tarif jam/hari/proyek/selesai, minimum quantity, detail listing, filter buyer, dan pengarsipan listing dengan ownership check.
4. Request dari listing dengan snapshot unit/harga; form dinamis per unit; quote harga-unit × quantity dengan fee server-side; invoice snapshot, expiry quote, dan re-quote.
5. Pilot pembayaran manual melalui admin/platform, upload bukti privat, review admin, dispute/refund, dan payout manual.

### Belum selesai / belum diverifikasi

1. **Validasi staging Fase 1–2:** migrasi/bootstrap yang relevan, E2E buyer/provider/admin, RLS/ownership, arsip listing, minimum quantity, snapshot invoice, expiry/re-quote, dan otorisasi payout belum dibuktikan di staging.
2. **Prasyarat deployment production:** migration 158/159 belum diterapkan. Tunggu bukti backup/PITR yang terverifikasi serta detail staging; jalankan dan verifikasi staging dahulu sebelum menilai deployment production. Audit production terakhir bersifat read-only.
3. **Fase 0:** finalisasi biaya transport/kunjungan, batas quantity/durasi, fee dan biaya transfer, serta persetujuan operasional untuk expiry quote 7 hari dan kebijakan pembatalan/deadline.
4. **Fase 3 production:** payment intent, idempotency, webhook tervalidasi, status gateway, retry aman, dan reconciliation worker.
5. **Fase 4 payout:** metode payout provider yang dimasking dan diverifikasi admin, snapshot metode, status transfer/reconciliation, bukti transfer, dan maker-checker.
6. **Fase 6 operasional/trust:** timeline status, dashboard SLA/assignee, rating setelah completion final, laporan rekonsiliasi, abuse/report, serta refresh/filter inbox.
7. **Fase 5 rental:** belum dimulai; tetap ditutup sampai seluruh kontrol availability, deposit, handover/return, late fee, refund, cancellation, dan no-show tersedia.

### Belum boleh dibuka

- Pembayaran langsung buyer ke QRIS pribadi provider.
- Rental sebelum availability, deposit, handover, return, late fee, dan refund deposit selesai.
- Payout provider tanpa metode payout yang diverifikasi admin.
- Klaim settlement `TRANSFERRED/RECONCILED` hanya berdasarkan status `APPROVED`.

## Struktur route yang dituju

| Route | Fungsi | Status |
|---|---|---|
| `/services` | Direktori listing jasa, kategori, pencarian, filter | Implementasi selesai di branch; staging/production belum diverifikasi |
| `/services/:listingId` | Detail jasa dan profil provider; request dimulai dari listing terpilih | Selesai |
| `/services/requests/new` | Request dari listing terpilih | Sebagian selesai melalui dialog |
| `/services/requests` | Request buyer, invoice, pembayaran, status, dispute | Implementasi Fase 2 selesai di branch; perlu staging E2E |
| `/services/provider-history` | Inbox pekerjaan dan status provider | Implementasi tersedia di branch; perlu staging E2E dan penyelesaian fitur operasional Fase 6 |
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
- [x] Buyer dapat menemukan dan memfilter listing berdasarkan kategori, unit, area layanan, batas harga mulai, dan rating.
- [x] Harga mulai ditampilkan dengan unit yang benar.
- [x] Request menyimpan listing, unit, quantity, dan snapshot harga.
- [x] RPC menolak listing provider lain, unit invalid, quantity invalid, dan harga di bawah minimum pada quote.
- [x] Existing job flow tetap kompatibel.
- [x] Rental tetap tertutup sampai settlement deposit/return tersedia.
- [x] Pembayaran pilot tetap melalui admin/platform dan tidak bocor ke QRIS pribadi provider.
- [ ] Payout provider menggunakan metode payout yang diverifikasi admin.
- [x] Invoice unit lengkap dan expiry quote ditegakkan pada acceptance/payment (implementasi lokal; staging belum).
- [ ] Dynamic staging E2E/RLS test lulus.
- [x] Tidak ada perubahan pada branch `main`.
