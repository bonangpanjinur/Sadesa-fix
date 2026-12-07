# Runbook adapter payout bank GDC

Dokumen GDC yang dirujuk untuk implementasi ini adalah [GDC API Documentation](https://neo-docs.gdc.co.id/documentation#terminologies), khususnya bagian B2B SNAP: **Bank Account Inquiry**, **Transfer Bank**, **Transaction History List**, dan **Transaction History Detail**.

## Kontrak API yang dipakai

| Operasi | Endpoint | Perilaku adapter |
| --- | --- | --- |
| Inquiry rekening | `POST /v1.0/emoney/bank-account-inquiry` | Dipanggil server-side saat Merchant memeriksa tujuan bank sebelum membuat withdrawal (nominal verifikasi IDR 10.000) dan diulang dari snapshot withdrawal sebelum Admin submit transfer (nominal transfer dari database). |
| Transfer bank | `POST /v1.0/emoney/transfer-bank` | Hanya menerima `withdrawal_id`; server mengambil nominal dan tujuan dari database, lalu mengirim referensi stabil berbasis UUID withdrawal. |
| Daftar transaksi | `POST /v1.0/transaction-history-list` | Rekonsiliasi berdasarkan account number/type, tipe `WITHDRAWAL`, dan hari pencatatan attempt. Ukuran halaman 25; rentang query harian tetap di bawah batas 7 hari GDC. |
| Detail transaksi | `POST /v1.0/transaction-history-detail` | Mencocokkan `partnerReferenceNo`, `referenceNo`, tipe, status, dan nominal sebelum settlement lokal. |
| Katalog bank | `GET /v1.0/bank/list` | Mengambil katalog SNAP dengan `responseCode=200B000`; hanya kode bank tiga digit yang dipakai untuk payout. |

GDC mendokumentasikan endpoint `GET /v1.0/bank/list` di bawah base URL SNAP `https://neo-sandbox-api.gdc.co.id/snap`, dengan bearer token, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature`; `CHANNEL-ID` tersedia sebagai header opsional. Endpoint legacy `/open/v1/api/bank` adalah API berbeda dan tidak boleh dipakai sebagai fallback untuk adapter SNAP ini. Jika katalog gagal dengan HTTP 502, periksa event log `GDC SNAP API GET request rejected`: adapter hanya mencatat path, status HTTP, response code yang tervalidasi, dan kategori penolakan; jangan mencatat atau menampilkan token, signature, secret, atau body respons mentah.

Semua request berjalan dari Supabase Edge Function dengan helper SNAP yang menandatangani request. Fungsi memerlukan sesi login; submit dan rekonsiliasi diwajibkan untuk Admin. Inquiry sebelum withdrawal memverifikasi bahwa user memiliki Merchant aktif dan disetujui, serta hanya mengembalikan hasil yang cocok dengan nama tujuan yang dimasukkan. Rahasia GDC dan service-role key tidak dikirim ke browser. Flow ini adalah B2B SNAP untuk rekening sumber partner, sehingga tidak mengirim `Authorization-Customer` dan tidak membuka URL PIN customer seperti flow B2B2C pada bagian dokumentasi GDC yang berbeda.

Sebelum membuat permintaan payout bank, formulir Merchant memanggil aksi `merchant_payout_destination_inquiry`. Server memvalidasi bank terhadap katalog GDC, nomor rekening numerik, kepemilikan Merchant, referensi, nominal inquiry IDR 10.000, dan kecocokan nama beneficiary. UI hanya mengizinkan `create_payout_withdrawal` setelah inquiry sukses untuk kombinasi bank/nomor/nama yang sama. Mengubah tujuan atau menutup dialog menghapus konfirmasi UI. Inquiry ini tidak membuat hold, tidak memotong saldo, dan tidak mengirim transfer; hold baru dibuat oleh RPC payout setelah pengguna mengajukan permintaan. Admin tetap melakukan inquiry ulang dari snapshot withdrawal sebelum transfer dikirim.

## Pengaman transfer

Transfer diblokir kecuali dua gate aktif: environment `GDC_PAYOUT_SUBMIT_ENABLED=true` pada Edge Function dan kolom database `payout_operations_settings.gdc_payout_enabled=true`. Migration menambahkan kolom dengan nilai default `false`; migration tidak mengaktifkannya. Host produksi juga diblokir kecuali ada `GDC_PAYOUT_LIVE_APPROVED=true`. Nilai-nilai gate tersebut belum disetel oleh perubahan kode ini.

Sebelum mengirim, adapter melakukan inquiry ulang dan mensyaratkan `partnerReferenceNo`, nomor rekening, kode bank, nominal IDR, dan nama beneficiary cocok dengan request/snapshot tujuan. Tujuan harus bertipe `BANK` dengan kode bank tiga digit. E-wallet ditolak. `accountType` dari inquiry dipakai bila tersedia; untuk response sandbox yang mengosongkannya, adapter hanya memakai `GDC_PAYOUT_ACCOUNT_TYPE` bila nilainya tersedia dan tidak bertentangan dengan inquiry.

Database mengizinkan satu provider attempt per withdrawal. Claim dibuat sebelum pemanggilan transfer. Bila koneksi timeout, respons tidak konklusif, atau pencatatan respons gagal, attempt tidak boleh dikirim ulang otomatis dan harus direkonsiliasi. Dokumentasi publik GDC yang dirujuk tidak menjelaskan jaminan idempotensi/duplicate suppression bagi endpoint transfer; `partnerReferenceNo` yang stabil tidak dianggap sebagai bukti jaminan tersebut.

Respons transfer `2004300` hanya menandai attempt `SUBMITTED`, bukan `PAID`. Settlement baru dicatat setelah status inquiry memberikan `SUCCESS`, referensi provider tersedia, dan nominal cocok persis dengan transfer amount. Proses ini secara atomik melepaskan hold dan mencatat debit withdrawal. `FAILED` dari provider tetap menahan dana untuk resolusi Finance. Status yang tidak dikenal atau tidak cocok masuk `NEEDS_REVIEW`; jangan kirim transfer kedua.

Callback GDC `Withdraw` sengaja belum dipasang: dokumentasinya menyebut notifikasi untuk *withdraw payment collection from customers*, sehingga belum cukup jelas untuk dipakai sebagai callback payout keluar merchant. Rekonsiliasi saat ini menggunakan transaction history. Retry terbatas (maksimal tiga percobaan dengan jeda eksponensial yang dibatasi) hanya berlaku pada lookup transaction-history; transfer tidak pernah di-retry otomatis. Status provider yang tidak dikenali dipetakan ke nilai ambigu agar RPC mempertahankan `NEEDS_REVIEW`. Unit test memakai fixture sintetis dan mock saja; tidak melakukan request provider. Helper redaksi menghapus field credential/signature/rekening dari evidence terstruktur; adapter saat ini tidak menyimpan payload mentah sebagai evidence. Retry otomatis transfer, e-wallet, dan pengiriman live tidak diaktifkan.

Mock lifecycle coverage lokal kini juga memakai helper yang sama dengan handler transfer: respons terkonfirmasi menghasilkan `SUBMITTED`; timeout transport, response/reference yang tidak konklusif, atau kegagalan menyimpan hasil memetakan attempt ke `NEEDS_REVIEW`. Contract test juga mencakup fallback/konflik `accountType` dan pemetaan status provider. Setiap skenario memastikan fungsi submit hanya dipanggil sekali. Hasil ini membuktikan perilaku source/mock saja; bukan transfer sandbox, settlement, inquiry rekening, maupun bukti provider.

## Konfigurasi server yang dibutuhkan

Selain secret GDC SNAP yang telah dipakai QRIS (`GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, `GDC_PARTNER_ID`, serta opsional `GDC_CHANNEL_ID`, `GDC_DEVICE_ID`, `GDC_API_BASE_URL`), fungsi memerlukan `GDC_PAYOUT_CUSTOMER_NUMBER` dan `GDC_PAYOUT_ACCOUNT_TYPE` untuk rekening sumber GDC. Konfigurasi ini hanya boleh disimpan sebagai Supabase Edge Function secrets. Jangan simpan nilai rahasia di `.env.example`, source code, atau browser.

## Deployment dan validasi yang masih wajib

Branch `feat/payout-consolidation` telah di-merge ke `main` pada commit `422740da02814cc5986f25406bfab53c907c84b7`. Edge Function `gdc-payout` versi 2 telah dideploy ulang ke proyek Supabase `Sadesa` dengan JWT verification aktif. Migration 160–162 telah diterapkan di proyek tersebut; jangan menerapkannya ulang di Sadesa. Tidak ada request ke endpoint GDC yang dijalankan. Flag `earning_credit_enabled`, `withdrawal_requests_enabled`, dan `gdc_payout_enabled` terverifikasi tetap `false`; secret tidak diubah. Sebelum sandbox test, lakukan pengujian pada proyek staging terisolasi yang terpisah melalui proses database yang disetujui, verifikasi struktur tabel/RPC, lalu uji inquiry, duplicate request, timeout simulasi, status `PENDING/SUCCESS/FAILED`, ketidakcocokan nominal/referensi, dan pemulihan exception. Konfirmasi lagi kepada GDC kontrak idempotensi, perilaku timeout, dan hak akun partner untuk layanan transfer bank.

Production tetap membutuhkan approval Engineering, Finance, Operations, Security, dan owner, serta otorisasi aktivasi terpisah. Kode ini tidak melakukan rollout atau mengaktifkan earning/withdrawal safety switch.
