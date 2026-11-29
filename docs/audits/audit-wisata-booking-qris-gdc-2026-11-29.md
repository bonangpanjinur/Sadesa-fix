# Audit Wisata, Booking, Paket, dan QRIS Dinamis GDC

**Repository:** `bonangpanjinur/Sadesa-fix`  
**Branch/commit:** `main` / `d0bb1a1c`  
**Tanggal audit:** 29 November 2026  
**Mode:** audit read-only; tidak ada perubahan aplikasi, migration, secret, flag, atau deployment.

## 1. Kesimpulan eksekutif

SaDesa sudah memiliki fondasi wisata yang cukup lengkap untuk dilanjutkan ke staging:

- katalog destinasi dan detail wisata;
- paket wisata dengan harga per orang, durasi, batas peserta, inclusions, itinerary, dan pemandu;
- booking buyer melalui RPC server-side dengan idempotency key;
- kuota per paket dan tanggal dengan hold kapasitas;
- portal desa untuk mengelola paket, kuota, booking masuk, dan check-in;
- payment ledger wisata terpisah `gdc_tourism_payments`;
- Edge Function wisata `gdc-tourism-payment` untuk create/status QRIS;
- tiket grup yang diterbitkan setelah settlement valid dan check-in satu kali.

Namun sistem **belum layak dinyatakan siap pilot produksi**. Status yang tepat saat audit adalah **engineering/source-ready, runtime UAT blocked**. Migration wisata terbaru, Edge Function, mapping beneficiary GDC, secrets, scheduler/reconciler, refund/manual review, dan flow timeout provider belum diverifikasi di Supabase staging/GDC sandbox.

Keputusan arsitektur yang direkomendasikan: **buat halaman checkout/pembayaran wisata yang terpisah dari checkout Merchant, tetapi gunakan helper protokol GDC yang sama.** Jangan mengubah booking wisata menjadi `orders`, jangan memakai settlement marketplace, dan jangan membuat QR generator kedua untuk Merchant.

## 2. Alur yang tersedia saat ini

### Alur buyer

1. Buyer membuka `/tourism` dan memilih destinasi.
2. Buyer masuk ke detail destinasi dan memilih paket.
3. Buyer membuka `/tourism/booking/:packageId`.
4. Buyer memilih tanggal kunjungan, jumlah peserta, pemandu opsional, nama, telepon, dan catatan.
5. UI membaca availability melalui `get_tourism_package_availability`.
6. Submit booking memakai `create_tourism_booking(...)`; harga dihitung database, bukan dipercaya dari browser.
7. Booking awal berstatus `PENDING` dan `UNPAID`; kuota ditahan selama 24 jam.
8. Admin desa mengonfirmasi atau menolak booking melalui `transition_tourism_booking(...)`.
9. Setelah `CONFIRMED`, buyer membuka `/tourism/bookings` dan menekan pembayaran QRIS.
10. `gdc-tourism-payment` membuat atau memulihkan attempt QRIS wisata.
11. Buyer melihat QR, nominal, reference, status pending/paid/unknown/expired, dan dapat meminta status ulang.
12. Settlement valid mengubah payment menjadi `PAID`, booking menjadi eligible, lalu menerbitkan satu tiket grup.
13. Buyer menampilkan QR tiket saat kunjungan; petugas desa melakukan check-in satu kali melalui RPC.

### Alur pengelola desa

1. Admin desa membuka `/desa/paket-wisata`.
2. Admin membuat atau mengubah paket.
3. Admin mengatur kapasitas per paket/tanggal melalui `set_tourism_package_inventory`.
4. Admin melihat tab `Booking Masuk`.
5. Admin mengonfirmasi atau menolak booking.
6. Admin membuka tab check-in dan memvalidasi QR tiket.

### Alur Merchant yang sudah canonical

1. Buyer produk memakai `/checkout`.
2. Checkout membuat `orders` melalui `create_marketplace_checkout`.
3. Pembayaran dibuka di `/payment/:orderId`.
4. `gdc-qris-mpm` mengurus QRIS MPM Merchant.
5. `gdc-qris-reconcile` dan settlement marketplace memperbarui order, stok, dan ledger Merchant.

## 3. Temuan audit prioritas

| ID | Prioritas | Temuan | Dampak | Keputusan |
|---|---|---|---|---|
| W-01 | P0 | Runtime wisata belum diverifikasi di staging/GDC sandbox. | Kode kontrak belum membuktikan function, RLS, provider response, settlement, dan ticket berjalan nyata. | Terapkan migration dan function di staging, lalu jalankan UAT; jangan membuka production flag. |
| W-02 | P0 | Beneficiary GDC wisata per desa atau merchant/operator induk belum diputuskan. | Dana dapat salah diarahkan atau payout desa tidak dapat direkonsiliasi. | Product/Finance/Ops wajib memilih model penerima dana sebelum mapping MID/account diisi. |
| W-03 | P0 | Checkout wisata belum menjadi halaman checkout khusus; pembayaran saat ini tertanam di daftar `/tourism/bookings`. | Alur booking, persetujuan, pembayaran, tiket, dan bantuan tidak cukup terpisah bagi buyer. | Tambahkan route checkout wisata khusus, misalnya `/tourism/checkout/:bookingId`, tanpa membuat domain order baru. |
| W-04 | P0 | Hold booking 24 jam belum diselaraskan dengan QR payment window sekitar 15 menit. | Kuota dapat tertahan terlalu lama atau pembayaran terlambat tidak memiliki keputusan operasional yang konsisten. | Tetapkan policy: expiry QR, release hold, rebook, refund, dan `PAID_REVIEW`. |
| W-05 | P0 | Rekonsiliasi wisata masih bergantung pada buyer meminta status; belum ada worker wisata yang menangani buyer menutup halaman. | QR dapat sudah dibayar tetapi booking/tiket tidak segera diperbarui. | Tambahkan worker/reconciliation wisata yang idempotent dan alert untuk payment `UNKNOWN`. |
| W-06 | P0 | Timeout create tanpa `reference_no` belum memiliki recovery otomatis yang terbukti. | Retry dapat buntu atau berisiko membuat attempt provider baru. | Verifikasi kemampuan lookup GDC berdasarkan external/partner reference; jika tidak tersedia, siapkan manual review/runbook. |
| W-07 | P1 | Refund dan manual review pasca-bayar belum memiliki workflow operasional lengkap. | Pembatalan, paid-late, amount mismatch, dan `PAID_REVIEW` tidak dapat diselesaikan secara end-to-end. | Tambahkan state/workflow refund/review sebelum pilot berbayar. |
| W-08 | P1 | Daftar booking buyer sudah ada, tetapi belum menjadi halaman checkout terpisah dengan breakdown dan ringkasan policy yang kuat. | Buyer dapat bingung membedakan booking pending, booking confirmed, payment pending, paid, dan tiket. | Pisahkan tiga surface: detail booking, checkout/pembayaran, dan tiket/check-in. |
| W-09 | P1 | Paket lama masih memakai model langsung `tourism_packages`; belum ada model offering/item/snapshot umum untuk ekspansi tiket, aktivitas, dan homestay. | Penambahan tipe produk wisata berisiko memperbesar kompleksitas dan mengubah histori harga. | Untuk pilot paket, pertahankan model sekarang; sebelum ekspansi, tambah snapshot harga dan model offering secara additive. |
| W-10 | P1 | Tes kontrak tidak dapat dijalankan pada sandbox audit karena `vitest` tidak tersedia di dependency environment. | Audit source tidak dapat dikonfirmasi ulang melalui test runner lokal pada sesi ini. | Jalankan `pnpm install --frozen-lockfile` di environment CI/staging yang sesuai, lalu jalankan test wisata dan build. |

## 4. Temuan yang sudah baik

### Booking dan kapasitas

- `create_tourism_booking` menggunakan `SECURITY DEFINER`, validasi user, validasi paket/pemandu, validasi tanggal, batas peserta, idempotency key, dan perhitungan total dari database.
- Insert langsung buyer ke `tourism_bookings` sudah dicabut untuk role `anon`/`authenticated`.
- Slot memakai unique `(package_id, service_date)` dan row lock saat booking.
- Booking pending yang kedaluwarsa diubah menjadi `EXPIRED` pada jalur booking berikutnya dan kapasitas tidak dihitung sebagai hold aktif.
- Admin tidak mengubah status melalui direct update dari halaman; transisi memakai RPC terkontrol.
- `payment_status` dijaga server-side sehingga browser tidak dapat mengubah booking menjadi `PAID`.

### Pembayaran wisata

- `gdc_tourism_payments` adalah ledger terpisah dari `gdc_qris_mpm_payments` Merchant.
- `gdc-tourism-payment` memvalidasi ownership booking dan membaca nominal/beneficiary dari database.
- Tabel payment wisata deny-by-default untuk client; insert/update diberikan ke `service_role`.
- Status ambigu dipisahkan menjadi `UNKNOWN`/`PAID_REVIEW`, bukan dianggap lunas secara optimistis.
- Settlement wisata tidak memakai `settle_gdc_qris_mpm_payment` marketplace.
- Migration 159 menerbitkan tiket grup secara idempotent setelah payment wisata berstatus `PAID` dan booking telah valid.

### Tiket dan check-in

- Tiket mempunyai `ticket_code` opaque dan unique.
- Buyer hanya membaca tiket dari booking miliknya.
- Petugas memakai `checkin_tourism_group_ticket` sehingga token tidak perlu dibaca langsung melalui query tabel.
- Check-in memakai row lock dan status `ISSUED → REDEEMED`, sehingga scan kedua menghasilkan `ALREADY_USED`.
- Check-in dibatasi ke admin global atau admin desa yang sama dengan desa tiket.

## 5. Rancangan alur checkout wisata yang direkomendasikan

### Route dan surface

Gunakan tiga halaman yang jelas:

1. `/tourism/booking/:packageId` — mengisi permintaan booking.
2. `/tourism/checkout/:bookingId` — checkout/payment wisata khusus.
3. `/tourism/bookings` — daftar semua booking dan status ringkas.
4. `/tourism/ticket/:bookingId` atau panel tiket pada detail booking — menampilkan QR tiket setelah lunas.

`/tourism/checkout/:bookingId` harus menampilkan:

- nama destinasi dan paket;
- tanggal kunjungan dan durasi;
- jumlah peserta;
- pemandu dan biaya pemandu bila dipilih;
- harga paket per orang;
- subtotal, biaya platform/provider bila ada, total akhir, dan currency IDR;
- status booking: `Menunggu konfirmasi` atau `Siap dibayar`;
- batas pembayaran dan kebijakan expiry;
- QRIS dinamis dari server;
- status `Menunggu pembayaran`, `Sedang diverifikasi`, `Lunas`, `Kedaluwarsa`, `Perlu bantuan admin`;
- satu CTA `Periksa status pembayaran`;
- larangan membayar ulang bila status `UNKNOWN`/`PAID_REVIEW`;
- link bantuan admin desa.

### Kontrak server

Browser hanya mengirim:

```json
{
  "booking_id": "uuid",
  "action": "create_or_get|status"
}
```

Browser tidak boleh mengirim `amount`, `currency`, `village_id`, MID/account, QR content, provider status, atau status booking. Function membaca semua nilai dari `tourism_bookings`, `tourism_gdc_village_accounts`, dan payment ledger server.

### Reuse dari Merchant

Yang boleh direuse dari Merchant:

- `supabase/functions/_shared/gdcSnap.ts` untuk access token, signing, request helper, timeout, dan sanitasi response;
- pola idempotency/reference dari `gdc-qris-mpm`;
- validasi identity provider, amount, currency, expiry, dan response code;
- pola UI QR/polling yang aman, dengan interval sesuai throttle provider;
- pola reconcile dan observability yang sudah ada.

Yang **tidak boleh** direuse langsung:

- `orders` marketplace;
- `create_marketplace_checkout`;
- `gdc_qris_mpm_payments`;
- settlement order Merchant;
- reservasi stok produk;
- merchant MID sebagai beneficiary desa;
- `/payment/:orderId` sebagai checkout wisata.

Dengan demikian implementasinya adalah **shared GDC transport, separate tourism business domain**.

## 6. Daftar booking yang disarankan

### Buyer: `Booking Wisata Saya`

Setiap kartu booking sebaiknya menampilkan:

- nama paket dan destinasi;
- ID booking singkat dan waktu dibuat;
- tanggal kunjungan;
- jumlah peserta;
- total harga;
- status booking;
- status pembayaran;
- status tiket/check-in;
- batas hold atau batas pembayaran;
- CTA kontekstual: `Menunggu konfirmasi`, `Lanjut ke checkout`, `Periksa pembayaran`, `Lihat tiket`, atau `Hubungi admin`.

Filter minimum: `Semua`, `Menunggu konfirmasi`, `Siap dibayar`, `Menunggu pembayaran`, `Lunas`, `Selesai`, `Dibatalkan`, `Perlu bantuan`.

### Admin Desa: `Booking Masuk`

Kolom minimum:

- booking ID;
- paket/destinasi;
- nama dan telepon pemesan untuk kebutuhan operasional;
- tanggal kunjungan;
- peserta;
- total;
- status booking;
- status pembayaran read-only;
- status tiket/check-in;
- hold/payment deadline;
- created at dan updated at.

Filter minimum: tanggal kunjungan, paket, status booking, status pembayaran, status check-in, dan pencarian booking/nama/telepon. Aksi admin harus dibatasi menjadi konfirmasi/tolak, pembatalan sesuai policy, dan check-in; admin tidak boleh menandai payment `PAID` secara manual.

## 7. State machine minimum

| Peristiwa | Booking | Payment | Tiket/kuota |
|---|---|---|---|
| Booking dibuat | `PENDING` | `UNPAID` | hold aktif |
| Admin menyetujui | `CONFIRMED` | `UNPAID` | hold tetap aktif |
| QR dibuat | `CONFIRMED` | `PENDING` | payment deadline aktif |
| GDC bayar valid | `CONFIRMED` | `PAID` | tiket diterbitkan sekali |
| Buyer belum bayar | `CONFIRMED` | `EXPIRED` | release/rebook sesuai policy |
| Provider timeout | tidak berubah | `UNKNOWN` | jangan bayar ulang otomatis |
| Paid terlambat/mismatch | tidak auto-lunas | `PAID_REVIEW` | jangan terbitkan tiket otomatis |
| Tiket dipindai | `COMPLETED` hanya setelah policy terpenuhi | `PAID` | `ISSUED → REDEEMED` |
| Refund/cancel paid | state review/refund | `REFUND_PENDING`/`REFUNDED` | tiket void dan kuota mengikuti keputusan finance |

Booking, payment, dan kunjungan/check-in harus dianggap sebagai tiga dimensi status yang berbeda. Daftar booking jangan hanya menampilkan satu status gabungan yang menghilangkan informasi penting.

## 8. Urutan implementasi yang aman

### P0 — sebelum UI checkout baru

1. Putuskan beneficiary GDC: MID per desa atau merchant/operator induk + payable ledger.
2. Tetapkan policy expiry: QR, hold, late payment, refund, rebook, no-show.
3. Terapkan migration 156–159 ke staging dan verifikasi object/grant/RLS/RPC.
4. Deploy `gdc-tourism-payment` ke staging dengan `verify_jwt=true` dan flag tetap off secara default.
5. Tambahkan reconciliation worker/query wisata dan recovery untuk `UNKNOWN`.
6. Tambahkan route checkout wisata terpisah dengan server-side payment context.

### P1 — UAT sandbox

Jalankan minimal: ownership buyer, booking pending/confirmed, duplicate create, refresh, pending, paid, failed, timeout, malformed response, amount mismatch, reference mismatch, late paid, expiry, duplicate settlement, duplicate ticket, cross-village check-in, scan kedua, dan marketplace regression.

Semua skenario provider yang belum dijalankan harus diberi label `NOT RUN`, bukan `PASS`.

### P2 — pilot terbatas

Mulai satu desa dan paket terbatas. Aktifkan monitoring untuk payment unknown, amount/reference mismatch, expiry hold, ticket missing, check-in failure, refund, dan reconciliation age. Siapkan owner Finance, Ops, Engineering, serta kill switch untuk booking/payment baru.

## 9. Status audit dan blocker final

**Status final:** belum siap production/pilot berbayar.

Blocker utama:

1. beneficiary dan aliran dana belum diputuskan;
2. staging/GDC sandbox runtime belum diverifikasi;
3. migration/function belum dibuktikan terdeploy pada environment target;
4. checkout wisata terpisah belum tersedia sebagai surface UX;
5. reconciliation asynchronous belum tersedia;
6. recovery timeout create dan workflow refund/manual review belum lengkap;
7. expiry QR 15 menit versus hold 24 jam belum memiliki policy final;
8. test runner lokal tidak tersedia pada sandbox audit (`vitest` tidak ditemukan).

**Rekomendasi:** lanjutkan dengan audit/implementasi P0–P1 secara bertahap. Untuk integrasi teknologi, duplikasi hanya boundary transport GDC dan pola hardening Merchant; jangan menyalin model order/settlement Merchant ke wisata.

## 10. Sumber internal yang diaudit

- `src/pages/buyer/TourismBookingPage.tsx`
- `src/pages/buyer/TourismBookingsPage.tsx`
- `src/pages/desa/DesaPaketWisataPage.tsx`
- `src/components/desa/TourismInventoryManager.tsx`
- `src/pages/CheckoutPage.tsx`
- `src/pages/PaymentConfirmationPage.tsx`
- `src/lib/gdcTourismPaymentApi.ts`
- `src/lib/gdcQrisMpmApi.ts`
- `supabase/functions/gdc-tourism-payment/index.ts`
- `supabase/functions/gdc-qris-mpm/index.ts`
- `supabase/functions/_shared/gdcSnap.ts`
- `supabase/bootstrap/156_20261123195000_tourism_secure_booking_create.sql`
- `supabase/bootstrap/157_20261123210000_tourism_dated_inventory.sql`
- `supabase/bootstrap/158_20261123220000_gdc_tourism_sandbox_payments.sql`
- `supabase/bootstrap/159_20261124053000_tourism_group_tickets_checkin.sql`
- `docs/plans/rencana-final-desa-wisata-gdc.md`
- `docs/operations/gdc-tourism-sandbox-uat.md`
