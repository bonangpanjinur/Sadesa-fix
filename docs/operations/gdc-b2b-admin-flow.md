# Alur payout merchant GDC B2B (admin-owned)

## Sumber kontrak eksternal

- Dokumentasi resmi GDC Neo: https://neo-docs.gdc.co.id/documentation#terminologies
- Dokumentasi inquiry rekening: https://neo-docs.gdc.co.id/documentation#bank-account-inquiry
- Dokumentasi transfer bank: https://neo-docs.gdc.co.id/documentation#transfer-bank
- Dashboard sandbox partner: https://neo-sandbox-partner.gdc.co.id/dasbor

## Keputusan alur

Merchant hanya mengajukan payout dari saldo internal yang sudah dikurangi komisi, fee, hold, dan aturan ledger. Sadesa menyimpan snapshot tujuan payout dan membuat hold secara atomik melalui `create_payout_withdrawal`.

Admin melakukan inquiry rekening melalui `POST /v1.0/emoney/bank-account-inquiry` dengan akun sumber partner/admin. Inquiry harus mencocokkan kode bank, nomor rekening, nama penerima, nominal IDR, dan partner reference. Merchant tidak menerima access token GDC dan tidak memanggil API GDC langsung.

Setelah inquiry cocok, admin menyetujui request memakai PIN approval internal Sadesa dan checker/admin yang berbeda memproses request. Edge Function `gdc-payout` lalu memanggil `POST /v1.0/emoney/transfer-bank` secara server-side dengan kredensial partner GDC, `customerNumber` akun sumber partner, `accountType`, beneficiary bank/account, amount IDR, dan `sessionId` dari inquiry. PIN gateway tidak dimasukkan atau disimpan di Sadesa.

Status `PAID` hanya boleh dicatat setelah reference, status, tipe transaksi `WITHDRAWAL`, currency, dan nominal dikonfirmasi melalui riwayat/detail GDC. Timeout atau hasil ambigu masuk `NEEDS_REVIEW` dan tidak boleh di-submit ulang otomatis.

## Catatan staging

Staging menggunakan project Supabase `Sadesa-Staging` (`oinpwkiztwthtefsrvdo`). Binding customer/authorization lama tidak memiliki data dan dihapus melalui migration cleanup. QRIS dan histori GDC tetap dipertahankan karena bukan bagian dari binding customer payout.
