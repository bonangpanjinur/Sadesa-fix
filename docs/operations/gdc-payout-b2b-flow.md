# Alur payout GDC B2B — Sadesa

Dokumen ini menjelaskan alur penarikan dana merchant Sadesa ke rekening bank melalui GDC menggunakan integrasi partner B2B server-to-server. Referensi terminologi dan API: [GDC API Documentation — Terminologies](https://neo-docs.gdc.co.id/documentation#terminologies), terutama **Bank Account Inquiry**, **Transfer Bank**, **Transaction History List**, **Transaction History Detail**, **Callback Withdraw**, dan **Get Bank List**.

## Terminologi GDC yang dipakai

| Istilah | Arti dalam alur Sadesa |
| --- | --- |
| `partner` | Sadesa sebagai aplikasi yang terintegrasi dengan GDC. |
| `partnerReferenceNo` | Referensi transaksi yang dibuat Sadesa. Referensi payout yang stabil dipasangkan dengan withdrawal agar transfer hanya diklaim satu kali. |
| `referenceNo` / `trxId` | Referensi transaksi yang diterbitkan GDC; digunakan untuk mencocokkan hasil provider. |
| `accountNumber` | Nomor akun yang disediakan GDC untuk partner; dokumentasi GDC membedakan `active_account` (akun deposit) dan `account` (akun pembayaran). |
| `beneficiaryAccountNumber` | Nomor rekening bank penerima/merchant. |
| `customerNumber` | Nomor akun sumber partner yang dikonfigurasi pada server untuk payout; bukan kredensial yang diberikan ke browser. |

## Alur merchant

1. Merchant membuka **Merchant → Penarikan Saldo**. UI menampilkan saldo tersedia, saldo tertahan, biaya, batas minimum/maksimum, rekening terverifikasi, dan riwayat status.
2. Merchant memilih nominal dan rekening bank milik merchant yang telah diverifikasi. Browser meminta katalog bank GDC dan memanggil inquiry rekening melalui Edge Function; inquiry hanya memeriksa tujuan, tidak membuat hold atau transfer.
3. Merchant mengirim permintaan. RPC `create_payout_withdrawal` memvalidasi ulang identitas, kebijakan, tujuan, nominal dan idempotency key, lalu mencatat hold ledger dan snapshot biaya secara atomik.
4. Merchant melihat status permintaan pada riwayat: menunggu, disetujui, diproses, dibayar, ditolak, atau perlu review. Nomor rekening ditampilkan tersamarkan.

## Alur Admin / Finance

1. Admin membuka **Admin → Withdrawals** (`/admin/withdrawals`), mencari merchant, lalu meninjau nilai pokok, nilai transfer, penerima, tujuan tersamarkan, status, dan timeline.
2. Admin menetapkan PIN approval payout individual. Permintaan berstatus `PENDING` disetujui atau ditolak dengan alasan yang tercatat. Persetujuan tidak sama dengan pembayaran.
3. Untuk permintaan `APPROVED`, Admin memulai payout. Server memverifikasi gate konfigurasi, mengambil snapshot withdrawal dari database, memeriksa ulang rekening/nama bank melalui GDC, lalu mengklaim maksimal satu attempt sebelum mengirim `POST /v1.0/emoney/transfer-bank`.
4. Server menggunakan autentikasi partner B2B SNAP: access token B2B, signature, timestamp, partner ID, external ID, dan channel ID dari secret server. Kredensial dan rahasia tidak dikirim ke browser. Request transfer menggunakan `partnerReferenceNo`, akun sumber partner, tipe akun, rekening penerima, kode bank, jumlah IDR, dan remark.
5. Balasan submit hanya berarti transfer diterima/dikirim untuk diproses; bukan bukti dana telah diterima. Server merekonsiliasi melalui transaction history/detail dan, bila kontrak callback telah dikonfirmasi serta callback diaktifkan, memproses Callback Withdraw secara idempoten.
6. Withdrawal hanya menjadi `PAID` setelah status sukses, nominal/currency, referensi transaksi, dan tujuan cocok. Status gagal mempertahankan hold untuk resolusi Finance. Timeout, konflik referensi, status tak dikenal, atau hasil ambigu menjadi `NEEDS_REVIEW`; jangan mengirim ulang sebelum rekonsiliasi manual memastikan hasil sebelumnya.

## Status dan kontrol

| Status withdrawal | Makna operasional |
| --- | --- |
| `PENDING` | Permintaan sudah dicatat dan menunggu review Admin. Hold ledger sudah dibuat sesuai aturan server. |
| `APPROVED` | Admin menyetujui permintaan; belum ada bukti pembayaran. |
| `PROCESSING` | Transfer provider sedang berlangsung atau menunggu rekonsiliasi. |
| `PAID` | Provider terkonfirmasi sukses dan settlement lokal selesai. |
| `FAILED` | Perlu review/resolusi Finance; hold tidak dilepas otomatis. |
| `REJECTED` / `CANCELLED` | Permintaan dihentikan dan ledger melepas hold melalui transisi yang diaudit. |

Transfer fail-closed kecuali feature gate Edge Function `GDC_PAYOUT_SUBMIT_ENABLED` dan gate database `gdc_payout_enabled` sudah aktif. Jika host API bukan sandbox, `GDC_PAYOUT_LIVE_APPROVED` juga diwajibkan. Permintaan dengan origin `https://staging.sadesa.id` ditolak server kecuali host API persis `neo-sandbox-api.gdc.co.id`, terlepas dari persetujuan live. Nilai default gate adalah nonaktif. Tidak ada transfer otomatis saat permintaan diajukan, tidak ada retry otomatis pada operasi transfer, dan deployment kode tidak mengaktifkan payout.

## Konfigurasi server

Secret SNAP dan konfigurasi payout hanya berada pada Supabase Edge Function secrets. Minimum konfigurasi payout: `GDC_PAYOUT_CUSTOMER_NUMBER` dan `GDC_PAYOUT_ACCOUNT_TYPE`, selain kredensial SNAP bersama (client key/secret, private key, partner ID, channel ID, serta konfigurasi API base yang sesuai environment). Jangan masukkan secret ke source, log, dokumentasi nilai rahasia, atau browser.

Konfigurasi yang dibutuhkan untuk aktivasi transfer/callback dan gate terkait dirinci pada [runbook adapter GDC](./gdc-payout-adapter-runbook.md). Aktivasi sandbox/production harus melewati review Engineering, Finance, Operations, dan Security serta verifikasi kontrak provider. Panduan aktivasi bukan otorisasi untuk melakukan payout.

## Lingkup UI

- Merchant: `/merchant/withdrawal` — ringkasan dana, form pengajuan, inquiry rekening, kalkulasi fee, informasi alur GDC Sandbox pada staging, serta riwayat payout.
- Admin: `/admin/withdrawals` — filter status, pencarian, detail dan timeline, inquiry rekening, approval PIN, penolakan beralasan, submit transfer, rekonsiliasi satu transaksi, dan rekonsiliasi antrean.

Di `staging.sadesa.id`, UI memakai ledger payout kanonis dan Edge Function yang sama seperti alur payout B2B; inquiry dan submit benar-benar memanggil API GDC pada host sandbox. Tidak ada antrean atau RPC simulasi lokal. Transaksi sandbox adalah pengujian provider dan bukan pembayaran produksi. Submit tetap tidak berjalan sampai gate Edge Function dan database sengaja diaktifkan; belum ada transaksi sandbox yang dikirim hanya karena kode ini diimplementasikan.
