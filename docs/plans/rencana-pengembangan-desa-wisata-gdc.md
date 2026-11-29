# Rencana Pengembangan Desa Wisata — Tiket, Booking, dan GDC

> **Status dokumen:** draft lama; seluruh rencana produk dan tahapannya telah digabung ke [Rencana Final Pengembangan Desa Wisata — Tiket, Booking, dan GDC](./rencana-final-desa-wisata-gdc.md). Gunakan dokumen final sebagai acuan.

**Status:** rencana bertahap; fase UI booking awal mulai di branch `desa-wisata`  
**Fokus produk:** transaksi destinasi wisata dan layanan lokal terkait (tiket masuk, tur/paket, homestay, pemandu, aktivitas). Penjualan kerajinan/produk desa menjadi jalur lanjutan, bukan fokus fase pertama.  
**Payment rail:** GDC QRIS MPM yang sudah digunakan marketplace SaDesa. Tidak menambahkan Xendit atau provider pembayaran paralel.

## 1. Tujuan dan prinsip produk

1. Pengunjung menemukan destinasi, melihat informasi yang dapat dipercaya, memilih layanan/tanggal/jumlah orang, membayar dengan QRIS GDC, lalu menerima bukti/status booking.
2. Pengelola desa dapat mengatur katalog, jadwal/kapasitas, harga, menerima booking, memeriksa pembayaran, dan mengelola kedatangan tanpa mengubah data uang secara manual.
3. Admin dapat memverifikasi identitas dan mapping penerima pembayaran GDC untuk setiap desa/penyedia sebelum QRIS dinamis diaktifkan.
4. Keberhasilan tidak diukur hanya dari “booking dibuat”: harus dibedakan antara permintaan booking, slot yang ditahan, pembayaran terverifikasi, pembatalan, refund, dan kunjungan selesai.

**Prinsip uang dan akses:** harga, total, status pembayaran, kapasitas, dan penerima settlement selalu server-authoritative. QR dari browser bukan bukti lunas. Redirect/ucapan sukses bukan bukti pembayaran. Webhook legacy GDC yang saat ini disabled tidak boleh diaktifkan/digunakan tanpa kontrak tanda tangan provider yang sah; jalur marketplace menggunakan QRIS MPM dengan pemeriksaan status dan RPC settlement.

## 2. Kondisi awal yang ditemukan

- Publik: `/tourism`, `/tourism/:id`, halaman desa, pencarian, filter fasilitas/desa dan lokasi terdekat.
- Pengelola desa: destinasi, paket wisata, pemandu, laporan dan booking masuk.
- Tabel `tourism_packages` sudah menyimpan harga, durasi, rentang peserta, itinerary/includes, status aktif. `tourism_bookings` menyimpan paket, tanggal, jumlah orang, total, status, payment_status, pembeli dan kontak.
- Buyer saat ini mengirim booking langsung dari browser ke `tourism_bookings`, beserta `total_price`; UI juga menghitung total di browser. Ini cukup untuk pratinjau, tetapi **tidak boleh dianggap aman untuk transaksi**.
- Checkout marketplace memakai QRIS Dinamis GDC melalui RPC checkout, lalu `supabase/functions/gdc-qris-mpm`. Edge Function membaca order dengan `buyer_id`, `merchant_id`, `total`, `payment_channel/payment_intent`; memilih `qris_applications` ACTIVE yang terikat ke `merchant_id`, membuat/men-query QR melalui GDC, lalu settlement melalui `settle_gdc_qris_mpm_payment` dengan validasi referensi, nominal, deadline, status/idempotency. Tabel pembayaran terkait memiliki FK ke order.
- Aplikasi QRIS dan aktivasi MPM yang ada merupakan onboarding **merchant**, bukan onboarding desa. Karena itu, merchant MID/account mapping desa belum dapat diasumsikan tersedia.
- Ada audit historis kesiapan Xendit; tidak relevan sebagai gateway alternatif untuk inisiatif ini. Rencana wisata ini khusus GDC.

## 3. Cakupan produk yang diprioritaskan

### P0 — Katalog destinasi yang siap dikonversi

Setiap destinasi perlu memiliki deskripsi, galeri foto, lokasi/peta, cara akses, jam buka, hari tutup, aturan kunjungan, harga tiket, kontak bantuan, fasilitas, aksesibilitas, dan kebijakan perubahan/pembatalan. Halaman detail tidak boleh meng-hardcode “setiap hari” atau “gratis”; tampilkan nilai dari data pengelola atau jelas menandai belum tersedia.

Di detail destinasi, tampilkan penawaran aktif dengan harga yang jelas, unit harga (per orang/per kamar/per grup), tanggal/slot, durasi, dan tombol aksi. CTA dibedakan: **Beli tiket**, **Booking paket**, **Booking homestay**, **Pesan pemandu/aktivitas**. Jangan menyajikan layanan sebagai produk biasa jika perlu kapasitas/tanggal.

### P0 — Tiket masuk

- Tipe: tiket umum/dewasa/anak/lokal/rombongan bila dibutuhkan, aturan usia dan harga per kategori.
- Pilih tanggal kunjungan dan slot sesi bila kapasitas dibatasi; input kuantitas per kategori.
- Hitung total server-side dari harga yang berlaku untuk tanggal itu.
- Hold kuota sementara selama pembayaran (TTL ditetapkan setelah kebutuhan operasi dikonfirmasi); kedaluwarsa pembayaran otomatis melepaskan kuota.
- Setelah paid: buat QR/nomor booking yang sulit ditebak; petugas desa melakukan scan/validasi satu kali, dengan log waktu/aktor untuk mencegah tiket dipakai ulang.

### P0 — Booking pengalaman/paket dan pemandu

Pertahankan konsep paket yang ada, tetapi tambah jadwal/availability, batas kapasitas per tanggal, harga snapshot, pemilihan layanan opsional (pemandu), dan daftar “termasuk/tidak termasuk”. Hindari membuat salinan booking untuk tiap tabel layanan. Kapasitas pemandu dan paket harus diperiksa atomik.

### P1 — Homestay dan akomodasi

Homestay membutuhkan tanggal check-in/check-out, jumlah kamar/unit, tamu, kebijakan deposit/pembatalan, waktu konfirmasi, dan kalender ketersediaan. Harga harus dapat berubah menurut tanggal/musim. Jangan mengimplementasikan ketersediaan hanya sebagai toggle aktif/nonaktif; konflik tanggal harus dicegah database dengan lock/constraint/transactional reservation. Fase pertama dapat berupa “permintaan booking + bayar setelah konfirmasi” hanya jika kebijakan itu eksplisit dan UI tidak mengklaim kamar telah terpesan.

### P2 — Produk desa

Kerajinan dan produk UMKM dapat dijual melalui marketplace/checkout produk yang sudah ada. Namun ticketing, homestay, dan aktivitas memakai state lifecycle, kalender, kuota dan QR masuk tersendiri; jangan memaksa semuanya menjadi `orders` produk hanya demi reuse payment.

## 4. Arsitektur pembayaran GDC yang disarankan

### Gunakan rail GDC yang sama, dengan domain wisata terpisah

Gunakan komponen transport/kredensial GDC bersama (`supabase/functions/_shared/gdcSnap.ts`) dan konvensi GDC QRIS MPM yang dipakai checkout. Jangan menghubungkan `tourism_bookings` secara langsung ke `gdc_qris_mpm_payments` atau memanggil `gdc-qris-mpm` dengan `order_id` palsu: implementasi sekarang mensyaratkan order marketplace, merchant pemilik, mapping `qris_applications`, dan settlement `orders`/reservasi stok.

Untuk wisata, buat domain transaksi yang eksplisit (nama tabel final diputuskan saat desain migrasi):

- reservation/booking menyimpan pembeli, desa/penyedia, penawaran, tanggal/slot, kuantitas, harga snapshot, biaya, status booking dan expiry hold.
- payment attempt GDC menyimpan ID booking, amount IDR, partner reference/external ID, reference GDC, QR content, status provider, expiry, paid_at dan unique/idempotency key. Secret GDC tetap hanya di Edge Function secrets.
- settlement RPC khusus wisata mengunci payment dan booking, memeriksa GDC identity/reference, kecocokan currency/amount, eligibility/deadline, lalu mengubah payment dan booking secara atomik dan idempotent.
- `gdc-qris-mpm` dapat diperluas dengan `resource_type` yang tervalidasi (order vs tourism booking), atau dibuat Edge Function `gdc-tourism-payment` yang memakai `_shared/gdcSnap.ts`. Pilih satu setelah review blast radius; jangan menambahkan endpoint duplikat tanpa alasan. Untuk fase pertama, fungsi terpisah lebih mudah diuji dan tidak mengganggu checkout marketplace.
- Status QRIS wisata direkonsiliasi dengan pola status-query GDC yang telah ada, lalu settle memakai RPC yang berbeda. Jangan mengandalkan `gdc-webhook` legacy; source saat ini secara eksplisit menonaktifkan jalur tersebut sampai signature provider terkonfirmasi.

### Penerima dana / mapping GDC adalah keputusan penghalang sebelum QR nyata

Saat ini `qris_applications.merchant_id` mewajibkan merchant, dan `gdc-qris-mpm` memilih mapping ACTIVE berdasarkan `order.merchant_id`. Sebelum pembayaran destinasi, harus diputuskan apakah:

1. setiap desa beroperasi sebagai merchant/penyedia yang memiliki MID/account GDC sendiri; atau
2. settlement masuk ke merchant/operator induk/platform, lalu pendapatan desa dicatat sebagai payable dan dibayarkan melalui prosedur payout yang diaudit.

Keputusan mencakup pemilik dana, nama merchant yang terlihat di QR, pencairan dan waktu settlement, fee/komisi, bukti persetujuan desa, pembatalan/refund, dukungan pelanggan, pajak, dan rekonsiliasi. Jangan menerima MID/account number dari klien atau membuat mapping otomatis dari nama desa. Admin hanya mengaktifkan mapping yang sudah disetujui GDC dan diverifikasi lewat proses internal aman.

## 5. State machine yang harus disepakati

| Domain | Status minimum yang disarankan | Aturan |
|---|---|---|
| Booking | `PENDING_PAYMENT`, `CONFIRMED`, `CANCELLED`, `EXPIRED`, `COMPLETED`, `REFUND_PENDING`, `REFUNDED` | `CONFIRMED` baru setelah pembayaran sah atau mekanisme konfirmasi manual eksplisit. Kuota dilepas saat expiry/cancel sesuai policy. |
| Payment attempt | `CREATING`, `PENDING`, `PAID`, `FAILED`, `EXPIRED`, `UNKNOWN`, `REFUND_PENDING`, `REFUNDED` | Attempt idempotent; `PAID` tidak boleh diturunkan oleh callback/query yang terlambat. Payment beda nominal masuk antrian pemeriksaan, bukan lunas. |
| Ticket admission | `VALID`, `REDEEMED`, `VOID`, `REFUNDED` | Satu kode tiket hanya dapat diredeem sekali; scan offline perlu strategi sinkronisasi anti-duplikasi yang ditetapkan. |

Payment status tidak boleh disamakan dengan status operasional kunjungan. Riwayat perubahan mencatat aktor, waktu, status sebelumnya/baru, sumber (GDC/admin/sistem), dan alasan.

## 6. Tahapan implementasi dan deliverable

### Fase 0 — Product/finance gate (sebelum transaksi live)

- Tetapkan GDC settlement entity: MID per desa atau merchant induk dengan payout ke desa.
- Konfirmasi dukungan GDC untuk QRIS MPM/merchant sub-account yang dituju, callback/query, expiry dan refund; tanpa klaim fitur refund otomatis sebelum API dikonfirmasi.
- Sepakati fee, net settlement, pajak, minimum transaksi, pembatalan, no-show, refund, waktu konfirmasi, dan settlement reconciliation.
- Tetapkan apakah tiket langsung confirm saat paid; untuk paket/homestay, bedakan instant booking dari request-confirmation.
- Kunci kebijakan kapasitas/hold, zona waktu, jam cutoff, reschedule, aksesibilitas dan kebutuhan petugas scan.

### Fase 1 — Fondasi booking aman + tiket (implementasi pertama)

1. Tambahkan model penawaran wisata yang membedakan tiket masuk, paket/aktivitas, dan homestay; pertahankan kompatibilitas data paket lama dengan migrasi backfill yang bisa diulang.
2. Tambahkan slot/tanggal, kapasitas, harga per unit/kategori dan aturan aktif; siapkan snapshot harga di setiap booking.
3. Buat RPC booking `SECURITY DEFINER` berizin terbatas: autentikasi, validasi ownership/status/price/limits, lock/hold kapasitas atomik, menghitung total sendiri, idempotency, sanitasi kontak, dan mengembalikan ID booking/total resmi.
4. Ganti insert langsung dari `TourismBookingPage` ke RPC tersebut; tampilkan quote server dan breakdown tiket/paket/guide.
5. Tambahkan tes RLS/RPC untuk anon, pembeli pemilik/bukan pemilik, admin desa A/B/admin global; kasus kapasitas bersamaan, retry, dan paket nonaktif.
6. Tetap gunakan status unpaid di tahap ini. Perjelas UI bahwa pesanan belum dibayar dan belum menjadi tiket masuk.

### Fase 2 — GDC sandbox QRIS MPM

1. Buat tabel payment wisata dengan foreign key, unique provider IDs/attempt idempotency dan RLS deny-by-default; akses provider hanya melalui Edge Function/service role.
2. Edge Function menerima hanya ID booking dan action yang diperbolehkan; memverifikasi JWT/pemilik booking, status, jumlah server, mapping GDC aktif, hold yang masih berlaku, dan tidak ada attempt aktif. Jangan terima amount dari browser.
3. Buat QR GDC via helper bersama; bind partner/external/reference IDs ke satu booking dan satu amount IDR; respons hanya data QR/status yang dibutuhkan.
4. Status query diverifikasi terhadap semua reference dan amount; settlement RPC khusus booking wisata memakai lock, expiry check, idempotency, status terminal dan update booking/payment atomik.
5. Tambah layar bayar QR, timer, cek status dengan interval/limit yang aman, retry yang terkontrol, hasil expired/fail, dan status dibaca dari database. Redirect/refresh tidak dapat mengubah pembayaran.
6. Jalankan tes handler mock/provider contract dan staging transaction; bukti pembayaran success, duplicate, out-of-order, timeout, nominal mismatch, late payment, expiry, concurrency dan retry.

### Fase 3 — Ticket issuance, check-in, pengelola desa

- Setelah settlement terkonfirmasi, issue satu entri/tiket per unit (atau tiket kelompok dengan kuantitas tersimpan) berisi identifier acak dan detail minimal.
- QR tiket berisi token opaque/short-lived atau signed payload berisi reference non-sensitif; hindari nama/telepon dalam QR.
- Aplikasi petugas memvalidasi online terhadap endpoint/RPC dan secara atomik menandai redeemed; tampilkan tanggal/slot, jumlah, status dan hasil scan. Batasi petugas per desa dan log audit.
- Notifikasi pembeli/pengelola untuk booking, pembayaran sah, expiry/cancel/refund dan tiket terbit.
- Portal desa: kalender, kapasitas tersisa, booking masuk, status pembayaran read-only dari gateway, check-in, ekspor laporan dan rekonsiliasi.

### Fase 4 — Homestay dan layanan dengan konfirmasi

- Tambah inventori unit/kamar, rentang tanggal, harga per malam, blocked dates, minimum stay dan hold atomik.
- Booking bisa memerlukan persetujuan pengelola; tentukan kapan QR dibuat dan berapa lama pembeli boleh membayar setelah persetujuan.
- Jika merchant menolak setelah bayar, buat proses refund yang dikelola finance dengan status dan bukti; jangan mengklaim refund instan tanpa API/proses yang tersedia.
- Terapkan fitur aktivitas/pemandu dengan kalender/ketersediaan personel dan kombinasi harga yang dihitung server.

### Fase 5 — Operasional dan perluasan marketplace produk

- Rekonsiliasi: booking ID, payment attempt, ref GDC, nominal, tanggal paid, desa/merchant MID, gross/net/fee, refund, dan payout.
- Dasbor funnel: view destinasi → lihat penawaran → mulai booking → QR dibuat → paid → check-in; conversion, occupancy, cancellation, no-show dan net settlement.
- Penjualan kerajinan masuk melalui order produk marketplace agar stok/pengiriman/fitur merchant yang ada tetap dipakai. Hubungkan ke halaman desa sebagai etalase, tetapi pisahkan order produk dengan booking layanan wisata.

## 7. Prioritas backlog

| Prioritas | Item | Kriteria selesai |
|---|---|---|
| P0 | Mapping GDC untuk penyedia desa dan aliran dana | Pemilik settlement, MID/account, approval, fee, payout dan refund disepakati dan didokumentasikan; secret tidak pernah masuk UI/Git. |
| P0 | Server-side booking quote/reservation | Total dihitung ulang di database; batas peserta, tanggal, paket aktif, kapasitas dan ownership diperiksa atomik; request duplikat aman. |
| P0 | Tiket masuk per tanggal/slot | Tarif/kuota tersimpan; slot hold/expiry; paid issue tiket; tidak ada oversell saat booking bersamaan. |
| P0 | Payment GDC wisata | Amount/reference terkunci ke booking; amount mismatch ditolak; duplicate/out-of-order/retry aman; payment tidak berubah oleh browser. |
| P1 | QR check-in | Tiket valid sekali, audit petugas, status redeem real-time dan perlindungan data. |
| P1 | Detail destinasi akurat | Harga, jam, aturan dan CTA berasal dari data operasional; semua penawaran tampil jelas. |
| P1 | Homestay/availability | Kalender kamar, konflik tanggal atomik, konfirmasi/expiry/reschedule/cancel. |
| P1 | Notifikasi/rekonsiliasi | Pembeli/pengelola tahu status; transaksi cocok antara ledger GDC, booking dan settlement. |
| P2 | Produk UMKM desa | Katalog/kerajinan memakai marketplace order/stock existing dan tampak di halaman desa. |

## 8. Go-live checklist (wajib sebelum mengaktifkan GDC wisata)

- [ ] Settlement entity/MID dan pemilik penerimaan dana telah diverifikasi dan disetujui.
- [ ] GDC sandbox dan staging DB terpisah dari produksi; secret hanya pada Supabase Function Secrets.
- [ ] Mapping MID/account disimpan melalui kontrol admin/secret-safe, bukan field klien.
- [ ] Booking/hold/quote authoritative RPC dan RLS sudah diterapkan serta diuji lintas desa.
- [ ] QR create/query dan settlement menggunakan ID/reference/amount yang cocok serta idempotent.
- [ ] Bukti paid hanya berasal dari status GDC terverifikasi; webhook legacy tidak dipakai.
- [ ] Duplicate checkout, retry, amount mismatch, timeout provider, expiry, late payment dan concurrent capacity dites di staging.
- [ ] Cancellation/refund/manual support dan rekonsiliasi memiliki pemilik operasional yang jelas.
- [ ] Tiket QR/check-in menghalangi pemakaian ulang; data kontak diminimalkan.
- [ ] Feature flag/mode off tersedia untuk menghentikan QR baru tanpa menghilangkan kemampuan merekonsiliasi transaksi yang sudah dibuat.
- [ ] Monitoring dan runbook untuk mismatch, payment unknown, kapasitas hold dan settlement delay tersedia.

## 9. Implementasi yang dilakukan pada branch ini

Perubahan awal yang sesuai ruang aman tanpa perubahan database/provider: validasi form di sisi klien terhadap paket nonaktif, tanggal kunjungan, batas maksimum/minimum peserta dan format kontak; pesan submit lebih jelas; tes unit validator ditambahkan.

**Batasan eksplisit:** validasi browser hanya UX, bukan kontrol uang atau kapasitas. Booking saat ini masih dikirim langsung ke tabel dan total browser masih ditulis ke data booking. Sebelum transaksi wisata berbayar, fase 1 RPC/server-side wajib diselesaikan. Belum ada GDC QR wisata atau perubahan database yang diterapkan pada branch ini; belum ada transaksi GDC nyata yang dicoba.
