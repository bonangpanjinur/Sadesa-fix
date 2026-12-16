# Rencana perbaikan QRIS, saldo, dan komisi Ojek SaDesa

**Status:** commit `cce499d0` sudah dipush ke branch `fix/courier-qris-topup-security` dan masuk ke `staging` melalui PR #77. Migration belum diterapkan ke database; konfigurasi QRIS pusat tetap nonaktif.

## Keputusan desain

QRIS MPM pusat SaDesa dipakai untuk top-up saldo komisi kurir. Setiap permintaan membuat intent, partner reference, dan idempotency key tersendiri. Ledger tetap mencatat pemilik saldo sebagai kurir, walaupun dana diterima pada akun merchant pusat.

Rp10.000 ditetapkan sebagai minimum satu kali top-up. Angka ini bukan saldo minimum yang wajib tersisa sebelum menerima order. Kebijakan saldo tersedia, reservasi komisi, dan larangan saldo negatif perlu diselesaikan terpisah sebelum peluncuran komisi otomatis.

Pembayaran tarif perjalanan Ojek sementara hanya tunai. QRIS tarif baru boleh dibuka setelah ada payment intent ride, settlement, rekonsiliasi, dan bukti penerimaan uang yang terhubung ke `ride_id`.

Konfigurasi akun QRIS pusat dipisahkan dari `admin_payment_info` dan akun QRIS merchant/kurir yang sudah ada. Nilai konfigurasi tidak aktif sampai admin memverifikasi mapping penyedia dan mengaktifkannya dengan alasan yang tercatat di audit log.

## Temuan audit yang menjadi dasar

Edge Function `gdc-qris-mpm` sebelumnya menolak action `courier_topup_*` dari allowlist dan mengharuskan `order_id` sebelum menjalankan cabang top-up. Action pembayaran jasa juga berisiko terkena validasi order yang sama. Top-up meminta QRIS per kurir, bukan akun merchant pusat, dan nominal minimumnya masih Rp1.000.

RPC generik `courier_post_commission_debit` tersedia bagi role `authenticated`. Validasi pemilik akun saja tidak cukup, karena kurir tidak boleh membuat kredit top-up, refund, atau penyesuaian saldo sendiri. Settlement harus menjadi satu-satunya jalur kredit top-up otomatis.

Hasil generate QR yang tidak pasti berisiko menimbulkan QR duplikat jika aplikasi mengulang permintaan. Top-up belum memakai request key dari klien dan tidak memiliki aturan yang cukup untuk mempertahankan satu intent aktif per kurir.

UI booking Ojek menawarkan QRIS, tetapi alur pembayaran ride belum mempunyai QR per perjalanan atau settlement yang mengubah status pembayaran menjadi `PAID`. Status `COMPLETED` juga tidak membuktikan uang tunai diterima. Kebijakan batas utang dan trigger komisi tidak menyediakan reservasi saldo untuk order yang sudah diterima.

## Perubahan yang sudah disiapkan

### Edge Function dan idempotensi top-up

`supabase/functions/gdc-qris-mpm/index.ts` kini memasukkan action service dan top-up ke allowlist. Cabang-cabang tersebut dijalankan sebelum validasi `order_id`. Top-up meneruskan `request_key` ke RPC pembuat intent dan memeriksa ulang bahwa intent milik kurir yang sedang login.

Nominal di bawah Rp10.000 ditolak di Edge Function dan database. Jika hasil generate tidak definitif, intent disimpan sebagai `UNKNOWN`; fungsi tidak membuat QR pengganti. Jika provider reference tersedia, permintaan cek status dapat meng-query transaksi yang sama dan menyelesaikan pembayaran yang cocok. Jika reference tidak tersedia, respons mempertahankan `topup_id` dan mengarahkan kasus ke rekonsiliasi admin.

### Migration keamanan dan pembayaran

`supabase/bootstrap/230_20261210114000_courier_qris_topup_security_and_cash_only_ride.sql` menambahkan konfigurasi penerima pusat yang nonaktif secara default. RPC admin memeriksa `is_admin()`, meminta alasan, dan mencatat perubahan tanpa menuliskan nomor rekening ke payload audit.

Migration menambahkan request key unik per kurir, membatasi satu intent aktif lewat RPC yang memakai advisory lock, menutup akses role klien ke penulis ledger generik, dan memvalidasi tanda serta referensi mutasi. Penggunaan ulang idempotency key untuk payload ledger berbeda ditolak. Penyesuaian admin memakai RPC tersendiri dan audit log.

Settlement top-up hanya menerima role service. Settlement memeriksa top-up, partner reference, provider reference, jumlah, dan status. Pembayaran yang terlambat setelah status terminal menjadi `PAID_REVIEW` tanpa kredit otomatis. Status ini dan `UNKNOWN` menahan pembuatan intent baru sampai kasus selesai.

RPC ride menolak metode selain `CASH`. Trigger database juga menolak QRIS pada insert atau perubahan metode, sehingga pembatasan tetap berlaku di luar UI.

### UI dan tes

`CourierDepositPage` menampilkan minimum Rp10.000, memakai request key UUID yang dipertahankan saat retry, mem-poll status `UNKNOWN` bila perlu, dan memperingatkan agar pengguna tidak membayar ulang. Tombol pembuatan intent dinonaktifkan selama ada top-up aktif atau kasus `PAID_REVIEW`.

`RideBookingPage` hanya menampilkan pembayaran tunai dan selalu mengirim `CASH`. Tes kontrak finansial dan pickup landmark diselaraskan. Tes baru `courierQrisTopupSecurity.contract.test.ts` memeriksa izin ledger, idempotensi, konfigurasi pusat, dispatch tanpa `order_id`, `UNKNOWN`, dan cash-only ride. Manifest bootstrap sudah ditambah dengan hash migration 230.

## Pekerjaan yang wajib sebelum peluncuran

### P0 — validasi migration dan konfigurasi QRIS

Jalankan migration pada database staging yang berisi salinan skema dan data representatif. Verifikasi signature RPC, role grants aktual, trigger, constraint status, fungsi audit, serta rollback transaksional jika insert audit gagal. Periksa jumlah top-up aktif lama dan status di luar himpunan baru sebelum menerapkan migration.

Pastikan akun GDC yang digunakan memang disetujui untuk menerima top-up saldo komisi. Admin harus menguji nominal, partner reference, query status, nominal settlement, dan identitas penerima pada sandbox. Jangan mengaktifkan konfigurasi pusat hanya karena migration berhasil.

Buat layar atau prosedur operasional admin untuk membaca dan mengubah konfigurasi pusat melalui RPC admin. Jangan memberi akses baca tabel langsung kepada `authenticated`; jangan memasukkan secret provider ke tabel konfigurasi.

### P0 — rekonsiliasi `UNKNOWN` dan `PAID_REVIEW`

Tambahkan worker berkala yang mengikutkan `courier_qris_topups`, bukan hanya order merchant dan pembayaran jasa. Worker harus memproses `UNKNOWN` dengan reference yang tersedia dan mengunci state saat settlement.

Buat prosedur review admin untuk hasil generate yang tidak mengembalikan provider reference, pembayaran yang datang setelah `FAILED` atau `EXPIRED`, dan nominal yang berbeda. Keputusan review harus menyimpan bukti provider, alasan, operator, waktu, dan hasil. Jangan mengkredit saldo hanya dari klaim klien.

### P1 — saldo tersedia dan reservasi komisi

Pisahkan saldo ledger, komisi yang direservasi, utang, dan pendapatan yang dapat ditarik. Saat Ojek menerima ride atau kurir menerima delivery, tahan estimasi komisi di database dengan lock per kurir. Saat selesai, hitung ulang terhadap tarif final dan policy snapshot, debit sesuai nilai final, lalu lepaskan sisa reserve. Saat batal, lepaskan reserve.

Cegah dua pekerjaan yang berjalan bersamaan memakai saldo yang sama. Tolak penyelesaian jika saldo tersedia tidak cukup untuk komisi final. Uji retry completion, top-up duplikat, dua order bersamaan, ride dan delivery bersamaan, pembatalan, refund, serta perubahan tarif.

### P1 — bukti pembayaran tunai dan policy komisi

Simpan konfirmasi penerimaan tarif tunai secara terpisah dari status perjalanan. Catat nilai final, jumlah diterima, waktu, pelaku, dan jalur sengketa. Jangan mengkredit payout wallet dari uang tunai yang sudah diterima Ojek kecuali ada settlement SaDesa yang benar-benar membayar dana tersebut.

Pilih satu policy komisi server-side dan simpan versi policy serta basis tarif pada transaksi. Selaraskan tampilan admin, trigger komisi, ledger, dan laporan agar satu perubahan policy mengubah perhitungan yang sama.

### P2 — tampilan operasional dan rekonsiliasi

Tambahkan pencarian admin berdasarkan `topup_id`, `partner_reference_no`, `provider_reference`, `ride_id`, dan `ledger_entry_id`. Tampilkan status `CREATING`, `PENDING`, `UNKNOWN`, `PAID`, `PAID_REVIEW`, `FAILED`, dan `EXPIRED` secara konsisten.

Di tracking ride, tampilkan tarif quote/final, metode dan status pembayaran, komisi, reserve, serta saldo sebelum/sesudah. Jangan menampilkan perjalanan selesai sebagai bukti pembayaran.

## Kriteria penerimaan

- Klien tanpa sesi tidak dapat membuat atau membaca top-up milik kurir.
- Kurir terverifikasi dapat meminta top-up minimal Rp10.000 dengan request key yang sama tanpa membuat pembayaran kedua.
- Konfigurasi pusat kosong atau nonaktif selalu menolak intent baru.
- Role `authenticated` tidak dapat memanggil writer ledger generik atau membuat mutasi kredit langsung.
- Settlement membandingkan identitas dan nominal provider, mencatat kredit satu kali, dan tidak mengkredit `PAID_REVIEW`.
- Hasil generate yang ambigu tidak menerbitkan QR baru; status provider dengan reference yang tersedia dapat direkonsiliasi.
- UI Ojek tidak menawarkan QRIS tarif dan database menolak QRIS tarif dari jalur lain.
- Tes terpilih, type-check/build, migration validation, dan pemeriksaan grants staging lulus sebelum rollout.

## Urutan verifikasi dan rilis

1. Jalankan tes kontrak top-up, service QRIS, booking ride, dan kebijakan finansial.
2. Jalankan lint/type-check dan build React, serta lint/cek tipe Edge Function dengan tool Deno yang digunakan repository.
3. Jalankan validasi migration dan bootstrap. Validator bootstrap saat ini sudah gagal pada baseline karena cakupan/urutan bundle lama tidak lengkap; migration baru harus tetap terdaftar tanpa merombak bundle historis yang tidak terkait.
4. Periksa seluruh SQL pada staging dan verifikasi grants, RLS, status intent aktif, log audit, serta settlement duplikat.
5. Uji end-to-end provider di sandbox dan rekonsiliasi transaksi yang dibiarkan `UNKNOWN`.
6. Aktifkan penerima pusat setelah pemilik produk, tim finance, dan provider menyetujui model settlement.
7. Pantau ledger dan rekonsiliasi harian sebelum memperluas penggunaan.

Migration belum diterapkan ke staging atau produksi. Perubahan kode sudah masuk ke branch `staging` melalui PR #77, tetapi rollout dan aktivasi QRIS belum dilakukan.
