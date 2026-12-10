# Kesiapan integrasi Neo/GDC Payment Gateway

## Kesimpulan

Repository `Sadesa-fix` sudah memuat implementasi server untuk kelima fitur yang diminta. Alur QRIS MPM dan payout bank memiliki UI merchant serta admin, sedangkan token dikelola backend dan riwayat transaksi provider hanya tersedia untuk admin. Kesiapan produksi belum bisa dinyatakan: konfigurasi Supabase, secrets, deployment Edge Functions, migrasi yang telah diterapkan, serta UAT provider tidak terverifikasi dari source code.

Perbaikan kode yang dilakukan: request Transaction History List sekarang mengirim `additionalInfo.status: ""`, sebagaimana contoh SNAP Neo dan kontrak field yang didokumentasikan. Tes kontraknya turut diperbarui. Perubahan berada di `supabase/functions/gdc-payout/index.ts` dan `src/test/gdcTransactionHistoryAdmin.contract.test.ts`.

## Pemetaan fitur

1. **Access Token — backend siap secara kode; admin dan merchant tidak mengelola token.** `supabase/functions/_shared/gdcSnap.ts` membuat token B2B secara otomatis, menyimpannya sementara di memory runtime, dan membaca client key, secret, private key, partner ID serta channel ID dari environment Edge Function. UI merchant tidak menerima token. Admin juga tidak memiliki form token, sesuai pemisahan secret server-side. Operator tetap perlu memasang dan menguji secrets pada environment yang benar. Belum ada bukti token berhasil diperoleh dari Supabase target.

2. **Transaction History List — admin tersedia; merchant tidak memiliki riwayat akun GDC provider.** Route `/admin/gdc-transaction-history` memberi admin tampilan riwayat akun GDC yang read-only, dengan detail provider, filter tanggal/jenis, pagination, loading/error/empty states. Merchant Finance menunjukkan order dan ledger Sadesa, bukan statement akun GDC. Ini memisahkan laporan transaksi merchant dari riwayat akun partner. Backend membatasi rentang tanggal dan halaman serta memeriksa referensi detail. Saya memperbaiki field status kosong yang diwajibkan dalam contoh request Neo SNAP. Admin masih belum memiliki filter status dan daftar dibatasi maksimal 20 halaman.

3. **Bank Account Inquiry — tersedia pada merchant dan admin.** Merchant dapat memverifikasi rekening settlement yang tersimpan dan memeriksa rekening tujuan payout. Admin dapat meminta inquiry saat memproses withdrawal; server mengulang pemeriksaan dan mencocokkan bank, nomor rekening, nama penerima, mata uang serta nominal sebelum transfer. Namun catatan staging di `docs/operations/gdc-payout-adapter-runbook.md` menyebut `GDC_PAYOUT_CUSTOMER_NUMBER` belum tersedia sehingga inquiry terdahulu gagal sebelum mencapai Neo. Uji sandbox positif dan negatif serta konfirmasi biaya/limit inquiry masih diperlukan.

4. **Transfer Bank — alur pengajuan merchant dan pemrosesan admin sudah ada; belum terbuka secara default.** Merchant menyimpan rekening bank terverifikasi dan mengajukan payout. Admin dapat menyetujui atau menolak, menjalankan transfer melalui Edge Function, lalu merekonsiliasi hasil provider. Gerbang withdrawal dan transfer GDC ditutup secara default di database, dan alur maker-checker serta one-attempt mencegah transfer ulang secara otomatis untuk hasil yang ambigu. Tidak ada bukti gerbang telah diaktifkan, function telah dideploy, atau transfer sandbox sudah lulus. Aktivasi memerlukan konfigurasi serta persetujuan operasional yang terpisah.

5. **QRIS MPM Generate dan Query Payment — checkout merchant dan kontrol admin tersedia.** Aplikasi merchant dapat menampilkan QR dinamis dan memeriksa status pembayaran. Admin mengelola aplikasi, pemetaan akun/merchant GDC, aktivasi QRIS, dan pratinjau sandbox. Backend menggunakan nilai order dan mapping dari server; pembayaran baru diselesaikan setelah query provider cocok dengan referensi dan nominal. Rekonsiliasi terjadwal juga tersedia dalam source. UAT dua merchant, konfirmasi kebutuhan header `CHANNEL-ID`, pemasangan secrets, penerapan migrasi dan deployment worker/function belum terverifikasi.

## Perbaikan keamanan data rekening

Query antrean withdrawal admin sekarang tidak meminta `destination_account`, dan state browser tidak menyimpan nomor rekening penuh. Daftar, dialog detail, dan dialog tindakan menampilkan pesan bahwa nomor disembunyikan. Pencarian tetap mencakup nama merchant, nama penerima, dan provider, tetapi tidak lagi mencari nomor rekening. Inquiry dan transfer tetap mengirim `withdrawal_id` ke Edge Function; server membaca rekening penuh dari database untuk memprosesnya. Tes regresi memeriksa kontrak ini.

Validasi bootstrap sebelumnya gagal pada pemeriksaan urutan/coverage bundle terhadap manifest. Perbaikan batas data rekening tidak memerlukan perubahan database, jadi tidak ada file SQL atau manifest yang diubah. Status database target tetap harus diverifikasi melalui proses deployment yang berwenang.

## Validasi dan status perubahan

Tes regresi baru untuk memastikan query admin tidak mengambil `destination_account`: lulus. Build produksi `corepack pnpm@9.15.9 build`: lulus. Tes kontrak gabungan yang dijalankan menunjukkan 15 lulus dan satu gagal pada assertion lama di `merchantGdcPayoutSafety.contract.test.ts:19` yang mencari teks UI e-wallet; tes baru lulus dan komponen merchant tidak diubah. Tes `payoutUiMigration.contract.test.ts`: lulus. Pemeriksaan `git diff --check` dijalankan setelah perubahan.

Perbaikan awal telah di-commit dan di-push ke branch `main` pada commit `a86d0317`. Implementasi masking query admin dan revisi laporan saat ini hanya ada di working tree lokal; belum di-commit atau di-push. Tidak ada secrets, transaksi, saldo, migrasi, atau konfigurasi produksi yang diubah.

## Referensi

[1]: https://neo-docs.gdc.co.id/documentation "Neo GDC API Documentation"
