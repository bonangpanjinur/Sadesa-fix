# Runbook adapter payout bank GDC B2B

Dokumentasi utama: [GDC API Documentation](https://neo-docs.gdc.co.id/documentation#terminologies). Ringkasan journey merchant dan Finance ada di [alur payout GDC B2B](./gdc-payout-b2b-flow.md).

## Kontrak API

| Operasi | Endpoint | Perilaku adapter |
| --- | --- | --- |
| Katalog bank | `GET /v1.0/bank/list` | Katalog SNAP; hanya kode bank yang valid dipakai untuk payout. |
| Inquiry rekening | `POST /v1.0/emoney/bank-account-inquiry` | Pemeriksaan tujuan sebelum permintaan dicatat dan diulang sebelum submit transfer Admin. Tidak memindahkan dana. |
| Transfer bank | `POST /v1.0/emoney/transfer-bank` | Hanya server yang mengirim request berdasarkan withdrawal yang telah disetujui dan snapshot DB. |
| Daftar transaksi | `POST /v1.0/transaction-history-list` | Rekonsiliasi history sesuai akun, tipe transaksi, dan tanggal attempt. |
| Detail transaksi | `POST /v1.0/transaction-history-detail` | Mencocokkan referensi partner/GDC, tipe, status, serta nominal sebelum settlement lokal. |

Request SNAP ditandatangani dari Edge Function dengan kredensial partner B2B. Access token, private key, signature, service-role key, dan nomor rekening lengkap tidak dikirim ke browser atau ditulis ke log.

## Alur dan kontrol

- Merchant hanya dapat mengajukan ke rekening bank merchant yang diverifikasi. Inquiry tujuan tidak membuat hold. RPC `create_payout_withdrawal` memvalidasi ulang data dan membuat snapshot biaya, referensi idempotensi, serta ledger hold secara atomik.
- Admin menyetujui atau menolak permintaan dengan audit trail. Status `APPROVED` bukan bukti pembayaran. Sebelum transfer, server mengambil data withdrawal dari database, melakukan inquiry ulang atas tujuan, lalu mengklaim maksimal satu attempt untuk request tersebut.
- `partnerReferenceNo` berasal dari referensi stabil withdrawal. GDC mengembalikan `referenceNo`/`trxId` untuk pencocokan hasil. Transfer tidak dikirim ulang otomatis, termasuk saat timeout atau respons tidak konklusif.
- Balasan transfer yang berhasil diterima hanya berstatus submitted/pending. `PAID` hanya dapat ditetapkan sesudah rekonsiliasi mengonfirmasi status sukses serta kecocokan referensi, tujuan, currency IDR, dan nominal transfer.
- Status provider gagal tetap menahan saldo untuk resolusi Finance. Status tidak dikenal, referensi/nominal berbeda, atau timeout menjadi `NEEDS_REVIEW`. Operator harus merekonsiliasi attempt yang ada sebelum tindakan lain.
- Callback Withdraw tidak diaktifkan hanya karena endpoint tersedia pada dokumentasi. Aktifkan setelah GDC mengonfirmasi kontrak callback payout keluar dan verifikasi signature, timestamp, partner, referensi, sumber/tujuan, nominal, serta pemrosesan event idempoten sudah diuji.

Transfer diblokir kecuali gate Edge Function `GDC_PAYOUT_SUBMIT_ENABLED=true`, gate database `payout_operations_settings.gdc_payout_enabled=true`, dan approval live yang relevan telah tersedia. Gate default nonaktif. Untuk host production, `GDC_PAYOUT_LIVE_APPROVED=true` juga diwajibkan. Kode/deployment tidak mengaktifkan gate.

## Konfigurasi

Kredensial SNAP bersama (misalnya client key/secret, private key, partner ID, dan channel ID) serta `GDC_PAYOUT_CUSTOMER_NUMBER` dan `GDC_PAYOUT_ACCOUNT_TYPE` harus disetel sebagai Supabase Edge Function secrets pada environment yang sesuai. Jangan simpan nilainya dalam source, dokumentasi, issue, `.env.example`, log, atau browser. `GDC_PAYOUT_CUSTOMER_NUMBER` adalah akun sumber partner; tipe akun yang didukung harus dikonfirmasi terhadap konfigurasi akun GDC (`active_account` atau `account`) dan response inquiry.

Untuk callback, secret bearer/tanda tangan dan toleransi timestamp juga harus ditetapkan sebagai server secrets bila kontrak callback sudah disetujui. Jangan mengaktifkan webhook sebelum endpoint dan mapping status provider diuji.

## Validasi sebelum aktivasi

1. Pastikan katalog bank dan inquiry rekening berfungsi pada sandbox/staging terisolasi.
2. Pastikan transaksi yang diajukan tanpa persetujuan Admin tidak dapat di-claim oleh worker.
3. Uji duplikasi idempotency, timeout submit, crash setelah provider menerima request, respons history yang tertunda, status `SUCCESS`/`FAILED`/tidak dikenal, mismatch nominal/referensi, serta callback replay bila callback disetujui.
4. Pastikan transfer hanya dipanggil satu kali; rekonsiliasi berhasil tidak menghasilkan transfer ulang.
5. Uji settlement dan pelepasan hold atomik; failure atau hasil ambigu tidak melepaskan hold otomatis.
6. Pastikan nilai gate masih nonaktif setelah deployment dan minta persetujuan pemilik Engineering, Finance, Operations, dan Security sebelum aktivasi.

Dokumentasi publik tidak menjadi konfirmasi bahwa akun partner telah diberi akses untuk semua rute, atau bahwa endpoint transfer menjamin idempotensi provider. Minta konfirmasi GDC atas hak akses, perilaku timeout/duplikasi, response code, dan callback payout keluar sebelum production rollout.
