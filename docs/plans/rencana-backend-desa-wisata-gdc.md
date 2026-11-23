# Rencana Backend Desa Wisata — Booking, Inventori, dan GDC QRIS MPM

> **Status dokumen:** draft lama; seluruh rancangan backend dan produk telah digabung ke [Rencana Final Pengembangan Desa Wisata — Tiket, Booking, dan GDC](./rencana-final-desa-wisata-gdc.md). Gunakan dokumen final sebagai acuan.

**Branch target:** `desa-wisata`  
**Status:** rancangan teknis; belum ada migration/Edge Function baru yang diterapkan.  
**Dokumen produk terkait:** [`rencana-pengembangan-desa-wisata-gdc.md`](./rencana-pengembangan-desa-wisata-gdc.md)

## 1. Sasaran backend

Backend harus memberi satu sumber kebenaran untuk katalog layanan, harga, kapasitas, booking, pembayaran, tiket/check-in dan laporan penerimaan desa. Aplikasi klien hanya mengirim pilihan layanan/tanggal/kuantitas/kontak dan menampilkan quote/status; klien tidak menetapkan harga, total, status paid, penerima GDC, kapasitas terjual ataupun tiket sah.

Invarian yang harus selalu benar:

1. Harga booking adalah snapshot dari harga aktif yang dibaca dan divalidasi server saat transaksi dibuat.
2. Tidak ada double-booking/oversell ketika request bersamaan, retry, pembayaran lambat, atau dua operator memproses slot yang sama.
3. Booking menjadi terbayar hanya oleh hasil verifikasi GDC yang cocok terhadap ID/reference, mata uang, amount, status dan tenggat.
4. Callback/status ulang tidak menggandakan settlement atau tiket; event lama tidak menurunkan status terminal.
5. Hak akses pengelola dibatasi per desa dan database/RPC menegakkan aturan itu, tidak hanya UI.
6. Pembayaran tidak berjalan sebelum identitas penerima dan model settlement desa disetujui.

## 2. Batas integrasi dengan backend GDC yang sekarang

`gdc-qris-mpm` saat ini menerima `order_id`, memeriksa order pemilik dengan `buyer_id`, `merchant_id`, `total`, `payment_channel = QRIS_MPM_GDC`, `payment_intent = GDC_MPM`, lalu mengambil mapping `qris_applications` ACTIVE berdasarkan `merchant_id`. Ledger `gdc_qris_mpm_payments` memiliki relasi ke order marketplace dan settlement RPC mengubah lifecycle `orders`/reservasi stok. Fungsi `gdc-webhook` saat ini menolak callback legacy karena kontrak tanda tangan provider belum dikonfirmasi.

**Implikasi:** jangan menyamarkan booking wisata sebagai marketplace order, jangan menambah `order_id` palsu, dan jangan memakai RPC settlement marketplace untuk booking. Rekomendasi fase pertama adalah Edge Function khusus wisata (`gdc-tourism-payment`) yang menggunakan transport/signing helper bersama `supabase/functions/_shared/gdcSnap.ts`; payment ledger dan settlement wisata tetap terpisah. Jangan mengaktifkan jalur legacy webhook. Status GDC diverifikasi melalui query API yang sudah dipakai pada MPM, kecuali spesifikasi GDC yang tervalidasi kemudian secara resmi menyetujui callback.

## 3. Model data sasaran

Nama/kolom berikut adalah rancangan untuk review, bukan perintah langsung menerapkan schema. Pertahankan `tourism_packages` dan `tourism_bookings` untuk backward compatibility; migrasikan secara bertahap dan jangan menghapus/merename kolom yang sedang dibaca versi frontend aktif.

### 3.1 Katalog penawaran

`tourism_offerings` — penawaran yang dapat dipesan:

- `id`, `village_id`, `tourism_id` (destinasi induk opsional), `offering_type` (`ENTRY_TICKET`, `TOUR_PACKAGE`, `GUIDE`, `ACTIVITY`, `HOMESTAY`), `name`, `description`, `is_active`, `currency` (`IDR`), `unit_type`, `duration`, `min_quantity`, `max_quantity`, `created_at`, `updated_at`.
- Jangan mengizinkan edit/transfer `village_id` oleh pengelola tanpa workflow admin; referensi destinasi dan desa harus konsisten.
- Data `tourism_packages` yang sudah ada dibackfill sebagai `TOUR_PACKAGE`; `price` dan detail durasi dipertahankan. Jika pemetaan gagal, laporan migrasi dan rekonsiliasi harus dibuat, bukan silently drop.

`tourism_price_rules` atau harga pada offering/slot sesuai kompleksitas tahap awal:

- `offering_id`, unit/kategori tiket (`ADULT`, `CHILD`, `LOCAL`, `GROUP` bila disetujui), `amount`, `valid_from`, `valid_until`, aturan eligibility, `is_active`.
- Seluruh nilai rupiah bilangan bulat positif/non-negatif sesuai kebijakan; jangan pakai float untuk money.
- Harga yang dipakai booking disalin sebagai item snapshot supaya perubahan harga berikutnya tidak mengubah booking lama.

### 3.2 Slot dan inventori

`tourism_inventory_slots`:

- `id`, `offering_id`, `service_date`, `start_time` (nullable untuk tiket bebas sesi), `end_time`, `capacity_total`, `status` (`OPEN`, `CLOSED`), `created_at`, `updated_at`.
- Unique constraint pada offering + tanggal + sesi yang dinormalisasi. Zona waktu produk ditetapkan `Asia/Jakarta` atau zona lokal yang disepakati; simpan timestamp absolut untuk expiry dan tanggal lokal terpisah untuk kunjungan.
- Tersedia dapat dihitung dari `capacity_total - paid/confirmed - active holds`; jika memakai counter `reserved_count`, semua perubahan counter harus dalam transaksi, memiliki reconciliation query dan idempotent adjustment.
- Hold berumur pendek dan dilepas saat attempt pembayaran expired/failed/cancelled. Hold untuk status booking yang perlu konfirmasi manual harus memiliki expiry/kebijakan jelas.

### 3.3 Booking dan item harga

Gunakan tabel booking baru atau extend tabel existing dengan pola backfill terencana. Rekomendasi untuk fase pertama: pertahankan `tourism_bookings` sebagai header, tambah kolom nullable yang backward-compatible seperti `offering_id`, `slot_id`, `booking_type`, `currency`, `subtotal`, `service_fee`, `total_price_snapshot`, `idempotency_key`, `hold_expires_at`, `confirmed_at`, `cancelled_at`, `cancellation_reason`, `updated_at`/audit fields jika belum ada.

`tourism_booking_items`:

- `id`, `booking_id`, `offering_id`, label/tipe item snapshot, `quantity`, `unit_price`, `line_total`, kategori tiket/komponen layanan, timestamps.
- Snapshot wajib: nama penawaran, kuantitas, unit, harga satuan, harga per line. Jangan hitung ulang invoice dari tabel harga yang dapat diedit setelah booking.
- Tambahkan constraint nilai integer/amount dan index untuk owner, desa, slot dan tanggal kunjungan.

Jangan mempercayai `total_price` yang dikirim dari frontend lama. RPC baru menghitung total sendiri; untuk compatibility jangan buka privilege baru atau memberi client hak menulis status/payment fields yang seharusnya sistem saja.

### 3.4 Payment attempt GDC wisata

`gdc_tourism_payments` (ledger terpisah dari `gdc_qris_mpm_payments`):

- `id`, `booking_id`, `buyer_id`, `village_id`, amount/currency snapshot, `partner_reference_no`, `external_id`, `reference_no`, status (`CREATING`, `PENDING`, `PAID`, `FAILED`, `EXPIRED`, `UNKNOWN`), QR content/ref, provider response code yang aman, `expires_at`, `paid_at`, `last_status_checked_at`, `attempt_number`, `idempotency_key`, `created_at`, `updated_at`.
- Unique: satu partner reference, external ID, reference number saat non-null, dan request idempotency sesuai model retry. Pastikan aturan satu active attempt per booking.
- RLS enabled, deny-by-default: tidak ada insert/update client. Buyer hanya bisa membaca status ringkas atas booking miliknya melalui view/RPC atau policy join terukur; MID/account dan detail sensitif tidak pernah dikirim ke buyer.
- Jangan menyimpan credential GDC atau token callback di tabel ini.

### 3.5 Pemetaan penerima/akun GDC

Sebelum memilih schema, product/finance harus memutuskan per desa MID masing-masing atau merchant induk dengan alokasi payable ke desa. Bila setiap desa memiliki MID resmi sendiri, buat `village_gdc_accounts` dengan `village_id`, `gdc_merchant_id`, `gdc_account_number`, status onboarding/activation, verifikator, catatan aman dan tanggal efektif.

- Buat mapping hanya melalui admin workflow yang telah diverifikasi dokumen dan persetujuan GDC; jangan ada input MID/account langsung oleh pengelola atau buyer.
- RLS: admin saja untuk read/write di UI admin; service role Edge Function saja untuk read operasional. Pengelola desa boleh melihat status “aktif/belum aktif”, tidak nilai mapping.
- Catat aktivitas perubahan tanpa menyalin account number lengkap ke audit log (masking). Enkripsi/secret treatment mengikuti klasifikasi keamanan; akses minimum.
- Validasi: satu mapping aktif per desa, non-overlap waktu efektif, perubahan MID menonaktifkan QR baru dan tidak menghapus kemampuan rekonsiliasi attempt lama.
- Jika menggunakan satu MID induk, simpan `settlement_owner_id`/alokasi ledger yang disetujui dan payout terpisah; jangan menganggap QRIS otomatis membagi dana ke desa.

## 4. Kontrak RPC database

Semua RPC menggunakan `SECURITY DEFINER` hanya bila diperlukan, `SET search_path` yang eksplisit, hak `EXECUTE` dicabut dari `PUBLIC`/anon, validasi `auth.uid()` serta role, row lock, nilai terbatas, exception yang tidak membocorkan data sensitif, dan audit log. Hindari memberikan hak `UPDATE` tabel booking/payment ke browser untuk mengatasi error.

### 4.1 Quote dan create booking

Usulan: `create_tourism_booking(p_idempotency_key uuid, p_offering_id uuid, p_slot_id uuid, p_visit_date date, p_items jsonb, p_guide_id uuid, p_contact_name text, p_contact_phone text, p_notes text)`.

Dalam satu transaksi RPC:

1. Tolak sesi tanpa pengguna; validasi input length/shape/UUID/kuantitas, tanggal di masa yang diperbolehkan, phone/contact, notes.
2. Lock offering, slot, price rule dan resource pemandu yang relevan dengan urutan lock konsisten untuk mengurangi deadlock.
3. Pastikan offering active, tanggal/slot cocok dengan offering, slot open dan belum melewati cutoff, peserta dalam batas, pemandu tersedia dan milik desa yang sama.
4. Hitung availability menggunakan lock + active reservations/confirmed booking; tolak bila kapasitas tidak cukup.
5. Baca harga server. Hitung subtotal/fee/total dengan numeric/integers server-side; validasi GDC minimum/maksimum transaksi sesuai aturan provider setelah diketahui.
6. Cek idempotency key scoped ke `auth.uid()`. Jika permintaan sama terulang, kembalikan booking yang sama; jika payload berbeda, tolak conflict.
7. Buat booking `PENDING_PAYMENT`, snapshot `UNPAID`, booking items dan hold expiry sesuai kebijakan; jangan membuat invoice/QR di RPC.
8. Kembalikan hanya `booking_id`, total resmi, currency, expiry, ringkasan items dan status. Jangan sertakan internal mapping/provider credentials.

Jika quote/preview terpisah dibuat, quote hanya untuk display; RPC booking tetap melakukan revalidation dan mengunci harga/ketersediaan.

### 4.2 Payment settlement

`settle_gdc_tourism_payment(p_booking_id, p_payment_id, p_partner_reference_no, p_reference_no, p_external_id, p_currency, p_amount, p_paid_at)` hanya boleh dipanggil `service_role` dari Edge Function. Dalam satu transaksi:

1. Lock payment attempt dan booking; periksa semua ID/reference cocok dengan attempt yang dibuat server.
2. Pastikan currency `IDR`, amount sama dengan ledger dan booking snapshot; `paid_at` tidak melebihi expiry/allowance terlambat yang disepakati dan tidak terlalu jauh di masa depan.
3. Jika pasangan status sudah PAID, kembalikan duplicate success tanpa side effect lain. Jika satu status PAID dan lainnya tidak sinkron, kirim ke repair/review; jangan overwrite senyap.
4. Pastikan booking belum cancel/expired/refund dan hold/availability tetap valid sesuai late-payment policy. Untuk payment setelah hold dilepas: tahan sebagai `UNKNOWN`/`REVIEW_REQUIRED`, jangan issue tiket otomatis, lakukan refund/rebooking manual sesuai SOP.
5. Tandai ledger `PAID`, booking `CONFIRMED`/`PAID`, catat `paid_at`, issue tickets atomik dan emit event/notifikasi lewat outbox idempotent.

RPC kedua untuk cancel/expire wajib lock booking/payment/slot, hanya menerima transisi sah, melepas hold tepat sekali, mencegah pembayaran baru dan mengaudit aktor/trigger.

## 5. Edge Function `gdc-tourism-payment`

### Operasi `create`

- `verify_jwt = true`; autentikasi ulang JWT `getUser`.
- Body hanya menerima `booking_id` dan action/attempt key format terbatas; tidak menerima `amount`, `village_id`, `MID`, account number, status atau QR dari client.
- Gunakan service client hanya setelah JWT valid; load booking, pastikan `buyer_id = user.id`, lifecycle `PENDING_PAYMENT`, hold aktif, belum dibayar/cancelled, mapping village aktif dan verified.
- Buat/claim payment attempt idempotent via RPC database sebelum memanggil GDC; status `CREATING` mencegah retry membuat QR ganda. GDC request amount/currency/reference/MID/account seluruhnya dari ledger/database, dengan request timeout dan retry-safe external ID.
- Cocokkan response GDC (success code, partner reference, reference number, nonempty QR, limit ukuran) sebelum menyimpan; kegagalan mencatat kode sanitasi dan memungkinkan retry terkontrol hanya untuk state eligible.
- Response hanya QR content, amount IDR, status, expiry dan booking ID yang boleh dilihat pembeli. Hindari provider payload penuh/log PII.

### Operasi `status`

- Hanya pembeli booking tersebut, pengelola desa yang berwenang untuk view status ringkas, atau admin sesuai policy.
- Rate limit status query per user/booking dan throttle server-side; jangan bergantung hanya pada in-memory Map karena Edge Function instances bisa berganda. Catat waktu terakhir query di database/queue.
- Query GDC dengan reference yang sudah tersimpan; verifikasi response code, service code dan seluruh identity fields sama; jika paid, periksa amount/currency lalu panggil settlement RPC.
- Jika provider timeout/response malformed: status `UNKNOWN`/tetap pending dan rekonsiliasi, bukan fail-paid atau gagal permanen. Jangan menerima query body dari browser sebagai bukti.

### Idempotency, retry, observability

- Reuse stable `partner_reference_no`/`external_id` untuk retry attempt yang sama bila kontrak GDC mensyaratkan itu; gunakan attempt baru setelah attempt terminal yang eligible dan kebijakan membolehkan.
- Unique DB indexes dan atomic claim mencegah dua klik/dua instance Edge Function menghasilkan QR aktif berbeda.
- Gunakan log metadata: booking/payment ID, state, provider code, correlation ID; mask reference bila perlu dan jangan log token, authorization, MID/account lengkap, nomor telepon atau QR payload penuh.
- Secret hanya `Deno.env`/Supabase Function Secrets melalui `_shared/gdcSnap.ts`. Tidak ada secrets di Vite env/client/admin settings.
- GDC webhook legacy tetap disabled sampai dokumentasi resmi signature + replay protection diverifikasi dan diimplementasikan; status reconciliation query tetap jalur yang saat ini terbukti di source.

## 6. State transition backend

| Event | Booking | Payment | Inventori/Tiket |
|---|---|---|---|
| RPC booking berhasil | `PENDING_PAYMENT` | Belum dibuat/`UNPAID` | Hold dibuat dengan expiry |
| QR berhasil dibuat | `PENDING_PAYMENT` | `PENDING` | Hold tetap aktif |
| GDC query paid valid | `CONFIRMED` | `PAID` | Hold dikonversi ke sold; ticket issue atomik |
| QR/provider expired | `EXPIRED` atau kembali ke `PAYMENT_RETRYABLE` sesuai policy | `EXPIRED` | Hold dilepas satu kali |
| Provider error sementara | `PENDING_PAYMENT` | `UNKNOWN`/`FAILED_RETRYABLE` | Hold aktif hanya hingga batas awal |
| Buyer cancel sebelum paid | `CANCELLED` | `EXPIRED`/`CANCELLED` | Hold dilepas; tidak boleh create QR |
| Paid cancel/refund diminta | `REFUND_PENDING` | `REFUND_PENDING` | Ticket `VOID` setelah policy; capacity tidak otomatis dijual ulang sebelum keputusan |
| Duplicate paid/reconcile event | Tidak berubah | Tetap `PAID` | Tidak menerbitkan tiket kedua |
| Paid datang setelah booking expiry | `REVIEW_REQUIRED` | `UNKNOWN`/`PAID_REVIEW` | Tidak issue tiket otomatis; rekonsiliasi/refund manual |

Nama final status harus disesuaikan dengan enum/check constraints yang sudah ada dan UI buyer/desa. Jangan menyimpan string status baru tanpa migration dan pembaruan semua consumers/tests.

## 7. RLS, grant, privasi, dan abuse protection

- Public/anon: `SELECT` hanya katalog offering/slots yang public, active, tidak mengandung data privat; tidak ada access ke booking/contact/payment ledger/village mapping.
- Pembeli: `INSERT` booking hanya via RPC; `SELECT` booking milik sendiri dan kolom minimal. Tidak ada direct `UPDATE payment_status/status/total_price/guide_fee`.
- Admin desa: CRUD katalog/slot/pemandu hanya untuk village dari `user_villages` dengan role yang disahkan; lihat booking desa untuk kebutuhan operasi, contact hanya bila dibutuhkan, status transition via RPC terkontrol, bukan arbitrary update.
- Admin global: mapping GDC dan administrasi lintas desa melalui fungsi/route admin yang mencatat audit; settlement status tidak dapat diset sebagai PAID manual lewat browser.
- Edge service role: read mapping yang diperlukan, manage payment attempt, call settlement RPC; service_role tidak pernah diekspos ke client.
- Uji denied cases: buyer X membaca booking buyer Y, desa A mengakses booking/offer/slot desa B, member desa tanpa role admin mengubah price/capacity, anon mengakses booking, client mengupdate `PAID`, caller biasa memanggil settlement RPC.
- Minimalkan PII dan retention: kontak dapat dilihat hanya selama booking aktif/operasional dan sesuai retensi; log/audit tidak menyalin nomor kontak.
- Terapkan rate limit booking/QR/status per akun/IP yang sesuai; CAPTCHA/abuse rules berdasarkan data operasional, tidak membuka data personal.

## 8. Tes yang wajib sebelum merge/deploy

### Database/RPC

- Total server menghitung ulang harga; manipulasi price/total di request diabaikan/tidak diterima.
- Invalid offering/desa, inactive, harga kadaluarsa, tanggal sebelum/sesudah batas, peserta min/max, pemandu silang desa, slot closed ditolak.
- dua request idempotent berurutan menghasilkan booking sama; key sama dengan payload berbeda ditolak.
- dua transaksi booking bersamaan pada kapasitas terakhir tidak oversell; rollback tidak meninggalkan hold/counter yatim.
- booking milik buyer, pengelola desa yang benar, role tidak benar, cross-village dan anon diuji positif/negatif.

### Edge Function/GDC sandbox

- JWT kosong/tidak valid, booking milik user lain, mapping nonaktif/tidak ditemukan, booking paid/cancelled/expired.
- Provider mengembalikan invalid code/reference/QR panjang; timeout, 429, 5xx dan response malformed.
- Dua `create` bersamaan/retry sesudah timeout tetap menghasilkan satu active payment attempt.
- GDC paid dengan exact amount dan ID menetapkan PAID satu kali; amount/currency/ref mismatch tidak menetapkan booking paid.
- Duplicate/out-of-order query, status pending → paid, expired → paid terlambat, payment already paid vs booking unpaid mismatch.
- Status query dibatasi rate; retry expiry/failed menggunakan attempt policy yang benar.
- Tidak ada secret/PII dalam log atau response.

### E2E/UAT

- Pengunjung lihat harga → buat booking → QR muncul → bayar sandbox → status diverifikasi → tiket terbit → desa scan satu kali → laporan menunjukkan gross/fee/net.
- Pengunjung gagal bayar/QR expired → kuota dilepas dan status UI tidak menyesatkan.
- Admin desa tidak dapat mengubah status PAID; admin settlement/payout menjalankan alur yang disetujui.
- Marketplace checkout produk dan GDC merchant berjalan tanpa regresi karena tetap pada tabel/API/state machine mereka sendiri.

## 9. Migration/deployment plan untuk repo ini

1. Konfirmasi sumber canonical: repository menggunakan ordered SQL di `supabase/bootstrap`; tidak ada direktori `supabase/migrations` live yang menjadi pengganti. Catatan proyek menyebut ada manual bundle, jadi jangan menjalankan builder yang dapat menghapus/membangun ulang bundle dari archive parsial.
2. Tambah migration forward-only sebagai manual tail bundle baru di `supabase/bootstrap` dan update `manifest.json` sesuai workflow resmi. Buat validator/tes integritas sesuai konvensi repository. Jangan mengedit bundle lama untuk perubahan baru.
3. Migration fase awal hanya additive: tabel/kolom/index/constraints/fungsi baru, grants/RLS. Backfill data lama dalam batch/aksi yang bisa diulang; tidak drop kolom yang dipakai versi sekarang.
4. Tambah feature flag server-side default `false` (mis. `tourism_gdc_enabled`) agar deploy schema/frontend tidak otomatis membuka QR production.
5. Deploy dan validasi pada project Supabase staging yang terpisah; gunakan GDC sandbox credential dan data sintetis. REST/PostgREST smoke test tidak membuktikan bootstrap SQL sudah diterapkan; verifikasi fungsi, policy, index dan migration marker pada DB staging secara eksplisit.
6. Deploy Edge Function setelah database/RPC siap. Tes Deno handler dengan mock; tes integrasi staging dengan GDC sandbox, validasi callback/query, concurrency dan settlement.
7. Jalankan UI beta dengan feature flag off terlebih dahulu. Sesudah finance/ops menyetujui MID, amount, fee, payout/refund dan UAT, enable untuk kelompok desa kecil; monitor reconciliation, payment_unknown, refund dan hold expiry.
8. Rollback: matikan pembuatan payment/booking berbayar baru melalui flag; tetap pertahankan fungsi query/reconcile untuk payment aktif; jangan drop ledger atau hard delete transaksi. Keluarkan migration kompensasi additive hanya bila diperlukan dan disetujui.
9. Production hanya setelah checklist go-live dokumen produk lulus. Jangan jalankan migration, seed MID, mengubah secret, men-deploy Edge Function atau mengaktifkan pembayaran production sebagai bagian rencana ini.

## 10. Urutan tiket engineering (dependency)

1. **TECH-0 / Decision record:** MID per desa vs merchant induk; aturan settlement/fee/refund, expiry dan kapasitas.
2. **DB-1 / Domain schema:** offerings, slots, booking items/snapshots, idempotency, RLS, index dan backfill plan.
3. **DB-2 / Booking RPC:** server quote/create/cancel/expiry, lock kapasitas dan tests.
4. **API-1 / Edge GDC tourism:** create/query, service-role boundaries, GDC helper, idempotency, safe logs.
5. **DB-3 / Settlement:** settlement RPC, payment ledger, status lifecycle, audit/outbox/notifikasi dan reconciliation worker.
6. **WEB-1 / Buyer flow:** booking RPC, quote resmi, QR payment status UX, failure/retry/cancel.
7. **OPS-1 / Village/admin portal:** offering, jadwal, kapasitas, GDC status (tanpa MID untuk desa), booking/check-in/rekonsiliasi.
8. **QA-1 / Staging/UAT:** matrix keamanan, concurrency, provider sandbox, marketplace regression, sign-off.
9. **REL-1 / Pilot:** feature flag, cohort kecil, monitoring/rollback, kemudian scale-out.

Fase 2–6 bergantung pada keputusan TECH-0; jangan mulai transaksi live sebelum keputusan tersebut tercatat.
