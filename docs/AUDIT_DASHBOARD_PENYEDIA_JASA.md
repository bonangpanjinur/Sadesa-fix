# Audit dashboard terpadu penyedia jasa

## Keputusan desain

Sadesa sebaiknya memiliki satu workspace utama untuk penyedia jasa: `/services/provider`. Workspace ini menjadi titik masuk untuk memantau request, mengelola jasa, mengatur payout, menyelesaikan onboarding, dan melihat status verifikasi. Halaman terpisah tetap boleh dipakai untuk detail atau form panjang, tetapi tidak boleh menjadi dashboard yang berdiri sendiri di navigasi utama.

Dashboard tidak perlu menampilkan semua data sekaligus. Halaman pertama harus menjawab empat pertanyaan penyedia:

1. Apa yang membutuhkan tindakan saya sekarang?
2. Pekerjaan mana yang sedang berjalan dan apa langkah berikutnya?
3. Berapa uang yang masih tertahan, siap dicairkan, atau sudah dibayarkan?
4. Apakah profil dan jasa saya siap menerima request baru?

## Temuan dari implementasi saat ini

### 1. Navigasi provider terpecah

Di `AccountPage.tsx`, penyedia mendapat dua entry point yang sederajat:

- `Dashboard Penyedia Jasa` menuju `/services/provider-history`.
- `Kelola Listing Jasa` menuju `/services/provider-listings`.

Payout hanya dapat ditemukan dari halaman riwayat melalui tombol `Metode payout`. Pendaftaran provider berada di komponen account. Akibatnya, penyedia harus memahami struktur internal aplikasi sebelum menemukan fungsi yang dibutuhkan.

**Dampak:** penyedia melihat beberapa halaman sebagai beberapa sistem yang berbeda. Ini memperbesar beban navigasi dan membuat status onboarding, request, listing, dan payout tidak terasa sebagai satu alur.

### 2. Halaman riwayat terlalu berat sebagai dashboard utama

`ServiceProviderHistoryPage.tsx` saat ini menampung banyak fungsi sekaligus:

- inbox request;
- filter status dan usia/SLA;
- ringkasan jumlah pekerjaan;
- ringkasan gross, fee, dan net payout;
- status dana per request;
- quote dan requote;
- penolakan request;
- percakapan;
- mulai pekerjaan;
- konfirmasi selesai;
- timeline aktivitas;
- tautan metode payout;
- status verifikasi profil.

Informasi penting tercampur dalam kartu request yang panjang. Status pekerjaan dan status dana sudah dipisahkan secara label, tetapi belum dipisahkan dalam arsitektur dashboard.

**Dampak:** penyedia sulit memindai pekerjaan yang perlu ditindaklanjuti. Kartu yang sama berisi status, angka keuangan, percakapan, timeline, dan form quote.

### 3. Tidak ada ringkasan “aksi berikutnya” di bagian atas

Dashboard langsung masuk ke filter dan daftar transaksi. Belum ada blok prioritas seperti:

- 3 request yang menunggu quote;
- request yang melewati SLA;
- pembayaran yang sudah diverifikasi dan siap dimulai;
- pekerjaan yang perlu dikonfirmasi selesai;
- payout yang memerlukan metode terverifikasi;
- listing yang ditolak atau menunggu verifikasi.

**Dampak:** penyedia harus membuka kartu satu per satu untuk mengetahui pekerjaan mana yang paling mendesak.

### 4. Kelola listing masih terasa sebagai halaman terpisah

`ServiceProviderListingsPage.tsx` menggabungkan form tambah/edit listing, preview kartu jasa, daftar listing, status verifikasi, batas maksimal dua jasa, dan arsip. Fungsinya cukup lengkap, tetapi kembali ke halaman riwayat melalui tombol back dan tidak memiliki konteks ringkas tentang request aktif.

**Dampak:** penyedia dapat mengelola jasa, tetapi tidak melihat hubungan antara listing dan performa listing tersebut, misalnya jumlah request, request aktif, rating, atau status tayang.

### 5. Pendaftaran dan status kesiapan belum menjadi checklist dashboard

`ServiceProviderRegistration.tsx` sudah memiliki progress onboarding. Namun progress tersebut masih berada di alur pendaftaran, bukan sebagai status kesiapan yang terus terlihat di dashboard.

Dashboard utama seharusnya menampilkan checklist yang tetap relevan setelah pendaftaran:

- profil lengkap;
- nomor WhatsApp valid;
- alamat lengkap;
- NIK dan persyaratan wajib;
- 1–2 keahlian terpilih;
- minimal satu listing;
- listing terverifikasi dan aktif;
- metode payout terverifikasi.

### 6. Payout belum memiliki ringkasan yang cukup

`ServiceProviderPayoutPage.tsx` fokus pada pengajuan dan verifikasi metode payout. Halaman tersebut menjelaskan bahwa transfer manual melalui maker-checker, tetapi bukan tempat yang baik untuk menjawab saldo penyedia.

Dashboard terpadu perlu membedakan:

- estimasi pendapatan dari pekerjaan;
- dana ditahan admin;
- payout menunggu persetujuan;
- payout sedang diproses;
- payout selesai;
- metode payout terverifikasi.

Angka ini tidak boleh digabung sebagai satu saldo jika sumber datanya berbeda.

### 7. Model status masih terlalu padat untuk pemindaian cepat

Status seperti `NEGOTIATING`, `WAITING_PAYMENT`, `PAID_TO_ADMIN`, `APPROVED_TO_START`, `IN_PROGRESS`, dan `WAITING_CONFIRMATION` sudah dipetakan ke label. Namun penyedia masih perlu membaca kartu untuk menemukan tindakan yang tersedia.

Setiap item pada dashboard perlu memiliki satu kalimat “Aksi berikutnya” dan satu CTA utama. Contoh:

- `Negosiasi` — “Kirim penawaran harga” — CTA `Buat quote`.
- `Dana masuk admin` — “Pembayaran sudah diverifikasi. Anda dapat mulai setelah disetujui.” — CTA `Lihat detail`.
- `Disetujui mulai` — “Requester menunggu pekerjaan dimulai.” — CTA `Mulai pekerjaan`.
- `Sedang dikerjakan` — “Konfirmasi setelah hasil selesai.” — CTA `Tandai selesai`.

### 8. Empty, error, dan permission state belum seragam

Halaman provider sudah memiliki beberapa state loading/error, tetapi pengalaman antar halaman belum terasa satu sistem. Error dashboard perlu menjelaskan apakah masalahnya koneksi, permission, profil belum terverifikasi, atau migrasi data. Empty state perlu selalu memiliki CTA yang relevan.

Contoh:

- Belum ada listing: `Tambah jasa pertama`.
- Belum ada request: `Bagikan profil jasa` atau `Lengkapi listing`.
- Payout terkunci: `Lengkapi metode payout`.
- Profil belum terverifikasi: `Lihat checklist verifikasi`.

## Informasi yang wajib ada di dashboard terpadu

| Area | Informasi utama | Aksi utama |
|---|---|---|
| Aksi saya | jumlah request yang menunggu tindakan, overdue, dan status verifikasi | buka item prioritas |
| Pekerjaan | request aktif, status kerja, lokasi, deadline, requester, next action | quote, mulai, kirim pesan, tandai selesai |
| Keuangan | dana ditahan, payout diproses, payout selesai, fee | lihat rincian payout |
| Jasa saya | listing aktif, status review, rating, request per listing | tambah/edit/arsipkan jasa |
| Kesiapan akun | profil, keahlian, persyaratan, listing, payout method | lanjutkan checklist |
| Aktivitas | pesan baru, perubahan status, bukti pembayaran, review | buka detail aktivitas |
| Bantuan | aturan status, pembayaran, sengketa, dan payout | buka panduan atau bantuan |

## Struktur dashboard yang disarankan

### Header

Header menampilkan judul `Dashboard Penyedia Jasa`, status kesiapan singkat, dan tombol `Segarkan`. Status kesiapan menggunakan kalimat yang dapat dipahami, misalnya `Siap menerima request` atau `3 hal perlu diselesaikan`.

### Blok aksi prioritas

Blok pertama berisi paling banyak tiga sampai lima item yang perlu ditindaklanjuti. Item diurutkan berdasarkan urgensi:

1. request melewati SLA;
2. request menunggu quote;
3. pembayaran diverifikasi dan pekerjaan siap dimulai;
4. pekerjaan aktif yang perlu diperbarui;
5. payout atau verifikasi metode yang tertunda.

Setiap item menampilkan status, judul pekerjaan, umur atau deadline, dan satu CTA utama.

### Ringkasan angka

Gunakan empat kartu kecil:

- `Request aktif`;
- `Sedang dikerjakan`;
- `Dana ditahan admin`;
- `Payout selesai`.

Label harus menjelaskan periode atau makna angka. Jangan menggunakan `Saldo` untuk angka yang sebenarnya hanya estimasi atau dana yang belum dapat ditarik.

### Navigasi internal

Gunakan tab atau segmented navigation di dalam satu workspace:

- `Ringkasan`;
- `Request`;
- `Jasa saya`;
- `Keuangan`;
- `Profil & kesiapan`.

URL tetap dapat memiliki route turunan untuk deep link, tetapi entry point account cukup satu: `/services/provider`.

### Daftar request

Tab request menggunakan dua tingkat tampilan:

- daftar ringkas dengan next action;
- panel detail atau halaman detail untuk quote, chat, timeline, pekerjaan, dan sengketa.

Kartu daftar tidak boleh memuat seluruh form operasional secara default. Form quote dan chat dibuka saat CTA dipilih.

### Keuangan

Tab keuangan menampilkan pemisahan yang jelas:

- `Dana ditahan admin`;
- `Menunggu proses payout`;
- `Sudah dibayarkan`;
- `Fee dan transfer`.

Metode payout dan riwayat payout berada di tab yang sama, dengan penjelasan bahwa verifikasi metode tidak berarti payout sudah tersedia.

## Rencana perbaikan

### Fase 0 — fondasi informasi dan route

**Tujuan:** membuat satu entry point tanpa mengubah kontrak database atau RPC.

Perubahan:

- Tambahkan halaman shell `ServiceProviderDashboardPage` di `/services/provider`.
- Ubah tombol account menjadi satu tombol `Dashboard Penyedia Jasa`.
- Pertahankan route lama sebagai redirect kompatibel ke tab yang sesuai.
- Pindahkan halaman lama menjadi komponen tab, bukan entry point terpisah.
- Buat model view bersama untuk status, next action, dan tone warna.

Acceptance criteria:

- Penyedia menemukan semua fungsi dari satu dashboard.
- Deep link lama tetap bekerja.
- Tidak ada perubahan schema, RLS, atau RPC.

### Fase 1 — ringkasan dan antrean aksi

**Tujuan:** penyedia langsung tahu apa yang harus dilakukan.

Perubahan:

- Tambahkan `ActionRequiredPanel` di bagian atas.
- Tambahkan empat kartu KPI yang memisahkan pekerjaan dan dana.
- Tambahkan filter cepat `Perlu tindakan`, `Aktif`, `Selesai`, dan `Semua`.
- Tambahkan label next action pada setiap request.
- Urutkan request yang membutuhkan tindakan lebih dahulu.

Acceptance criteria:

- Dalam satu layar, penyedia dapat menemukan request yang perlu tindakan.
- Setiap request aktif memiliki satu CTA utama.
- Status pekerjaan tidak disamakan dengan status dana.

### Fase 2 — satukan jasa, onboarding, dan payout

**Tujuan:** menghilangkan perpindahan halaman yang tidak perlu.

Perubahan:

- Tambahkan tab `Jasa saya` dengan daftar listing, status verifikasi, rating, dan jumlah request.
- Tambahkan checklist `Profil & kesiapan` yang menghubungkan ke pendaftaran atau editor profil.
- Tambahkan ringkasan metode payout dan status verifikasinya.
- Tambahkan CTA kontekstual dari dashboard: `Lengkapi profil`, `Tambah jasa`, atau `Ajukan metode payout`.

Acceptance criteria:

- Penyedia dapat menyelesaikan onboarding dari dashboard terpadu.
- Status listing dan payout terlihat tanpa membuka halaman terpisah.
- Form detail tetap dapat memakai dialog atau halaman turunan bila panjang.

### Fase 3 — detail operasional dan komunikasi

**Tujuan:** mengurangi kartu request yang terlalu padat.

Perubahan:

- Buat route detail request provider, misalnya `/services/provider/requests/:requestId`.
- Pindahkan quote, chat, timeline, bukti pembayaran, dan aksi pekerjaan ke detail request.
- Tambahkan panel sticky `Aksi berikutnya` pada desktop dan bottom action bar pada mobile.
- Tampilkan riwayat aktivitas sebagai timeline yang ringkas.

Acceptance criteria:

- Daftar request dapat dipindai tanpa membuka form panjang.
- Detail request tetap memuat semua aksi operasional.
- CTA utama mudah dijangkau pada mobile.

### Fase 4 — kualitas, notifikasi, dan bantuan

**Tujuan:** membuat dashboard mudah dipahami dan dapat dipelihara.

Perubahan:

- Tambahkan notifikasi in-app untuk request baru, quote disetujui, pembayaran diverifikasi, dan payout berubah.
- Tambahkan panduan singkat untuk status dana dan sengketa.
- Standarkan loading, error, retry, empty, permission, dan success state.
- Tambahkan telemetry untuk waktu ke aksi pertama, error query, dan penggunaan filter.
- Uji aksesibilitas keyboard, screen reader label, kontras, dan breakpoint mobile.

Acceptance criteria:

- Setiap error memiliki pesan dan aksi pemulihan.
- Pengguna baru dapat memahami status tanpa membaca dokumentasi panjang.
- Tidak ada regresi pada flow requester, provider, admin, dan payout.

## Batasan dan keputusan teknis

- Jangan mengubah schema, RPC, atau authorization hanya untuk menyatukan tampilan.
- Reuse query yang sudah ada sebelum membuat endpoint baru.
- Hindari mengambil semua data ke dashboard bila hanya diperlukan untuk KPI.
- Payout tetap mengikuti ledger dan status server-side. Dashboard tidak boleh menghitung saldo final dari angka request secara lokal.
- Status verifikasi profil, status listing, status request, dan status payout harus tetap menjadi dimensi yang berbeda.
- Gunakan semantic design tokens yang sudah ada, termasuk `bg-primary`, `bg-success`, `bg-warning`, `bg-info`, dan `bg-destructive`.
- Buat feature flag atau rollout bertahap bila perubahan dashboard memengaruhi banyak role.

## Urutan implementasi yang disarankan

1. Fase 0: shell dashboard, route, dan navigasi account.
2. Fase 1: antrean aksi dan KPI.
3. Fase 2: tab jasa, kesiapan, dan payout.
4. Fase 3: detail request dan bottom action mobile.
5. Fase 4: notifikasi, bantuan, telemetry, dan hardening.

Urutan ini memberi nilai terbesar tanpa langsung memindahkan seluruh logika transaksi. Perubahan dimulai dari hierarki informasi dan navigasi, lalu berlanjut ke pemecahan detail operasional.
