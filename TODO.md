# TODO marketplace jasa

## Arsitektur ongkir berbasis wilayah — Fase 4 Admin UI

- [x] **Konsol manajemen tarif:** sediakan route admin-only `/admin/shipping-rates` dengan daftar rate card, filter status lifecycle dan scope wilayah, ringkasan jumlah total/aktif/menunggu approval/terjadwal, serta state loading/error/empty dan refresh.
- [x] **Workflow dari UI:** admin dapat membuat draft dengan scope, delivery type, model harga, versi, band jarak, dan kebijakan gratis ongkir; draft dapat diajukan, rate card submitted dapat disetujui/ditolak, dan rate card approved dapat diterbitkan melalui RPC Fase 3.
- [x] **Detail, audit, dan simulasi:** tampilkan band, periode berlaku, audit lifecycle, serta simulator jarak/subtotal yang menghitung tarif dasar, komponen jarak, surcharge, minimum/maksimum, subsidi gratis ongkir, dan nominal yang dibayar pembeli tanpa mengubah data.
- [x] **Integrasi navigasi dan route:** selaraskan `App.tsx`, sidebar admin, registry akses halaman, dan `public/manus-routes.json` untuk route manajemen tarif wilayah.

- [x] Hilangkan pilihan **Per selesai** dari katalog publik, form listing provider, detail request, dan review admin.

- [x] Jadikan **Per proyek** sebagai default listing baru provider.

- [x] Tambahkan filter rating **5+** dan label yang membedakan provider baru dari provider yang memiliki ulasan.

- [x] Tambahkan guard database agar offering baru tidak dapat menggunakan unit per selesai; offering lama diarsipkan aman.

- [x] Tahap lanjutan — review jasa: satu review per request; RPC submit hanya requester pada request `COMPLETED` setelah konfirmasi kedua pihak; review masuk antrean `PENDING`, admin dapat menyetujui atau menolak dengan catatan wajib, dan requester dapat mengirim ulang review yang ditolak. Isi review hanya terlihat bagi requester dan admin; hanya review `APPROVED` yang dihitung ke `service_profiles.rating/review_count`. Riwayat buyer menyediakan form/status review dan admin memiliki antrean moderasi; UI tetap berfungsi saat tabel/RPC belum tersedia. Migration bundle 190 disiapkan di repository dan belum diterapkan ke database.

## Penyedia jasa — katalog publik dan promosi

- [x] Tampilkan direktori provider terverifikasi sebagai kartu profil meski provider belum memiliki listing aktif, tanpa menampilkan profil nonaktif.

- [x] Tampilkan seluruh kategori jasa aktif dengan urutan stabil dan empty state yang tetap memberi akses ke profil provider.

- [x] Ubah label kartu layanan homepage menjadi kategori promosi lokal: Makanan & Minuman, Transportasi, UMKM Lokal, Wisata Desa, dan Jasa & Sewa.

## Homepage — menu layanan utama

- [x] Pertahankan lima menu utama dengan tujuan yang jelas: **Makanan & Minuman**, **Ojek**, **Belanja**, **Wisata**, dan **Jasa**.

- [x] Perbaiki panel menu utama dengan ukuran ikon/padding responsif, label dua baris yang tidak bertabrakan, deskripsi konteks pada layar lebar, serta state hover/focus/active yang accessible.

- [x] Padatkan spacing awal homepage agar menu layanan terlihat lebih cepat tanpa mengubah alur katalog, ojek, wisata, atau jasa.

- [x] Tambahkan aksen warna pastel pada ikon per layanan dan highlight interaksi agar panel menu terasa lebih hidup namun tetap ringan, tanpa garis dekoratif di atas menu.

## Jelajah dan halaman wisata

- [x] Hapus Wisata dari navbar bawah dan pertahankan Wisata sebagai menu utama homepage.

- [x] Masukkan akses Wisata Desa ke hub Jelajah `/products` tanpa mengubah route `/tourism` dan detail wisata.

- [x] Gunakan `TourismCardCompact` sebagai kartu global pada daftar wisata.

- [x] Tambahkan tab tampilan Destinasi/Peta pada halaman wisata dengan marker wisata dan dukungan pusat desa terpilih.

- [x] Tambahkan filter radius 1/3/5/10 km untuk katalog UMKM/produk lokal dengan lokasi pengguna dan sorting terdekat.

- [x] Tambahkan filter radius 1/3/5/10 km untuk Wisata Desa dengan guard GPS, empty state, dan tombol reset filter.

- [x] Tambahkan filter radius penyedia jasa menggunakan titik koordinat desa publik sebagai pendekatan aman; provider tanpa kecocokan koordinat tetap dapat dicari lewat filter area teks.

- [x] Jadikan alamat provider bersumber dari alamat lengkap Profil Akun yang sudah ada, termasuk titik dan link Google Maps bila tersedia; form provider tidak menggandakan input alamat.

- [x] Turunkan alamat destinasi dari desa wisata terkait dan wajibkan link Google Maps per destinasi untuk koordinat, peta, dan tombol navigasi.

## Sprint 4 — Fase 2: dashboard operasi admin read-only

- [x] Buat halaman dashboard operasi yang hanya dapat diakses admin; frontend membaca snapshot melalui RPC `service_admin_get_operations_snapshot` dan tidak menghitung metrik ulang dari raw records.

- [x] Sediakan filter window 1 jam, 24 jam, 7 hari, dan 31 hari; query key harus memuat window yang dipilih.

- [x] Tampilkan KPI payment review, refund SLA, webhook failure, webhook duplicate, requirement approval, document inventory/growth, payout, reconciliation backlog, dan security denied; tampilkan severity, oldest age, owner-role, SLA, tren atau rincian agregat yang disediakan RPC, serta bedakan `count: null`/`NOT_INSTRUMENTED`/`CURRENT_COUNTS_ONLY` dari hitungan nol.

- [x] Pada lingkup Fase 2, tampilkan daftar alert snapshot dengan severity, usia, owner-role, SLA, dan tautan ke antrean yang tersedia; acknowledge serta aksi operasional ditambahkan terpisah pada Fase 3.

- [x] Tampilkan `generated_at` dan umur snapshot, berikan refresh manual, serta state loading, error dengan retry, empty alert state, dan stale-data state.

- [x] Gunakan komponen dan token global; susun metric card dalam grid 1/2/4 kolom, jaga responsivitas tanpa overflow, dan tinjau aksesibilitas/visual pada desktop, tablet, serta mobile.

## Sprint 4 — Fase 3: tindakan operasional dan audit trail

- [x] Acknowledge alert admin-only per alert dan bucket waktu; deduplikasi RPC, tampilkan actor/time, dan jangan menghapus atau menutup alert/case.

- [x] Pastikan claim, retry, perubahan status, dan resolution tercatat atomik dalam audit; retry/status membawa idempotency key yang stabil saat pengulangan jaringan.

- [x] Tambahkan tab inventory dokumen yang admin-only, paginated, redacted, dan non-destruktif.

- [x] Tautkan alert hanya ke tab yang benar-benar tersedia; exception backlog membuka antrean `status=ALL`.

- [x] Tambahkan contract/component test untuk authorization, audit/idempotency, redaction, success/error path, dan deep link.

- [x] Luluskan test terarah, TypeScript, lint, build, validator migration/bootstrap, dan `git diff --check`; tinjau responsivitas UI.

## UI/UX penyedia jasa — hasil implementasi audit

- [x] Reset katalog membersihkan kata kunci, kategori, satuan, area, batas harga, rating, radius, dan konteks filter provider; kontrol reset tersedia di area filter, dengan label pencarian yang aksesibel.

- [x] Copy kartu beranda tidak lagi menjanjikan penyewaan yang belum dapat dipesan; listing sewa tetap menjelaskan bahwa alurnya belum tersedia.

- [x] Profil provider mengarahkan ke katalog jasa umum, sehingga profil tanpa listing aktif tidak membawa pembeli ke hasil kosong yang terkunci.

- [x] Detail jasa menampilkan satuan dan tarif minimum, jumlah minimum, batas bahwa tarif bukan harga final, estimasi minimum yang transparan, serta label dan validasi field request termasuk field yang tampil menurut satuan.

- [x] Dialog QRIS mengulang pembuatan/memperoleh QR dan menginisialisasi ulang polling setelah retry, dengan cleanup timer pada pergantian request atau penutupan dialog.

- [x] Status `PAID_TO_ADMIN`, `APPROVED_TO_START`, dan progres berikutnya dibedakan pada aksi dan timeline: pembayaran yang ditahan admin bukan pekerjaan selesai atau payout cair.

- [x] Form buyer, onboarding/listing provider, quote, payout, unggah bukti, chat, sengketa, dan pembatalan diberi label yang terlihat atau nama aksesibel; ringkasan aktivitas request dapat dibuka/tutup untuk mengurangi kepadatan tanpa menyembunyikan aksi transaksi.

- [x] Tambahkan tes regresi untuk reset seluruh filter katalog, retry/polling QRIS, status dan timeline pembayaran jasa, serta label onboarding dan ringkasan request.

## Audit katalog wisata dan input lokasi desa — 26 November 2026

- [x] Halaman `/tourism` menampilkan peta dan destinasi yang berfungsi; marker mengarah ke detail, dan state tanpa koordinat menjelaskan titik yang belum tersedia.

- [x] Kartu destinasi memiliki hierarki visual yang rapi, responsif, dan hanya menampilkan data fasilitas/kunjungan yang benar; jangan menampilkan rating statis yang tidak bersumber dari ulasan.

- [x] Filter pencarian, desa, radius, urutan, dan fasilitas tertata responsif serta aksesibel; pilihan **Terbaru** mengurutkan menggunakan waktu pembuatan data.

- [x] Admin desa dapat menempel tautan Google Maps lengkap untuk mengisi koordinat, melihat pin destinasi pada peta, dan memilih titik manual bila short link tidak membawa koordinat; titik valid wajib tersimpan bersama tautannya.


## Toko BUMDes — implementasi MVP
- [ ] **Data dan keamanan BUMDes:** sediakan relasi BUMDes satu-ke-satu dengan Merchant SaDesa, simpan nama legal hanya pada tabel privat, tandai merchant BUMDes dengan default `false`, dan gunakan RPC transaksional yang memanggil pendaftaran merchant yang ada. RPC wajib mensyaratkan pemohon login, user id pemohon sama dengan sesi, desa aktif yang dipilih, dan assignment `user_villages` dengan role `admin_desa` untuk desa tersebut; hanya RPC/admin dapat membuat atau mengubah relasi/flag BUMDes. RLS membatasi data legal ke admin, pengaju, dan admin desa desa terkait; direktori publik hanya menggunakan field publik dari merchant aktif dan disetujui.
- [ ] **Pendaftaran dan otorisasi pengelola MVP:** pada pendaftaran merchant tambahkan pilihan toko BUMDes, nama legal badan usaha, dan desa yang dikelola admin desa. Merchant BUMDes tetap dibuat melalui alur merchant atomic, status verifikasi merchant tetap menjadi syarat publikasi, serta satu akun pengaju/admin desa menjadi `merchants.user_id` dan pengelola utama supaya produk, pesanan, QRIS, dan dashboard memakai guard/RLS yang telah ada. Jangan memberi akses dashboard toko ke seluruh admin desa atau anggota tanpa otorisasi. Delegasi multi-pengelola tetap belum didukung sampai semua guard, RPC dan RLS merchant diperluas secara konsisten.
- [x] **Direktori dan etalase publik:** sediakan `/bumdes` yang hanya memuat toko BUMDes berstatus `ACTIVE` dan `APPROVED`, dengan pencarian, nama toko, desa asal, status buka, serta tautan ke canonical storefront `/s/:slug`. Tambahkan pintasan direktori pada halaman `/shops`, tandai merchant BUMDes pada direktori umum dan profil desa, tampilkan badge/cerita BUMDes di etalase merchant yang menggunakan katalog produk dan keranjang existing, serta tampilkan kanal BUMDes dan pemandu lokal pada profil desa dan detail wisata tanpa mencampur keduanya dengan tab UMKM.
- [ ] **Kategori dan pembayaran:** gunakan `categories` sebagai sumber admin untuk katalog produk; seed “Oleh-oleh Desa” secara idempoten hanya bila belum ada dan tetap gunakan kategori existing untuk kerajinan, makanan tradisional/khas, dan hasil tani. Jangan membuat checkout/payment gateway baru: keranjang tetap satu merchant, `/checkout` membuat order marketplace, dan `/payment/:orderId` memakai GDC QRIS MPM setelah aplikasi, MID/account mapping, dan aktivasi merchant disetujui admin.
- [ ] **Kontrak dan rollout:** tambahkan regression/contract test untuk akses BUMDes sah dan tertolak, privasi nama legal, flag merchant yang tidak dapat dipalsukan, filter status pada direktori, canonical link, serta reuse flow checkout/QRIS. Validasi migration bootstrap/manifest, lint/TypeScript/build dan diff. Migration hanya disiapkan di repo; deployment/eksekusi pada Supabase membutuhkan proses staging terotorisasi dan tidak dilakukan otomatis.

## Toko BUMDes — Fase 2: pemenuhan pesanan Admin Desa

- [ ] **Antrean desa dengan pagination/filter server-side:** Admin Desa hanya membaca order toko BUMDes di desa yang ditugaskan; pencarian nomor order/pembeli/telepon/toko, filter status/toko/metode pembayaran/tanggal berjalan di server, bukan hanya atas sampel yang termuat. Pagination memakai cursor stabil `(created_at, id)`, tanpa batas tetap 300; hasil tidak bergeser/ganda hanya karena status order berubah, dan filter baru memulai ulang dari halaman pertama.
- [ ] **Shipment/tracking baca-saja:** konsol menampilkan shipment parsial per order, nomor/resi, status, tanggal, dan item/quantity. RLS membatasi pembacaan kepada admin platform atau Admin Desa yang ditugaskan pada desa merchant BUMDes; tidak ada mutasi tracking, assignment kurir, cancellation, atau shipment parsial oleh Admin Desa.
- [ ] **Transisi fulfillment terjaga:** tindakan Admin Desa hanya memajukan status yang diizinkan untuk metode pemenuhan; status pembayaran/transfer, cancel/reject/refund, assignment, dan progres kurir tetap pada workflow existing. Server menolak order yang belum `PAID` kecuali order COD dengan `payment_status` sah `COD` atau `UNPAID` (bukan `FAILED`/`PENDING_TRANSFER`), mengunci status sebelum transisi, dan menolak `DONE` bila shipment/kuantitas masih belum selesai.
- [ ] **Alasan, audit, idempotency, dan isolasi tenant:** alasan 5–500 karakter wajib; actor, order, asal/tujuan, waktu, dan alasan tercatat pada riwayat. Retry dengan request key yang sama tidak menggandakan mutasi/riwayat. Tes kontrak mencakup akses lintas desa/merchant, payment gate, pickup, antar toko, kurir/ekspedisi, pembatalan/status terminal, shipment parsial, serta retry/concurrency. Workspace operator toko BUMDes tetap memakai workspace merchant yang sama.
- [ ] **Validasi dan rollout:** tes terarah, lint, TypeScript, build, validator bootstrap/manifest, dan `git diff --check` dijalankan. Migration 191 hanya disiapkan di repository; tidak diterapkan ke database sampai deployment staging yang terotorisasi memverifikasi schema, RLS, dan RPC.


## Menu Admin Ojek — implementasi

- [x] **Dashboard operasional Ojek:** sediakan route admin-only terpisah yang menampilkan jumlah perjalanan 7/30 hari, perjalanan aktif dan yang masih mencari pengendara, selesai, pembatalan/rasio pembatalan, jumlah profil pengendara, menunggu verifikasi, aktif-disetujui, serta online sesuai presence fresh ≤90 detik. Perjalanan dihitung dengan count exact database, tidak dari sampel 100 baris. Keuangan tidak ditampilkan. Jelaskan bahwa tabel `couriers` juga digunakan kurir marketplace karena pemisah layanan belum tersedia.
- [x] **Perjalanan dan pengaturan Ojek:** jadikan `/admin/rides` sebagai menu Perjalanan Ojek dengan halaman 50 baris, pagination dan total count exact, filter status, dan tanpa KPI keuangan; tambah menu pengaturan operasional khusus untuk toggle existing `registration_courier`. Pertahankan `/admin/couriers` untuk verifikasi/manajemen pengendara. Selaraskan `App.tsx`, sidebar, dan manifest rute; jangan mengubah schema/RLS/RPC atau state machine perjalanan.


## Prioritas P0 — beneficiary dan kebijakan pembayaran wisata GDC

- [ ] **Beneficiary per desa:** gunakan satu mapping MID/account GDC per `village_id` pada `tourism_gdc_village_accounts`; buyer tidak dapat mengirim atau mengubah beneficiary; mapping hanya aktif bila environment sesuai, status `ACTIVE`, `verified_by`, dan `verified_at` terisi; booking desa A tidak pernah memakai mapping desa B; perubahan mapping tercatat pada audit trail; beneficiary operator induk, split payment, dan payout otomatis tetap di luar pilot.

- [ ] **Policy waktu:** booking hold tetap 24 jam dan setiap QRIS attempt berlaku 15 menit; QR expired tidak meng-expire booking yang masih valid; attempt baru hanya boleh dibuat untuk booking `CONFIRMED` + `UNPAID` yang belum melewati hold; booking expired menutup attempt non-paid dan melepas kapasitas; checkout menampilkan countdown QR dan deadline booking sebagai dua informasi berbeda.

- [ ] **Late payment dan mismatch:** pembayaran setelah expiry, booking yang sudah berubah, amount/currency/reference mismatch, dan provider outcome ambigu tidak boleh menjadi `PAID` atau menerbitkan tiket otomatis; gunakan `PAID_REVIEW`/`UNKNOWN` dengan alasan, actor, timestamp, dan antrean Finance/Ops; `UNKNOWN` tidak boleh membuat duplicate attempt otomatis.

- [ ] **Cancellation/refund:** pembatalan paid tidak menghapus booking/payment; gunakan workflow review, void/block tiket sebelum refund final, simpan provider refund reference, dan pastikan retry refund idempoten; admin desa tidak dapat mark-paid atau refund; bila provider refund belum tersedia, UI tidak boleh menjanjikan refund otomatis.

- [ ] **Runtime guard:** migration/function/secrets staging memakai sandbox endpoint, JWT verification, service-role isolation, dan `TOURISM_GDC_SANDBOX_ENABLED=false` sebagai default; flag hanya dapat diaktifkan setelah mapping satu desa uji, create/query/paid sandbox, reference/amount matching, dan approval UAT.

- [ ] **Rancangan additive:** bila field existing belum cukup, tambahkan payment deadline, review/refund metadata, audit event, indeks antrean, dan RPC admin-only secara forward-only; pertahankan domain wisata terpisah dari `orders`, ledger, dan settlement Merchant. Detail desain: `docs/plans/rancangan-prioritas-p0-beneficiary-policy-gdc-wisata.md`.

- [x] **Worker rekonsiliasi asynchronous wisata:** buat Edge Function `gdc-tourism-reconcile` terpisah dengan autentikasi `x-cron-secret`, client service-role, batch `PENDING`/`UNKNOWN` ber-`reference_no`, recovery `EXPIRED` dalam 24 jam, claim anti-duplikasi berbasis `last_status_queried_at`, query GDC service code `47`, validasi `reference_no`/`partner_reference_no`/`external_id`/`serviceCode`, validasi currency `IDR` dan amount, serta settlement hanya melalui `settle_gdc_tourism_payment`. Payment terlambat atau mismatch masuk `PAID_REVIEW`, provider gagal dapat menjadi `FAILED` untuk status non-terminal, error/timeout tidak membuat attempt baru, dan worker tidak mereferensikan tabel/ledger/settlement Merchant. Scheduler dan sandbox tetap belum diaktifkan.

- [ ] **UAT worker wisata:** jalankan di staging setelah secret, sandbox credential, mapping beneficiary, dan migration 209 tersedia; buktikan skenario `UNKNOWN`, timeout, provider paid, late payment, amount mismatch, identity mismatch, duplicate settlement, dan buyer yang menutup halaman sebelum mengaktifkan scheduler produksi. Runbook: `docs/runbooks/uat-staging-gdc-tourism.md`; eksekusi live masih menunggu staging runtime/credentials.
