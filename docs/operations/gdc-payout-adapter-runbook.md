# Runbook adapter payout bank GDC

Dokumen GDC yang dirujuk untuk implementasi ini adalah [GDC API Documentation](https://neo-docs.gdc.co.id/documentation#terminologies), khususnya bagian B2B SNAP: **Bank Account Inquiry**, **Transfer Bank**, **Transaction History List**, dan **Transaction History Detail**.

## Kontrak API yang dipakai

| Operasi | Endpoint | Perilaku adapter |
| --- | --- | --- |
| Inquiry rekening | `POST /v1.0/emoney/bank-account-inquiry` | Dipanggil server-side dari snapshot rekening withdrawal; konfirmasi nama, nomor rekening, dan kode bank. Nominal memakai transfer amount dari database. |
| Transfer bank | `POST /v1.0/emoney/transfer-bank` | Hanya menerima `withdrawal_id`; server mengambil nominal dan tujuan dari database, lalu mengirim referensi stabil berbasis UUID withdrawal. |
| Daftar transaksi | `POST /v1.0/transaction-history-list` | Rekonsiliasi berdasarkan account number/type, tipe `WITHDRAWAL`, dan hari pencatatan attempt. Ukuran halaman 25; rentang query harian tetap di bawah batas 7 hari GDC. |
| Detail transaksi | `POST /v1.0/transaction-history-detail` | Mencocokkan `partnerReferenceNo`, `referenceNo`, tipe, status, dan nominal sebelum settlement lokal. |

Semua request berjalan dari Supabase Edge Function dengan helper SNAP yang menandatangani request. Fungsi memerlukan sesi login dan pemeriksaan admin. Rahasia GDC dan service-role key tidak dikirim ke browser. Flow ini adalah B2B SNAP untuk rekening sumber partner, sehingga tidak mengirim `Authorization-Customer` dan tidak membuka URL PIN customer seperti flow B2B2C pada bagian dokumentasi GDC yang berbeda.

## Pengaman transfer

Transfer diblokir kecuali dua gate aktif: environment `GDC_PAYOUT_SUBMIT_ENABLED=true` pada Edge Function dan kolom database `payout_operations_settings.gdc_payout_enabled=true`. Migration menambahkan kolom dengan nilai default `false`; migration tidak mengaktifkannya. Host produksi juga diblokir kecuali ada `GDC_PAYOUT_LIVE_APPROVED=true`. Nilai-nilai gate tersebut belum disetel oleh perubahan kode ini.

Sebelum mengirim, adapter melakukan inquiry ulang dan mensyaratkan `partnerReferenceNo`, nomor rekening, kode bank, nominal IDR, dan nama beneficiary cocok dengan request/snapshot tujuan. Tujuan harus bertipe `BANK` dengan kode bank tiga digit. E-wallet ditolak. `accountType` dari inquiry dipakai bila tersedia; untuk response sandbox yang mengosongkannya, adapter hanya memakai `GDC_PAYOUT_ACCOUNT_TYPE` bila nilainya tersedia dan tidak bertentangan dengan inquiry.

Database mengizinkan satu provider attempt per withdrawal. Claim dibuat sebelum pemanggilan transfer. Bila koneksi timeout, respons tidak konklusif, atau pencatatan respons gagal, attempt tidak boleh dikirim ulang otomatis dan harus direkonsiliasi. Dokumentasi publik GDC yang dirujuk tidak menjelaskan jaminan idempotensi/duplicate suppression bagi endpoint transfer; `partnerReferenceNo` yang stabil tidak dianggap sebagai bukti jaminan tersebut.

Respons transfer `2004300` hanya menandai attempt `SUBMITTED`, bukan `PAID`. Settlement baru dicatat setelah status inquiry memberikan `SUCCESS`, referensi provider tersedia, dan nominal cocok persis dengan transfer amount. Proses ini secara atomik melepaskan hold dan mencatat debit withdrawal. `FAILED` dari provider tetap menahan dana untuk resolusi Finance. Status yang tidak dikenal atau tidak cocok masuk `NEEDS_REVIEW`; jangan kirim transfer kedua.

Endpoint `gdc-withdraw-webhook` menerima callback `POST` dari GDC pada `/functions/v1/gdc-withdraw-webhook`. Handler memverifikasi bearer token, partner ID, timestamp yang masih segar, HMAC body, referensi attempt, rekening sumber, rekening tujuan, nama beneficiary, bank, dan nominal. Payload tidak disimpan mentah. Event yang sudah pernah diterima diproses idempoten melalui `payout_provider_events`.

Callback hanya boleh dipasang setelah kontrak provider untuk payout keluar dikonfirmasi. Dua gate Edge Function wajib bernilai `true`: `GDC_WITHDRAW_WEBHOOK_ENABLED` dan `GDC_WITHDRAW_WEBHOOK_PROVIDER_CONTRACT_CONFIRMED`. Jika callback tidak tersedia atau kontraknya belum dikonfirmasi, rekonsiliasi tetap memakai transaction history. Status `SUCCESS` baru mengubah withdrawal menjadi `PAID`; status `FAILED` mempertahankan hold sampai Finance menyelesaikannya. Callback tidak pernah memicu transfer ulang. Retry terbatas hanya berlaku pada lookup transaction-history; transfer tidak pernah di-retry otomatis. Status provider yang tidak dikenali dipetakan ke nilai ambigu agar RPC mempertahankan `NEEDS_REVIEW`.

Mock lifecycle coverage lokal kini juga memakai helper yang sama dengan handler transfer: respons terkonfirmasi menghasilkan `SUBMITTED`; timeout transport, response/reference yang tidak konklusif, atau kegagalan menyimpan hasil memetakan attempt ke `NEEDS_REVIEW`. Contract test juga mencakup fallback/konflik `accountType` dan pemetaan status provider. Setiap skenario memastikan fungsi submit hanya dipanggil sekali. Hasil ini membuktikan perilaku source/mock saja; bukan transfer sandbox, settlement, inquiry rekening, maupun bukti provider.

## Konfigurasi server yang dibutuhkan

Selain secret GDC SNAP yang telah dipakai QRIS (`GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, `GDC_PARTNER_ID`, `GDC_CHANNEL_ID` wajib untuk shared adapter, serta opsional `GDC_DEVICE_ID` dan `GDC_API_BASE_URL`), fungsi memerlukan `GDC_PAYOUT_CUSTOMER_NUMBER` dan `GDC_PAYOUT_ACCOUNT_TYPE` untuk rekening sumber GDC. Callback withdraw memakai `GDC_WITHDRAW_WEBHOOK_SECRET`, atau fallback `GDC_WEBHOOK_SECRET`, dan dapat membatasi bearer token dengan `GDC_WITHDRAW_WEBHOOK_BEARER_TOKEN`. `GDC_WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS` mengatur toleransi timestamp dan default-nya 300 detik. `GDC_CHANNEL_ID` harus berupa nilai resmi untuk partner; jika tidak ada, `getGdcCredentials()` menghentikan request. Konfigurasi ini hanya boleh disimpan sebagai Supabase Edge Function secrets. Jangan simpan nilai rahasia di `.env.example`, source code, atau browser.

## Deployment dan validasi yang masih wajib

Perubahan ini belum melakukan deployment dan tidak mengaktifkan gate payout, earning, withdrawal, atau callback. Sebelum sandbox test, lakukan pengujian pada proyek staging terisolasi yang terpisah melalui proses database yang disetujui, verifikasi struktur tabel/RPC, lalu uji inquiry, duplicate request, timeout simulasi, callback `PENDING/SUCCESS/FAILED`, ketidakcocokan nominal/referensi, replay timestamp, dan pemulihan exception. Konfirmasi lagi kepada GDC kontrak idempotensi, perilaku timeout, format callback payout keluar, dan hak akun partner untuk layanan transfer bank.

Production tetap membutuhkan approval Engineering, Finance, Operations, Security, dan owner, serta otorisasi aktivasi terpisah. Kode ini tidak melakukan rollout atau mengaktifkan earning/withdrawal safety switch.
