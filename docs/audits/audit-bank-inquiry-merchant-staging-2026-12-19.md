# Audit kesiapan bank inquiry merchant — staging

Branch `staging` memiliki implementasi bank inquiry merchant yang sesuai dengan kontrak request Neo pada level source code dan kontrak test. Alur ini sudah menggunakan konteks customer B2B2C server-side, mencocokkan hasil rekening sebelum menyimpan status verifikasi, dan tidak menjalankan transfer. Validasi provider langsung masih bergantung pada binding B2B2C serta secret GDC yang terpasang di environment staging.

**Tanggal audit:** 19 Desember 2026  
**Repository:** `bonangpanjinur/Sadesa-fix`  
**Branch:** `staging`  
**Commit branch saat audit awal:** `76ec64508cba19fb3b272792923f292b44372659`  
**Commit perbaikan B2B2C:** `25135770`

## Dasar kontrak Neo yang digunakan

Dokumentasi Neo mendefinisikan endpoint inquiry rekening sebagai `POST /v1.0/emoney/bank-account-inquiry`. Request wajib membawa `partnerReferenceNo`, `customerNumber`, `amount`, `beneficiaryAccountNumber`, dan `additionalInfo` yang berisi kode bank serta keterangan. Header transaksi mencakup `Authorization`, `Authorization-Customer`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, `CHANNEL-ID`, dan `X-Signature`. [1]

Dokumentasi juga menyatakan bahwa inquiry dapat gagal jika akun customer belum premium, melewati batas transaksi, atau diblokir. Kondisi tersebut harus dipetakan sebagai kegagalan inquiry dan tidak boleh dilanjutkan menjadi transfer. [1]

## Temuan audit

### 1. Konteks B2B2C sudah dipakai pada inquiry merchant

`merchant_account_inquiry` dan `merchant_payout_destination_inquiry` memuat konteks customer melalui `getGdcB2b2cCustomerContext(admin)`. Access token customer dikirim ke adapter SNAP sebagai `Authorization-Customer`. Nomor ponsel binding digunakan sebagai `customerNumber`, sedangkan `deviceId` dikirim pada `additionalInfo`.

Token B2B2C dan refresh token disimpan dalam bentuk ciphertext pada server. Helper menggunakan AES-GCM dan refresh lock untuk mencegah rotasi token bersamaan. Browser merchant tidak menerima access token, refresh token, private key, atau client secret.

### 2. Validasi rekening dilakukan sebelum status verifikasi disimpan

Server hanya memproses merchant yang memiliki `user_id` sesuai sesi, berstatus `ACTIVE`, dan memiliki `registration_status` `APPROVED`. Data input harus memiliki nama bank, nomor rekening numerik dengan panjang maksimal 50 digit, dan nama pemilik rekening.

Kode bank harus berasal dari katalog bank GDC. Server menolak bank yang tidak ditemukan atau nama bank tersimpan tidak sama dengan nama katalog resmi.

Response inquiry harus memiliki response code `2004200`. Server juga mencocokkan partner reference, nomor rekening, kode bank, mata uang `IDR`, nominal `10.000`, dan nama beneficiary. Status `bank_account_verified_at` hanya ditulis setelah seluruh pemeriksaan tersebut berhasil.

Update database menggunakan pencocokan ulang terhadap data rekening yang sedang tersimpan. Jika rekening berubah selama proses inquiry, update ditolak dan merchant diminta menyimpan ulang sebelum mencoba verifikasi kembali.

### 3. Inquiry tidak memicu transfer

Kedua aksi merchant menggunakan endpoint `bank-account-inquiry`. Kode jalurnya tidak memanggil `transfer-bank`. Response sukses hanya mengembalikan status konfirmasi, nama beneficiary, bank, kode bank, dan waktu verifikasi.

Jalur inquiry tujuan payout juga mengembalikan nomor rekening yang sudah dimask. Jalur settlement menyimpan waktu verifikasi dan kode bank pada record merchant.

### 4. UI `/merchant/settings` sudah memiliki guard operasional

Halaman pengaturan toko memuat katalog bank dari aksi `bank_list`. Tombol verifikasi dinonaktifkan jika katalog gagal dimuat, data rekening belum disimpan, field rekening belum lengkap, atau inquiry sedang berjalan.

Merchant mendapat pesan ketika data rekening belum disimpan, bank tersimpan tidak lagi cocok dengan katalog GDC, daftar bank gagal dimuat, atau hasil inquiry belum dapat dikonfirmasi. UI menjelaskan bahwa proses verifikasi hanya inquiry dan tidak mengirim transfer.

### 5. Hardening yang diterapkan pada branch `staging`

Helper token B2B2C sekarang memvalidasi ulang `mobile_number` dengan format customer Indonesia `628...`, `device_id` sebagai UUIDv4, dan hasil dekripsi access token sebagai string non-kosong pada setiap jalur context, refresh, dan token langsung. Binding yang rusak atau ciphertext kosong akan fail-closed sebelum request inquiry ke provider dibuat.

Contract test authorization juga mencakup regresi untuk validasi binding malformed, pemeriksaan log secret-safe, dan memastikan no-transfer assertion diterapkan pada fungsi inquiry merchant.

## Hasil pengujian

| Pemeriksaan | Hasil |
|---|---|
| Kontrak `src/test/gdcBankCatalog.contract.test.ts` | Lulus, 6/6 test |
| Kontrak `src/test/gdcPayoutAuthorization.contract.test.ts` | Lulus, 6/6 test |
| Verifikasi penggunaan B2B2C pada dua aksi inquiry merchant | Lulus secara statis |
| Pencocokan response rekening, bank, nominal, dan nama | Ada pada source dan kontrak test |
| `git diff --check` | Berhasil setelah hardening |
| `pnpm build` | Berhasil setelah hardening |
| Status branch | Perubahan siap di-commit ke `staging` |
| Provider sandbox inquiry langsung | Belum dijalankan |

Build produksi frontend berhasil. Seluruh 12 contract test bank inquiry dan authorization lulus setelah hardening branch staging.

## Status keamanan dan fail-closed

Inquiry membutuhkan sesi pengguna yang valid. Akses ke data merchant dibatasi berdasarkan kepemilikan merchant dan status merchant. Kredensial SNAP serta token B2B2C tidak diletakkan di halaman `/merchant`.

Kegagalan pemuatan merchant, kegagalan katalog bank, kegagalan token B2B2C, timeout provider, response provider yang tidak cocok, dan mismatch nama diperlakukan sebagai error. Status verifikasi tidak disimpan pada kondisi tersebut.

Ketiadaan binding B2B2C aktif menyebabkan helper berhenti sebelum request inquiry dikirim. Kondisi ini mencegah request provider memakai customer number sumber lama yang tidak sesuai kontrak B2B2C.

## Prasyarat runtime staging

Agar inquiry dapat diuji end-to-end di staging, operator perlu memastikan hal berikut tersedia:

- Migrasi tabel `gdc_b2b2c_bindings` sudah diterapkan.
- Tersedia satu binding dengan status `BOUND`.
- `mobile_number` dan `device_id` binding sesuai data customer yang didaftarkan pada GDC.
- Access token dan refresh token B2B2C tersimpan sebagai ciphertext.
- `GDC_PAYOUT_AUTH_ENCRYPTION_KEY` berisi key base64 32 byte.
- Credential SNAP GDC dan `GDC_CHANNEL_ID` sudah valid.
- Akun customer memenuhi syarat premium dan limit inquiry dari provider.
- Tersedia rekening sandbox positif dan rekening sandbox negatif untuk uji nama, kode bank, dan status akun.

## Checklist uji staging berikutnya

1. Jalankan inquiry positif dari `/merchant/settings` dengan rekening sandbox yang disetujui GDC.
2. Pastikan response menampilkan nama beneficiary yang benar dan kolom verifikasi tersimpan.
3. Ubah satu digit nomor rekening, lalu pastikan inquiry gagal dan status verifikasi tidak berubah menjadi valid.
4. Uji nama pemilik yang tidak cocok, lalu pastikan server mengembalikan error mismatch.
5. Uji merchant yang belum `ACTIVE` atau belum `APPROVED`, lalu pastikan request ditolak sebelum provider dipanggil.
6. Uji binding B2B2C tidak tersedia, lalu pastikan inquiry berhenti tanpa mengirim request transaksi provider.
7. Uji timeout atau response provider yang tidak lengkap, lalu pastikan UI menampilkan error yang aman dan tidak menyimpan status verifikasi.
8. Pastikan log tidak memuat access token, refresh token, nomor rekening penuh, atau private key.

## Kesimpulan

Branch `staging` siap untuk tahap uji provider sandbox terkontrol pada fitur bank inquiry merchant. Implementasi source sudah mengikuti kebutuhan header dan body B2B2C Neo, menerapkan validasi beneficiary, dan memisahkan inquiry dari transfer. Status siap produksi belum ditetapkan sampai binding customer B2B2C, konfigurasi secret, dan skenario positif-negatif sandbox berhasil diuji di environment staging.

## References

[1]: https://neo-docs.gdc.co.id/documentation#terminologies "Neo GDC API Documentation — Inquiry Bank Account and Bank Account Inquiry"
