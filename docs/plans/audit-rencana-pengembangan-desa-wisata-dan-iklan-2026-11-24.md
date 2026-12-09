# Audit dan Rencana Pengembangan Desa Wisata & Iklan — 24 November 2026

## Ringkasan eksekutif

Audit statis dilakukan pada repository `bonangpanjinur/Sadesa-fix`, checkout `audit-desa-wisata` yang mengikuti `origin/desa-wisata`, commit `947777a4` (`feat: surface tourism catalog in home and explore`). Working tree bersih saat audit. Tidak ada kode yang diubah, migrasi dijalankan, atau sistem produksi diakses.

**Kesimpulan:** fondasi komersial wisata sudah ada: penemuan destinasi, detail wisata, paket berharga, kapasitas bertanggal, booking, status booking yang dimutasi melalui RPC, pembayaran wisata sandbox, dan tiket/check-in. Yang belum ada adalah produk iklan berbayar khusus desa wisata dengan slot terbatas dan masa tayang tujuh hari. Iklan merchant dan banner promosi admin adalah sistem berbeda; menambahkan “desa wisata” sebagai opsi di UI saja tidak akan menjamin slot tidak terjual ganda, masa aktif akurat, pembayaran terverifikasi, atau metrik iklan yang benar.

Rekomendasi utama: bangun domain **Tourism Ads** terpisah namun memakai pola desain dan kontrol transaksi yang sudah dipakai pada inventory booking. Buat dua tipe produk dengan konfigurasi terpusat: **Banner Wisata** dan **Sorotan Teratas**. Admin mengatur kapasitas/harga, memoderasi kreatif, menyetujui pembayaran, mengalokasikan slot tujuh hari, menghentikan/mengembalikan dana sesuai kebijakan, dan melihat performa. Dashboard desa menyediakan pengajuan serta status/hasil iklan. Frontend publik menandai iklan dengan jelas, mempertahankan urutan organik dan menyediakan fallback ketika slot tidak aktif.

## Ruang lingkup dan metode

- Repositori/branch: `bonangpanjinur/Sadesa-fix`, `origin/desa-wisata` (checkout lokal bernama `audit-desa-wisata`).
- Pemeriksaan: route, halaman katalog/detail, dashboard desa, admin iklan/banner, hooks/API, pola Supabase/RPC/RLS, bootstrap migration, dan tes terkait.
- Audit bersifat statis. Test runner tidak dijalankan karena `node_modules` tidak tersedia. Hasil ini bukan verifikasi terhadap staging/produksi.

## Kondisi saat ini: apa yang sudah ada

### Frontend publik wisata

- Route katalog dan detail `/tourism` serta `/tourism/:id` tersedia (`src/App.tsx:538-539`); homepage menautkan bagian wisata ke katalog (`src/pages/Index.tsx:496-530`).
- Katalog memuat pencarian, filter desa/fasilitas, sort terdekat/populer/terbaru dan kartu wisata (`src/pages/TourismPage.tsx:58-95,119-174`). Detail menampilkan deskripsi, fasilitas, kontak/media sosial, peta, dan informasi booking (`src/pages/TourismDetail.tsx:192-243`).
- Tidak ditemukan placement iklan wisata di katalog. `fetchPromotions` memiliki tipe `wisata_populer` (`src/lib/promotions.ts:4-20,120-168`), tetapi tidak ditemukan sebagai konsumen placement berbayar pada halaman katalog.
- Error pengambilan wisata dikembalikan sebagai array kosong (`src/lib/api.ts:699-702`), sementara halaman katalog menampilkan keadaan kosong (`src/pages/TourismPage.tsx:211-221`). Jadi kegagalan jaringan dapat tampak seperti belum ada destinasi.
- Opsi “Terbaru” tidak menggunakan timestamp, melainkan mempertahankan urutan default (`src/pages/TourismPage.tsx:84-91`). Detail menyatakan harga/tiket perlu ditanyakan kepada operator (`src/pages/TourismDetail.tsx:185-189`), sehingga pengalaman menemukan informasi harga publik masih terbatas.
- Filter fasilitas berupa badge klik tanpa semantik tombol/keyboard (`src/pages/TourismPage.tsx:159-173`); kontrol berbagi/back pada detail tidak seluruhnya punya label aksesibel atau aksi (`src/pages/TourismDetail.tsx:119-129`).

### Dashboard pengelola desa

- Navigasi memisahkan Destinasi Wisata, Paket Wisata, Pemandu, dan Laporan Wisata (`src/components/desa/DesaSidebar.tsx:57-73`).
- Pengelolaan destinasi dan paket/harga/inventori memang sengaja terpisah: destinasi mengedit konten/kontak/fasilitas/keaktifan (`src/pages/desa/DesaTourismPage.tsx:24-50,99-139`); paket memiliki nama, harga per orang, durasi, batas peserta, status, pemandu, dan kapasitas bertanggal (`src/pages/desa/DesaPaketWisataPage.tsx:135-177,283-315`; `src/components/desa/TourismInventoryManager.tsx:37-69,79-132`).
- Booking, perubahan status melalui RPC, dan check-in tiket tersedia (`src/pages/desa/DesaPaketWisataPage.tsx:191-199,324-385`; `src/lib/tourismTicketApi.ts:15-28`). Ini sebaiknya dipertahankan—jangan mengganti mutasi aman tersebut dengan update status langsung dari UI.
- Dashboard menampilkan ringkasan/count kunjungan dan shortcut generik, bukan antrean booking atau check-in yang perlu tindakan (`src/pages/desa/DesaDashboardPage.tsx:48-84,136-150`). Daftar booking mengambil maksimum 50 tanpa pagination yang tampak (`src/pages/desa/DesaPaketWisataPage.tsx:113-120`).
- Laporan wisata terutama menampilkan view destinasi; rating diisi `null` dan filter periode belum memengaruhi kueri/agregasi (`src/pages/desa/DesaLaporanWisataPage.tsx:43-69,81-120`). Data pendapatan booking berada terpisah di laporan keuangan (`src/pages/desa/DesaLaporanKeuanganPage.tsx:50-59,80-115,251-294`).

### Admin, iklan, dan promosi

- `AdminIklanPage` mengelola paket iklan merchant seperti search/category/home banner/rekomendasi, harga per hari, durasi maksimum, persetujuan, penolakan dan metrik view/click (`src/pages/admin/AdminIklanPage.tsx:42-70,87-95,109-180`). Data bersumber dari `ad_packages` dan `merchant_ads` (`:109-134`). Ini konteks iklan merchant, bukan inventori iklan wisata desa.
- Admin banner memelihara promosi bertipe `banner` pada tabel `promotions`, termasuk tanggal dan urutan (`src/pages/admin/AdminBannersPage.tsx:64-112,168-192`). `fetchBannerPromotions` menggabungkan banner admin dengan iklan merchant `home_banner` (`src/lib/promotions.ts:170-216`). Memakai tabel/placement ini untuk wisata tanpa pemisahan dapat mencampur laporan, lifecycle, hak akses, dan inventori yang berbeda.
- Admin memiliki daftar/detail desa untuk persetujuan dan informasi destinasi, tetapi tab wisata di detail desa berupa ringkasan, bukan kontrol paket/booking (`src/pages/admin/AdminVillagesPage.tsx:62-79,152-168`; `src/pages/admin/AdminVillageDetailPage.tsx:85-143,394-400`). Penetapan role `admin_desa` dan relasi desa di `user_villages` adalah dua hal yang berbeda (`src/pages/admin/AdminRolesPage.tsx:46-53,115-151`; `src/components/admin/VillageAddDialog.tsx:263-278`).

### Database dan keamanan

- Canonical database path repo adalah bundle `supabase/bootstrap` serta manifest, bukan arsip migrasi; CI memvalidasi bundle/manifest (`.github/workflows/migrations-ci.yml:24-59`; `scripts/validate-bootstrap-bundles.py:28-78`; `supabase/bootstrap/manifest.json:1470-1499`). Perubahan skema harus melalui cara canonical ini.
- Fondasi transaksi terbatas tersedia pada `create_tourism_booking`: locking slot, pembersihan hold kadaluarsa, hitung reservasi dan insert dalam transaksi (`supabase/bootstrap/157_20261123210000_tourism_dated_inventory.sql:223-266`). Pola ini cocok sebagai referensi untuk klaim inventori iklan.
- Mutasi booking wisata memakai RPC yang memeriksa scope desa/status dan direct update dibatasi (`.../157_20261123210000_tourism_dated_inventory.sql:273-321`). Payment settlement wisata memverifikasi identitas/nominal dan mengatasi duplicate/late payment (`supabase/bootstrap/158_20261123220000_gdc_tourism_sandbox_payments.sql:230-265`), tetapi seluruh integrasi ini **sandbox-only**, dinonaktifkan default dan dikaitkan ke booking wisata—bukan pembayaran iklan.
- Tidak ditemukan skema domain iklan wisata untuk order/campaign, penahanan slot, settlement, expiry, audit event atau tracking event. Generated types juga perlu diperbarui ketika domain baru ditambahkan (`src/integrations/supabase/types.ts`).

## Temuan audit yang harus diprioritaskan

1. **P0 — Jangan menjual slot dengan pemeriksaan frontend saja.** Slot terbatas harus dikunci secara atomik di server/DB, termasuk overlap seluruh durasi. Kueri availability tidak dapat menjadi jaminan; dua admin/pemesan dapat melihat slot kosong bersamaan.
2. **P0 — Pembayaran dan penyajian iklan adalah state machine server-authoritative.** Frontend tidak boleh mengubah `paid`, reviewer, tanggal aktif, harga final, atau inventori. Tourism GDC yang ada sandbox-only dan tidak boleh dianggap siap menerima uang iklan produksi.
3. **P1 — Pisahkan produk iklan desa dari iklan merchant/banner generik.** Gunakan sumber data, laporan, aturan kepemilikan, moderasi dan hak akses tersendiri; boleh memakai shared visual components, tidak menggabungkan state/funding table.
4. **P1 — Perbaiki error/empty dan sort pada katalog.** Bedakan kosong sah, tidak ada hasil filter, dan gagal memuat; sediakan retry. “Terbaru” perlu timestamp yang tervalidasi atau dihapus.
5. **P1 — Satukan navigasi kerja harian pengelola desa.** Beri akses dari dashboard ke antrean booking/check-in, bukan hanya hitungan wisata; tetap bedakan destinasi (konten), paket (harga), kapasitas, booking, dan produk.
6. **P2 — Jadikan laporan bermanfaat untuk keputusan.** Gabungkan views, klik, booking, konversi, pendapatan bersih/gross, pembatalan, dan periode yang benar-benar diterapkan. Jangan menampilkan rating sebelum sumber rating ada.

## Rancangan produk iklan yang disarankan

### Dua placement berbayar

1. **Banner Wisata** — materi visual kaya, tampil di atas katalog atau titik lain yang disepakati. Responsive dengan area tinggi yang stabil, CTA ke destinasi/paket, tanggal tayang. Wajib label “Iklan”/“Bersponsor”.
2. **Sorotan Teratas** — satu kartu bersponsor sebelum daftar organik, struktur informasi sama dengan kartu destinasi, label jelas. Tidak mengubah ranking/filter organik dan tidak menyamar sebagai hasil “terpopuler”.

Admin mengatur untuk tiap placement: aktif/nonaktif, harga tetap per tujuh hari (atau durasi baku 7 x 24 jam), jumlah slot per window, kreatif yang diizinkan, kalender tayang, wilayah/targeting yang disetujui, aturan moderasi, dan kebijakan pembatalan/refund. Kapasitas dan harga bukan angka hard-coded pada komponen.

**Disiplin UX:** tampilkan maksimal jumlah placement sesuai kapasitas yang dijual; jika tidak ada iklan valid, jangan tampilkan placeholder kosong—tampilkan hasil organik seperti biasa. Rotasi hanya jika kapasitas produk memang menjual rotasi; tulis aturan jangkauan/slot secara jujur di checkout. Hindari autoplay; jangan menurunkan kejelasan kartu organik; tracking impresi hanya ketika placement tampak, bukan saat data sekadar di-fetch.

### Usulan status lifecycle

`DRAFT → SUBMITTED → RESERVED/PAYMENT_PENDING → PAID_PENDING_REVIEW → APPROVED_SCHEDULED → ACTIVE → COMPLETED`

Cabang: `REJECTED` (dengan alasan dan refund/void yang tercatat), `CANCELLED` (sesuai kebijakan), `PAYMENT_EXPIRED`, `REFUND_PENDING`, `REFUNDED`, `PAUSED` (hanya oleh admin dengan alasan). Aktivasi serta akhir penayangan ditetapkan server. Gunakan hold berumur pendek saat pembayaran tertunda; pembayaran sukses mengunci inventori sampai akhir. Jika approval dilakukan setelah bayar dan iklan ditolak, proses refund wajib jelas. Alternatif approval sebelum pembayaran hanya layak jika hold expiry dan timeout dijalankan dengan andal.

Tetapkan definisi waktu sebelum implementasi: rekomendasi `7 x 24 jam` mulai `starts_at` server, disimpan `timestamptz`; UI menampilkan zona waktu yang eksplisit. Jika bisnis menghendaki tujuh hari kalender lokal, gunakan IANA timezone dan batas akhir hari yang eksplisit, bukan penambahan integer tanggal browser.

### Model domain minimum (usulan, bukan skema yang sudah ada)

- `tourism_ad_products`: konfigurasi placement, harga, mata uang, kapasitas per window, status dan batas kebijakan. Harga yang dibeli disalin sebagai snapshot ke campaign.
- `tourism_ad_campaigns`: village/destination owner, kreatif, target, product/placement, status, periode yang diminta/aktual, reviewer, alasan, amount/currency snapshot, waktu submit/approval/paid/serve/expiry.
- `tourism_ad_slot_capacity` atau bucket inventory dan `tourism_ad_slot_reservations`: keyed menurut placement dan interval/window; state `HELD/CONFIRMED/RELEASED/EXPIRED`; idempotency key; hold expiry. Transaksi mengunci seluruh bucket yang dibutuhkan atau tidak mengunci apa pun. Untuk kapasitas eksklusif gunakan exclusion constraint pada range waktu atau row inventory terkunci; untuk kapasitas >1, ledger row/bucket dengan locking. Jangan mengandalkan `COUNT(*)` tanpa lock.
- `tourism_ad_payments`: payment attempt/reference provider unik, jumlah/mata uang snapshot, status, expiry, waktu settlement, idempotency/provider event ID. Jaga payload provider terbatas/privat.
- `tourism_ad_events`: append-only audit untuk pengajuan, payment, approval/rejection, jadwal, pause, serve, expiry, refund/release dengan actor, timestamp, reason dan referensi transaksi.
- Metrik: event impression/click terpisah atau counter agregat server-authoritative. Tracking harus memiliki timestamp server, rate limit/anti-bot, kebijakan privasi retensi dan deduplikasi yang masuk akal. Jangan izinkan anon/authenticated menulis langsung ke tabel campaign/payment.

### Otorisasi

Putuskan terlebih dahulu siapa yang boleh membeli: admin desa, pelaku usaha wisata terverifikasi, atau akun kampanye desa. Validasi `user_villages`/ownership di RPC pada setiap mutasi. `admin_desa` tidak otomatis berarti user memiliki desa tertentu. Hanya reviewer platform yang boleh menyetujui; pemilik tidak dapat menyetujui kampanye sendiri. Gunakan RLS least privilege, RPC berizin minimum, pemeriksaan tenant di server, dan audit log immutable.

## Peta UX per peran

### Pengunjung

- Katalog: header dan pencarian/filters, banner bersponsor yang diberi label, daftar dengan paling banyak satu slot Sorotan Teratas yang dilabeli, kemudian daftar organik sesuai sort/filter. Sediakan reset filter, status kosong yang informatif, error + retry, dan hasil count.
- Kartu tujuan konsisten memuat foto relevan, nama, desa, ringkasan, harga mulai dari paket yang tersedia bila ada, serta CTA detail. Iklan memakai kartu setara, bukan desain manipulatif.
- Detail: hubungkan destinasi dengan paket aktif/harga/kapasitas dan CTA booking; gunakan route desa canonical berbasis ID, bukan slug turunan jika ID tersedia.
- Aksesibilitas: input berlabel, filter sebagai button/toggle dengan keyboard dan `aria-pressed`, nama accessible untuk ikon, touch targets memadai, reduce motion/pause carousel.

### Pengelola desa

Gunakan sidebar yang ada dan kelompokkan tanpa mengubah URL inti:

- **Ringkasan**: booking menunggu tindakan, kedatangan/check-in hari ini, paket aktif, kapasitas dekat, dan kampanye iklan aktif/kadaluarsa; setiap angka deep-link ke filter tepat.
- **Operasional wisata**: Destinasi; Paket & Harga; Kapasitas; Booking & Check-in (bisa satu area dengan tabs yang jelas).
- **Promosikan desa**: kampanye; tombol Buat kampanye; pilihan produk dan kalender slot; preview materi; ringkasan biaya/durasi; pembayaran; status dan alasan penolakan; performa view/click/booking. Tidak memberi kuasa kepada pengelola untuk langsung mengaktifkan iklan.
- **Laporan**: trafik destinasi, performa paket dan kampanye; laporan keuangan sebagai angka yang direkonsiliasi.

Tambahkan paginasi, filter tanggal/status, serta pencarian pada antrean booking; tampilkan kontak, jumlah peserta, payment state, detail paket dan tindakan yang hanya tersedia untuk transisi valid. Tetap gunakan RPC `transition_tourism_booking` dan `checkin_tourism_group_ticket`.

### Admin platform

- **Inventory & harga**: jumlah slot per placement/window, kalender tersedia/terpesan/hold, harga, aktif, revenue forecast; audit perubahan konfigurasi.
- **Moderasi**: antrean kampanye, preview desktop/mobile, pemeriksaan link/konten, pemilik/desa, bukti/payment state, approve/reject dengan alasan template dan refund/void.
- **Manajemen aktif**: pause/resume dengan alasan, reschedule/refund dengan aturan, expiry terverifikasi; jangan mengedit tanggal aktif secara lepas dari transaksi.
- **Laporan**: nilai transaksi dibayar vs pending/refund, fill rate per placement, impresi valid, klik, CTR, conversion ke detail/booking, pendapatan bersih dan kampanye berakhir.
- **Kontrol desa**: tampilkan `admin_desa` dan relasi desa bersama-sama; transfer/revoke kepemilikan harus eksplisit dan audit.

## Arsitektur teknis yang disarankan

1. Frontend baca daftar produk/availability dari view/RPC read-only yang hanya menampilkan slot valid. Server memutuskan ulang ketersediaan saat claim.
2. RPC `create_tourism_ad_campaign` melakukan validasi user/village/destination/creative, membaca harga dan aturan dari tabel produk, membuat campaign dan menahan semua bucket secara atomik dengan idempotency key. Waktu hold ditentukan server.
3. Pembayaran ad khusus melalui provider produksi yang disetujui—bukan reuse flow tourism GDC sandbox. Edge function memverifikasi autentikasi webhook/provider signature; settlement RPC service-role-only mengunci attempt+campaign+reservation, mencocokkan amount/currency/reference, mencegah duplicate/late settlement, lalu mengubah state dan menulis audit event atomik.
4. Review/admin RPC memvalidasi role platform, paid status, campaign state dan tidak ada konflik; approval menetapkan serving window server-side dan menjamin tepat 7 hari. Penolakan menginisiasi refund/void dan release inventory sesuai state finansial.
5. Public serving endpoint/RPC hanya mengembalikan campaign paid, approved, active pada saat query, dengan field allowlist. Klien tidak memutuskan kelayakan iklan.
6. Expiry dijalankan worker/scheduler yang idempotent. Eligibility tetap menggunakan `ends_at > now()` sehingga keterlambatan worker tidak memperpanjang iklan. Job mengubah status dan menutup reservation; rekonsiliasi periodik membandingkan provider dengan payment/campaign.
7. Tambahkan indeks untuk `(placement, status, starts_at, ends_at)`, unique idempotency/provider references, constraints valid duration, RLS dan tes allow/deny lintas desa.
8. Tambahkan generated Supabase types. Ikuti kebijakan bootstrap: SQL ordered bundle, update manifest/hash melalui script proyek, validasi bundle. Deploy melalui pipeline/migrasi staging; jangan jalankan bundle langsung pada produksi.

## Rencana pengembangan bertahap

### Fase 0 — Keputusan produk dan baseline (sebelum coding)

- Tetapkan pembeli yang berhak, slot per placement, aturan overlap/rotasi, definisi tujuh hari/timezone, harga, pajak/biaya, pembayaran provider produksi, kebijakan refund, kreatif/landing page, dan atribusi conversion.
- Tetapkan definisi KPI dan baseline lalu dokumentasikan alur kerja admin serta desa.
- Buat matriks peran: pengunjung, pemilik desa, admin desa, reviewer admin platform, finance/support.

**Gate:** seluruh aturan kapasitas/pembayaran/approval tertulis; belum ada penjualan slot live sebelum provider dan refund siap.

### Fase 1 — Foundation dan admin inventory

- Migration domain campaign/products/slot reservation/payment event/audit, constraints, RLS, indexes, RPC dan generated types.
- UI admin produk/harga/capacity calendar, approval queue, audit history.
- Tes concurrency dua claim pada window yang sama, hold expired, duplicate payment webhook, late payment, refund, cross-village denial, unauthorized admin actions.

**Gate:** tidak bisa oversell di bawah request bersamaan; semua transition atomik/idempotent; tes migration/security lulus.

### Fase 2 — Pengajuan desa dan transaksi

- Tambah halaman “Promosikan Desa” pada dashboard desa; preview aset, slot availability (informatif), kalkulasi harga dari server, submit, bayar, status, rejection/refund.
- Payment provider produksi disambungkan melalui Edge Function/Webhook terverifikasi; settlement server-side; rekonsiliasi dan refund runbook.
- Moderasi konten/tautan dan batas ukuran/aspek gambar.

**Gate:** staging end-to-end (hold → bayar → review → serve → expiry, beserta gagal/refund) disaksikan admin dan pemilik desa.

### Fase 3 — Public placements dan analytics

- Tambah banner wisata dan satu slot Sorotan Teratas ke `/tourism`; label sponsor, asset dimension/fallback, frekuensi, responsive layout dan tracking.
- Tracking impression/click server-side, dedupe/rate limit, privacy retention; attribution dari click ke detail/booking dengan event yang tidak mencampur transaksi.
- Tes accessible keyboard/screen reader, mobile, empty/no ads, error state, filtering/sorting, sponsor tidak mengubah ranking organik.

**Gate:** metrik di dashboard cocok dengan event sample; label iklan selalu tampak; ketika tak ada kampanye valid, katalog organik tetap berfungsi.

### Fase 4 — Operasional dan optimasi

- Ringkasan dashboard untuk pending booking, kedatangan, check-in dan campaign state; pagination/filter booking.
- Laporan per periode yang benar, revenue reconciliation, booking conversion, fill rate/CTR, dan sales funnel.
- Eksperimen harga/kapasitas hanya setelah volume dan baseline cukup; gunakan waitlist slot jika penuh, jangan mengubah aturan slot secara diam-diam.

## KPI dan definisi

- **Gross ad sales**: nilai invoice kampanye yang berhasil dibayar, tidak termasuk pending/rejected; pisahkan refund/void.
- **Net ad revenue**: gross yang settled dikurangi refund, payment fees dan komisi yang disepakati.
- **Slot fill rate**: slot/kapasitas yang confirmed dibagi kapasitas yang tersedia untuk window yang sama; definisi rotasi harus diatur dulu.
- **Valid impressions, unique clicks, CTR**: dihitung server-side dan deduplicated menurut kebijakan; jangan hitung fetch UI sebagai impression.
- **Destination detail CTR / booking conversion**: click bersponsor ke tampilan detail lalu booking terkonfirmasi/dibayar, menggunakan attribution window yang terdokumentasi.
- **Operasional desa**: waktu median review, % pengajuan disetujui, kegagalan pembayaran/hold expiry, booking pending aging, refund/komplain.
- **Pengalaman katalog**: time-to-content, error rate, no-results rate, filter reset, accessibility issues; iklan tidak menurunkan keberhasilan organik.

## Strategi test dan rilis

- Unit: validasi duration/price/creative, reducer/state transition, expiry boundary/timezone, eligibility ranking, attribution.
- Database: migration validation + test RLS allow/deny; concurrency test inventory; idempotency settlement; rollback/release/refund; expiry worker retry.
- UI: loading/error/empty/no-ad; campaign submission and validation; admin review; keyboard labels; sponsor disclosure; mobile layout; booking queue pagination.
- Integration/UAT: desa user tidak dapat membaca/mengubah kampanye desa lain; desa tidak dapat approve; admin finance/reviewer scope; provider duplicate/late callback; ad tepat tujuh hari dan tidak served sesudah expiry.
- Pipeline: `pnpm validate:package-manager`, tes terarah, `pnpm validate:db-bootstrap`, migration CI, lint/type/build dan integration test sesuai area. Saat audit ini tests tidak dijalankan karena dependencies belum terpasang.
- Deployment: migrasi hanya lewat authorized staging/prod pipeline setelah rollback/recovery dan bukti UAT. Audit ini tidak mengklaim schema prod sudah sama dengan branch.

## Hal yang perlu diputuskan pemilik produk

1. Slot diiklankan berdasarkan tanggal mulai tetap (mis. per minggu) atau start fleksibel dengan overlap temporal? Slot eksklusif atau lebih dari satu banner berjalan sekaligus?
2. Siapa yang membeli/membayar: pemerintah desa, admin desa, atau usaha wisata individual?
3. Pembayaran sebelum moderasi atau moderasi sebelum pembayaran? Siapa menanggung refund dan SLA review?
4. Harga flat 7 hari per placement atau berbeda menurut wilayah/season/traffic? Kapasitas perlu bisa dikelola tanpa mengubah SQL.
5. Banner tampil di atas pencarian atau dalam daftar? Apakah banner dan Sorotan Teratas bisa dibeli bersamaan? Maksimum ad per viewport/session?
6. Metrik dan attribution mana yang dijanjikan kepada pembeli, dan berapa lama event/user-level data disimpan?

## Referensi kode utama

- Katalog publik: `src/pages/TourismPage.tsx`, `src/pages/TourismDetail.tsx`, `src/lib/api.ts`, `src/lib/promotions.ts`.
- Pengelolaan desa: `src/pages/desa/DesaTourismPage.tsx`, `src/pages/desa/DesaPaketWisataPage.tsx`, `src/pages/desa/DesaDashboardPage.tsx`, `src/components/desa/DesaSidebar.tsx`, `src/pages/desa/DesaLaporanWisataPage.tsx`.
- Admin iklan/banner: `src/pages/admin/AdminIklanPage.tsx`, `src/pages/admin/AdminBannersPage.tsx`, `src/pages/admin/AdminIklanLaporanPage.tsx`.
- Secure tourism patterns: `supabase/bootstrap/156_20261123195000_tourism_secure_booking_create.sql`, `157_20261123210000_tourism_dated_inventory.sql`, `158_20261123220000_gdc_tourism_sandbox_payments.sql`, `159_20261124053000_tourism_group_tickets_checkin.sql`.

---

*Dokumen ini adalah audit snapshot atas source branch pada 24 November 2026. Rekomendasi adalah rencana; tidak menyatakan bahwa fitur iklan wisata telah dibangun atau bahwa perilaku tersebut sudah terverifikasi di produksi.*
