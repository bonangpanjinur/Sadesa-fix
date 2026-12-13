# Audit pembayaran ojek dan kurir dengan QRIS GDC admin

Status implementasi saat audit ini adalah **siap secara kode untuk uji staging**, tetapi belum siap produksi sebelum migration diterapkan dan transaksi sandbox GDC divalidasi. Perbaikan utama menghubungkan pilihan `QRIS_DYNAMIC` pada booking ojek dan kurir ke satu payment flow baru yang memakai identitas GDC milik admin.

## Temuan utama

Booking ojek memanggil `create_ride_request_with_payment`. Booking kurir memanggil `create_courier_order_with_payment`. Kedua RPC menyimpan metode `QRIS_DYNAMIC`, tetapi sebelumnya pengguna langsung diarahkan ke tracking. Tidak ada payment record transport, pembuatan QR, halaman pembayaran, atau settlement untuk dua jenis transaksi tersebut.

Edge Function `gdc-qris-mpm` juga memiliki bug routing. Action `service_create`, `service_status`, `courier_topup_create`, dan `courier_topup_status` ditangani setelah allow-list yang sebelumnya hanya menerima action marketplace dan preview. Validasi `order_id` juga dilakukan sebelum flow yang memakai `service_request_id` atau `topup_id`.

Model lama `courier_qris_accounts` membuat pembayaran transport bergantung pada identitas GDC per-kurir. Model ini tidak sesuai dengan keputusan bisnis bahwa QRIS transport memakai satu akun utama milik admin. Mapping per-merchant tetap dipertahankan untuk checkout marketplace karena dana marketplace memang ditujukan ke merchant yang berbeda.

## Arsitektur target

Flow pembayaran transport sekarang menggunakan tabel `transport_qris_mpm_payments`. Satu baris mengikat tepat satu `ride_id` atau `order_id`, menyimpan nominal server-authoritative, reference GDC, status provider, dan QR content. Client hanya mengirim tipe serta ID target. Client tidak mengirim `merchantId`, `accountNumber`, atau nominal settlement.

Edge Function mengambil nominal dari `ride_requests.final_fare` atau `estimated_fare` untuk ojek, dan `orders.shipping_cost` untuk kurir. Edge Function membaca `gdc_merchant_id` dan `gdc_account_number` dari `app_settings.key = 'admin_payment_info'`. Nilai tersebut hanya dipakai di server untuk request GDC MPM Generate.

Status QRIS diperiksa melalui GDC MPM Query dengan reference yang sama. Settlement memeriksa partner reference, provider reference, external ID, currency, dan nominal. RPC `settle_transport_qris_mpm_payment` hanya dapat dipanggil service role dan aman dipanggil ulang. Setelah sukses, RPC mengubah `ride_requests.payment_status` atau `orders.courier_payment_status` menjadi `PAID`.

Halaman `/transport/payment/:transportType/:transportId` menampilkan QR dinamis dan melakukan polling status. Pengguna ojek dan kurir masuk ke halaman ini setelah booking QRIS, bukan langsung ke tracking.

## Matriks kesiapan

| Area | Sebelum perbaikan | Setelah implementasi | Status |
|---|---|---|---|
| Booking ojek QRIS | Hanya menyimpan `PENDING` | Membuat payment record, QR, polling, settlement | Siap uji staging |
| Booking kurir QRIS | Hanya menyimpan `PENDING` dan bergantung akun kurir | Menggunakan payment record dan akun admin | Siap uji staging |
| Sumber identitas GDC transport | Per-kurir atau belum ada flow | `admin_payment_info` di server | Siap uji konfigurasi |
| Marketplace merchant QRIS | Mapping `qris_applications` per merchant | Tetap per merchant | Dipertahankan |
| Idempotensi create | Belum tersedia untuk transport | Unique target dan partner reference | Terimplementasi |
| Idempotensi settlement | Belum tersedia untuk transport | RPC service-role dengan duplicate response | Terimplementasi |
| Reconciliation worker | Belum mencakup transport | Polling halaman tersedia; worker lanjutan direkomendasikan | Perlu hardening operasional |
| Validasi GDC sandbox | Belum dilakukan | Kode dan runbook siap | Blocker rollout |

## Kebijakan sumber akun admin

`admin_payment_info.gdc_merchant_id` dan `admin_payment_info.gdc_account_number` adalah satu-satunya sumber identitas GDC untuk pembayaran penumpang atau pelanggan pada transport. Nilai tidak boleh berasal dari body request browser, state React, parameter URL, atau mapping `courier_qris_accounts`.

`qris_applications` tetap menjadi sumber identitas untuk checkout marketplace merchant. Dua model ini tidak boleh dicampur. Transport membayar akun admin, lalu komisi dan kewajiban kurir dicatat melalui ledger setelah pekerjaan selesai. Merchant marketplace menerima settlement melalui flow merchant yang sudah ada.

Preview MomToast tidak lagi berisi MID dan account number literal. Preview hanya berjalan pada endpoint sandbox dan memerlukan environment variable test-only yang eksplisit.

## Failure dan recovery

Jika GDC menolak Generate secara definitif, payment menjadi `FAILED` dan pengguna dapat mencoba lagi sesuai kebijakan retry. Jika hasil Generate tidak diketahui, payment menjadi `UNKNOWN` dan QR baru tidak dibuat sebelum rekonsiliasi.

Jika Query melaporkan status sukses dengan nominal berbeda, settlement ditolak dan transaksi masuk pemeriksaan admin. Jika RPC settlement gagal setelah provider menyatakan sukses, pengguna menerima status rekonsiliasi tertunda dan tidak diarahkan untuk membayar ulang.

Jika QR gagal dibuat karena konfigurasi admin belum lengkap, payment ditolak dengan error konfigurasi. Admin harus melengkapi `admin_payment_info` dan menguji identity GDC sebelum mengaktifkan metode tersebut untuk produksi.

## Rencana rollout

1. Terapkan migration `230_20261213170000_transport_qris_admin_source.sql` pada staging.
2. Isi `admin_payment_info` dengan MID dan account number GDC staging yang benar.
3. Jalankan satu booking ojek QRIS dan satu booking kurir QRIS dengan nominal kecil.
4. Cocokkan request Generate dengan `partnerReferenceNo`, nominal, currency, merchant ID, dan account number.
5. Scan QR menggunakan wallet yang tersedia di sandbox, lalu cek Query dan perubahan status target.
6. Uji retry ganda, refresh halaman, timeout, nominal mismatch, dan hasil provider `06`.
7. Jalankan reconciliation manual untuk transaksi `UNKNOWN` sebelum production rollout.
8. Aktifkan QRIS transport hanya setelah bukti settlement dan ledger tersimpan.

## Perubahan yang diimplementasikan

- Memperbaiki allow-list dan urutan validasi action pada `gdc-qris-mpm`.
- Menambahkan flow `transport_create` dan `transport_status`.
- Menambahkan tabel dan settlement RPC `transport_qris_mpm_payments`.
- Mengubah booking ojek dan kurir QRIS agar masuk ke halaman pembayaran.
- Menambahkan halaman QRIS transport dengan polling status.
- Menghapus ketergantungan assignment transport QRIS pada akun GDC per-kurir.
- Mengganti identity hardcoded preview dengan environment variable sandbox test-only.
- Menambahkan client parser untuk respons QRIS transport.

## Validasi lokal

Test kontrak QRIS yang relevan lulus: 29 test dari 4 file. `pnpm build` lulus. `pnpm validate:migrations` lulus dengan peringatan duplicate deployment number yang sudah ada di repository.

`pnpm validate:db-bootstrap` masih gagal karena repository memiliki bundle manifest historis yang merujuk 138 file archive yang tidak tersedia dan daftar file bootstrap aktual tidak sama dengan manifest. Script build bundle menolak regenerasi untuk mencegah hilangnya migration historis. Ini adalah blocker repository yang harus diselesaikan sebelum bundle baru diregenerasi secara resmi.

## Referensi

[1]: https://neo-docs.gdc.co.id/documentation "GDC Neo documentation"
