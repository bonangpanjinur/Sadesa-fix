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

## 10. Roadmap fase, prioritas, dan kriteria kelulusan

Roadmap ini memisahkan urutan nilai produk dari urutan dependensi teknis. Prioritas tertinggi adalah membuat informasi destinasi tepercaya dan transaksi tiket yang aman. Booking paket/aktivitas menyusul pada fondasi yang sama. Homestay memerlukan model inventori rentang tanggal tersendiri, sehingga tidak dipaksakan ke model tiket harian. Produk UMKM tetap menggunakan marketplace. Payment GDC adalah gate yang berdiri sendiri: tidak ada pembayaran nyata sebelum keputusan penerima dana, settlement, dan rekonsiliasi disetujui.

Estimasi sprint di bawah adalah perkiraan perencanaan, bukan komitmen tanggal. Asumsi awal: satu squad kecil (1–2 engineer full-stack/backend, dukungan product/ops/QA paruh waktu). Jika kontrak GDC, keputusan keuangan, atau akses staging belum tersedia, waktu kalender akan bertambah; fase selanjutnya tidak boleh dilewati hanya untuk mengejar tanggal.

### Prioritas lintas fase

| Prioritas | Arti | Cakupan pertama | Syarat naik prioritas |
|---|---|---|---|
| P0 — Wajib sebelum transaksi | Keamanan, kejelasan harga, dan kontrol kapasitas; tanpa ini transaksi berisiko | Katalog dasar, harga/jadwal, booking server-side, hold kuota, audit, model penerima dana | Kriteria acceptance dan tes negatif lulus; pemilik operasional serta keuangan ditetapkan |
| P1 — Wajib untuk pilot berbayar tiket | Pengunjung dapat membayar dan petugas dapat memvalidasi tiket secara aman | Payment ledger GDC, QR/status, settlement khusus wisata, tiket, check-in, rekonsiliasi, dukungan | UAT sandbox lengkap dan persetujuan terpisah untuk pilot produksi |
| P2 — Perluasan layanan | Menambah supply layanan dengan aturan operasional lebih kompleks | Paket/aktivitas/pemandu terjadwal, homestay dengan kalender kamar dan approval | Tiket pilot stabil; desa siap mengelola inventori, kebijakan, dan respons booking |
| P3 — Pertumbuhan dan optimasi | Memperbaiki discovery dan konversi tanpa mengganggu transaksi inti | Etalase UMKM via marketplace, funnel analytics, optimasi konten dan laporan | Kualitas data dan definisi metrik disepakati; privasi tetap dijaga |

### Fase 0 — Keputusan produk, operasi, dan GDC (discovery; 1 sprint perencanaan)

**Prioritas: P0. Dependensi: tidak ada.** Fase ini menghilangkan keputusan yang dapat mengubah model database atau arus dana. Product, finance, desa/ops, dan engineering harus bersama-sama menyepakati keputusan; engineering tidak menetapkan kebijakan dana atas nama pemilik bisnis.

Pekerjaan:
1. Petakan dua skenario penerima dana: MID per desa atau merchant/operator induk dengan ledger payable dan payout. Minta GDC mengonfirmasi eligibility, onboarding, nama yang tampil di QR, settlement, biaya, limit, refund, dan dokumen yang diperlukan. Catat jawaban tertulis dan pihak penanggung jawab.
2. Tetapkan siapa merchant of record, siapa menanggung biaya provider/pajak, kapan dana dianggap diterima desa, bagaimana payout dan rekonsiliasi dilakukan, serta siapa menangani dispute, salah bayar, refund, dan pembayaran terlambat.
3. Definisikan aturan produk tiket: tiket per orang atau grup, kategori harga yang benar-benar diperlukan, tanggal/sesi, kapasitas, jam layanan, cutoff pembelian, hold TTL, pembatalan, reschedule, no-show, dan prosedur ketika kuota atau jadwal salah.
4. Tetapkan perilaku tiap penawaran: tiket masuk dapat instant-confirm; paket/pemandu dapat memerlukan konfirmasi. Tentukan dengan eksplisit kapan pembayaran diminta dan kapan booking dianggap pasti.
5. Audit kolom/status saat ini, consumer UI, kontrak GDC yang tersedia, workflow `supabase/bootstrap`, environment staging, serta kebutuhan migrasi data paket lama. Buat decision record dan daftar asumsi yang belum terjawab.

**Deliverable:** decision record penerima dana dan kebijakan transaksi; state diagram booking/payment yang disepakati; definisi tiket pilot; daftar perubahan schema/API; rencana UAT dan pemilik insiden.

**Selesai bila:** semua pertanyaan yang memblokir penerima dana, jumlah yang dibayar, pembatalan/refund, masa hold, dan konfirmasi booking memiliki keputusan tertulis. GDC sandbox dan akses staging teridentifikasi.

**Gate:** bila penerima dana atau rekonsiliasi belum jelas, lanjutkan hanya pekerjaan katalog dan booking tanpa pembayaran. Jangan membuat MID dummy atau membuka flag pembayaran.

### Fase 1 — Kualitas katalog dan jalur booking tanpa pembayaran (fondasi; 1–2 sprint)

**Prioritas: P0. Dependensi: fase 0 untuk aturan katalog/harga.** Tujuan fase ini adalah pengunjung memahami apa yang dibeli dan sistem tidak mempercayai harga dari browser. GDC belum diaktifkan.

Pekerjaan produk dan web:
1. Rapikan detail destinasi: alamat/peta, cara menuju lokasi, jam buka dan hari tutup, fasilitas, aksesibilitas, aturan kunjungan, kontak bantuan, foto, harga, ketersediaan, dan waktu pembaruan. Informasi yang belum lengkap harus berlabel “belum tersedia”, bukan default yang menyesatkan.
2. Buat CTA terpisah untuk tiket, paket/aktivitas, pemandu, dan homestay. Jangan tampilkan CTA booking untuk offering nonaktif atau belum memiliki harga/jadwal yang sah.
3. Tampilkan unit harga, tanggal layanan, kuantitas, minimum/maksimum peserta, inclusions, exclusions, kebijakan, serta breakdown total dari quote server. Tandai bahwa ini belum dibayar dan bukan tiket masuk.
4. Ganti direct insert booking buyer dengan RPC terotorisasi. Pertahankan validasi frontend sebagai UX saja; harga, user, kapasitas, dan status ditentukan server/database.

Pekerjaan backend/data:
1. Finalkan schema additive untuk offering, price rules, slot, booking item dan snapshot harga. Backfill hanya paket aktif/valid yang diperlukan; hasil yang gagal dipetakan masuk laporan untuk koreksi manual.
2. Tambahkan unique/check constraints, index, RLS/grants, audit, dan migration forward-only di bundle canonical `supabase/bootstrap`. Uji migration dari baseline dan skema staging yang representatif.
3. Buat RPC quote/create/cancel/expire. RPC create menghitung ulang harga dan kapasitas, memvalidasi ownership/eligibility, menerapkan idempotency, lalu membuat hold dengan expiry. Client tidak dapat memilih total atau mengubah status.
4. Gunakan row lock atau counter atomik yang dipilih konsisten untuk mencegah oversell. Pastikan expiry/cancel melepas kapasitas tepat satu kali.
5. Tambahkan state UI `PENDING_PAYMENT` tanpa QR atau tiket valid. Untuk menghindari menyamarkan reservasi sebagai confirmed, beri pesan jelas “belum dibayar” dan waktu hold bila kebijakan memperbolehkan hold tanpa pembayaran.

**Deliverable:** katalog lebih lengkap; quote server; booking aman tanpa payment; schema dan RLS; laporan backfill; tes RPC, akses, idempotency, race capacity dan regresi UI.

**Selesai bila:** browser tidak dapat menetapkan total/payment status; dua pemesan serentak tidak dapat membeli slot terakhir yang sama; harga dan snapshot konsisten; buyer hanya dapat membaca booking miliknya; expiry tidak meninggalkan kuota tertahan; tidak ada indikasi tiket sudah lunas.

**Gate:** jangan mulai QR GDC sampai tes negatif RLS/RPC dan tes kapasitas lulus di staging. Jika ada mismatch data legacy, hentikan backfill entri bermasalah dan selesaikan melalui laporan, bukan asumsi.

### Fase 2 — Integrasi GDC QRIS MPM di sandbox (pembayaran non-produksi; 2–3 sprint)

**Prioritas: P1. Dependensi: keputusan fase 0, fondasi booking fase 1, kontrak dan kredensial sandbox GDC.** Fase ini membuktikan alur teknis; bukan izin menerima pembayaran publik.

Pekerjaan backend dan keamanan:
1. Buat payment ledger wisata terpisah, mapping beneficiary yang diverifikasi, unique provider references, aturan satu attempt aktif, RLS deny-by-default, audit, dan feature flag default `false`.
2. Implementasikan `gdc-tourism-payment` untuk create/status. Edge Function memvalidasi JWT dan kepemilikan booking, membaca amount serta beneficiary dari database, menggunakan helper/signing bersama dan secrets server-side, dan tidak menerima amount/MID/status dari client.
3. Tambahkan RPC claim/create attempt idempotent sebelum panggilan provider; definisikan perilaku timeout/unknown agar retry tidak membuat QR ganda. Cocokkan semua identifier provider yang diperlukan sebelum status dianggap milik pembayaran tersebut.
4. Buat settlement tourism-only yang mengunci ledger/booking dan membandingkan amount, currency, reference, expiry, serta state. Settlement duplicate harus idempotent. Mismatch atau pembayaran terlambat masuk review; jangan otomatis menerbitkan tiket.
5. Simpan event outbox untuk notifikasi dan rekonsiliasi. Batasi status polling menggunakan kebijakan durable, bukan hanya cache memori instance function.

Pekerjaan web dan observability:
1. Tampilkan QR sandbox, nominal IDR, waktu kedaluwarsa, status pending/paid/expired/unknown, dan instruksi aman. QR dan status hanya berasal dari respons server.
2. Hindari polling agresif; sediakan refresh status yang aman dan pulihkan status dari database ketika halaman dimuat ulang. Tampilkan instruksi bantuan untuk pembayaran unknown tanpa menyuruh user membayar dua kali.
3. Catat correlation ID dan state transition yang aman. Buat dashboard/alert untuk payment unknown, amount/reference mismatch, keterlambatan settlement, hold expired, dan error provider tanpa mengekspos credential, QR payload penuh, MID lengkap, atau PII.

**Deliverable:** integrasi sandbox; skenario kontrak provider terdokumentasi; ledger dan settlement idempotent; UI buyer sandbox; runbook kasus pending/unknown/late-paid; laporan hasil tes.

**Selesai bila:** seluruh skenario sukses/gagal di bagian tes pada dokumen ini lulus; duplicate callback/query tidak menggandakan settlement/tiket; timeout tidak dianggap gagal final atau paid; payment marketplace tetap lulus regression; tidak ada credential/PII sensitif pada log.

**Gate:** sandbox lulus bukan berarti produksi siap. Mapping beneficiary, fee/payout, refund, support, monitor, dan persetujuan finance/ops tetap wajib sebelum fase pilot.

### Fase 3 — Tiket, check-in, dan pilot terkendali (P1; 1–2 sprint persiapan ditambah masa pilot)

**Prioritas: P1. Dependensi: fase 2 lulus sandbox dan persetujuan produksi terpisah.** Pilot dimulai pada satu atau sejumlah kecil desa yang siap, dengan offering dan batas transaksi yang disepakati.

Pekerjaan:
1. Terbitkan token tiket opaque hanya dari settlement valid. Terapkan unique constraint/event idempotency agar satu booking tidak menerbitkan tiket berulang. QR tiket tidak berisi kontak atau data pribadi.
2. Buat halaman “Tiket saya” dan tampilan petugas. Check-in harus berupa operasi atomik satu kali, terikat ke desa/role petugas, merekam waktu dan petugas; scan kedua menolak dengan alasan yang jelas.
3. Sediakan portal operasional minimal: kalender/kuota, daftar booking, status pembayaran read-only, lookup tiket, pembatalan melalui workflow sah, dan ekspor rekonsiliasi dengan total gross/fee/net sesuai definisi finance.
4. Kirim notifikasi booking dibuat, QR dibuat, paid/confirmed, tiket terbit, expired/cancelled. Notifikasi dikirim lewat outbox dan aman saat retry.
5. Siapkan prosedur gangguan internet/provider, pemindaian gagal, tiket ganda, pembayaran unknown/terlambat, refund, pembatalan oleh desa, serta eskalasi ke support. Rekonsiliasi settlement provider dengan ledger aplikasi sebelum menutup hari operasional.
6. Lakukan pilot bertahap dengan kill switch untuk booking/payment baru. Pantau funnel, sukses bayar, pending/unknown, mismatch, check-in, refund, kontak support, dan insiden; review rutin sebelum memperluas desa/limit.

**Deliverable:** tiket QR dan check-in; portal petugas; laporan/rekonsiliasi harian; runbook dan monitoring; UAT desa; laporan pilot dan keputusan go/no-go.

**Selesai bila:** setiap tiket yang dipindai memiliki booking paid yang valid; tiket tak dapat diredeem dua kali; petugas tidak dapat melihat desa lain; transaksi provider cocok dengan ledger; operasional mampu menangani pengecualian; tidak ada insiden keamanan kritis selama periode pilot yang ditetapkan pemilik produk.

**Gate:** perluasan hanya setelah product, finance, ops, engineering menyetujui hasil pilot dan kapasitas support. Jangan menghapus ledger atau mematikan status-query untuk pembayaran yang sudah dibuat saat rollback.

### Fase 4 — Paket, aktivitas, dan pemandu terjadwal (P2; 1–2 sprint per kelompok layanan)

**Prioritas: P2. Dependensi: fondasi kapasitas fase 1 dan pola settlement/tiket fase 3 stabil.** Prioritaskan penawaran yang paling sering diminta dan datanya siap; jangan mengaktifkan seluruh jenis layanan sekaligus.

Pekerjaan:
1. Migrasikan paket lama secara bertahap ke model offering dan verifikasi harga, minimum/maksimum peserta, itinerary, durasi, inclusions, dan status aktif dengan pengelola desa.
2. Tambahkan jadwal berkapasitas untuk tur/aktivitas dan availability pemandu; satu pemesanan mengunci seluruh resource terkait secara konsisten agar tidak terjadi double booking.
3. Jika layanan memerlukan persetujuan pengelola, buat state “permintaan booking” yang berbeda dari confirmed. Tetapkan tenggat respons, notifikasi pengingat, serta perilaku pembayaran sebelum/sesudah persetujuan.
4. Tangani pembatalan, reschedule, perubahan jumlah peserta, kelebihan kapasitas, ketidaktersediaan pemandu, dan aturan refund secara eksplisit. Perubahan sesudah bayar harus menghasilkan audit dan penyesuaian ledger, bukan edit langsung.
5. Uji konflik dua jadwal, perubahan kapasitas, pemulihan setelah timeout, dan skenario pengelola tidak merespons. Lakukan rollout per offering/desa menggunakan flag.

**Deliverable:** kalender paket/aktivitas/pemandu; workflow approval; aturan perubahan/cancel; laporan operasional per layanan; uji UAT pengelola.

**Selesai bila:** tidak ada overlap resource pada transaksi serentak; status permintaan dan confirmed dibedakan; user memperoleh instruksi yang benar; perubahan pembayaran dapat direkonsiliasi; pengelola mampu mengelola jadwal tanpa akses lintas desa.

### Fase 5 — Homestay dan layanan menginap (P2; beberapa sprint, setelah desain domain disetujui)

**Prioritas: P2. Dependensi: kesiapan operasional tiap properti, aturan inventori dan kebijakan pembayaran.** Homestay lebih kompleks daripada tiket karena memakai rentang tanggal, kamar/unit, durasi inap, dan kemungkinan approval. Jangan mengestimasi atau implementasi sebagai sekadar slot tiket.

Pekerjaan:
1. Validasi inventori per properti: unit/kamar, kapasitas tamu, fasilitas, kalender blocked dates, jam check-in/out, minimum stay, harga per malam/musim, pajak/biaya, deposit, dan kebijakan anak/extra bed.
2. Tetapkan pemilik kalender dan SLA respons. Pilih instant booking hanya bila inventori selalu mutakhir; jika perlu persetujuan, gunakan request-to-book dan jangan menyatakan kamar terjamin sebelum approval.
3. Rancang overlap protection database untuk interval check-in/check-out serta transaksi konkurensial. Pastikan hold expiry, approval expiry, pembatalan, reschedule, no-show, refund, dan perubahan tanggal tidak menjual kamar ganda.
4. Tentukan kapan charge dilakukan: seluruh nilai, deposit, atau setelah host konfirmasi. Ledger harus mempertahankan harga per malam dan snapshot kebijakan saat pemesanan.
5. Uji berbagai durasi, check-in/out boundary, perubahan zona waktu, dua permintaan bersamaan untuk unit terakhir, host menolak/tidak merespons, dan settlement terlambat.

**Deliverable:** kalender kamar; halaman detail akomodasi; request/confirmation; pembayaran sesuai kebijakan; notifikasi guest/host; laporan occupancy dan pembatalan.

**Selesai bila:** overlap tanggal yang dilarang tertolak di database; tidak ada double booking pada tes concurrency; guest tahu status konfirmasi dan kebijakan sebelum membayar; laporan dan rekonsiliasi sesuai unit serta periode inap.

### Fase 6 — Produk UMKM dan optimasi pertumbuhan (P3; setelah alur wisata stabil)

**Prioritas: P3. Dependensi: marketplace checkout produk yang ada tetap stabil; bukan prasyarat tiket.** Hindari menyatukan order produk fisik dengan booking wisata.

Pekerjaan:
1. Tampilkan produk kerajinan/UMKM pada halaman desa sebagai discovery/etalase yang mengarah ke katalog dan checkout marketplace existing. Pastikan penjual, stok, pengiriman, retur, dan pembayaran tetap mengikuti domain marketplace.
2. Ukur funnel destinasi → penawaran → booking → QR → paid → tiket → check-in; untuk homestay gunakan inquiry → request → confirmed → stay. Definisikan metrik, zona waktu, deduplikasi event dan akses laporan sebelum instrumentasi.
3. Tambahkan analitik agregat: konversi, kapasitas terjual, utilization/occupancy, pembatalan/no-show, pembayaran pending, nilai bruto/neto, dan waktu respons pengelola. Sembunyikan atau agregasikan PII.
4. Gunakan data pilot untuk memperbaiki pencarian, filter, kualitas foto/konten, rekomendasi, dan proses bantuan. Lakukan eksperimen terkontrol tanpa mengubah harga/kebijakan transaksi tanpa persetujuan.

**Deliverable:** etalase produk terhubung; dashboard funnel dan operasional; definisi metrik; backlog optimasi yang diprioritaskan dari data.

**Selesai bila:** order produk tetap di marketplace; metrik dapat direkonsiliasi dengan sumber data; dashboard tidak membuka PII; keputusan optimasi mempunyai baseline dan pemilik.

### Urutan rilis dan kontrol perubahan

1. Rilis fase 0 dan fase 1 terlebih dahulu; jika belum ada keputusan finance/GDC, tetap batasi produk ke katalog dan booking non-payment.
2. Rilis fase 2 hanya di staging/sandbox. Feature flag tetap `false` di production selama UAT.
3. Aktifkan fase 3 secara pilot setelah persetujuan tertulis, observability, runbook, dan rollback diverifikasi. Mulai dari satu desa/kelompok layanan dan limit yang disetujui.
4. Fase 4 dan 5 dikirim bertahap per tipe offering; jangan gabungkan rollout homestay dengan perubahan settlement tiket dalam satu rilis besar.
5. Fase 6 menyusul setelah stabilitas transaksi dan kualitas data cukup. Setiap fase memiliki changelog, owner, hasil tes, metrik go/no-go, serta keputusan rollback.

Perubahan schema/provider dengan dampak lintas fase harus ditinjau backend, security, product, dan finance. Jangan memulai fase berikutnya hanya karena kode selesai; kriteria acceptance, UAT, dan kesiapan support adalah syarat rilis.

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

Pada branch `desa-wisata`, form buyer memakai RPC `create_tourism_booking`, membaca availability tanggal yang dipilih, dan tidak lagi melakukan insert langsung. Migration 156 menghitung harga di database, memakai idempotency key, mencabut insert langsung, serta membatasi perubahan `payment_status` ke service role. Migration 157 menambahkan slot per paket/tanggal, kapasitas dan status tutup; pembelian mengunci slot, memeriksa sisa kapasitas, menautkan booking ke slot, serta menahan kuota pending selama 24 jam. Portal desa menampilkan dan mengubah kapasitas per tanggal melalui RPC, menolak penurunan kapasitas di bawah booking aktif, serta menggunakan RPC transisi status yang mengecek expiry. Tes kontrak booking/inventori dan validator (15 tes), ESLint file terkait, validasi manifest bootstrap, dan production build lulus pada branch.

Batasan dan urutan deploy: migration 156–157 **belum diterapkan ke database manapun** dan belum dieksekusi oleh PostgreSQL pada environment ini. Deploy UI sebelum migration/function diterapkan ke staging akan membuat buyer flow dan pengelolaan kuota gagal; terapkan dan verifikasi migration lebih dulu di staging, lalu deploy UI dan lakukan tes konkurensi serta UAT. Inventory awalnya kosong, sehingga admin desa harus membuka tanggal dan mengisi kapasitas untuk setiap paket sebelum tanggal dapat dibooking. Hold pending berlaku 24 jam dan booking terkonfirmasi terus memakai kapasitas sampai dibatalkan; pembayaran GDC belum diaktifkan. Booking wisata tetap berupa permintaan dan **tidak boleh dipakai menerima pembayaran wisata** sampai settlement GDC, UAT, dan approval produksi diselesaikan terpisah.

Implementasi fase P2 di branch menambahkan migration 158 untuk `gdc_tourism_payments`, mapping desa GDC sandbox yang belum di-seed, setting sandbox default `false`, RPC create-attempt idempotent dan settlement wisata service-role-only. Edge Function `gdc-tourism-payment` hanya menerima booking milik buyer, dipaksa ke sandbox endpoint, dan membaca amount serta beneficiary dari server; UI buyer tersedia melalui `/tourism/bookings` setelah admin mengonfirmasi booking. Pembayaran expired/late masuk `PAID_REVIEW` tanpa mengubah booking menjadi lunas, dan jalur ini tidak memakai tabel, RPC settlement, atau order marketplace. Environment flag `TOURISM_GDC_SANDBOX_ENABLED` juga harus eksplisit aktif sebelum request provider dapat dilakukan.

Migration 158 **belum diterapkan**, Edge Function belum dideploy, secrets/beneficiary belum disiapkan, sandbox provider belum dipanggil, dan belum ada UAT. Mapping MID/account per desa masih asumsi implementasi sandbox yang menunggu keputusan beneficiary; jangan memasukkan nilai atau mengaktifkan flag sebelum keputusan product/finance/ops serta verifikasi GDC. Penerbitan satu tiket grup per booking setelah settlement GDC `PAID`, QR buyer, dan check-in satu kali oleh admin desa/global admin kini ditambahkan pada migration 159 dan UI branch. Implementasi tersebut belum diterapkan ke database atau diuji runtime. Refund, rekonsiliasi latar belakang untuk buyer yang tidak kembali ke halaman, outbox/notifikasi, dan workflow review manual tetap pekerjaan wajib sebelum pilot/produksi.

Pada 24 November 2026, readiness UAT diperiksa kembali: sandbox ini tidak menyediakan Supabase staging URL/credentials, GDC sandbox credentials, `psql`, Supabase CLI, atau Deno. Tidak ada request provider, penerapan migration, perubahan secret/flag, atau deployment. Status UAT adalah **BLOCKED / NOT RUN**, bukan pass. Checklist, query read-only readiness, matriks bukti, dan kriteria go/no-go ada di [`docs/operations/gdc-tourism-sandbox-uat.md`](../operations/gdc-tourism-sandbox-uat.md). Selain akses environment, beneficiary belum diputuskan; create-timeout tanpa reference belum memiliki recovery otomatis; QR expiry 15 menit belum diselaraskan dengan hold booking 24 jam; reconciler dan refund/manual review belum tersedia. Migration 159 dan UI tiket/check-in telah ditambahkan di branch tetapi belum dijalankan atau diverifikasi di staging. Seluruh gap ini harus ditutup sebelum klaim siap produksi/pilot.
