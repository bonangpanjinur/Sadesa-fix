# Rancangan Implementasi P0: Beneficiary dan Kebijakan Pembayaran Wisata GDC

**Repository:** `bonangpanjinur/Sadesa-fix`  
**Branch baseline:** `main`  
**Baseline commit audit:** `d0bb1a1c`  
**Status:** rancangan implementasi; belum menerapkan migration, secret, deployment, atau mengaktifkan pembayaran.

## 1. Tujuan

Menetapkan keputusan operasional yang dibutuhkan sebelum staging UAT:

1. siapa beneficiary QRIS wisata;
2. bagaimana desa dan pembayaran dipetakan;
3. bagaimana umur booking hold dan QR payment window berinteraksi;
4. bagaimana menangani pembayaran terlambat, mismatch, timeout, refund, dan pembatalan;
5. guard apa yang harus ada sebelum `tourism_gdc_settings.enabled` dapat diaktifkan.

Rancangan ini hanya berlaku untuk domain wisata. Checkout Merchant, `orders`, `gdc_qris_mpm_payments`, settlement marketplace, dan stok marketplace tidak disentuh.

## 2. Keputusan yang direkomendasikan

### 2.1 Beneficiary: per desa

Untuk pilot, setiap desa wisata menggunakan satu pasangan:

- `gdc_merchant_id`;
- `gdc_account_number`;
- environment `SANDBOX` terlebih dahulu, kemudian `PRODUCTION` setelah approval;
- status mapping `PENDING_VERIFICATION → ACTIVE → INACTIVE`.

Mapping berada pada `tourism_gdc_village_accounts.village_id`. Payment selalu mengambil beneficiary berdasarkan `tourism_bookings.village_id` yang dikunci dari database. Browser tidak pernah mengirim atau memilih MID/account.

**Alasan memilih per desa:**

- pendapatan dapat direkonsiliasi langsung ke desa pemilik destinasi;
- tidak mencampur settlement wisata dengan Merchant marketplace;
- sesuai dengan struktur schema yang sudah tersedia;
- isolasi tenant lebih jelas untuk admin desa dan laporan;
- perubahan beneficiary dapat diaudit per desa.

**Tidak termasuk pilot:** merchant/operator induk sebagai beneficiary default, split payment otomatis, multi-beneficiary dalam satu booking, dan payout otomatis dari platform ke desa. Bila finance kemudian memilih operator induk, itu menjadi perubahan desain tersendiri: mapping harus dipindahkan ke tabel account scope/operator dan ditambah ledger payable per desa; jangan sekadar mengisi account operator ke semua baris desa tanpa keputusan settlement tertulis.

### 2.2 Verifikasi mapping

Satu row hanya boleh `ACTIVE` jika:

- desa ada dan aktif;
- MID/account sudah diverifikasi oleh Finance/Ops terhadap GDC sandbox;
- `verified_by` dan `verified_at` terisi;
- environment sesuai dengan endpoint function;
- tidak ada duplicate account aktif yang melanggar aturan provider;
- test QR create/query/paid sandbox berhasil untuk desa tersebut;
- owner operasional dan kontak eskalasi dicatat.

Migration hanya menyediakan constraint dasar. Aktivasi harus melalui runbook admin/service-role, bukan direct update dari browser.

### 2.3 Umur booking dan QR

- **Booking hold:** 24 jam sejak booking `PENDING`; hold menjaga kapasitas tanggal.
- **Booking yang sudah dikonfirmasi:** tetap dapat dibayar selama `payment_deadline_at` belum lewat. Untuk kompatibilitas baseline, gunakan `expires_at`/hold yang ada sampai kolom payment deadline dipisahkan pada migration additive.
- **QR attempt:** 15 menit sejak row payment dibuat.
- **Retry setelah QR expired:** boleh membuat attempt baru selama booking masih `CONFIRMED`, payment masih `UNPAID`, dan hold belum habis.
- **Batas attempt:** maksimal 5 attempt per booking per 1 jam, mengikuti guard existing.
- **Hold habis:** booking menjadi `EXPIRED`, kuota dilepas, dan attempt non-PAID menjadi `EXPIRED`/tidak dapat dipakai ulang.
- **Tidak ada auto-extension:** membuka checkout atau polling tidak memperpanjang hold maupun QR.

Aturan penting: expiry QR bukan expiry booking. Buyer boleh melihat status `QRIS kedaluwarsa` dan membuat QR baru tanpa membuat booking baru, selama booking hold masih valid.

### 2.4 Pembayaran terlambat

Pembayaran dianggap terlambat jika provider melaporkan transaksi sukses tetapi `paid_at > payment.expires_at`, booking sudah expired, atau booking/payment state sudah berubah. Sistem tidak boleh menerbitkan tiket otomatis.

Payment diubah ke `PAID_REVIEW` dengan:

- `paid_at` dari provider;
- reference dan external identity;
- error code `PAID_AFTER_EXPIRY_NEEDS_REVIEW` atau kode mismatch yang spesifik;
- audit event;
- case owner `Finance/Ops`.

Admin desa tidak boleh mengubah `PAID_REVIEW` menjadi `PAID` dari UI. Finance/Ops harus memutuskan salah satu:

- terima booking dan terbitkan tiket melalui prosedur aman;
- refund sesuai kemampuan/provider policy;
- tolak dan refund/manual return;
- minta buyer rebook bila dana sudah diselesaikan.

### 2.5 Mismatch amount/reference

Jika currency, amount, partner reference, external ID, service code, atau reference provider tidak cocok:

1. jangan set `PAID`;
2. jangan terbitkan tiket;
3. set `PAID_REVIEW` bila provider mengindikasikan sukses, atau `UNKNOWN` bila hasilnya tidak pasti;
4. simpan error code yang dapat dicari;
5. buat alert dan kasus manual.

`PAID_REVIEW` bersifat terminal untuk attempt tersebut sampai ada tindakan operasional eksplisit. Retry create tidak boleh menghasilkan attempt baru ketika payment sukses tetapi belum terselesaikan.

### 2.6 Timeout create dan status UNKNOWN

Jika request create timeout setelah dikirim ke GDC, row tetap `UNKNOWN`. UI menampilkan “hasil belum dapat dipastikan—jangan membayar ulang”.

Worker/status recovery harus:

- query berdasarkan semua identity yang tersedia;
- tidak membuat QR baru saat attempt `UNKNOWN` masih dalam window recovery;
- menandai `PENDING` jika provider mengembalikan QR yang valid;
- settle jika provider mengembalikan paid valid;
- menandai `EXPIRED` setelah window recovery lewat tanpa bukti provider;
- membuat alert jika lookup tidak didukung provider.

### 2.7 Pembatalan dan refund

**Sebelum paid:**

- buyer tidak dapat membatalkan booking confirmed dari checkout tanpa policy yang disetujui;
- admin desa dapat menolak booking pending;
- booking cancelled/expired melepaskan hold;
- payment pending/unknown ditutup sesuai status provider, tanpa refund karena belum ada settlement lokal.

**Sesudah paid:**

- pembatalan tidak boleh langsung menghapus booking atau payment;
- booking masuk `CANCELLATION_REVIEW` atau status equivalent additive;
- payment masuk `REFUND_PENDING` bila provider refund diperlukan;
- tiket di-void/blocked sebelum refund final;
- refund idempotent dan menyimpan provider refund reference;
- hanya Finance/Ops yang boleh menyetujui refund.

Jika kemampuan refund GDC belum tersedia, jangan menampilkan klaim “refund otomatis”. UI harus menyebut “pengembalian dana diproses melalui verifikasi admin”.

## 3. Perubahan data yang diperlukan

### 3.1 Pertahankan schema existing untuk tahap pertama

Gunakan tanpa perubahan destruktif:

- `tourism_gdc_settings` sebagai global sandbox kill switch;
- `tourism_gdc_village_accounts` untuk beneficiary per desa;
- `gdc_tourism_payments` untuk attempt/payment ledger;
- `tourism_bookings` dan `tourism_inventory_slots` untuk booking/hold.

### 3.2 Migration additive berikutnya

Tambahkan migration forward-only untuk:

1. `tourism_gdc_village_accounts.environment` yang mendukung `SANDBOX` dan `PRODUCTION` setelah endpoint/config mendukung keduanya;
2. `payment_deadline_at` pada booking atau field equivalent agar batas bayar tidak ambigu dengan hold expiry;
3. `review_reason`, `reviewed_by`, `reviewed_at`, `review_case_id` pada payment atau tabel case privat;
4. `refund_status`, `refund_reference_no`, `refund_requested_at`, `refunded_at`;
5. audit event untuk perubahan beneficiary, enable flag, settlement, manual review, refund, dan ticket void;
6. indeks antrean `UNKNOWN`, `PAID_REVIEW`, `REFUND_PENDING`;
7. RPC admin-only untuk approve/deactivate mapping, bukan direct client update.

Jangan mengubah arti `PAID` menjadi “provider sukses tetapi belum diverifikasi”. `PAID` tetap hanya untuk settlement wisata yang identity, amount, currency, booking state, dan timing-nya valid.

## 4. Konfigurasi function dan secrets

### Runtime wisata sandbox

- `TOURISM_GDC_SANDBOX_ENABLED=false` secara default;
- endpoint harus `neo-sandbox-api.gdc.co.id`;
- `verify_jwt=true`;
- service role hanya berada pada Edge Function/server environment;
- origin hanya domain aplikasi yang disetujui;
- GDC client tetap menggunakan `_shared/gdcSnap.ts`;
- credentials sandbox disimpan sebagai secret deployment, bukan di migration/frontend.

Aktivasi staging hanya setelah checklist verifikasi selesai. Production endpoint/credentials tidak boleh dicampur dengan flag sandbox.

### Aktivasi mapping desa

Urutan aman:

1. insert/update mapping via service-role runbook;
2. status `PENDING_VERIFICATION`;
3. jalankan create/query/paid test sandbox dengan amount uji;
4. cocokkan GDC reference dan account;
5. isi verifier/time;
6. ubah status `ACTIVE`;
7. lakukan smoke test function dengan flag global masih terbatas;
8. buka flag untuk desa/paket pilot yang disetujui.

## 5. Perubahan Edge Function

### Create

`gdc-tourism-payment` tetap menerima hanya `action` dan `booking_id` dari buyer. Function/RPC harus:

- validasi JWT dan ownership;
- membaca booking terkunci;
- memastikan booking `CONFIRMED`, `UNPAID`, dan deadline belum lewat;
- membaca mapping active berdasarkan `booking.village_id`;
- mengunci/reuse open attempt;
- memakai 15 menit untuk payment window;
- mengirim amount server-side ke GDC;
- menyimpan response melalui RPC;
- mengembalikan safe response tanpa MID/account.

Catatan implementasi penting: response internal RPC boleh membawa beneficiary ke function service-role, tetapi `safePayment` tidak boleh mengembalikan `gdc_merchant_id` atau `gdc_account_number` ke browser.

### Status/reconcile

Status query harus idempotent dan memvalidasi seluruh identity provider. Setelah success, settlement harus memeriksa kembali:

- payment row dan booking row yang dikunci;
- beneficiary/village yang sama;
- nominal whole-IDR;
- currency IDR;
- timing expiry;
- booking belum paid/cancelled;
- tiket belum diterbitkan.

Worker wisata menggunakan fungsi settlement yang sama; jangan menyalin settlement marketplace.

## 6. UI/UX yang mengikuti policy

Pada daftar booking:

- `PENDING` → “Menunggu konfirmasi desa”;
- `CONFIRMED + UNPAID` → “Siap dibayar” dengan deadline booking;
- `PENDING payment` → “QRIS aktif sampai [jam]”;
- `EXPIRED payment` → “QRIS kedaluwarsa — Buat QR baru”;
- `UNKNOWN` → “Pembayaran sedang diverifikasi — jangan membayar ulang”;
- `PAID_REVIEW` → “Perlu verifikasi admin — jangan melakukan pembayaran ulang”;
- `PAID` → “Lunas — Lihat tiket”.

Checkout harus menjelaskan dua waktu secara terpisah:

- “Booking/kuota ditahan sampai …”;
- “QRIS ini berlaku sampai …”.

Jangan menampilkan countdown QR sebagai countdown booking. CTA membuat QR baru hanya aktif untuk booking confirmed yang masih dalam deadline.

## 7. Acceptance criteria prioritas pertama

### Beneficiary

- Buyer tidak dapat mengirim atau mengubah MID/account/village beneficiary dari browser.
- Booking desa A hanya memakai mapping desa A.
- Mapping `PENDING_VERIFICATION`/`INACTIVE` tidak dapat membuat QR.
- Mapping `ACTIVE` wajib memiliki verifier dan timestamp.
- Payment ledger menyimpan `village_id` immutable yang konsisten dengan booking.
- Perubahan mapping tercatat pada audit trail.

### Policy expiry

- QR attempt expiry default 15 menit.
- Booking hold default 24 jam.
- QR expired tidak otomatis meng-expire booking yang masih valid.
- Attempt baru dapat dibuat setelah QR expired, tetapi tidak melewati booking deadline.
- Booking expired melepaskan kapasitas dan menutup attempt non-paid.
- Pembayaran setelah expiry masuk `PAID_REVIEW`, tidak menerbitkan tiket otomatis.

### Safety

- Amount/reference/currency mismatch tidak pernah menjadi `PAID`.
- `UNKNOWN` tidak membuat duplicate attempt otomatis.
- Duplicate settlement tidak menggandakan tiket.
- Admin desa tidak dapat melakukan manual mark-paid/refund.
- Global sandbox flag tetap off sampai staging UAT disetujui.
- Checkout Merchant dan seluruh tabel/order marketplace tidak berubah.

## 8. Urutan pengerjaan

1. Product/Finance/Ops menyetujui beneficiary per desa dan policy di dokumen ini.
2. Tambahkan migration additive untuk deadline/review/refund/audit, bila field existing belum mencukupi.
3. Tambahkan RPC admin-only untuk mapping dan audit event.
4. Perkuat function create/status/recovery mengikuti policy.
5. Buat runbook konfigurasi sandbox dan isi mapping satu desa uji.
6. Jalankan UAT provider dan database di staging.
7. Setelah lulus, baru implementasikan checkout wisata terpisah di `/tourism/checkout/:bookingId`.
8. Enable pilot terbatas dengan kill switch dan monitoring.

## 9. Hal yang membutuhkan persetujuan sebelum coding/payment setup

- Finance/Ops menyetujui beneficiary per desa.
- GDC mengonfirmasi satu account/MID per desa dan kemampuan query/refund.
- Pemilik produk menyetujui 24 jam hold dan 15 menit QR.
- Finance menyetujui perlakuan paid-late, mismatch, cancellation, dan refund.
- Engineering menyetujui schema additive dan worker reconciliation.
- Staging owner menyediakan sandbox credential, test amount, dan kontak escalation.

Tanpa lima persetujuan operasional tersebut, kode boleh disiapkan tetapi flag pembayaran harus tetap disabled.
