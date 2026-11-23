# Rencana Implementasi Fitur Penyedia Jasa SaDesa

**Branch kerja:** `penyedia-jasa`  
**Status:** rancangan teknis untuk implementasi bertahap  
**Target utama:** marketplace jasa lokal dengan kategori dinamis, listing jasa provider, tarif berbasis unit, pembayaran aman, dan payout terkontrol.

## Arah produk

SaDesa menyediakan dua sisi marketplace:

- **Penyewa/pembeli:** mencari jasa, membandingkan keahlian dan harga mulai, mengirim kebutuhan, menyetujui penawaran, membayar, memantau pekerjaan, dan memberi rating.
- **Penyedia jasa:** memiliki akun role khusus, membuat beberapa listing jasa, menentukan unit tarif dan harga minimum, menerima request, mengirim penawaran, mengerjakan order, dan menerima payout.
- **Admin:** mengatur kategori, mereview provider/listing, menetapkan fee, mengelola pembayaran, dispute, payout, refund, dan rekonsiliasi.

Akun bisnis tetap eksklusif: satu akun hanya dapat menjadi salah satu dari pedagang, ojek/kurir, atau penyedia jasa. Akun buyer tetap menjadi prasyarat untuk mendaftar sebagai provider.

## Fase implementasi

### Fase 0 — baseline dan keputusan kontrak

**Hasil:** kontrak data dan aturan transaksi disepakati sebelum perubahan database.

- Tetapkan arti `PER_HOUR`, `PER_DAY`, `PER_PROJECT`, dan `PER_COMPLETION`.
- Tetapkan apakah biaya transport/kunjungan masuk harga listing atau komponen invoice terpisah.
- Tetapkan batas minimum/maksimum durasi dan pembulatan quantity.
- Tetapkan fee platform, transfer fee, deposit, masa berlaku penawaran, deadline pembayaran, dan cancellation policy.
- Tetapkan bahwa buyer membayar ke channel platform/admin selama escrow dipakai.
- Tetapkan payout provider melalui metode payout yang diverifikasi admin.

### Fase 1 — katalog listing provider

**Hasil:** provider dapat membuat beberapa jasa yang dapat ditampilkan di direktori.

Database:

- buat `service_offerings`;
- hubungkan ke `service_profiles`, `service_categories`, dan `service_subcategories`;
- tambahkan status `DRAFT`, `PENDING`, `PUBLISHED`, `REJECTED`, `ARCHIVED`;
- tambahkan `pricing_unit`, `min_price`, `minimum_quantity`, `estimated_duration_minutes`;
- tambahkan RLS read publik hanya untuk listing `PUBLISHED` dari provider `VERIFIED`;
- semua create/update/publish melalui RPC provider dengan ownership check.

Frontend provider:

- tab `Profil` dan `Jasa saya` dipisahkan;
- form create/edit listing;
- pilihan kategori/subkategori dinamis dari database;
- pilihan unit tarif dengan contoh yang jelas;
- preview kartu jasa;
- status review dan catatan admin;
- tombol arsip, bukan hard delete untuk listing yang pernah dipakai transaksi.

Frontend buyer:

- kartu jasa menampilkan nama listing, provider, kategori, rating, area, dan `Mulai dari Rp.../jam|hari|project|selesai`;
- filter unit tarif, kategori, area, harga minimum, rating;
- detail listing sebelum membuat request.

### Fase 2 — request dan invoice berbasis unit

**Hasil:** request menyimpan snapshot listing, unit, quantity/durasi, dan breakdown harga.

- Buyer memilih listing, bukan hanya provider.
- Form request berubah dinamis berdasarkan unit:
  - per jam: jumlah jam + waktu mulai;
  - per hari: jumlah hari + tanggal mulai/selesai;
  - per project: scope, deliverable, estimasi selesai;
  - per selesai: deskripsi output dan acceptance criteria.
- Provider mengirim penawaran yang memuat `unit_price`, `quantity`, biaya tambahan yang diizinkan, masa berlaku, dan total.
- Buyer menyetujui scope serta total final.
- RPC membuat snapshot harga dan fee; client tidak boleh menentukan total final.
- Invoice menampilkan harga jasa, fee platform, biaya perjalanan, deposit bila berlaku, total transfer, deadline, dan payout estimasi.

### Fase 3 — pembayaran aman

**Pilot manual:** pertahankan rekening/QRIS admin terpusat, upload bukti privat, review admin, ledger, dan status domain yang sudah ada.

**Produksi:** tambahkan payment intent server-side dan webhook gateway/QRIS dynamic:

- idempotency key per request;
- nominal dan merchant channel berasal dari backend;
- webhook signature diverifikasi;
- status `PENDING`, `PAID`, `FAILED`, `EXPIRED`, `REFUNDED`;
- retry aman dan reconciliation worker;
- bukti manual menjadi fallback terbatas, bukan sumber utama jika gateway aktif.

QRIS penyedia tidak boleh dipakai sebagai tujuan payment escrow buyer. Jika diperlukan, implementasikan sebagai `service_provider_payout_methods` dan verifikasi sebelum payout.

### Fase 4 — payout provider

- Provider mengajukan rekening/QRIS payout.
- Admin memverifikasi nama pemilik dan nomor/reference.
- Satu metode aktif/default per provider.
- Payout queue menyimpan snapshot metode payout yang dipakai.
- Status payout dipisahkan: `NOT_CREATED`, `PENDING`, `APPROVED`, `PROCESSING`, `TRANSFERRED`, `RECONCILED`, `FAILED`.
- Admin wajib menyimpan external transfer reference, operator, timestamp, nominal, dan bukti transfer jika kebijakan mengharuskan.
- Tambahkan maker-checker untuk nominal di atas ambang yang ditentukan.

### Fase 5 — rental dan jadwal

Jangan membuka tombol rental sebelum tersedia:

- availability calendar dan conflict check;
- booking hold dengan expiry;
- deposit terpisah dari harga jasa;
- foto/kondisi saat handover;
- `returned_at`, kondisi akhir, dan bukti return;
- perhitungan late fee server-side;
- release/refund deposit;
- cancellation dan no-show policy.

### Fase 6 — operasional dan trust

- inbox provider dengan filter status dan ageing;
- timeline status domain untuk buyer/provider/admin;
- notifikasi unread dan realtime refresh;
- dashboard SLA dan assignee admin;
- rating/review hanya setelah completion final;
- laporan ledger dan reconciliation export;
- abuse/report listing dan suspend provider/listing.

## Struktur route yang dituju

| Route | Fungsi |
|---|---|
| `/services` | Direktori listing jasa, kategori, pencarian, filter |
| `/services/:listingId` | Detail jasa dan profil provider |
| `/services/requests/new` | Request dari listing terpilih |
| `/services/requests` | Request buyer, invoice, pembayaran, status, dispute |
| `/services/provider-history` | Inbox pekerjaan dan status provider |
| `/services/provider/listings` | CRUD listing provider |
| `/services/provider/payout` | Metode payout provider dan status verifikasi |
| `/admin/services` | Review provider, listing, payment, payout, laporan |
| `/admin/services/categories` | Kategori/subkategori dinamis |
| `/admin/services/disputes` | Sengketa, refund, dan keputusan admin |
| `/admin/services/reconciliation` | Rekonsiliasi payment, ledger, payout, refund |

## Kontrak keamanan

- Frontend hanya memanggil RPC untuk mutasi finansial, status, provider profile, listing publish, payout, dan refund.
- RLS membatasi request, message, proof, dispute, payout, dan listing berdasarkan actor.
- `service_role` dan credential gateway hanya berada di Edge Function/secret environment.
- Data rekening/QRIS provider ditampilkan masked; raw credential tidak pernah dikirim ke browser.
- Setiap mutasi finansial memiliki idempotency key dan audit event.
- State `APPROVED` tidak berarti uang sudah transfer; `TRANSFERRED/RECONCILED` baru boleh dipakai untuk menyatakan settlement.
- Perubahan kategori/listing tidak mengubah transaksi lama karena invoice/request menyimpan snapshot.

## Urutan pekerjaan pada branch

1. Tambah migration `service_offerings` dan contract test SQL/RLS.
2. Tambah tipe domain serta helper format unit tarif.
3. Tambah halaman listing provider dan route detail listing.
4. Ubah direktori buyer dari profile card menjadi listing card dengan fallback kompatibilitas untuk provider lama.
5. Ubah request/offer agar menyimpan unit, quantity, dan breakdown.
6. Tambah UI payout method provider tanpa mengubah payment escrow.
7. Tambah admin review listing dan filter queue.
8. Jalankan typecheck, lint, unit/contract test, migration validation, lalu dynamic staging test.
9. Commit hanya ke branch `penyedia-jasa`; buat pull request untuk review sebelum merge.

## Definition of done fase pertama

- Provider dapat membuat lebih dari satu listing jasa.
- Listing menyimpan kategori/subkategori dinamis dan unit tarif yang valid.
- Buyer dapat menemukan listing berdasarkan kategori dan unit.
- Harga mulai ditampilkan dengan unit yang benar.
- Request menyimpan `listing_id`, unit, quantity/durasi, dan snapshot harga.
- RPC menolak listing provider lain, unit invalid, quantity invalid, dan harga di bawah minimum.
- Existing job flow tetap kompatibel.
- Rental tetap tertutup sampai settlement deposit/return tersedia.
- Pembayaran pilot tetap melalui admin/platform dan tidak bocor ke QRIS pribadi provider.
- Tidak ada perubahan pada branch `main`.
