# Audit Admin Dashboard — Payment Gateway GDC & QRIS Dinamis

**Tanggal:** 28 November 2026  
**Repository:** `bonangpanjinur/Sadesa-fix`  
**Scope:** menu admin, pengaturan pembayaran, dan jalur pembayaran manual yang berpotensi bertabrakan dengan GDC QRIS dinamis.

## Kesimpulan

Payment marketplace dan jasa sudah memiliki kontrak QRIS dinamis GDC, webhook, query/reconciliation, financial event, dan riwayat pembayaran. Karena itu admin tidak perlu lagi mengubah rekening bank atau meng-upload QRIS statis sebagai kanal pembayaran utama.

## Temuan dan keputusan

| Item | Status audit | Keputusan implementasi |
|---|---|---|
| `Rekening & QRIS Default Admin` pada Pengaturan Admin | Obsolete untuk checkout QRIS dinamis; berisiko membuat admin mengarahkan pembayaran ke kanal manual | Editor dihapus dari UI. Data `app_settings.admin_payment_info` tidak dihapus agar histori dan migrasi lama tetap aman |
| Toggle/credential Midtrans dan Xendit pada Pengaturan Admin | Tidak sesuai dengan jalur GDC QRIS saat ini dan berpotensi membingungkan operator | Editor dihapus dari UI. Konfigurasi provider lama tidak dihapus dari database pada audit ini |
| Dialog `Pengaturan Pembayaran` di Admin Transaction Quota | Duplikat form rekening/QRIS dan tidak dipakai sebagai jalur GDC | Dialog, upload QRIS, dan loader `admin_payment_info` dihapus |
| Menu `Wallet Legacy / Rekonsiliasi Lama` | Bukan sumber komisi/payout transaksi baru; hanya histori/top-up manual legacy | Disembunyikan dari sidebar. Route dan halaman tetap dipertahankan untuk akses langsung/rekonsiliasi historis |
| Pengajuan & mapping QRIS GDC | Masih diperlukan untuk mapping merchant dan aktivasi QRIS dinamis | Dipertahankan |
| Riwayat Pembayaran dan rekonsiliasi QRIS | Diperlukan untuk audit settlement dan kasus `REVIEW` | Dipertahankan |
| Refund, dispute, payout merchant, dan WD verifikator | Tidak otomatis digantikan oleh QRIS buyer payment | Dipertahankan; payout/refund tetap membutuhkan lifecycle dan bukti operasionalnya sendiri |
| Pengaturan COD, ongkir, fee, registrasi, dan komisi canonical | Bukan konfigurasi kanal payment gateway | Dipertahankan |

## Perubahan yang diterapkan

1. Sidebar admin tidak lagi menampilkan `Wallet Legacy / Rekonsiliasi Lama`.
2. Tab `Pembayaran & API` sekarang hanya menjelaskan arsitektur GDC QRIS dinamis serta menyediakan tautan ke mapping QRIS dan riwayat rekonsiliasi.
3. Form rekening bank/QRIS statis default admin dihapus dari halaman Pengaturan.
4. Form gateway Midtrans/Xendit lama dihapus dari halaman Pengaturan.
5. Loader, upload, dan dialog pembayaran manual duplikat di halaman Admin Transaction Quota dihapus.
6. Tidak ada tabel, route, migration, credential, atau data histori yang dihapus secara destruktif.

## Validasi dan batasan

Audit ini bersifat source/UI audit. Runtime provider GDC, webhook production, dan schema database aktif tetap perlu diuji di staging dengan credential sandbox resmi. Secret GDC tidak boleh dikelola dari frontend atau `app_settings` publik.
