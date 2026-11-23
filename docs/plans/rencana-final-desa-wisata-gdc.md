# Rencana Final Pengembangan Desa Wisata — Tiket, Booking, dan GDC

**Status:** Rencana final untuk review dan pelaksanaan bertahap  
**Branch:** `desa-wisata`  
**Fokus utama:** transaksi destinasi wisata: tiket masuk, paket/aktivitas, pemandu, dan homestay. Produk kerajinan/UMKM tetap dapat dijual melalui marketplace yang ada, tetapi menjadi fase lanjutan.  
**Payment rail:** GDC QRIS MPM yang telah digunakan checkout merchant SaDesa. Rencana ini tidak menambahkan Xendit atau provider paralel.  
**Batas lingkup dokumen:** rancangan teknis dan produk; tidak dengan sendirinya mengotorisasi migration, perubahan secret, transaksi provider, atau deployment produksi.

Dokumen ini menyatukan dan menggantikan sebagai acuan utama:
- [`rencana-pengembangan-desa-wisata-gdc.md`](./rencana-pengembangan-desa-wisata-gdc.md) — cakupan produk dan fase.
- [`rencana-backend-desa-wisata-gdc.md`](./rencana-backend-desa-wisata-gdc.md) — arsitektur backend, keamanan dan deployment.

## 1. Ringkasan keputusan dan tujuan

Pengunjung harus dapat menemukan destinasi, melihat harga dan informasi yang tepercaya, memilih tanggal/slot dan jumlah orang, melakukan booking, membayar melalui GDC QRIS MPM, menerima tiket/status, lalu menggunakannya saat check-in. Pengelola desa perlu mengelola destinasi, penawaran, jadwal, kapasitas, booking, check-in dan rekonsiliasi tanpa dapat mengubah status pembayaran secara manual.

**Keputusan arsitektur yang direkomendasikan:**

1. Gunakan GDC QRIS MPM sebagai payment rail, dengan helper transport/signing bersama yang dipakai integrasi GDC saat ini.
2. Booking wisata dan payment ledger wisata tetap menjadi domain terpisah dari `orders` marketplace. Jangan membuat order produk palsu demi reuse endpoint pembayaran.
3. Buat RPC booking/quote/kapasitas dan settlement khusus wisata. Harga, kapasitas, status paid dan penerima dana selalu ditentukan/divalidasi server.
4. Buat Edge Function GDC wisata khusus (`gdc-tourism-payment`) untuk tahap pertama agar tidak memperbesar risiko regresi pada endpoint marketplace; gunakan `supabase/functions/_shared/gdcSnap.ts` untuk protokol/kredensial bersama.
5. QRIS wisata belum boleh diaktifkan sampai model penerima dana (MID per desa atau merchant induk + payout) disetujui, mapping GDC diverifikasi, dan staging sandbox lulus.
6. Tiket, homestay dan pengalaman memiliki kalender/kapasitas/lifecycle tersendiri. Kerajinan dan produk UMKM tetap memakai checkout produk marketplace yang telah tersedia.

## 2. Kondisi sistem saat ini

### Yang sudah ada

- Halaman publik `/tourism`, detail destinasi, halaman desa, pencarian, filter fasilitas/desa dan pengurutan berbasis lokasi.
- Portal pengelola desa untuk destinasi, paket wisata, pemandu, peta, laporan serta booking masuk.
- `tourism_packages` menyimpan harga, durasi, peserta minimum/maksimum, includes/itinerary dan status aktif.
- `tourism_bookings` menyimpan paket, tanggal, peserta, total, status, payment status, buyer dan kontak.
- Checkout produk merchant menggunakan QRIS MPM GDC. Jalurnya membuat order melalui RPC checkout, lalu `supabase/functions/gdc-qris-mpm` membuat/query QR dan menggunakan settlement RPC untuk order marketplace.
- `gdc-qris-mpm` saat ini memverifikasi `buyer_id`, `merchant_id`, `total`, `payment_channel/payment_intent` serta mencari `qris_applications` ACTIVE berdasarkan merchant. Tabel `gdc_qris_mpm_payments` dan settlement-nya terikat pada order marketplace dan reservasi stok.
- Halaman merchant/admin mengelola aplikasi QRIS merchant dan mapping GDC. Ini **bukan** bukti bahwa desa sudah punya MID/account GDC.

### Gap/risiko yang harus ditutup

- Booking buyer saat ini dikirim langsung dari browser ke tabel `tourism_bookings`, termasuk `total_price` yang dihitung client. Ini bukan boundary transaksi aman.
- Belum ditemukan model harga/slot/kapasitas bertanggal untuk tiket umum dan kalender inventori untuk homestay.
- Mapping penerima GDC saat ini terikat ke merchant, belum ke desa wisata.
- Jalur GDC yang ada memperlakukan resource sebagai order produk; settlement tidak boleh dipakai untuk mengubah booking wisata.
- `gdc-webhook` legacy secara eksplisit disabled sementara kontrak signature provider belum terkonfirmasi. Gunakan pola query status GDC MPM yang ada; jangan mengaktifkan webhook lama berdasarkan asumsi.
- Detail destinasi perlu menampilkan jam, harga, aturan dan penawaran berdasarkan data sungguhan, bukan default statis.

## 3. Cakupan produk dan urutan prioritas

### P0 — Destinasi dan katalog penawaran

Setiap destinasi memerlukan deskripsi, foto/galeri, lokasi/peta, akses transportasi, jam buka/hari tutup, aturan kunjungan, harga, fasilitas, aksesibilitas, kontak bantuan serta kebijakan perubahan/pembatalan. Informasi yang belum diisi harus diberi label jelas; jangan mengasumsikan “gratis” atau “buka setiap hari”.

Detail destinasi harus menghubungkan pengunjung ke penawaran aktif dan menampilkan unit harga, tanggal/slot, durasi, syarat, dan harga akhir yang mudah dipahami. CTA dipisahkan: **Beli tiket**, **Booking paket/aktivitas**, **Booking homestay**, **Pesan pemandu**.

### P0 — Tiket masuk destinasi

- Mendukung kategori tiket dewasa/anak/lokal/rombongan hanya jika aturan eligibility ditetapkan desa.
- Pengunjung memilih tanggal, sesi bila kapasitas terbatas, dan kuantitas per kategori.
- Server menghitung total dari harga yang berlaku dan mengunci kapasitas secara atomik.
- Kapasitas di-hold sementara saat menunggu pembayaran. QR kedaluwarsa melepaskan hold tepat satu kali.
- Setelah pembayaran tervalidasi, server menerbitkan tiket/booking ID ber-token acak; kode dapat diredeem satu kali oleh petugas desa.

### P0 — Paket, aktivitas, dan pemandu

Gunakan paket yang sudah ada sebagai data awal, tetapi tambahkan jadwal/availability, harga snapshot, kuota per tanggal, layanan opsional dan penjelasan “termasuk/tidak termasuk”. Ketersediaan pemandu harus dicek atomik terhadap jadwal dan desa yang sama.

### P1 — Homestay

Dukung check-in/check-out, jumlah kamar/unit dan tamu, kalender kamar, harga per malam/musim, minimum stay, blocked dates, waktu respons pengelola, konfirmasi, reschedule dan kebijakan pembatalan. Konflik tanggal harus dicegah di database, bukan hanya dengan status aktif/nonaktif.

Jika pengelola harus menyetujui booking, UI harus menyebut “permintaan booking” dengan jelas. Tentukan apakah pembayaran diminta sebelum atau sesudah konfirmasi; jangan menyatakan kamar pasti dipesan sebelum ketersediaannya diotorisasi.

### P2 — Kerajinan dan produk UMKM desa

Tampilkan etalase produk desa pada halaman desa, tetapi terus gunakan order, stok, pengiriman, dan checkout marketplace yang ada. Jangan menyatukan state lifecycle produk dengan tiket/homestay/aktivitas.

## 4. Model backend sasaran

Nama tabel/kolom di bawah adalah usulan untuk desain dan review, bukan migration yang sudah diterapkan. Pertahankan kompatibilitas tabel `tourism_packages` dan `tourism_bookings`; migration harus additive/backward-compatible sampai semua consumer lama dipindahkan.

### 4.1 Katalog dan harga

`tourism_offerings` sebagai model umum untuk `ENTRY_TICKET`, `TOUR_PACKAGE`, `GUIDE`, `ACTIVITY`, `HOMESTAY`, dengan `village_id`, `tourism_id`, nama/deskripsi, `unit_type`, status aktif, batas kuantitas, durasi dan currency IDR. Data paket lama dibackfill menjadi `TOUR_PACKAGE` secara terukur; kegagalan pemetaan harus dilaporkan, tidak dihapus senyap.

Harga dapat berada di offering atau `tourism_price_rules` sesuai kompleksitas: unit/kategori, nominal rupiah integer, valid-from/until dan eligibility. Setiap booking mengambil **snapshot** label, unit, quantity, harga satuan dan total baris agar perubahan harga selanjutnya tidak mengubah transaksi lama.

### 4.2 Jadwal dan kapasitas

`tourism_inventory_slots`: offering, tanggal layanan lokal, sesi/jam, kapasitas total dan status. Terapkan unique constraint untuk penawaran+tanggal+sesi. Tentukan timezone layanan (rekomendasi awal `Asia/Jakarta`; kaji dukungan zona lokal kemudian) dan simpan expiry sebagai timestamp absolut.

Ketersediaan harus dijaga dengan row lock dan transaksi database. Pilih satu strategi: menghitung confirmed bookings + active holds di bawah lock, atau counter reserved yang hanya dapat berubah melalui fungsi atomik dan memiliki reconciliation. Hold memiliki expiry yang jelas; trigger/worker expiry melepas satu kali.

Untuk homestay, modelkan inventory unit/kamar dan rentang tanggal. Perlu cek overlap tanggal secara atomik; implementasi detail diputuskan saat fase homestay, bukan disamakan dengan tiket satu hari.

### 4.3 Booking dan item snapshot

Pertahankan `tourism_bookings` sebagai header bila cocok dengan constraints lama, tambahkan field nullable bertahap: offering/slot/type, currency, subtotal/fee/total snapshot, idempotency key, expiry hold, paid/confirmed/cancelled timestamps dan audit fields. Pastikan consumers lama tidak rusak saat data backfill.

`tourism_booking_items`: booking, offering, label/kategori snapshot, quantity, unit price dan line total. `tourism_bookings.total_price` lama tidak boleh lagi dipercaya dari klien untuk booking baru; server mengisi jumlah final.

### 4.4 Payment ledger wisata

Buat tabel terpisah seperti `gdc_tourism_payments` dengan booking/buyer/village, amount dan currency snapshot, partner reference, external ID, GDC reference, status, QR content/ref, expiry, paid_at, attempt number, idempotency key dan timestamps.

Tambahkan unique indexes untuk identitas/provider reference dan aturan satu attempt aktif per booking. RLS deny-by-default: client tidak dapat insert/update payment. Buyer hanya membaca status/QR pembayaran milik bookingnya; mapping penerima GDC dan data internal tidak pernah dikirim ke client. Jangan simpan credential/token GDC di tabel.

### 4.5 Model penerima GDC (keputusan penghalang)

Sebelum migration, pemilik produk/finance/operasi harus memutuskan:

- **MID terpisah untuk setiap desa/provider**, bila GDC menyetujui onboarding dan settlement langsung; atau
- **merchant/operator induk**, dengan ledger payable dan payout yang direkonsiliasi untuk tiap desa.

Jika per-desa: buat tabel admin-managed semisal `village_gdc_accounts` dengan `village_id`, MID/account number, status onboarding/aktivasi, verified-by, periode efektif dan audit. Nilai hanya dapat dibaca service-role Edge Function dan admin yang berwenang; pengelola hanya melihat status aktif/tidak aktif. Masking penuh/sebagian pada UI/log, minimum access, perubahan mapping menonaktifkan QR baru tetapi mempertahankan referensi untuk rekonsiliasi pembayaran lama.

Jangan menerima MID/account dari browser atau membuat mapping dari nama desa. Jika merchant induk dipilih, jangan menganggap QRIS membagi settlement otomatis; alokasi dan payout desa harus menjadi ledger/operasi keuangan tersendiri.

## 5. Kontrak booking dan RPC database

Semua boundary menggunakan validasi `auth.uid()`/role, parameter terbatas, `search_path` eksplisit, grants minimum, audit trail dan lock konsisten. `SECURITY DEFINER` hanya bila dibutuhkan; revoke dari `PUBLIC`/anon dan grant tepat. Jangan memperluas direct `UPDATE` tabel sebagai jalan pintas.

### 5.1 `create_tourism_booking(...)`

Usulan parameter: idempotency key, offering ID, slot/date, daftar item/kategori+quantity, guide ID, contact name/phone dan notes. Dalam satu transaksi RPC:

1. Tolak anon; validasi bentuk data, panjang field, kuantitas integer, tanggal valid dan batas input.
2. Lock offering, slot, price rules dan pemandu dengan urutan konsisten; validasi aktif, tanggal/cutoff, desa, eligibility, ketersediaan dan peserta min/max.
3. Hitung kapasitas di bawah lock; tolak bila kuota tidak cukup.
4. Baca harga aktual dari database, hitung subtotal/fee/total dengan nilai rupiah integer/numeric; jangan menerima amount dari client.
5. Cek idempotency key scoped ke user. Request sama menghasilkan booking yang sama; key yang sama dengan payload berbeda ditolak sebagai conflict.
6. Buat booking `PENDING_PAYMENT`/`UNPAID`, item snapshot dan hold expiry; RPC ini tidak membuat QR.
7. Kembalikan booking ID, quote server, currency, expiry dan status minimal.

Jika ditambah quote/preview API, hasil quote hanya untuk display; RPC create tetap menghitung ulang harga dan kapasitas.

## 6. Arsitektur GDC QRIS MPM wisata

### 6.1 Edge Function `gdc-tourism-payment`

`verify_jwt = true`. User harus terautentikasi, JWT divalidasi ulang dengan Supabase Auth. Body menerima `booking_id` dan action/attempt key; **tidak** menerima amount, desa, MID/account, QR, atau status pembayaran dari client.

**Create:** verifikasi booking milik buyer, state unpaid yang sah, hold belum expiry, penerima GDC aktif/verified. Buat/claim attempt melalui RPC idempotent sebelum call provider, amount selalu dari snapshot ledger. Pakai `_shared/gdcSnap.ts` dan Function Secrets (jangan secret client/app settings). Cocokkan response GDC: response code, partner reference, reference number, QR nonempty dan batas size. Return QR, amount IDR, expiry dan status minimum; sanitasi error.

**Status:** query GDC memakai identifier yang disimpan server; cek response code, service code, partner/reference/external ID. Jika paid, cocokkan amount/currency dan panggil settlement RPC. Rate limiting/status throttling dilakukan dengan durable state/queue atau DB, bukan in-memory Map saja. Timeout/response malformed menghasilkan `UNKNOWN`/pending untuk rekonsiliasi, bukan dianggap PAID atau gagal final.

Gunakan satu attempt/idempotency yang konsisten pada retry sesuai kontrak GDC; dua klik/dua instance function tidak boleh menimbulkan QR aktif ganda. Log metadata aman saja (booking/payment ID, state, code, correlation ID); jangan log token, authorization, QR payload penuh, nomor kontak atau MID/account lengkap.

### 6.2 `settle_gdc_tourism_payment(...)`

RPC khusus tourism, hanya dapat dipanggil `service_role`. Lock ledger dan booking; cocokkan booking/payment ID, partner/external/reference, amount snapshot, currency `IDR`, expiry/paid_at dan state eligibility. Duplicate PAID mengembalikan sukses idempotent tanpa menerbitkan ulang tiket. State tidak sinkron atau mismatch masuk review, tidak overwrite senyap.

Settlement atomik:

- tandai payment `PAID`;
- booking menjadi paid/confirmed sesuai jenis layanan;
- konversi hold ke kapasitas terjual;
- issue ticket/tiket group satu kali;
- catat event audit dan enqueue notifikasi melalui outbox idempotent.

Jika pembayaran terkonfirmasi setelah booking/hold expired, jangan issue tiket otomatis; masuk `REVIEW_REQUIRED` untuk rebooking/refund sesuai SOP. RPC cancel/expire mengunci booking/payment/slot dan melepas hold tepat satu kali. Jangan menggunakan `settle_gdc_qris_mpm_payment` marketplace karena fungsi itu mengubah `orders` dan reservasi stok produk.

## 7. State machine yang direkomendasikan

| Event | Booking | Payment | Kuota/tiket |
|---|---|---|---|
| Booking dibuat oleh RPC | `PENDING_PAYMENT` | `UNPAID`/belum ada attempt | Hold dibuat sampai expiry |
| QR GDC dibuat | `PENDING_PAYMENT` | `PENDING` | Hold aktif |
| GDC paid valid | `CONFIRMED` (atau status paid terpisah) | `PAID` | Hold → sold; tiket diterbitkan atomik |
| QR expired | `EXPIRED` atau retryable sesuai policy | `EXPIRED` | Hold dilepas satu kali |
| Provider timeout | Tetap pending/reviewable | `UNKNOWN` | Hold hanya hingga deadline awal |
| Buyer cancel sebelum paid | `CANCELLED` | `CANCELLED`/`EXPIRED` | Hold dilepas; create QR ditolak |
| Refund diminta setelah paid | `REFUND_PENDING` | `REFUND_PENDING` | Ticket void sesuai policy; jangan jual ulang kuota sebelum keputusan |
| Duplicate paid/reconcile | Tidak berubah | Tetap `PAID` | Tidak menerbitkan tiket kedua |
| Pembayaran terlambat setelah hold lepas | `REVIEW_REQUIRED` | `PAID_REVIEW`/`UNKNOWN` | Tidak auto issue; rekonsiliasi/refund manual |

Status operasional kunjungan, booking dan pembayaran adalah dimensi berbeda. Riwayat status harus mencatat aktor, waktu, status sebelum/sesudah, sumber dan alasan. Status final harus dicocokkan dengan check constraints serta seluruh UI consumer sebelum ditambahkan.

## 8. Akses, privasi, dan pencegahan penyalahgunaan

- **Anon/public:** hanya baca offering/slot publik aktif; tidak dapat baca booking, kontak, payment ledger atau mapping GDC.
- **Buyer:** buat booking hanya lewat RPC; baca booking miliknya/kolom minimum; tidak dapat mengubah total, status, payment fields atau guide fee.
- **Admin desa:** kelola destinasi, slot, harga dan pemandu hanya untuk desa yang diotorisasi; melihat data kontak hanya untuk operasional; transisi booking via fungsi terkontrol, bukan arbitrary status update.
- **Admin global:** kelola mapping GDC melalui workflow yang diaudit; tidak set status PAID manual melalui browser.
- **Service role:** hanya di Edge Function; tidak pernah diekspos ke client.
- Simpan kontak minimum dan tetapkan retention; jangan salin PII ke log/audit. Terapkan rate limit booking, create QR dan status sesuai akun/IP serta kebijakan abuse yang disepakati.

Tes negatif wajib: buyer A membaca booking buyer B; desa A membaca/mengubah desa B; member tanpa role mengubah harga/kapasitas; anon akses booking; client mengubah payment menjadi PAID; caller biasa memanggil settlement RPC; mapping GDC tidak aktif.

## 9. Tiket, check-in, dan operasi desa

Setelah settlement saja, issue token acak/opaque untuk tiap tiket atau satu tiket kelompok dengan kuantitas tersimpan. QR tidak memuat nama/telepon. Check-in menggunakan operasi atomik (ticket valid → redeemed), merekam petugas, desa, waktu dan hasil; scan ulang ditolak. Akses petugas dibatasi ke desa yang sama.

Portal desa ke depan menampilkan kalender/kapasitas, booking masuk, status payment read-only, scan/check-in, cancel/reschedule sesuai policy dan ekspor laporan. Pembeli menerima notifikasi ketika booking diterima, QR dibuat, pembayaran terverifikasi, tiket terbit, perubahan/cancel/refund terjadi. Outbox/notification worker harus idempotent agar event retry tidak menggandakan notifikasi/tiket.

## 10. Tahapan dan deliverable implementasi

### Fase 0 — Keputusan produk, finance, GDC

- Putuskan MID per desa atau merchant induk + payout; verifikasi model ini disetujui GDC.
- Sepakati beneficiary/nama QR, settlement timing, fee, payout, pajak, refund/cancel/no-show, batas transaksi, expiry dan proses dispute/support.
- Putuskan tiket instant-confirm vs paket/homestay yang perlu konfirmasi; aturan kapasitas, timezone, cutoff dan hold TTL.
- Verifikasi contract GDC sandbox untuk QR MPM, response/query, expiry, retry dan refund; jangan mengklaim refund API otomatis sebelum dikonfirmasi.

**Gate:** jangan mulai integrasi produksi bila pemilik penerimaan dan rekonsiliasi dana belum jelas.

### Fase 1 — Katalog, booking aman, tiket (fondasi pertama)

1. Finalkan schema offering, price rules, slot, booking items/snapshots dan model homestay separuh (jangan backfill yang tidak diperlukan).
2. Tambah migration additive forward-only, index, constraints, grants, RLS, function dan backfill/report yang dapat diulang.
3. Implementasikan `create_tourism_booking`, cancel/expiry dan pengelolaan kapasitas atomik; tes idempotency, concurrency dan access.
4. Ganti buyer direct insert dengan RPC, tampilkan quote resmi, breakdown biaya dan status jelas. Tidak ada GDC QR di fase ini.
5. Detail destinasi menampilkan data harga/jam/aturan aktual dan CTA penawaran; jangan menyatakan tiket lunas/valid sebelum settlement.

### Fase 2 — GDC sandbox

1. Buat payment ledger wisata, indexes/RLS deny-by-default, mapping verified dan feature flag default `false`.
2. Implementasikan Edge Function `gdc-tourism-payment` create/status dengan JWT, service role minimum, helper bersama, idempotency, timeouts dan safe logs.
3. Tambah settlement/expire/refund-review RPC dengan row lock, currency/amount/reference match, deadlines, idempotency, hold release dan outbox.
4. Tambah buyer QR payment UI, timer/query throttling, refresh status dari DB, dan state pending/paid/expired/unknown/fail.
5. Jalankan tests handler mock dan integrasi GDC sandbox: success, duplicate/out-of-order, timeout, retry, nominal mismatch, expired/late paid, concurrency, unauthorized, mapping inactive.

### Fase 3 — Tiket dan portal operasi

Issue tiket setelah settlement, check-in satu kali, role petugas per desa, notifikasi buyer/desa, kalender, kuota tersisa, booking ops, laporan gross/fee/net dan rekonsiliasi.

### Fase 4 — Homestay dan layanan konfirmasi

Tambah room inventory, stay date overlap protection, price per night/season, approval workflow, deposit/payment timing, change/cancel/no-show/refund controls. Tambah activity/guide scheduling dan konflik ketersediaan.

### Fase 5 — Marketplace produk desa dan optimasi

Tampilkan kerajinan/produk melalui marketplace flow existing. Tambah funnel analitik (view → offer → booking → QR → paid → check-in), occupancy, cancellation/no-show, net settlement, source traffic dan laporan desa tanpa mempublikasikan data pribadi.

## 11. Backlog engineering dan definisi selesai

| Urut | Pekerjaan | Definisi selesai |
|---|---|---|
| TECH-0 | Keputusan MID/penerima dana, biaya, payout/refund, TTL | Decision record disetujui product/finance/ops dan diverifikasi dengan GDC |
| DB-1 | Schema offering, harga, slots, items, snapshot, ledger/mapping | Migration forward-only, constraint/index/grant/RLS lengkap; backfill diverifikasi |
| DB-2 | RPC quote/create/cancel/expiry & kapasitas | Harga server authoritative, idempotency, ownership, concurrency tests lulus |
| API-1 | Edge Function GDC wisata | Create/status menggunakan data server, minimum privilege, safe retry/logging |
| DB-3 | GDC settlement, outbox, audit/reconciliation | exact amount/reference, lock/idempotent terminal transitions, issue ticket once |
| WEB-1 | Buyer flow | Quote resmi, bayar QR GDC, pending/paid/expired/error dan retry yang tidak menyesatkan |
| OPS-1 | Portal desa/admin & check-in | Per-desa access, capacity/status, scan satu kali, mapping status tanpa expose MID |
| QA-1 | UAT sandbox | RLS matrix, RPC concurrency, provider failure scenarios dan regression marketplace lulus |
| REL-1 | Pilot ber-feature-flag | Cohort kecil, monitoring/runbook/rollback siap; production enable mendapat approval terpisah |

## 12. Tes dan kriteria penerimaan

### Database/RPC

- Payload tampering tidak dapat menentukan harga, total atau `PAID`.
- Paket/tanggal/slot/pemandu invalid, inactive, harga tidak berlaku, batas peserta, dan kapasitas habis ditolak.
- Dua booking paralel untuk slot terakhir tidak oversell; rollback tidak meninggalkan hold/counter yatim.
- Idempotency key sama/payload sama menghasilkan booking sama; key sama/payload beda ditolak.
- Buyer own/non-own, role pengelola tepat/salah, cross-village, anon dan admin diuji positif/negatif.

### GDC/Edge Function

- JWT invalid, booking orang lain, mapping tidak tersedia/nonaktif, booking terminal, timeout/429/5xx, response malformed.
- Dua create bersamaan/retry timeout tidak membuat lebih dari satu active attempt.
- Paid exact ID/reference/IDR amount settle sekali; currency/amount/reference mismatch tidak mengubah booking menjadi paid.
- Duplicate/out-of-order, pending→paid, expired/late-paid, settlement state mismatch serta throttle status query teruji.
- Tidak ada credential, token, QR payload penuh, MID/account lengkap atau PII di response/log.

### End-to-end dan marketplace regression

- Pengunjung: detail → pilih tiket/layanan → booking → QR sandbox → status verified → tiket → check-in → laporan.
- Gagal bayar/expired melepaskan kuota dan memberi status UI yang benar.
- Petugas desa tidak mengakses desa lain dan tidak mengubah status paid.
- Marketplace checkout GDC merchant tetap lulus uji; schema/API/state machine order produk tetap terpisah.

## 13. Migration, deployment, feature flag, dan rollback

1. Gunakan sumber canonical repository: ordered SQL di `supabase/bootstrap`; tidak ada direktori `supabase/migrations` live yang menggantikan workflow ini. Periksa instruksi manual bundle sebelum menambah migration.
2. Tambah manual tail bundle + entry `manifest.json` mengikuti konvensi repository; jangan mengedit bundle lama atau menjalankan builder yang dapat menghapus bundel dari archive parsial.
3. Migration bersifat additive/backward-compatible. Tidak drop kolom/tabel lama sebelum semua caller dipindah dan rollout terukur.
4. Feature flag backend `tourism_gdc_enabled` default `false`; flag tidak boleh bergantung pada UI/browser.
5. Deploy database/Edge Function ke project staging yang terpisah, dengan GDC sandbox dan data sintetis. REST smoke test tidak membuktikan SQL telah diterapkan; verifikasi RPC/policy/index/migration marker di DB staging.
6. Uji reconciliation dan semua failure mode; product/finance/ops menandatangani UAT. Jalankan pilot desa dengan feature flag terbatas dan monitoring payment unknown, amount mismatch, expiry holds, refund dan settlement delay.
7. Rollback dengan menonaktifkan pembuatan booking/payment berbayar baru; tetap sediakan status-query/reconciliation untuk QR yang sudah dibuat. Jangan drop ledger atau hard delete transaksi. Migration kompensasi additive hanya bila perlu dan disetujui.
8. **Tidak ada migration, seed MID, update secret, deploy Edge Function, aktivasi provider atau transaksi production yang diotorisasi oleh dokumen ini.**

## 14. Implementasi yang sudah dilakukan di branch

Pada branch `desa-wisata`, perubahan awal frontend membatasi input booking paket: validasi paket nonaktif, tanggal, jumlah min/max dan data kontak. Tes unit validator ditambahkan. Tes baru (5) dan ESLint untuk file terkait lulus; production build berhasil pada implementasi awal.

Batasannya: validator tersebut hanya meningkatkan pengalaman form, bukan keamanan transaksi. Buyer flow lama masih melakukan direct insert booking dan mengirim total hasil perhitungan client. Karena itu **jangan gunakan booking saat ini untuk menerima pembayaran wisata** sampai fase DB-2/RPC dan GDC settlement diselesaikan, dites staging, dan diaktifkan melalui approval terpisah.
