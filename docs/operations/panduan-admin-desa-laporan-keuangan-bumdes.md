# Panduan Admin Desa: Laporan Keuangan BUMDes

## Tujuan

Panduan ini menjelaskan cara menggunakan fitur **Laporan BUMDes** untuk memantau nilai order, status pembayaran, transaksi toko, serta rekonsiliasi finansial BUMDes dalam satu desa.

Fitur ini bersifat **baca-saja**. Admin Desa dapat memantau dan mengunduh data laporan, tetapi tidak dapat melakukan payout, mengubah saldo, mengubah transaksi, atau mengedit data order dari halaman ini.

> **Penting:** angka utama pada laporan disebut **Nilai order tercatat**. Angka ini menjumlahkan kolom `total` pada order sesuai periode dan filter. Nilai tersebut bukan otomatis pendapatan, omzet bersih, settlement rekening, komisi, atau saldo yang dapat ditarik.

## Perbedaan dengan Laporan Keuangan Desa

Terdapat dua menu yang namanya mirip:

- **Laporan Keuangan** (`/desa/laporan-keuangan`) adalah laporan keuangan desa umum.
- **Laporan BUMDes** (`/desa/bumdes/reports`) adalah laporan transaksi dan rekonsiliasi toko BUMDes yang berada dalam scope desa yang sedang dikelola.

Panduan ini khusus untuk menu kedua, yaitu **Laporan BUMDes**.

## Prasyarat akses

1. Akun harus memiliki role `admin_desa` atau `admin` dengan kewenangan Admin Desa.
2. Akun harus terhubung ke desa melalui keanggotaan `user_villages`.
3. Toko yang ingin dipantau harus ditandai sebagai merchant BUMDes dan terhubung ke desa tersebut.
4. Migration laporan BUMDes dan rekonsiliasi sudah diterapkan pada database. Bundle yang terkait adalah:
   - `188_20261126161500_bumdes_financial_read_only_reporting.sql`
   - `192_20261127110000_bumdes_financial_reconciliation.sql`

Akses laporan selalu dibatasi oleh server ke desa yang ditugaskan kepada akun. Memilih atau mengirim ID toko dari desa lain tidak memperluas scope laporan.

## Membuka laporan BUMDes

1. Masuk ke SaDesa menggunakan akun Admin Desa.
2. Pada sidebar, pilih **BUMDes**.
3. Pilih tab **Laporan**, atau buka alamat `/desa/bumdes/reports`.
4. Pastikan subtitle halaman menunjukkan konteks **BUMDes · [nama desa]**.

Pada halaman BUMDes tersedia tab lain seperti **Ringkasan**, **Pesanan**, **Produk**, **Toko & Pedagang**, dan **Transaksi**. Tab **Transaksi** memakai sumber data dan filter yang sama, tetapi menampilkan daftar order; tab **Laporan** menampilkan grafik, rekap, dan rekonsiliasi.

## Mengatur periode laporan

Saat halaman dibuka, periode awal adalah tanggal 1 bulan berjalan sampai tanggal hari ini.

- **Tanggal mulai:** batas awal periode.
- **Tanggal sampai:** batas akhir periode dan dihitung termasuk tanggal yang dipilih.
- Tanggal diproses berdasarkan zona waktu perangkat Admin Desa.
- Jika tanggal mulai lebih besar atau sama dengan tanggal akhir, halaman menampilkan peringatan dan laporan tidak dimuat.

Untuk laporan bulanan, pilih tanggal pertama dan terakhir bulan yang ingin diperiksa. Untuk perbandingan antarbulan, ekspor setiap periode secara terpisah agar file mudah direkonsiliasi.

## Menggunakan filter

Filter dapat dipakai bersama-sama dan memengaruhi ringkasan, daftar transaksi, serta file ekspor:

- **Toko / pedagang:** memilih satu toko BUMDes atau semua toko.
- **Cari nomor pesanan atau toko:** pencarian berdasarkan ID order atau nama toko.
- **Status order:** misalnya Baru, Diproses, Terkirim, Selesai, Dibatalkan, Ditolak, atau Dikembalikan.
- **Status pembayaran:** misalnya Berhasil/tercatat lunas, Tertunda, Menunggu transfer, Belum dibayar, Gagal, Kedaluwarsa, Dikembalikan, atau Bayar di tempat.
- **Metode pembayaran:** pilihan yang tersedia mengikuti data pada periode dan scope yang dipilih.

Setiap perubahan filter mengembalikan daftar ke halaman pertama. Pilih **Muat ulang** jika ingin mengambil data terbaru dari server.

## Membaca kartu ringkasan

Pada bagian atas laporan terdapat tiga metrik:

1. **Jumlah order** — jumlah order yang sesuai periode dan seluruh filter.
2. **Nilai order tercatat** — jumlah `total` order dalam hasil filter.
3. **Order dengan status lunas** — jumlah order yang memiliki status pembayaran sumber `PAID`.

Kartu ringkasan tidak boleh dibaca sebagai laporan laba-rugi. Ongkir, biaya layanan, komisi, refund, settlement QRIS, dan saldo tidak otomatis sama dengan selisih dari kartu-kartu tersebut.

## Membaca halaman Laporan

### Grafik order per bulan

Grafik mengelompokkan jumlah order berdasarkan `created_at` dalam zona waktu perangkat. Grafik menunjukkan **volume order**, bukan pendapatan.

### Item pada order selesai

Bagian **Item pada order DONE / COMPLETED** menampilkan hingga 10 produk teratas berdasarkan jumlah unit pada order berstatus selesai. Kolom yang ditampilkan:

- Produk dan toko.
- Jumlah unit.
- Jumlah order.
- Subtotal item tercatat.

Subtotal item adalah nilai yang tersimpan pada item order, bukan pendapatan bersih setelah biaya atau komisi.

### Rekap berdasarkan kelompok

Laporan juga memuat rekap:

- Per toko/pedagang.
- Per status pembayaran.
- Per status order.
- Per metode pembayaran.
- Rekap order per bulan.

Gunakan rekap per toko untuk membandingkan aktivitas antarunit BUMDes. Gunakan rekap status pembayaran dan status order untuk menemukan order yang perlu ditindaklanjuti, bukan untuk menyimpulkan bahwa seluruh nilai order sudah masuk rekening.

## Membaca rekonsiliasi finansial

Panel **Rekonsiliasi finansial read-only** hanya menampilkan komponen yang memiliki sumber data pendukung. Komponen yang tersedia dapat mencakup:

- **Pembayaran terkonfirmasi:** order `PAID`, ditambah kondisi COD tertentu yang selesai.
- **QRIS settled gross:** nilai gross event QRIS GDC dengan status `SETTLED`.
- **QRIS settled net:** nilai net event QRIS GDC dengan status `SETTLED`.
- **QRIS review:** event QRIS yang masih berstatus review.
- **Refund disetujui:** refund yang sudah approved.
- **Refund selesai:** nominal settlement refund berstatus completed.
- **Biaya platform terkumpul:** biaya platform dengan status collected, paid, settled, atau completed.
- **Komisi tercatat:** komisi yang sudah tercatat pada payout ledger.
- **Ledger credit tercatat:** credit yang tercatat pada payout ledger.

Setiap kartu memiliki status sumber data, misalnya **Tersedia**, **Tidak ada event**, atau **Belum ada entry ledger**. Status “tidak ada data” tidak boleh diubah menjadi angka nol secara manual atau dianggap sebagai bukti bahwa transaksi tidak pernah terjadi.

### Temuan yang perlu ditinjau

Panel rekonsiliasi menandai kondisi berikut:

- **Selisih payment–QRIS:** indikasi cakupan metode pembayaran berbeda atau data belum lengkap; bukan selisih kas final.
- **Order QRIS tanpa event settled:** order QRIS yang belum memiliki event settled authoritative.
- **Refund belum selesai:** refund approved yang belum memiliki settlement completed.

Jika ada temuan, simpan periode dan filter yang digunakan, lalu koordinasikan dengan pengelola keuangan atau administrator platform. Jangan mengubah status pembayaran secara manual hanya untuk menghilangkan temuan.

## Kebijakan payout

Laporan dapat menampilkan status kebijakan payout BUMDes, tetapi halaman ini tidak menyediakan aksi payout. Penerima hukum, rekening tujuan, approval, hold, dan rekonsiliasi payout memerlukan keputusan serta alur terpisah.

Admin Desa tidak boleh menyimpulkan bahwa **Ledger credit tercatat** berarti dana sudah tersedia untuk ditarik. Gunakan alur payout resmi dan approval yang berlaku jika fitur tersebut telah disetujui dan diaktifkan.

## Mengekspor laporan

### Ekspor transaksi CSV

1. Atur periode dan filter terlebih dahulu.
2. Pilih **Ekspor CSV**.
3. File akan berisi order yang sesuai filter, termasuk:
   - nomor pesanan;
   - waktu order dalam format ISO;
   - toko/pedagang;
   - status order;
   - status dan metode pembayaran;
   - nilai order tercatat;
   - status QRIS;
   - nominal QRIS tercatat;
   - status dan waktu event ledger QRIS;
   - akhiran referensi pembayaran yang dimasking.
4. Nama file mengikuti pola `bumdes-transaksi-[tanggal mulai]-[tanggal sampai].csv`.

Ekspor transaksi dibatasi maksimal 5.000 baris. Jika hasil lebih besar, persempit periode, pilih toko tertentu, atau tambahkan filter sebelum mengunduh.

### Ekspor rekonsiliasi

1. Atur periode dan toko jika diperlukan.
2. Pilih **Ekspor rekonsiliasi**.
3. File berisi nilai rekonsiliasi, status sumber data, selisih payment–QRIS, serta definisi setiap komponen.
4. Nama file mengikuti pola `bumdes-rekonsiliasi-[tanggal mulai]-[tanggal sampai].csv`.

Simpan file ekspor dengan periode, nama desa, dan nama pemeriksa. File tersebut dapat digunakan sebagai bahan pemeriksaan internal, tetapi bukan pengganti laporan akuntansi resmi atau rekening koran.

## Alur pemeriksaan bulanan

1. Pilih tanggal awal dan akhir bulan yang akan ditutup.
2. Tinjau jumlah order dan nilai order tercatat.
3. Bandingkan rekap per toko dengan catatan operasional masing-masing toko.
4. Periksa order dengan status pembayaran tertunda, gagal, belum dibayar, atau dikembalikan.
5. Tinjau QRIS settled, QRIS review, order QRIS tanpa event settled, dan selisih payment–QRIS.
6. Periksa refund approved yang belum selesai.
7. Periksa biaya platform, komisi, dan ledger credit jika status sumber tersedia.
8. Ekspor CSV transaksi dan CSV rekonsiliasi.
9. Catat temuan, periode, filter, dan tindak lanjut tanpa mengubah histori transaksi.
10. Minta verifikasi pengelola keuangan sebelum menyatakan periode telah direkonsiliasi.

## Troubleshooting

### Laporan tidak dapat dimuat

1. Pilih **Coba lagi** atau **Muat ulang**.
2. Periksa koneksi internet dan sesi login.
3. Pastikan akun masih terhubung ke desa.
4. Pastikan migration laporan BUMDes sudah diterapkan.
5. Jika error tetap muncul, kirimkan nama desa, akun, waktu kejadian, URL, dan tangkapan layar kepada administrator platform.

### Muncul pesan akun belum terhubung ke desa

Akun belum memiliki relasi desa yang dapat dibaca sistem. Minta administrator memperbaiki assignment `user_villages`; jangan mencoba mengganti parameter desa dari URL.

### Pilihan toko kosong atau tidak lengkap

Daftar toko hanya memuat merchant dengan `is_bumdes = true` dan `village_id` yang sama dengan desa Admin Desa. Periksa status dan keterkaitan toko. Error daftar toko tidak memperluas data laporan, karena scope tetap ditegakkan di server.

### Rekonsiliasi belum tersedia

Sumber daftar transaksi dapat tetap tersedia walaupun panel rekonsiliasi gagal dimuat. Periksa penerapan migration rekonsiliasi Fase 4 dan ulangi pemuatan. Jangan menganggap panel yang gagal sebagai angka nol.

### Ekspor ditolak karena terlalu banyak baris

Tambahkan filter toko, status, metode pembayaran, atau perkecil periode. Batas satu kali ekspor adalah 5.000 baris.

### Nilai laporan berbeda dari saldo atau rekening

Periksa definisi angka terlebih dahulu. **Nilai order tercatat**, **pembayaran terkonfirmasi**, **QRIS settled net**, **komisi tercatat**, dan **ledger credit** berasal dari sumber serta status yang berbeda. Rekonsiliasi dengan settlement dan rekening menggunakan laporan finansial yang memang disetujui untuk tujuan tersebut.

## Checklist sebelum laporan dibagikan

- [ ] Periode dan zona waktu sudah dicatat.
- [ ] Scope desa sudah benar.
- [ ] Toko yang dipilih sudah sesuai, atau sengaja menggunakan semua toko.
- [ ] Status order dan status pembayaran sudah diperiksa.
- [ ] Nilai order tercatat tidak disebut sebagai pendapatan bersih.
- [ ] QRIS review dan order QRIS tanpa event settled sudah ditinjau.
- [ ] Refund approved yang belum selesai sudah dicatat.
- [ ] Status sumber data pada panel rekonsiliasi sudah diperiksa.
- [ ] Tidak ada kesimpulan payout hanya berdasarkan ledger credit.
- [ ] CSV transaksi dan/atau rekonsiliasi disimpan dengan nama periode yang jelas.
- [ ] Temuan memiliki penanggung jawab dan tindak lanjut.

## Referensi teknis internal

- Route laporan BUMDes: `/desa/bumdes/reports`
- Route transaksi BUMDes: `/desa/bumdes/transactions`
- Halaman frontend: `src/pages/desa/DesaBumdesFinancialPage.tsx`
- Helper ekspor: `src/lib/bumdesFinancialReport.ts`
- RPC laporan transaksi: `admin_desa_bumdes_financial_report`
- RPC rekonsiliasi: `admin_desa_bumdes_financial_reconciliation`
- Migration laporan baca-saja: `supabase/bootstrap/188_20261126161500_bumdes_financial_read_only_reporting.sql`
- Migration rekonsiliasi: `supabase/bootstrap/192_20261127110000_bumdes_financial_reconciliation.sql`
