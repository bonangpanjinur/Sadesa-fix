# Audit UI/UX Marketplace Jasa

**Repository:** `bonangpanjinur/Sadesa-fix`  
**Branch yang diaudit:** `staging`  
**Cakupan:** buyer, provider, pembayaran, progres pekerjaan, ulasan, sengketa, payout, dan area operasional yang memengaruhi pengalaman pengguna.

## Ringkasan eksekutif

Alur marketplace jasa sudah memiliki fondasi yang lengkap. Katalog, profil provider, listing, request, quote, pembayaran QRIS dan transfer manual, escrow, progres pekerjaan, ulasan, sengketa, serta payout sudah terwakili di route dan komponen utama.

Masalah terbesar ada pada penyederhanaan keputusan. Buyer harus memahami terlalu banyak status, biaya, instruksi pembayaran, dan aksi dalam satu kartu request. Form pengajuan masih berupa dialog panjang. Provider menghadapi formulir pendaftaran dan dashboard operasional yang padat. Sistem sudah aman dalam banyak kondisi, tetapi bahasa teknis seperti `payout`, `rekonsiliasi`, `quote`, `verifikasi`, dan `requirement` belum selalu diterjemahkan menjadi instruksi yang langsung dapat dilakukan.

Prioritas perbaikan pertama adalah membuat setiap layar menjawab tiga hal di bagian atas: **saya sedang berada di tahap apa, apa yang harus saya lakukan sekarang, dan apa yang terjadi setelah saya menekan tombol**. Pembayaran perlu memiliki satu jalur utama yang jelas, dengan transfer manual sebagai fallback. Dashboard provider perlu dipisah antara antrean pekerjaan dan status uang.

Tidak ditemukan temuan P0 dari audit kode ini. Temuan P1 yang perlu ditangani sebelum peluncuran luas berkaitan dengan risiko salah bayar, form request yang terlalu panjang, onboarding provider yang sulit dipindai, dan ketidakjelasan status dana setelah pekerjaan selesai.

## Metode dan batasan audit

Audit dilakukan melalui pembacaan route, komponen, state, copy, validasi, dan kontrak tes. Pemeriksaan mencakup:

- `src/pages/ServicesPage.tsx`
- `src/pages/ServiceProviderDetailPage.tsx`
- `src/pages/ServiceOfferingDetailsPage.tsx`
- `src/pages/ServiceRequestsPage.tsx`
- `src/components/service/ServiceQrisPaymentDialog.tsx`
- `src/components/service/ServiceRequestTimeline.tsx`
- `src/lib/serviceRequestUi.ts`
- `src/components/account/ServiceProviderRegistration.tsx`
- `src/pages/ServiceProviderListingsPage.tsx`
- `src/pages/ServiceProviderHistoryPage.tsx`
- `src/pages/ServiceProviderPayoutPage.tsx`
- `src/components/service/ServiceReviewPanel.tsx`

Preview Vite tidak aktif saat audit dilanjutkan dan environment preview tidak memiliki variabel Supabase yang diperlukan. Karena itu, inspeksi visual interaktif dengan data nyata, sesi login, dan screenshot tidak dapat dilakukan. Temuan visual di bawah berasal dari struktur layout dan interaksi yang terlihat langsung pada source. Sebelum implementasi, lakukan validasi ulang pada viewport mobile dan desktop dengan fixture buyer/provider yang mencakup semua status transaksi.

Tes pendukung yang dijalankan:

- `serviceMarketplaceUxImprovements.test.ts`
- `servicePhase2Ui.test.ts`
- `ServiceReviewPanel.test.tsx`
- `ServiceProviderDetailPage.test.tsx`

Hasil: **4 test files passed, 34 tests passed**.

## Peta journey buyer

| Tahap | Route/komponen | Tujuan pengguna | Risiko UX utama |
|---|---|---|---|
| Menemukan jasa | `/services`, `ServicesPage.tsx` | Mencari provider dan membandingkan listing | Filter cukup banyak; harga mulai dapat disalahpahami sebagai harga akhir; provider tanpa listing bercampur dengan discovery jasa |
| Memeriksa provider | `/services/providers/:profileId`, `ServiceProviderDetailPage.tsx` | Melihat reputasi, area, keahlian, dan jasa aktif | Profil panjang; perbedaan “keahlian” dan “jasa yang dapat dipesan” baru dijelaskan di bagian bawah |
| Melihat detail jasa | `/services/:listingId`, `ServiceOfferingDetailsPage.tsx` | Memahami cakupan dan memulai request | CTA mengarah ke dialog panjang; lokasi masih text field; belum ada ringkasan sticky sebelum kirim |
| Mengajukan kebutuhan | Dialog request | Menjelaskan pekerjaan, lokasi, jumlah, dan kriteria | Field dinamis memanjang; validasi utama muncul saat submit; belum ada step indicator atau progress completion |
| Menunggu quote | `/services/requests`, `ServiceRequestsPage.tsx` | Membaca penawaran dan berkomunikasi | Status, timeline, invoice, chat, dan pembatalan berada di satu card besar |
| Menyetujui dan membayar | Request + QRIS/manual transfer | Membayar nominal yang benar | Dua metode pembayaran tampil dalam satu area; QRIS tidak menampilkan countdown expiry yang jelas; informasi fee provider tidak terlalu relevan bagi buyer |
| Memantau pekerjaan | Request + timeline/chat | Mengetahui progres dan berkomunikasi | Next action belum selalu menjadi elemen visual paling dominan; status teknis dan status dana masih berdekatan |
| Menyelesaikan | Request + review/dispute | Konfirmasi, sengketa, dan memberi ulasan | Tombol selesai dan buka sengketa dapat muncul dalam area yang sama; batas kapan sebaiknya memilih masing-masing belum cukup kuat |

## Peta journey provider

| Tahap | Route/komponen | Tujuan pengguna | Risiko UX utama |
|---|---|---|---|
| Masuk onboarding | `/services/provider/register` atau panel akun | Memulai pendaftaran | Dua mode modal dan halaman penuh membuat konteks dapat berubah; belum ada estimasi durasi |
| Mengisi profil | `ServiceProviderRegistration.tsx` | Mengisi identitas, kontak, alamat, tarif | Form panjang dan padat; NIK, alamat profil, WhatsApp, referral, dan istilah review bercampur |
| Memilih keahlian | Registration | Menentukan 1–2 subkategori | Semua kategori/subkategori dapat menjadi daftar panjang; field persyaratan baru muncul setelah pilihan sehingga total pekerjaan tidak terlihat sejak awal |
| Mengirim dokumen | Registration | Menyelesaikan persyaratan dinamis | Status tiap dokumen ada, tetapi ringkasan “berapa yang selesai/kurang” belum menjadi fokus utama |
| Menunggu/revisi | Registration | Memahami status review | Copy status sudah tersedia, tetapi tindakan berikutnya masih tersebar pada catatan dan form |
| Membuat listing | `/services/provider-listings` | Menampilkan maksimal dua jasa | Form dan daftar listing berada dalam satu halaman panjang; perubahan listing dapat memicu verifikasi ulang tetapi konsekuensinya perlu ditonjolkan dekat tombol simpan |
| Menerima request | `/services/provider-history` | Memproses antrean masuk | Inbox, statistik, quote, chat, timeline, dan payout bercampur dalam satu tampilan |
| Mengirim quote | Provider history | Mengajukan harga dan quantity | Editor quote inline dalam card transaksi mudah terlewat; expiry quote belum menjadi fokus aksi |
| Mengerjakan | Provider history | Mulai dan menyelesaikan pekerjaan | Status kerja dan status dana tampil bersamaan sehingga rawan salah tafsir |
| Menunggu payout | `/services/provider/payout` + history | Mengatur metode pencairan | Status verifikasi metode dan status payout transaksi sudah dibedakan melalui copy, tetapi tetap memerlukan pembacaan panjang |

## Temuan berdasarkan severity

### P1 — Pembayaran QRIS belum cukup membantu keputusan cepat

**Bukti:** `src/components/service/ServiceQrisPaymentDialog.tsx:73-93`.

Dialog menampilkan QR, nominal, fee platform, estimasi bersih provider, referensi, dan polling. Namun tidak ada countdown expiry yang terlihat, tidak ada tombol salin nominal, tidak ada tombol unduh/simpan QR, dan status terminal belum memiliki CTA yang jelas untuk kembali ke request.

**Dampak:** Buyer dapat menunda pembayaran sampai QR kedaluwarsa, salah menyalin nominal, atau menutup dialog tanpa tahu apakah request sudah berubah. Informasi “estimasi bersih penyedia” menambah beban baca pada momen yang seharusnya hanya fokus pada pembayaran buyer.

**Rekomendasi:**

1. Tampilkan ringkasan paling atas: total yang harus dibayar, waktu tersisa, dan status.
2. Tambahkan aksi “Salin nominal” dan “Simpan QR”.
3. Tampilkan expiry dalam format relatif, misalnya “Berlaku 08:42 lagi”.
4. Setelah `PAID`, `PAID_REVIEW`, `FAILED`, atau `EXPIRED`, tampilkan CTA “Kembali ke request”.
5. Pindahkan fee provider ke detail sekunder atau sembunyikan dari dialog buyer.
6. Bedakan secara visual “pembayaran berhasil” dari “dana terdeteksi, perlu ditinjau admin”.

### P1 — Form request terlalu panjang untuk sebuah langkah awal

**Bukti:** `src/pages/ServiceOfferingDetailsPage.tsx:183-188`.

Dialog menggabungkan judul, detail, lokasi, jumlah, anggaran, lalu field dinamis per jam, per hari, per proyek, atau per penyelesaian. Validasi utama dipusatkan pada submit di `:124-132`. Form belum memiliki step indicator, ringkasan sebelum kirim, indikator kelengkapan, atau mekanisme draft yang terlihat.

**Dampak:** Buyer dapat merasa sedang checkout, padahal request baru memulai negosiasi. Pengguna mobile harus menggulir panjang. Kesalahan di bagian akhir dapat memaksa pengguna mencari kembali field yang kurang.

**Rekomendasi:**

1. Ubah dialog menjadi tiga langkah: **Kebutuhan**, **Jadwal dan lokasi**, **Tinjau dan kirim**.
2. Tampilkan indikator `1 dari 3` dan tombol kembali/lanjut yang mengikuti tahap.
3. Validasi field saat berpindah langkah, bukan hanya saat submit akhir.
4. Tampilkan ringkasan final yang dapat diedit sebelum pengiriman.
5. Tampilkan copy tegas di bagian atas: “Ini bukan pembayaran. Provider akan mengirim harga untuk Anda setujui.”
6. Jika dialog ditutup, tawarkan “Simpan sebagai draft” atau jelaskan bahwa data sementara tetap tersimpan.

### P1 — Onboarding provider tidak memiliki progress dan estimasi beban

**Bukti:** `src/components/account/ServiceProviderRegistration.tsx:335-355`.

Form mencakup data profil, WhatsApp, NIK, bio, alamat akun, tarif, skill, persyaratan dinamis, dokumen, dan referral. Persyaratan baru dihitung setelah skill dipilih. Tombol submit berada setelah seluruh bagian panjang.

**Dampak:** Provider tidak tahu berapa banyak langkah yang tersisa. Pada mobile, form terasa seperti satu pekerjaan besar. Pengguna dapat berhenti sebelum menemukan dokumen yang wajib.

**Rekomendasi:**

1. Pecah onboarding menjadi: **Profil**, **Keahlian**, **Persyaratan**, **Review dan kirim**.
2. Tampilkan progress dan jumlah item, misalnya `2/4 langkah` dan `3 dari 5 persyaratan selesai`.
3. Kelompokkan NIK dan data kontak sebagai “Identitas akun”.
4. Tampilkan daftar persyaratan yang akan muncul sebelum provider memilih skill.
5. Sediakan ringkasan kesalahan per bagian saat submit.
6. Pertahankan draft secara eksplisit dan tampilkan waktu simpan terakhir.

### P1 — Status pekerjaan dan status dana masih bercampur

**Bukti:** `src/pages/ServiceRequestsPage.tsx:340-359`, `src/pages/ServiceProviderHistoryPage.tsx:272-279`, `src/lib/serviceRequestUi.ts:60-65`.

Buyer dan provider melihat timeline pekerjaan, status escrow, fee, payout, payment proof, dan aksi operasional dalam konteks yang sama. Copy sudah menjelaskan bahwa dana ditahan admin dan payout belum tentu cair, tetapi informasi itu berada di paragraf panjang.

**Dampak:** Provider dapat mengira `PAID_TO_ADMIN` berarti uang sudah dapat dicairkan. Buyer dapat mengira `WAITING_CONFIRMATION` berarti refund atau payout sudah selesai. Kesalahan pemahaman ini berisiko memicu chat tambahan dan sengketa.

**Rekomendasi:**

1. Pisahkan menjadi dua blok visual: **Status pekerjaan** dan **Status dana**.
2. Gunakan label yang konsisten: “Pekerjaan”, “Dana buyer”, dan “Payout provider”.
3. Tampilkan satu kalimat status utama di dekat badge, bukan hanya di timeline.
4. Untuk setiap status, tampilkan pemilik aksi dan batas waktu.
5. Gunakan istilah pengguna seperti “Dana ditahan admin” sebagai label utama; simpan istilah internal di detail.

### P2 — Kartu request buyer terlalu padat

**Bukti:** `src/pages/ServiceRequestsPage.tsx:340-359`.

Kartu request memuat identitas provider, lokasi, harga, detail kerja, timeline, invoice, expiry, pembatalan, rekonsiliasi, quote, payment destination, upload bukti, chat, completion, dispute, dan footer escrow.

**Dampak:** Hierarki visual lemah. Aksi paling penting tidak selalu terlihat tanpa membaca seluruh kartu. Banyak kartu aktif akan menghasilkan halaman yang panjang dan sulit dipindai.

**Rekomendasi:**

- Gunakan header ringkas: status, next action, deadline, dan CTA utama.
- Pindahkan detail ke tab atau accordion terpisah: `Ringkasan`, `Pembayaran`, `Pesan`, `Aktivitas`.
- Tampilkan hanya satu CTA utama pada satu waktu.
- Letakkan pembatalan dan sengketa di menu tindakan sekunder dengan penjelasan konsekuensi.
- Tampilkan request yang memerlukan tindakan di bagian paling atas.

### P2 — Filter katalog memiliki kemampuan baik, tetapi terlalu tersembunyi

**Bukti:** `src/pages/ServicesPage.tsx:343-449`.

Katalog menyediakan pencarian, kategori, unit tarif, area, harga maksimum, rating, radius, dan GPS. Filter lanjutan berada di panel tertutup. Radius hanya aktif setelah lokasi tersedia.

**Dampak:** Pengguna yang mencari provider terdekat tidak langsung mengetahui bahwa GPS diperlukan. Pengguna juga dapat melewatkan filter penting karena tombol utama hanya bernama “Filter”.

**Rekomendasi:**

1. Tambahkan preset cepat: `Terdekat`, `Rating tinggi`, `Harga terendah`.
2. Tampilkan status lokasi di dekat heading katalog, bukan hanya di dalam filter.
3. Saat GPS belum aktif, gunakan CTA langsung “Aktifkan lokasi untuk melihat provider terdekat”.
4. Setelah filter aktif, tampilkan chip yang bisa dihapus satu per satu.
5. Jelaskan bahwa harga adalah “mulai per unit” langsung pada kartu, bukan hanya pada catatan bawah halaman.

### P2 — Profil provider belum membedakan reputasi dan ketersediaan dengan cukup cepat

**Bukti:** `src/pages/ServiceProviderDetailPage.tsx:145-217`, `:220-294`.

Profil memiliki rating, tarif, status, listing aktif, bio, dan keahlian. Penjelasan bahwa keahlian belum tentu dapat dipesan baru muncul ketika provider tidak memiliki listing atau di bagian keahlian.

**Dampak:** Pengguna dapat mengira semua keahlian provider bisa langsung dipesan. Profil juga cukup panjang sebelum pengguna mencapai daftar jasa.

**Rekomendasi:**

- Letakkan `Jasa yang dapat dipesan` sebelum bio dan keahlian.
- Bedakan label `Jasa aktif` dan `Keahlian terdaftar`.
- Tampilkan CTA per listing dengan harga mulai dan unit.
- Tampilkan satu ringkasan provider: area, rating, jumlah transaksi selesai, dan status menerima request.

### P2 — Dashboard provider mencampur inbox dan ringkasan finansial

**Bukti:** `src/pages/ServiceProviderHistoryPage.tsx:272-279`.

Halaman memuat filter status, filter SLA, statistik total/gross/fee/net, daftar request, quote inline, chat, timeline ledger, dan payout.

**Dampak:** Provider yang ingin menemukan request baru harus melewati metrik finansial. Provider yang ingin mengecek payout harus membaca kartu pekerjaan. Filter SLA juga belum dipresentasikan sebagai antrean tindakan.

**Rekomendasi:**

1. Jadikan tab utama `Perlu tindakan`, `Sedang berjalan`, `Menunggu`, dan `Selesai`.
2. Pindahkan statistik payout ke ringkasan terpisah atau halaman payout.
3. Tampilkan counter pada tab, misalnya `Perlu tindakan (3)`.
4. Jadikan deadline sebagai elemen utama pada kartu yang overdue.
5. Pindahkan timeline ledger ke accordion “Aktivitas transaksi”.

### P2 — Listing provider belum cukup menjelaskan konsekuensi perubahan

**Bukti:** `src/pages/ServiceProviderListingsPage.tsx:106-125`.

Form listing dan daftar listing tampil berdampingan. Status pending, rejected, archived, dan verified tersedia. Perubahan pada listing dapat memicu verifikasi ulang, tetapi konsekuensi tersebut belum diletakkan dekat aksi `Simpan listing` secara konsisten.

**Dampak:** Provider dapat mengubah harga atau deskripsi tanpa memahami bahwa listing dapat berhenti tayang sementara.

**Rekomendasi:**

- Tambahkan callout kontekstual ketika sedang mengedit listing terverifikasi.
- Tampilkan status sebagai langkah: `Draft → Menunggu verifikasi → Tayang`.
- Pisahkan aksi `Simpan draft` dan `Kirim untuk verifikasi` bila backend mendukung.
- Tampilkan preview perubahan sebelum submit.

### P3 — Katalog provider tanpa listing masih mengambil ruang discovery

**Bukti:** `src/pages/ServicesPage.tsx:552-598`.

Provider yang belum memiliki jasa aktif ditampilkan pada bagian terpisah dengan CTA melihat profil.

**Dampak:** Informasi ini berguna untuk discovery, tetapi dapat mengalihkan pengguna dari tujuan utama, yaitu memesan jasa yang tersedia.

**Rekomendasi:**

- Jadikan bagian ini collapsed secara default pada mobile.
- Gunakan label yang lebih jelas: “Provider belum menerima pesanan baru”.
- Sediakan CTA sekunder seperti “Simpan provider” atau “Lihat profil”, bukan memberi kesan dapat langsung memesan.

### P3 — Review sudah berfungsi, tetapi feedback moderasi belum menjadi ekspektasi utama

**Bukti:** `src/components/service/ServiceReviewPanel.tsx:54-133`.

Panel menyediakan rating, komentar opsional, counter karakter, status pending/approved/rejected, dan kirim ulang. Tes komponen lulus.

**Dampak:** Alur fungsional sudah baik, tetapi pengguna baru mengetahui moderasi setelah membaca teks bagian bawah. Mereka dapat mengira rating langsung berubah.

**Rekomendasi:**

- Tampilkan “Ditinjau admin sebelum rating berubah” dekat tombol kirim.
- Setelah kirim, ubah panel menjadi state sukses yang menjelaskan langkah berikutnya.
- Pada status rejected, tampilkan alasan admin di bagian atas dan fokuskan kembali ke field yang perlu diperbaiki.

### P3 — Payout method sudah aman secara copy, tetapi status terlalu panjang

**Bukti:** `src/pages/ServiceProviderPayoutPage.tsx:168-234`.

Halaman sudah membedakan status verifikasi metode dari status payout transaksi. Nomor rekening dimasking dan inquiry nama rekening tidak memulai transfer.

**Dampak:** Penjelasan panjang membuat provider tetap perlu membaca banyak teks untuk memahami apakah uang sudah dikirim.

**Rekomendasi:**

- Tampilkan status utama dengan pola `Metode: Terverifikasi` dan `Payout: Belum ada transfer`.
- Gunakan timeline singkat untuk `Diajukan → Diverifikasi → Diproses → Terekonsiliasi`.
- Pertahankan penjelasan panjang dalam disclosure “Tentang proses payout”.

## Hal yang sudah baik dan perlu dipertahankan

- Harga katalog diberi label sebagai harga mulai per unit dan bukan total final.
- Alur pemesanan tidak menyamarkan request sebagai checkout instan.
- Provider profile dan listing aktif dibedakan.
- Status request memiliki mapping label dan next action di `serviceRequestUi.ts`.
- QRIS memiliki polling status, status terminal, dan peringatan agar tidak membayar dua kali.
- Transfer manual menampilkan rekening tujuan resmi dan mencegah upload bila informasi tujuan belum tersedia.
- Rekonsiliasi pembayaran setelah pembatalan ditangani dengan peringatan agar buyer tidak membayar ulang.
- Review memiliki validasi rating, batas karakter, state moderasi, dan retry.
- Listing dibatasi maksimal dua jasa dan memiliki preview kartu.
- Tes kontrak UX marketplace serta tes komponen utama lulus.

## Quick wins tanpa perubahan arsitektur besar

1. Tambahkan blok `Yang perlu Anda lakukan` di bagian paling atas setiap request.
2. Pisahkan label `Status pekerjaan` dan `Status dana` dengan dua kartu kecil.
3. Sembunyikan fee provider dari dialog buyer dan tampilkan hanya total buyer.
4. Tambahkan tombol `Salin nominal` pada QRIS.
5. Tambahkan CTA `Kembali ke request` pada semua status terminal QRIS.
6. Tambahkan chip filter aktif pada katalog.
7. Tambahkan counter persyaratan onboarding.
8. Tambahkan callout saat provider mengedit listing terverifikasi.
9. Tampilkan deadline pada header request, bukan hanya di timeline.
10. Ubah tombol aksi sekunder seperti batal, sengketa, dan arsip menjadi menu tindakan agar CTA utama lebih jelas.

## Perbaikan struktural yang disarankan

### Buyer request workspace

Bangun satu workspace request dengan header tetap yang berisi nama layanan, status, next action, deadline, dan CTA utama. Isi halaman dibagi menjadi empat bagian: ringkasan pekerjaan, pembayaran, percakapan, dan aktivitas transaksi.

### Request creation wizard

Ganti dialog panjang dengan wizard tiga langkah. State form tetap menggunakan model yang ada, tetapi validasi dan navigasi dipindahkan ke per langkah. Langkah terakhir harus menampilkan ringkasan yang sama dengan data yang akan dikirim ke `service_create_request_v4`.

### Provider operations inbox

Pisahkan queue operasional dari finansial. Queue menampilkan request yang memerlukan tindakan dengan filter status dan SLA. Payout dan statistik keuangan dipindahkan ke halaman finansial yang berdiri sendiri.

### Provider onboarding checklist

Pertahankan requirement dinamis, tetapi tampilkan checklist yang menghitung data profil, skill, field, dan dokumen. Provider dapat masuk kembali ke langkah yang belum selesai tanpa menggulir seluruh form.

### Payment decision layer

Tetapkan QRIS sebagai jalur utama. Transfer manual diletakkan sebagai fallback yang dibuka melalui disclosure. Semua metode harus memakai pola yang sama: nominal, expiry, status, bukti, dan CTA kembali ke request.

## Acceptance criteria prioritas

### Buyer

- Buyer dapat mengetahui status request dan satu aksi utama tanpa membuka detail panjang.
- Buyer dapat mengajukan request dalam maksimal tiga langkah.
- Field yang salah ditandai sebelum buyer mencapai langkah akhir.
- Ringkasan akhir menampilkan lokasi, quantity, unit, detail, dan indikasi harga.
- Buyer dapat membedakan quote, total pembayaran, fee platform, dan payout provider.
- QRIS menampilkan nominal, expiry, status, dan CTA kembali ke request.
- Setelah pembayaran berhasil, request otomatis menampilkan status terbaru tanpa instruksi yang bertentangan.
- Buyer dapat membedakan “pekerjaan belum dimulai”, “sedang dikerjakan”, “menunggu konfirmasi”, dan “payout/reconciliation”.
- Tombol selesai dan sengketa menjelaskan konsekuensi masing-masing.
- Review menjelaskan bahwa moderasi dilakukan sebelum rating berubah.

### Provider

- Provider melihat jumlah request yang membutuhkan tindakan di bagian atas.
- Provider dapat membedakan queue pekerjaan dari saldo dan payout.
- Onboarding menampilkan progress, jumlah persyaratan, dan draft terakhir.
- Provider mengetahui sejak awal bahwa perubahan profil/listing terverifikasi dapat memicu verifikasi ulang.
- Provider dapat menemukan quote yang akan kedaluwarsa atau request yang melewati SLA.
- Status payout method tidak disamakan dengan status transfer payout.
- Provider melihat alasan penolakan atau revisi dekat dengan field yang harus diperbaiki.

### Responsive dan aksesibilitas

- Semua CTA utama memiliki area sentuh minimal 44px.
- Dialog request dan QRIS dapat digunakan pada viewport lebar 320px tanpa horizontal scroll.
- Status penting diumumkan dengan `aria-live` atau role status yang sesuai.
- Warna bukan satu-satunya pembeda status; setiap status memiliki label teks.
- Accordion dan dialog dapat dibuka, ditutup, dan dinavigasi dengan keyboard.
- Error network menyediakan retry yang dekat dengan konteks kegagalan.

## Urutan implementasi yang disarankan

1. **Sprint 1:** ringkas header request, pisahkan status pekerjaan/dana, rapikan QRIS, dan tambahkan expiry/copy nominal.
2. **Sprint 2:** ubah form request menjadi wizard tiga langkah dengan ringkasan final.
3. **Sprint 3:** buat provider inbox berbasis queue tindakan dan pindahkan statistik payout.
4. **Sprint 4:** pecah onboarding provider menjadi checklist empat langkah dengan draft yang eksplisit.
5. **Sprint 5:** lakukan visual regression pada mobile 320px, 375px, 390px, dan desktop; uji seluruh state transaksi dengan fixture.

## Status audit repository

- Branch aktif: `staging`.
- Working tree bersih sebelum laporan dibuat.
- Tidak ada merge state yang tertunda.
- Tidak ada kode yang diubah dalam audit ini.
- Laporan ini belum di-commit atau di-push.
