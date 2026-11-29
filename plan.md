# Audit dan pembaruan marketplace jasa

## Tujuan
Menyelaraskan fitur jasa untuk tiga aktor: admin, penyedia jasa, dan penyewa/pembeli. Unit tarif publik dan input provider hanya menggunakan **per jam**, **per hari**, dan **per proyek**. Model tarif **per selesai** dihentikan karena ambigu terhadap definisi unit, scope, acceptance, dan perhitungan payout.

## Keputusan produk
- **Per jam**: quantity dalam jam dan waktu mulai.
- **Per hari**: quantity dalam hari serta tanggal mulai/selesai.
- **Per proyek**: quantity proyek, scope, deliverable, dan target selesai.
- **Rating**: filter publik menyediakan semua rating, 3+, 4+, 4,5+, dan 5+. Listing tanpa ulasan tidak dipresentasikan sebagai 0,0 agar tidak menyesatkan.
- **Admin**: tetap menjadi pengendali verifikasi provider/listing, bukti bayar, escrow, payout, refund, dan laporan.
- **Penyedia**: listing dimulai dari per proyek, bisa dinegosiasikan per unit, dan dashboard menampilkan status, SLA, quote, pekerjaan, serta payout.
- **Pembeli**: melihat unit yang jelas, rating yang jujur, area, harga mulai, detail kerja sesuai unit, quote, pembayaran ke admin, dan konfirmasi selesai.

## Implementasi
Perubahan UI dipusatkan pada halaman katalog publik, detail jasa, listing provider, request buyer/provider, dan review listing admin. Migration baru menutup pembuatan/penayangan offering per selesai dan mengarsipkan offering lama tanpa mengubah histori request lama.

## Tahap lanjutan — review jasa (repository-only)

Status `service_requests.COMPLETED` adalah status final setelah konfirmasi requester dan provider serta pencatatan payout oleh admin; tombol konfirmasi salah satu pihak saja tidak membuka hak submit review. Satu request hanya memiliki satu review aktif. RPC `service_submit_review` mengambil requester, provider, dan profil dari request terkunci, menerima rating 1–5 serta komentar opsional, dan hanya mengizinkan submit requester pada request `COMPLETED` yang dikonfirmasi kedua pihak. Review baru berstatus `PENDING`; penolakan admin wajib memiliki catatan dan requester boleh memperbaiki lalu mengirim ulang review yang ditolak. Review pending/ditolak tidak memengaruhi rating.

RLS membatasi isi review kepada requester dan admin; tulisan review tidak menjadi permukaan publik. RPC admin-only menyetujui/menolak review, sedangkan trigger tepercaya menghitung ulang `service_profiles.rating` dan `review_count` hanya dari baris `APPROVED`, mengunci row profil sebelum agregasi agar refresh provider yang sama terserialisasi, serta mencegah client mengubah ringkasan itu langsung. Katalog dan detail provider tetap membaca ringkasan dari `service_provider_directory`. Buyer mengelola status/submit pada riwayat request, moderasi berada pada route admin jasa, dan UI menoleransi tabel/RPC yang belum tersedia sampai migration diterapkan. Bundle forward-only `190` ditambahkan ke `supabase/bootstrap` dan manifest; migration tidak dijalankan terhadap database dalam tahap ini. Uji race/concurrency terhadap database tetap menjadi validasi staging terotorisasi sebelum rollout.

## Penyegaran homepage — menu layanan utama

Homepage mempertahankan lima tujuan utama: **Makanan & Minuman**, **Ojek**, **Belanja**, **Wisata**, dan **Jasa**. Panel layanan menggunakan pendekatan marketplace lokal yang tenang dan ramah: satu surface putih yang ringan, ikon berbentuk lingkaran dengan kontras hijau SaDesa, pembatas vertikal yang membantu pemindaian, serta state hover/focus/active yang terasa langsung tanpa mengubah route.

Prinsip implementasi:
- Hierarki visual mengutamakan ikon lalu label layanan; deskripsi konteks menjadi bantuan tambahan pada layar yang lebih lebar dan tetap tersedia untuk pembaca layar di mobile.
- Ukuran ikon dan padding dikurangi secara terukur pada viewport sempit agar lima pilihan tidak saling bertabrakan, sementara target sentuh tetap cukup besar.
- Kontrak route dan sumber ikon remote tetap sama; kegagalan gambar remote selalu kembali ke ikon Lucide.
- Jarak atas konten dipadatkan agar menu utama muncul lebih cepat setelah header dan alamat pengantaran.
- Aksen pastel pada ikon dibedakan per layanan—oranye untuk kuliner, hijau untuk ojek, amber untuk belanja, cyan untuk wisata, dan violet untuk jasa—agar pilihan mudah dipindai tanpa menambah garis dekoratif di atas menu.

## Navigasi Jelajah dan katalog wisata

Menu bawah hanya menampilkan **Beranda**, **Jelajah**, **Pesanan**, dan **Akun**; Wisata tidak lagi menjadi item navigasi terpisah karena sudah tersedia sebagai layanan utama di homepage. Hub **Jelajah** pada `/products` menampilkan kartu **Wisata Desa** bersama kategori produk dan mengarah ke route wisata yang sudah ada.

Halaman `/tourism` mempertahankan pencarian, filter desa, filter fasilitas, radius GPS, sorting, loading, dan empty state dengan tata letak filter responsif. Sorting **Terbaru** memakai timestamp `created_at`; kartu `TourismCardCompact` menampilkan fasilitas/lokasi dan tidak mengarang rating. Tampilan memiliki tab aksesibel **Destinasi** dan **Peta**; mode Peta memakai `TourismMap` berbasis OpenStreetMap, marker lokal yang membuka detail, serta marker pusat desa bila tersedia.

Form admin desa menyimpan tautan Google Maps dan koordinat destinasi. URL Google Maps lengkap mengekstrak koordinat ke database lalu langsung memperbarui marker preview; short link yang tidak membawa koordinat meminta admin memasang pin pada peta sebelum penyimpanan, tanpa memperluas pilot Google Maps checkout ke permukaan peta lain.


# Implementasi toko BUMDes — MVP

## Hasil yang dituju
Menyediakan pengajuan toko BUMDes yang terhubung ke satu desa dan satu record Merchant SaDesa, direktori publik toko BUMDes yang sudah lolos persetujuan merchant, serta penanda/cerita BUMDes pada storefront yang sudah ada. Produk, keranjang, checkout `/checkout`, order, halaman pembayaran `/payment/:orderId`, aplikasi QRIS, dan Edge Function GDC tetap menggunakan kontrak marketplace yang ada.

## Keputusan akses dan data
- Tambah penanda publik `merchants.is_bumdes` (default `false`) dan tabel privat `bumdes_entities` untuk nama legal badan usaha, merchant, desa, serta pembuat pengajuan. Nama legal tidak boleh tersedia pada query anonim/direktori publik.
- Pengajuan BUMDes dilakukan melalui RPC transaksional yang memanggil `register_merchant_atomic`, memverifikasi `user_villages.role = admin_desa` pada `p_village_id`, menyimpan entitas, lalu menandai merchant sebagai BUMDes. Persetujuan merchant yang ada menjadi gate publikasi; pengguna yang tidak berwenang tidak dapat menandai merchant biasa sebagai BUMDes.
- MVP mempertahankan `merchants.user_id` sebagai satu pengelola utama yang juga merupakan admin desa pengaju. Akses bersama bagi pengelola tambahan tidak dibuka sampai seluruh guard, RLS, RPC, QRIS, dan operasi toko mendukung membership secara konsisten.
- Kategori produk tetap bersumber dari `categories` yang dikelola admin; tambah seed idempoten untuk kategori “Oleh-oleh Desa” bila belum tersedia. Gunakan kategori yang sudah ada untuk kerajinan, makanan tradisional, dan hasil tani.

## UI dan alur
- Pada pendaftaran merchant yang ada, sediakan pilihan “Toko BUMDes”; minta nama legal dan desa yang memang dikelola akun admin desa. Kirim pengajuan dengan fungsi database khusus, bukan direct insert/update dari browser.
- Tambah halaman publik `/bumdes` yang hanya menampilkan merchant BUMDes berstatus aktif dan disetujui, menyediakan pencarian sederhana, dan membuka canonical storefront `/s/:slug`.
- Tampilkan badge BUMDes pada direktori toko dan storefront merchant; tampilkan cerita publik dari `merchants.business_description`. Tambah pintasan direktori dari halaman `/shops` dan daftar toko pada profil desa.
- Rancangan penempatan publik memakai tiga lapis discovery: profil desa menjadi hub utama yang menampilkan pemandu lokal, kanal BUMDes, peta, wisata, lalu tab UMKM/pedagang kecil; detail wisata menampilkan pemandu dan kanal BUMDes dalam konteks kunjungan; direktori `/bumdes` menjadi pintu masuk khusus untuk kanal kolektif. BUMDes tidak dicampur sebagai pengganti daftar UMKM, dan tidak dibuatkan checkout baru.
- Tidak menambah checkout atau payment gateway baru. Order tetap satu merchant per checkout. QRIS Dinamis hanya tersedia setelah admin mengaktifkan aplikasi dan mapping GDC untuk merchant BUMDes melalui alur merchant QRIS yang sama.

## Struktur proyek utama
- `src/pages/RegisterMerchantPage.tsx`: pilihan jenis toko dan pemanggilan RPC BUMDes.
- `src/pages/BumdesDirectoryPage.tsx`: direktori publik dan tautan ke storefront canonical.
- `src/pages/MerchantProfilePage.tsx`, `src/pages/ShopsPage.tsx`, `src/pages/VillageDetailPage.tsx`: badge dan jalur discovery yang memakai sumber data merchant.
- `src/App.tsx` dan `public/manus-routes.json`: deklarasi route publik.
- `supabase/bootstrap/185_..._bumdes_store_onboarding.sql` dan `supabase/bootstrap/manifest.json`: tabel, RLS, RPC, proteksi flag, serta seed kategori; migration dibuat untuk deployment terpisah dan tidak dijalankan terhadap database produksi.
- `src/lib/bumdesStoreContract.test.ts`: kontrak route, application, permission dan keamanan data.

## Arah visual
Gunakan sistem desain SaDesa yang sudah ada, bukan membuat brand atau alur transaksi terpisah: nuansa pasar desa lewat aksen hijau/alam, label asal desa, dan cerita usaha yang ringkas; komponen, spacing, warna token, mobile shell, header, dan bottom navigation tetap konsisten dengan katalog toko saat ini.

## Fase 2 — Pemenuhan pesanan Admin Desa

Konsol `/desa/bumdes/orders` tetap menjadi workspace lintas toko BUMDes hanya untuk Admin Desa yang ditugaskan ke desa tersebut; operator/pemilik toko tetap memakai `/bumdes/admin/orders` dan workspace merchant bersama. Tidak ada akses payout, pengaturan rekening owner, assignment kurir, pembatalan, atau mutasi shipment/tracking yang diberikan kepada Admin Desa.

Antrean menggunakan RPC `admin_desa_list_bumdes_orders` yang memverifikasi assignment desa di server, menerapkan pencarian (nomor order/pembeli/telepon/toko), filter status/toko/metode pembayaran/tanggal di database, dan memakai cursor stabil `(created_at, id)` dengan halaman 25 baris. Rentang tanggal mengikuti hari UTC sebagaimana perilaku filter lama. Query order mengembalikan hanya kolom konsol; status tidak lagi difilter terhadap maksimum 300 baris di browser.

Matriks tindakan Admin Desa dibatasi: `NEW`/`PENDING_CONFIRMATION → PROCESSED` hanya ketika pembayaran `PAID` atau order COD dengan `payment_status` sah `COD`/`UNPAID` (bukan `FAILED`/`PENDING_TRANSFER`); `PROCESSED → READY` hanya untuk `PICKUP`/`INTERNAL`; `READY → DONE` hanya untuk `PICKUP`; `DELIVERED`/`SENT → DONE` hanya untuk pemenuhan non-pickup. Status pembayaran, pembatalan/penolakan, assignment, progres kurir, dan status shipment bukan kewenangan Admin Desa. Order harus lolos gate pembayaran pada setiap transisi. `DONE` ditolak jika shipment parsial masih tertunda atau jumlah item belum seluruhnya dipenuhi.

Setiap transisi membutuhkan alasan 5–500 karakter, mengunci row pesanan, mencatat actor/status/waktu/alasan pada `order_status_history`, dan memakai request UUID idempoten untuk retry. RPC 4-arg dan wrapper 3-arg kompatibilitas hanya mengembalikan `order_id`/`status`, bukan seluruh row order. Detail order menampilkan expedition/tracking dan shipment parsial beserta status, nomor tracking, waktu, dan rincian item secara baca-saja. RLS shipment dan item shipment mengikuti scope BUMDes/desa; tidak ditambahkan policy mutasi untuk Admin Desa. Bundle forward-only `191` disiapkan di repository; migration tidak dijalankan ke database.


## Menu Admin Ojek — implementasi

Dashboard Ojek dipisahkan dari daftar perjalanan. Route `/admin/ojek-dashboard` menyajikan jumlah perjalanan berdasarkan hitungan database `exact` untuk 7/30 hari, status perjalanan aktif, pembatalan, serta ringkasan profil pengendara; daftar `/admin/rides` menjadi halaman Perjalanan Ojek berpaginasi 50 baris dengan total hasil exact. `/admin/ojek-settings` membaca kunci existing `registration_courier` dan menyimpan perubahan lewat `updateAppSetting`. Semua route tetap admin-only.

Tidak ada perubahan schema/RLS/RPC, tidak ada mutasi status perjalanan, dan tidak ada KPI atau menu keuangan Ojek. Definisi online mengikuti `isCourierOnline` dan batas kesegaran lokasi 90 detik. Karena `couriers` dipakai bersama pada perjalanan Ojek dan penugasan kurir pesanan serta belum ada penanda layanan khusus, dashboard mengungkap cakupan agregasi ini alih-alih mengklaim hitungan Ojek-only. Pengaturan tarif/komisi/saldo, pemisahan kurir per layanan, dan cakupan wilayah tetap di luar implementasi.


## Prioritas P0 — beneficiary dan kebijakan pembayaran wisata GDC

Untuk pilot wisata, beneficiary dipilih **per desa**: setiap `village_id` memiliki satu mapping active pada `tourism_gdc_village_accounts` yang berisi MID/account GDC terverifikasi. Payment selalu mengambil mapping dari `tourism_bookings.village_id` di server; browser tidak dapat mengirim atau memilih MID, account, nominal, beneficiary, atau status. Model merchant/operator induk, split payment, dan payout otomatis ke desa berada di luar pilot sampai Finance/Ops membuat keputusan settlement terpisah.

Booking hold tetap 24 jam, sedangkan setiap QRIS attempt berlaku 15 menit. QR expired tidak otomatis meng-expire booking yang masih valid: buyer dapat membuat attempt baru selama booking tetap `CONFIRMED`, `UNPAID`, dan hold belum habis. Setelah hold habis, booking menjadi `EXPIRED` dan kuota dilepas. Pembayaran terlambat, amount/reference mismatch, atau hasil provider yang ambigu tidak menjadi `PAID`; payment masuk `PAID_REVIEW` atau `UNKNOWN`, tidak menerbitkan tiket, dan masuk antrean Finance/Ops. Refund/cancellation paid harus melalui workflow review, void tiket, dan refund idempoten; admin desa tidak dapat mark-paid atau refund.

Implementasi dilakukan forward-only dan additive: pertahankan `tourism_gdc_settings`, `tourism_gdc_village_accounts`, `gdc_tourism_payments`, RPC wisata, serta `_shared/gdcSnap.ts`; tambahkan payment deadline, review/refund metadata, audit event, dan RPC admin-only untuk verifikasi mapping bila belum tersedia. `TOURISM_GDC_SANDBOX_ENABLED` tetap false sampai mapping sandbox terverifikasi dan UAT staging disetujui. Checkout Merchant, `orders`, ledger Merchant, dan settlement marketplace tidak diubah.

Rincian kontrak, state policy, konfigurasi, acceptance criteria, dan urutan pengerjaan ada pada `docs/plans/rancangan-prioritas-p0-beneficiary-policy-gdc-wisata.md`.

## Prioritas berikutnya — rekonsiliasi asynchronous wisata GDC

Worker terpisah `gdc-tourism-reconcile` memproses batch `PENDING` dan `UNKNOWN` yang sudah memiliki `reference_no`, serta payment `EXPIRED` dalam jendela recovery 24 jam. Scheduler wajib mengirim `x-cron-secret`; worker membuat client service-role sendiri, melakukan claim berbasis `last_status_queried_at`, lalu query provider menggunakan service code wisata `47`. Identity response wajib cocok pada `reference_no`, `partner_reference_no`, `external_id`, dan `serviceCode`; currency harus `IDR` dan amount harus sama sebelum settlement.

Response paid memakai RPC `settle_gdc_tourism_payment`; duplicate settlement ditangani idempoten oleh RPC. Payment terlambat, mismatch, atau settlement yang ditolak diarahkan ke `PAID_REVIEW`, sedangkan timeout/provider error tetap tercatat sebagai error rekonsiliasi dan tidak membuat attempt baru. Status provider gagal dapat menjadi `FAILED` untuk payment yang masih `PENDING`/`UNKNOWN`. Worker, konfigurasi, dan contract test tidak mereferensikan `orders`, ledger Merchant, atau settlement marketplace. Scheduler, secret, migration database, dan aktivasi sandbox tetap belum dilakukan sampai sandbox credential, mapping beneficiary, dan UAT tersedia.

Runbook UAT staging dengan matrix UAT-01 sampai UAT-14, bukti SQL redacted, prosedur manual worker, exit criteria, dan rollback disimpan di `docs/runbooks/uat-staging-gdc-tourism.md`. Eksekusi live masih menunggu staging URL/project, deployment migration 209, sandbox credential GDC, buyer/admin staging, serta approval test amount.
