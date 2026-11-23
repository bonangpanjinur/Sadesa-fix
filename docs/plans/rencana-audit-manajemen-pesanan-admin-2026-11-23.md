# Rencana Audit dan Perbaikan Manajemen Pesanan Admin — 23 November 2026

## Cakupan dan sumber pemeriksaan

Audit menelusuri `src/pages/admin/AdminOrdersPage.tsx`, komponen `DataTable` dan dialog detail, utilitas status pesanan, RPC serta migrasi bootstrap yang dipanggil halaman, tes kontrak, dan skema Supabase proyek Sadesa (`xqdbnlcvboelvkdotilj`). Setelah implementasi terverifikasi, migrasi fungsi/grant diterapkan ke produksi pada 23 November 2026; tidak ada pesanan yang dihapus.

## Temuan dan tindakan

| Prioritas | Temuan | Tindakan |
|---|---|---|
| Tinggi | Filter tanggal mengubah `created_at` ke tanggal UTC (`toISOString`) padahal input tanggal memakai kalender lokal browser. Pesanan dekat pergantian hari lokal bisa salah terfilter. | Diperbaiki dengan pembentukan tanggal kalender dalam zona waktu lokal pengguna dan tes eksplisit untuk batas UTC/Jakarta serta Amerika/Los Angeles. |
| Sedang | Filter status tidak mencakup semua status lifecycle database, termasuk `READY`, beberapa status kurir, penolakan pembeli, dan refund; pilihan pengiriman tidak menampilkan `EXPEDITION`. | Lengkapi label status dan pilihan filter, selaras dengan status di skema serta utilitas status bersama. |
| Tinggi | CSV menaruh nilai pengguna langsung ke sel spreadsheet; nilai yang diawali karakter formula dapat dievaluasi saat dibuka. | Diperbaiki dengan quoting CSV dan netralisasi awalan formula spreadsheet, dengan tes regresi. |
| Tinggi | RPC `admin_delete_canceled_order` yang dipanggil UI tidak ada di produksi; bundle lama hanya mengizinkan `admin`, sementara halaman/rute, tipe TypeScript, dan enum `app_role` pada bootstrap repo belum mencakup `super_admin` (enum produksi sudah memilikinya). | Ditambahkan bundle maju yang menyelaraskan enum, membuat RPC aman untuk `admin`/`super_admin`, membatasi status pada canceled, mencabut EXECUTE dari `PUBLIC`/`anon`, dan memperbolehkan rute serta model role super-admin hanya untuk `/admin/orders`. Merchant tetap ditolak di route dan RPC. |
| Tinggi | Referensi foreign key ke pesanan mencakup catatan keuangan dengan `ON DELETE RESTRICT`; beberapa relasi lain menggunakan cascade. | RPC tidak menghapus catatan keuangan untuk memaksa penghapusan. FK pelindung dibiarkan gagal dan error diterjemahkan menjadi pesan bahwa pesanan masih memiliki referensi keuangan. Satu pesanan target belum diberikan dan belum ada data yang dihapus. |
| Sedang | Pemeriksaan privilege produksi menemukan `anon` dapat EXECUTE `admin_reject_order_payment`, sedangkan bundle repo mencabut grant tersebut. | Bundle baru menyelaraskan grant produksi/repo dengan mencabut akses `PUBLIC`/`anon` dan mempertahankan `authenticated`; fungsi tetap memvalidasi admin di server. |
| Tindak lanjut keamanan | Advisor Supabase melaporkan temuan umum termasuk tabel RLS aktif tanpa policy dan fungsi SECURITY DEFINER yang dapat dieksekusi `anon`; cakupannya lebih luas dari halaman pesanan. | Temuan di luar RPC pesanan tidak diubah. Tinjau setiap fungsi/policy sesuai tujuan public/guest dan uji akses yang harus ditolak sebelum perubahan terpisah. Rujukan: [Supabase Database Linter](https://supabase.com/docs/guides/database/database-linter). |

## Pemeriksaan alur yang dipertahankan

- Daftar pesanan membaca `public.orders` dan relasi merchant; RLS admin tersedia pada tabel tersebut.
- Perubahan status tetap melalui `merchant_transition_order`, yang memeriksa autentikasi dan admin/merchant, mengunci pesanan, memvalidasi lifecycle, dan mencatat riwayat status.
- Verifikasi pembayaran memakai `merchant_verify_order_payment`; database membolehkan admin atau merchant pemilik pesanan dan mensyaratkan bukti bayar.
- Penolakan bukti memakai `admin_reject_order_payment`; RPC mensyaratkan admin, alasan, dan bukti transfer.
- Penghapusan pesanan batal tetap lewat `admin_delete_canceled_order`; versi baru mensyaratkan `auth.uid()` dan role `admin` atau `super_admin`, serta membiarkan FK ke catatan keuangan melindungi integritasnya.
- Subscriptions realtime, assignment kurir, retry/error state tabel, dan ekspor hanya data yang sudah difilter tetap dipertahankan.

## Rencana validasi

1. Jalankan tes unit/helper, tes kontrak halaman pesanan, dan tes kontrak role/grant RPC.
2. Jalankan ESLint, type-check yang tersedia, suite tes, validator bootstrap/migrasi, dan build produksi.
3. Tinjau seluruh diff agar tidak ada perubahan schema, data produksi, konfigurasi paket, atau perubahan tak terkait.
4. Bundle sudah diterapkan ke proyek produksi melalui jalur migrasi resmi. Jika RPC harus ditarik, jalankan rollback maju `REVOKE ALL ON FUNCTION public.admin_delete_canceled_order(uuid) FROM PUBLIC, anon, authenticated; DROP FUNCTION IF EXISTS public.admin_delete_canceled_order(uuid);`; ini mengembalikan ketiadaan RPC seperti keadaan awal dan tidak mengubah pesanan. Grant anonymous untuk RPC penolakan pembayaran tetap dicabut demi least privilege. Jangan menjalankan penghapusan aktual tanpa UUID pesanan canceled yang diverifikasi dan konfirmasi eksplisit atas penghapusan permanen.

## Batas bukti

Tes dan build lokal tidak membuktikan seluruh perilaku production runtime. Sesudah migrasi, keberadaan fungsi SECURITY DEFINER dan grant diverifikasi: `anon` ditolak serta `authenticated` memiliki EXECUTE pada kedua RPC. Pengujian role melalui sesi JWT nyata belum dilakukan; kontrak peran diuji di source dan SQL. Pesanan target belum diberikan, sehingga belum ada penghapusan data atau pembacaan data pelanggan. Advisor Supabase adalah laporan umum proyek dan temuan harus ditriase per fungsi sebelum perubahan hak akses.
