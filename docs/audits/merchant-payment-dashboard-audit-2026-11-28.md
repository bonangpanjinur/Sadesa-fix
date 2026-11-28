# Audit Merchant Dashboard — Payment Gateway GDC & QRIS Dinamis

**Tanggal:** 28 November 2026
**Repository:** `bonangpanjinur/Sadesa-fix`
**Scope:** dashboard merchant, sidebar/menu merchant, pengaturan pembayaran, wallet legacy, dan laporan keuangan.

## Kesimpulan

Pembayaran pembeli pada marketplace menggunakan QRIS Dinamis GDC (`QRIS_MPM_GDC`). QR pembayaran dibuat per pesanan berdasarkan total transaksi; merchant tidak perlu mengisi saldo wallet, mengunggah QRIS statis, membuat invoice Xendit, atau mengirim bukti transfer agar pesanan dapat dibayar. Saldo merchant mengikuti `payout_ledger` dan ditarik melalui alur payout/withdrawal yang sudah canonical.

## Temuan dan keputusan

| Item | Status audit | Keputusan implementasi |
|---|---|---|
| `Commission Wallet` pada sidebar, quick action, saldo dashboard, dan feature tour merchant | Obsolete untuk payout merchant baru; berisiko membuat merchant melakukan top-up manual | Dihapus dari UI merchant dan feature tour. Implementasi bersama tetap dipertahankan untuk kebutuhan courier/legacy compatibility |
| Halaman `/merchant/wallet` | Jalur wallet legacy, bukan sumber saldo payout canonical | Dialihkan ke `/merchant/financial-statement` agar bookmark lama tidak rusak dan merchant masuk ke laporan yang benar |
| Halaman `/merchant/subscription` | Route lama yang mengarah ke konteks wallet/subscription legacy | Dialihkan ke `/merchant/pos/subscribe`, yaitu alur subscription POS yang masih valid |
| Top-up commission, invoice Xendit, transfer manual, utang, dan low-balance warning | Tidak sesuai dengan payment gateway GDC dan payout ledger | Tidak lagi ditampilkan pada dashboard merchant |
| Saldo dashboard merchant | Sebelumnya mengambil `commission_wallets` dan policy wallet lama | Diganti dengan RPC `get_my_payout_summary` dan query key `merchant-payout-dashboard` |
| Rekening merchant | Bukan metode pembayaran buyer; diperlukan untuk settlement/payout dan verifikasi pengajuan | Tetap ditampilkan sebagai rekening payout/settlement dengan copy yang eksplisit |
| Pengajuan QRIS merchant dan mapping GDC | Masih diperlukan untuk aktivasi merchant pada GDC | Dipertahankan. Copy menjelaskan QR dinamis dibuat otomatis per pesanan dan tidak ada QR statis yang dikelola di halaman ini |
| Laporan keuangan merchant | Diperlukan untuk audit transaksi dan payout | Dipertahankan; kanal GDC diberi label `QRIS Dinamis GDC`, sedangkan metode lama diberi penanda historis |
| Komponen quota/wallet lama yang tidak dirender dashboard | Kode legacy dan masih memiliki tautan wallet | Tidak dipasang kembali ke dashboard. Route tujuan tetap aman melalui redirect kompatibilitas; penghapusan kode bersama ditunda untuk menghindari dampak ke courier |

## Perubahan yang diterapkan

1. Sidebar merchant tidak lagi menampilkan `Commission Wallet`.
2. Feature tour merchant tidak lagi memperkenalkan Commission Wallet.
3. Quick action dashboard diganti menjadi `Penarikan`.
4. Ringkasan dashboard diganti menjadi saldo tersedia untuk ditarik, saldo tertahan, dan saldo sudah dibayar, dengan tautan ke withdrawal dan financial statement.
5. Pesan dashboard menjelaskan bahwa pembeli membayar melalui QRIS Dinamis GDC dan merchant tidak perlu melakukan top-up wallet.
6. Warning lama yang meminta merchant menambah rekening bank atau QRIS statis untuk menerima pembayaran buyer dihapus.
7. Pengaturan merchant dan kartu pengajuan QRIS diperjelas: rekening hanya untuk payout/settlement, bukan konfigurasi metode pembayaran buyer.
8. `MerchantFinancePage` menampilkan label `QRIS Dinamis GDC` dan mempertahankan metode legacy sebagai histori, bukan sebagai jalur pembayaran baru.
9. Route lama `/merchant/wallet` dan `/merchant/subscription` diberi redirect kompatibilitas.
10. Tidak ada tabel, migration, provider credential, atau histori wallet yang dihapus secara destruktif.

## Validasi dan batasan

Audit ini merupakan audit source/UI dan kontrak frontend. RPC `get_my_payout_summary`, `payout_ledger`, mapping GDC, webhook, dan settlement production tetap perlu diuji di staging dengan credential resmi. Secret GDC tidak boleh dikelola dari frontend atau konfigurasi publik. Komponen wallet bersama dipertahankan karena masih dapat dipakai courier; yang diubah adalah keterpaparan dan jalur merchant.
