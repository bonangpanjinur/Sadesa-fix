# Rencana Audit dan Perbaikan Manajemen Pesanan Admin — 23 November 2026

## Cakupan dan sumber pemeriksaan

Audit menelusuri `src/pages/admin/AdminOrdersPage.tsx`, komponen `DataTable` dan dialog detail, utilitas status pesanan, RPC serta migrasi bootstrap yang dipanggil halaman, tes kontrak, dan skema Supabase proyek Sadesa (`xqdbnlcvboelvkdotilj`). Produksi tidak diubah; pemeriksaan database bersifat baca-saja.

## Temuan dan tindakan

| Prioritas | Temuan | Tindakan |
|---|---|---|
| Tinggi | Filter tanggal mengubah `created_at` ke tanggal UTC (`toISOString`) padahal input tanggal memakai kalender lokal browser. Pesanan dekat pergantian hari lokal bisa salah terfilter. | Diperbaiki dengan pembentukan tanggal kalender dalam zona waktu lokal pengguna dan tes eksplisit untuk batas UTC/Jakarta serta Amerika/Los Angeles. |
| Sedang | Filter status tidak mencakup semua status lifecycle database, termasuk `READY`, beberapa status kurir, penolakan pembeli, dan refund; pilihan pengiriman tidak menampilkan `EXPEDITION`. | Lengkapi label status dan pilihan filter, selaras dengan status di skema serta utilitas status bersama. |
| Tinggi | CSV menaruh nilai pengguna langsung ke sel spreadsheet; nilai yang diawali karakter formula dapat dievaluasi saat dibuka. | Diperbaiki dengan quoting CSV dan netralisasi awalan formula spreadsheet, dengan tes regresi. |
| Tindak lanjut keamanan | Advisor Supabase melaporkan banyak temuan keamanan umum, termasuk tabel RLS aktif tanpa policy dan SECURITY DEFINER function yang dapat dieksekusi role `anon`; total advisor mencakup area luas, bukan hanya halaman pesanan. Pemeriksaan privilege produksi juga menemukan `anon` dapat EXECUTE `admin_reject_order_payment`, sedangkan bundle repo sudah mencabut grant tersebut. Isi fungsi tetap memeriksa `auth.uid()` dan admin, tetapi grant itu tidak perlu dan menunjukkan drift database/repo. | Tidak diubah otomatis. Tinjau setiap fungsi/policy sesuai tujuan public/guest, cocokkan migrasi/deployment drift, kemudian buat migrasi least-privilege teruji untuk lingkungan staging terlebih dahulu. Rujukan: [Supabase Database Linter](https://supabase.com/docs/guides/database/database-linter). |

## Pemeriksaan alur yang dipertahankan

- Daftar pesanan membaca `public.orders` dan relasi merchant; RLS admin tersedia pada tabel tersebut.
- Perubahan status tetap melalui `merchant_transition_order`, yang memeriksa autentikasi dan admin/merchant, mengunci pesanan, memvalidasi lifecycle, dan mencatat riwayat status.
- Verifikasi pembayaran memakai `merchant_verify_order_payment`; database membolehkan admin atau merchant pemilik pesanan dan mensyaratkan bukti bayar.
- Penolakan bukti memakai `admin_reject_order_payment`; RPC mensyaratkan admin, alasan, dan bukti transfer.
- Penghapusan pesanan batal tetap lewat `admin_delete_canceled_order` dan dibatasi pada status batal serta pemeriksaan admin.
- Subscriptions realtime, assignment kurir, retry/error state tabel, dan ekspor hanya data yang sudah difilter tetap dipertahankan.

## Rencana validasi

1. Jalankan tes unit/helper dan tes kontrak halaman pesanan.
2. Jalankan ESLint, type-check yang tersedia, suite tes, validator bootstrap/migrasi, dan build produksi.
3. Tinjau seluruh diff agar tidak ada perubahan schema, data produksi, konfigurasi paket, atau perubahan tak terkait.
4. Untuk tindak lanjut advisor Supabase, kategorikan finding per domain; verifikasi kebutuhan anon/guest, uji akses di staging (termasuk akses yang harus ditolak), lalu deploy melalui jalur migrasi resmi dengan rencana rollback.

## Batas bukti

Tes dan build lokal tidak membuktikan perilaku deployment/production runtime. Data status pesanan pada Supabase hanya diperiksa secara agregat; tidak dilakukan pembacaan data pelanggan atau mutasi produksi. Advisor Supabase adalah laporan umum proyek dan temuan harus ditriase per fungsi sebelum perubahan hak akses.
