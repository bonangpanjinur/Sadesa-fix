# Arsitektur Toko BUMDes di SaDesa

**Status:** rancangan berdasarkan audit kode repositori `Sadesa-fix`
**Tanggal audit:** 26 November 2026
**Ruang lingkup:** katalog barang BUMDes, etalase desa, checkout, pengajuan QRIS Dinamis, payment gateway, status pembayaran, akses pengelola, dan rekonsiliasi.

## Ringkasan keputusan

BUMDes sebaiknya **menjadi jenis usaha/organisasi yang berjualan melalui infrastruktur Merchant SaDesa yang sudah ada**, bukan sistem toko, produk, pesanan, checkout, atau QRIS terpisah. Setiap unit toko BUMDes yang bertransaksi direpresentasikan oleh satu record `merchants`; produk menggunakan katalog `products` dan `categories`; pesanan menggunakan `orders`; dan halaman pembayaran menggunakan alur QRIS Dinamis GDC/MPM yang sudah dipakai marketplace.

Untuk MVP, gunakan kembali halaman checkout yang ada (`/checkout`) dan halaman pembayaran (`/payment/:orderId?provider=gdc-mpm`). Buat etalase dengan identitas BUMDes—nama, cerita, desa asal, kategori produk lokal, informasi kunjungan/ambil sendiri—tetapi render katalog dan produk melalui komponen merchant yang sama. Jangan menyalin atau membuat halaman checkout baru.

Satu batas penting: checkout SaDesa saat ini membatasi satu pesanan checkout pada **satu merchant/toko**. Itu cocok untuk MVP bila seluruh barang di keranjang berasal dari satu toko BUMDes. Keranjang campuran dari BUMDes dan toko lain tetap harus dipisahkan. Jangan membuat multi-merchant checkout sebelum ada desain parent order, child orders, total ongkir, dan pembayaran/settlement lintas merchant yang disetujui.

## Temuan audit repositori

### Toko dan katalog yang sudah ada

- `merchants` sudah menjadi identitas toko/merchant dan memiliki `user_id`, `village_id`, profil, alamat, lokasi, status, kategori bisnis, dan informasi pembayaran. Tabel ini cocok menjadi record operasional toko BUMDes.
- Produk sudah terikat ke `merchant_id`. `MerchantProductsPage` membaca kategori aktif dari `categories`; produk menyimpan slug kategori. Ada kategori bertingkat melalui `parent_id`, dengan kategori dan subkategori yang sudah mencakup kerajinan, makanan tradisional, serta hasil tani/pertanian. Kategori dapat diperluas melalui data katalog, bukan enum baru di UI.
- Toko publik sudah tersedia melalui route `/merchant/:slugOrId`. Profil desa (`/village/:id`) juga memiliki daftar toko/merchant. Jadi MVP tidak memerlukan storefront kedua; tambahkan identitas BUMDes dan cerita produk desa ke tampilan toko yang sudah ada.
- Checkout telah memiliki quote server, pemeriksaan ketersediaan stok, validasi ongkir/alamat, kunci checkout untuk mencegah order ganda, dan RPC `create_marketplace_checkout`. Satu toko merupakan asumsi yang juga ditegakkan antarmuka buyer saat ini.

### QRIS dan pembayaran yang sudah ada

- Ada kartu pengajuan merchant `MerchantQrisApplicationCard` dan antrean admin `AdminQrisApplicationsPage`. Pengajuan memiliki dokumen, status review, catatan koreksi, konfigurasi identitas GDC, preview QR sandbox, dan aktivasi oleh admin.
- `qris_applications` mengikat pengajuan pada `merchant_id` dan `applicant_user_id`. Kebijakan insert yang ada mensyaratkan pengguna merupakan pemilik record merchant (`merchants.user_id = auth.uid()`). **Admin desa yang hanya tercatat pada `user_villages` belum otomatis berhak mengajukan QRIS untuk merchant BUMDes.** Ini perlu diperbaiki secara terbatas melalui keanggotaan BUMDes, bukan dengan memperluas izin semua admin desa.
- QRIS Dinamis MPM memiliki status aktif dan flag `gdc_mpm_enabled` terpisah. Mapping GDC (merchant ID dan account number) disimpan pada aplikasi QRIS dan hanya dikelola admin. QR Dinamis untuk tiap order baru dapat dibuat bila aplikasi untuk merchant tersebut aktif, mapping tersedia, dan MPM dinyalakan.
- Edge Function `gdc-qris-mpm` mengikat request pada order milik pembeli yang login, memeriksa merchant dan aplikasi QRIS, mencatat satu pembayaran per order, lalu meminta QR dari GDC. Status pembayaran diperiksa ke provider; settlement memvalidasi referensi dan nominal sebelum RPC `settle_gdc_qris_mpm_payment` mengubah order menjadi dibayar/terkonfirmasi. Halaman pembayaran menampilkan QR dan melakukan pemeriksaan status berkala.
- Alur marketplace aktif yang ditemukan adalah `QRIS_MPM_GDC`; kode Xendit juga masih ada di repositori, tetapi branch invoice `ONLINE` di `CheckoutPage` tampak tidak terjangkau karena metode efektif checkout ditetapkan `QRIS_DYNAMIC`. Jangan menjanjikan atau memilih Xendit sebagai jalur BUMDes tanpa audit dan pengujian ulang terhadap aktivasi sebenarnya.
- Status QRIS fisik/QRIS SaDesa dan QRIS MPM Dinamis adalah hal berbeda. QR statis untuk dipajang bukan pengganti QR dinamis di checkout.

## Diagram arsitektur yang direkomendasikan

```mermaid
flowchart LR
  B[Buyer] --> S[Etalase BUMDes\nshared Merchant storefront]
  S --> C[Keranjang\nproduk satu toko]
  C --> CO[Checkout SaDesa\nserver quote + create_marketplace_checkout]
  CO --> O[(orders + order_items)]
  O --> P[/payment/:orderId\nQRIS Dinamis GDC/]
  P --> EF[Edge Function\ngdc-qris-mpm]
  EF --> Q[(gdc_qris_mpm_payments)]
  EF --> GDC[GDC QR MPM]
  P -->|query status| EF
  EF -->|validasi amount/reference| SET[settle_gdc_qris_mpm_payment]
  SET --> O
  SET --> N[Order dikonfirmasi\nnotifikasi & proses toko]

  V[Admin/Pengelola BUMDes] --> M[Merchant workspace\nproduk, stok, pesanan]
  V --> A[Pengajuan QRIS\nmerchant + BUMDes authority]
  A --> QA[(qris_applications)]
  ADM[Admin SaDesa] -->|review + mapping GDC + aktivasi| QA
  QA --> EF
```

## Model domain yang disarankan

### Organisasi dan toko

Tambahkan entitas organisasi BUMDes agar badan usaha milik desa tidak disamakan dengan akun personal:

- `bumdes_entities`: `id`, `village_id`, nama resmi dan nama publik, profil/cerita, status verifikasi, kontak, slug, timestamp, serta metadata/legal documents yang diperlukan. Hindari menyimpan data rekening sensitif baru di tabel profil bila data tersebut dapat dikelola oleh proses pembayaran/QRIS yang ada.
- `bumdes_memberships`: relasi `bumdes_id`, `user_id`, role (`owner`, `manager`, `cashier`, `catalog_manager`, `viewer`), status, pemberi akses, dan timestamp. Pemberian/perubahan role dicatat sebagai audit event.
- Tambahkan `merchants.bumdes_id` nullable untuk menghubungkan satu unit toko dengan badan usaha. Satu badan usaha dapat memiliki satu atau beberapa unit toko jika kebutuhan operasional mengharuskannya. Setiap unit yang memiliki checkout/QRIS sendiri tetap mempunyai record `merchants` sendiri.
- Simpan `merchants.user_id` sebagai kompatibilitas pemilik utama selama transisi, tetapi tambahkan helper otorisasi berlingkup spesifik seperti `can_manage_merchant(merchant_id, permission)` yang memeriksa owner lama **atau** membership BUMDes yang aktif. Migrasikan RLS, RPC, dan Edge Function yang memeriksa `merchant.user_id` secara bertahap. Jangan memberi hak edit merchant kepada semua anggota desa.

Pola ini menjaga struktur pesanan dan QRIS tetap menggunakan merchant ID yang sudah dipahami sistem, sekaligus menyediakan identitas legal dan pengelolaan kolektif.

### Produk dan kategori

Gunakan tabel `products` dan `categories` yang ada. Isi kategori melalui katalog database (misalnya kerajinan, oleh-oleh, makanan khas/tradisional, hasil bumi/hasil tani, minuman, produk olahan, dan lainnya). Admin perlu memeriksa apakah kategori “oleh-oleh” dan label “hasil bumi” tersedia eksplisit; kategori yang belum ada ditambahkan sebagai seed idempoten pada migrasi, bukan konstanta React.

Untuk nuansa desa, etalase dapat menonjolkan desa asal, nama pengrajin/kelompok, bahan/cerita lokal, cara produksi, pilihan ambil di lokasi, jam operasional, dan produk unggulan. Data tambahan produk (mis. cerita asal-usul, satuan jual, masa simpan) hanya ditambahkan jika diperlukan dan melalui migrasi terencana. Jangan mengubah produk menjadi model layanan; jasa desa tetap memakai marketplace jasa tersendiri.

## Alur pengguna

### 1. Pembentukan BUMDes dan toko

1. Admin/pengelola desa membuat atau mengajukan `bumdes_entities` beserta desa, nama, profil publik, dan penanggung jawab.
2. Admin SaDesa memverifikasi badan usaha dan menghubungkan pengelola melalui `bumdes_memberships`.
3. Sistem membuat atau menautkan satu `merchants` row dengan `bumdes_id`, `village_id`, lokasi usaha, kontak, jam operasional, dan tipe tampilan BUMDes.
4. Pengelola menggunakan workspace merchant yang sama untuk foto toko, mengelola produk, kategori, stok, harga, pesanan, jam buka, dan notifikasi.
5. Toko tampil pada halaman merchant bersama label “BUMDes” dan konteks desa. Profil desa menampilkan pintasan ke toko tersebut.

### 2. Pengajuan QRIS Dinamis

1. Pengelola yang memiliki role `owner`/role finansial BUMDes memulai pengajuan QRIS untuk `merchant_id` toko.
2. Formulir tetap mengumpulkan data dan dokumen yang dibutuhkan penyelenggara. Untuk BUMDes, tambahkan daftar dokumen legal/penanggung jawab yang memang diminta acquirer; jangan mengasumsikan dokumen UMKM perseorangan cukup untuk badan usaha.
3. Rekening penerima dan nama merchant QRIS harus milik/diotorisasi badan usaha yang sah, bukan rekening pribadi pengelola secara default.
4. Admin SaDesa melakukan review, menandai koreksi, dan mengonfirmasi GDC telah menerima pendaftaran. Admin mengisi mapping MID/account sesuai hasil provider, melakukan tes hanya di sandbox bila tersedia, lalu mengaktifkan MPM untuk merchant.
5. QR checkout baru ditawarkan jika semua gate backend lolos. Kegagalan atau belum aktif berarti checkout ditahan dengan pesan yang jelas; jangan fallback diam-diam ke QR statis/manual transfer.

### 3. Belanja dan pembayaran

1. Pembeli membuka etalase BUMDes dan memilih satu atau lebih produk dari toko yang sama.
2. Sistem mengarahkan ke checkout SaDesa yang ada. Pembeli mengisi data dan memilih pengambilan/opsi pengiriman yang telah tersedia.
3. Server menghitung ulang harga, stok, ongkir dan diskon melalui quote/RPC; client tidak menentukan harga final.
4. RPC membuat order dengan channel `QRIS_MPM_GDC`; batas pembayaran dan checkout key yang ada tetap berlaku.
5. Halaman pembayaran yang sama meminta QR Dinamis berdasarkan nominal final order, menampilkan instruksi dan melakukan query status.
6. Server memverifikasi amount, currency, reference dan merchant terhadap provider sebelum menandai order dibayar. Baru setelah status PAID, pesanan diteruskan ke workspace toko.

## Batas settlement dan keputusan provider

Audit kode menunjukkan validasi dan perubahan status order setelah pembayaran, tetapi tidak menunjukkan bukti bahwa alur GDC MPM marketplace yang ini membagi dana ke SaDesa/BUMDes, memotong komisi, atau melakukan payout ke banyak pihak. Jangan menganggap keberhasilan status `PAID` sama dengan bukti settlement/bagi hasil final.

Sebelum produksi, konfirmasikan secara tertulis dengan GDC/acquirer:

1. Apakah BUMDes sebagai badan usaha dapat memiliki MID dan QR MPM pada produk/konfigurasi yang dipakai SaDesa.
2. Nama badan usaha dan rekening tujuan apa yang akan menerima settlement, termasuk kebutuhan dokumen, verifikasi dan kuasa pengelola.
3. Apakah settlement langsung ke rekening merchant, melalui rekening platform, atau mendukung split; kapan settlement final dan bagaimana refund/reversal/charge dispute ditangani.
4. Apakah API status query saja yang digunakan atau ada notifikasi provider yang tervalidasi untuk MPM; bagaimana rekonsiliasi transaksi terlambat/timeout dilakukan.
5. Biaya provider, biaya platform, batas transaksi, masa kedaluwarsa QR, prosedur insiden serta uji sandbox/sertifikasi produksi.

**Asumsi rancangan MVP:** GDC mengikat QR ke satu merchant toko BUMDes dan penyelesaian dana mengikuti pengaturan provider untuk merchant tersebut. Jika dana harus ditampung atau dibagikan oleh SaDesa, perlu desain ledger, rekonsiliasi dan payout yang terpisah; jangan menumpuk perubahan itu pada fungsi create QR.

## Keamanan dan akuntansi yang wajib

- Harga, biaya kirim, diskon/voucher, `merchant_id`, status, nominal dan kepemilikan order divalidasi server-side.
- Token/secret GDC hanya berada di Supabase Edge Function secrets. Client tidak boleh menerima kredensial provider atau mengirim `merchant_id` mapping yang dipercaya.
- Gunakan unique/idempotency key per order dan reference provider, kunci order saat settlement, validasi exact amount dan currency, dan pertahankan kemampuan retry yang aman setelah timeout.
- Role BUMDes hanya memberi akses ke produk, pesanan dan laporan toko yang memang ditautkan; role keuangan saja boleh mengajukan/mengubah informasi settlement. Semua perubahan akses dan keputusan QRIS dicatat.
- Dokumen aplikasi tetap privat dan diakses dengan signed URL terbatas. Data rekening, NIK, dan dokumen badan usaha jangan ditampilkan pada etalase.
- Tentukan kebijakan stok saat pembayaran menunggu. Bila stok tidak di-hold saat order dibuat, cegah oversell atau sediakan reservasi yang berakhir bersama deadline pembayaran.
- Rancang refund, pembatalan setelah QR dibuat, pembayaran terlambat, pembayaran ganda, status provider tidak pasti, rekonsiliasi harian, dan dispute. Perubahan saldo/komisi tidak boleh disimpulkan hanya dari event browser.

## Tahapan implementasi

### Tahap 0 — validasi bisnis dan provider

Pastikan struktur legal BUMDes, rekening penerima, dokumen, cakupan GDC, cara settlement, biaya, refund/reversal, dan mode sandbox/produksi. Ini blocker sebelum menjanjikan QRIS Dinamis aktif.

### Tahap 1 — organisasi BUMDes dan otorisasi

Tambahkan `bumdes_entities` dan `bumdes_memberships`; tautkan toko melalui `merchants.bumdes_id`; buat helper otorisasi yang diuji RLS. Pertahankan perilaku merchant perseorangan tanpa perubahan. Tambah audit log perubahan keanggotaan/role.

### Tahap 2 — etalase dan katalog

Gunakan kembali merchant storefront, merchant product manager dan kategori database. Tambahkan badge/cerita desa dan kategori produk lokal; seed kategori yang kurang; tampilkan toko BUMDes di halaman desa dan filter katalog.

### Tahap 3 — aplikasi QRIS BUMDes

Perluas `qris_applications` agar pemohon sah dapat bertindak melalui membership BUMDes, tetap mengikat pengajuan ke `merchant_id`, dan menyimpan jenis entitas/dokumen legal yang dibutuhkan. Admin review dan aktivasi GDC tetap menjadi kontrol eksplisit. Sertakan uji negatif bahwa anggota tanpa hak keuangan tidak dapat mengirim atau mengubah mapping.

### Tahap 4 — checkout QRIS Dinamis

Reuse `/checkout`, `create_marketplace_checkout`, `/payment/:orderId`, `gdc-qris-mpm`, `gdc_qris_mpm_payments` dan RPC settlement. Tambah contract tests untuk produk BUMDes: satu merchant, quote server authoritative, aplikasi belum aktif memblokir checkout, QR sesuai total final, status callback/query idempoten, dan order hanya diproses setelah PAID.

### Tahap 5 — operasional dan rollout bertahap

Mulai dengan satu BUMDes dan satu toko, akun/merchant GDC yang telah disetujui, nominal uji sandbox, rekonsiliasi manual harian dan dashboard audit. Lanjutkan ke lebih banyak desa hanya setelah pembayaran, settlement dan refund diuji end-to-end. Pantau pending/failed/expired, mismatch nominal, selisih settlement, stok, serta waktu respons pengelola.

## Kesimpulan

**Pakai halaman checkout SaDesa yang ada; jangan buat checkout baru untuk BUMDes.** Buat BUMDes sebagai organisasi dengan keanggotaan dan branding sendiri, lalu tautkan satu toko operasionalnya ke model `merchants` agar katalog, order, QR Dinamis, dan halaman pembayaran bisa digunakan kembali. Kerja implementasi utama bukan membuat ulang payment gateway, melainkan memodelkan kepemilikan BUMDes, memberi akses pengelola secara aman, melengkapi kategori desa, dan memverifikasi bahwa setup legal/settlement BUMDes diterima oleh GDC.
