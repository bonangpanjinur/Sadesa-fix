# Alur payout merchant GDC B2B (admin-owned)

## Sumber kontrak eksternal

- Dokumentasi resmi GDC Neo: https://neo-docs.gdc.co.id/documentation#terminologies
- Dokumentasi inquiry rekening: https://neo-docs.gdc.co.id/documentation#bank-account-inquiry
- Dokumentasi transfer bank: https://neo-docs.gdc.co.id/documentation#transfer-bank
- Dashboard sandbox partner: https://neo-sandbox-partner.gdc.co.id/dasbor

## Keputusan alur

Merchant hanya mengajukan payout dari saldo internal yang sudah dikurangi komisi, fee, hold, dan aturan ledger. Sadesa menyimpan snapshot tujuan payout dan membuat hold secara atomik melalui `create_payout_withdrawal`.

Admin dapat melakukan inquiry rekening melalui `POST /v1.0/emoney/bank-account-inquiry` dengan akun sumber partner/admin. Bila inquiry digunakan, server mencocokkan kode bank, nomor rekening, nama penerima, nominal IDR, dan partner reference. Merchant tidak menerima access token GDC dan tidak memanggil API GDC langsung. Pada workflow staging, request payout dapat dibuat lebih dulu dan inquiry dilakukan oleh admin sesuai gate/UAT yang aktif.

Setelah tujuan payout siap, admin mengubah request ke `APPROVED` lalu `PROCESSING` melalui RPC server-side. Pada staging UAT, satu admin dapat melakukan kedua transisi tersebut; PIN internal Sadesa bukan prasyarat dan PIN gateway tidak pernah dimasukkan atau disimpan. Edge Function `gdc-payout` lalu memanggil `POST /v1.0/emoney/transfer-bank` secara server-side dengan kredensial partner GDC, `customerNumber` akun sumber partner, `accountType`, beneficiary bank/account, amount IDR, dan `additionalInfo.remarks`. Payload B2B staging tidak bergantung pada `sessionId` B2B2C.

Response submit `2004300` dicatat sebagai `SUBMITTED`, bukan langsung `PAID`. Status `PAID` hanya boleh dicatat setelah reference, status sukses, tipe transaksi `WITHDRAWAL`, currency, dan nominal dikonfirmasi melalui callback atau riwayat/detail GDC. Timeout atau hasil ambigu masuk `NEEDS_REVIEW` dan tidak boleh di-submit ulang otomatis; lakukan reconciliation terlebih dahulu.

## Catatan staging

Staging menggunakan project Supabase `Sadesa-Staging` (`oinpwkiztwthtefsrvdo`). Binding customer/authorization lama tidak memiliki data dan dihapus melalui migration cleanup. QRIS dan histori GDC tetap dipertahankan karena bukan bagian dari binding customer payout.
