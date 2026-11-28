# Audit alur penyedia jasa SaDesa: registrasi sampai booking

**Tanggal:** 28 November 2026  
**Repository:** `bonangpanjinur/Sadesa-fix`  
**Commit yang diaudit:** `dce0a56` (`main`, sama dengan `origin/main`)  
**Ruang lingkup:** registrasi provider, pemilihan keahlian, verifikasi provider, pembuatan jasa/listing, publikasi, katalog buyer, halaman profil publik, dan pembuatan request booking.

## Kesimpulan

Alur saat ini **belum masuk akal bagi penyedia jasa dari sudut pandang produk**. Sistem meminta provider memilih “keahlian yang ditawarkan”, mengumpulkan “judul layanan” dan “harga minimum jasa”, lalu setelah verifikasi menampilkan status **“Profil terverifikasi · aktif”**. Namun data tersebut belum menjadi jasa yang dapat dipesan. Provider masih harus membuka alur kedua, membuat `listing jasa`, mengisi ulang judul, deskripsi, harga, satuan tarif, minimum quantity, durasi, dan area layanan, kemudian menunggu verifikasi listing secara terpisah.

Secara teknis, `service_skills` dan `service_offerings` memiliki fungsi yang berbeda dan pemisahan itu dapat dibenarkan. Masalahnya adalah produk menggunakan bahasa yang tumpang tindih dan tidak menghubungkan kedua tahap tersebut secara eksplisit. Akibatnya provider dapat merasa sudah selesai setelah profil terverifikasi, padahal buyer belum memiliki objek yang bisa dipesan.

Rekomendasi utama: **pertahankan entitas `service_offerings`, tetapi buat satu draft offering otomatis untuk setiap keahlian yang dipilih saat registrasi**. Isi draft dengan data yang sudah tersedia, lalu arahkan provider ke halaman “Lengkapi dan kirim jasa”. Dengan cara ini, keahlian tetap menjadi kategori resmi, sedangkan offering tetap menjadi objek jual/beli yang memuat detail operasional dan melewati review publikasi.

## Alur aktual dari awal sampai booking

### 1. Provider mendaftar

Provider membuka kartu “Penyedia Jasa” dari akun dan mengisi profil dasar. Form tersebut meminta:

- nama penyedia atau nama usaha;
- judul layanan;
- pengalaman, layanan, dan area;
- harga minimum jasa;
- satu atau beberapa “keahlian yang ditawarkan”;
- persyaratan verifikasi dan dokumen.

Bukti: `src/components/account/ServiceProviderRegistration.tsx:341-350`.

Bahasa form membuat provider wajar menyimpulkan bahwa keahlian yang dipilih adalah jasa yang akan tampil dan dijual. Field `judul layanan` serta `harga minimum jasa` juga memperkuat dugaan bahwa satu paket jasa sedang dibuat pada tahap ini.

### 2. Submit registrasi hanya membuat atau memperbarui profil dan skills

Handler registrasi memanggil `service_publish_profile` dengan `p_subcategory_ids: post.skills`, kemudian menyimpan persyaratan provider. Setelah itu handler memanggil `service_submit_provider_onboarding`. Tidak ada pemanggilan `service_provider_upsert_offering`, tidak ada insert ke `service_offerings`, dan tidak ada navigasi ke halaman listing.

Bukti: `src/components/account/ServiceProviderRegistration.tsx:263-273` dan `:303-309`.

Dengan demikian, hasil submit adalah:

```text
service_profiles + service_skills + data verifikasi provider
```

Bukan:

```text
service_profiles + service_skills + jasa yang siap dipesan
```

### 3. Admin memverifikasi provider

Admin meninjau profil provider dan persyaratan dokumennya melalui antrean provider. Pesan sukses admin berbunyi bahwa provider “diverifikasi dan dapat tampil di katalog”.

Bukti: `src/pages/admin/AdminServicesPage.tsx:234-249` dan `:262-266`.

Review ini adalah review **identitas/profil provider**, bukan review isi jasa yang dijual. Provider bisa lolos tahap ini walaupun belum memiliki satu pun `service_offerings`.

### 4. Setelah verifikasi tidak ada handoff ke pembuatan jasa

Setelah submit registrasi berhasil, UI hanya menampilkan toast, menutup dialog, me-refresh data, dan menginvalidasi query provider. Tidak ada CTA otomatis seperti “Sekarang lengkapi jasa yang akan dijual”.

Bukti: `src/components/account/ServiceProviderRegistration.tsx:303-309`.

Di halaman akun memang ada dua tombol terpisah:

- “Dashboard Penyedia Jasa” → `/services/provider-history`;
- “Kelola Listing Jasa” → `/services/provider-listings`.

Bukti: `src/pages/AccountPage.tsx:272-285`.

Namun tombol tersebut tidak dijadikan langkah wajib atau next step setelah verifikasi. Provider harus mengetahui sendiri bahwa “profil terverifikasi” belum berarti “jasa siap dipesan”.

### 5. Provider membuat listing secara manual

Halaman listing mengambil daftar `service_skills` provider dan hanya mengizinkan kategori tersebut dipakai pada offering. Provider lalu harus mengisi ulang:

- kategori keahlian;
- judul listing;
- deskripsi layanan;
- satuan tarif;
- tarif minimum;
- minimum quantity;
- estimasi durasi;
- area layanan.

Bukti: `src/pages/ServiceProviderListingsPage.tsx:41-76` dan `:104-116`.

Saat disimpan, `service_provider_upsert_offering` membuat atau memperbarui offering. Minimum quantity disimpan melalui RPC terpisah. Listing baru berstatus menunggu review.

Bukti: `src/pages/ServiceProviderListingsPage.tsx:76-91`.

Ini menciptakan pengulangan data yang nyata. Provider sudah mengisi judul layanan dan harga minimum pada onboarding, tetapi wajib mengisi judul dan tarif lagi pada listing. Selain itu, label “keahlian” pada onboarding dan label “kategori keahlian” pada form listing tidak menjelaskan bahwa keduanya adalah dua tahap berbeda.

### 6. Admin memverifikasi listing secara terpisah

Admin memiliki halaman dan antrean khusus “Review listing jasa”. Saat menyetujui, status offering berubah menjadi terbit/tayang.

Bukti: `src/pages/admin/AdminServiceOfferingsPage.tsx:34-65` dan `:75-80`.

Jadi terdapat dua gate:

```text
Review profil provider → provider boleh tampil sebagai profil
Review offering → jasa tertentu boleh tampil dan dipesan
```

Pemisahan gate ini bisa benar untuk marketplace, tetapi saat ini belum dijelaskan kepada provider sebagai dua tahap yang berbeda.

### 7. Katalog buyer hanya membaca offering yang aktif dan terverifikasi

Katalog buyer membangun kartu dari `service_offerings`, bukan dari `service_skills`. Setiap kartu memiliki judul listing, deskripsi, harga, satuan, minimum quantity, dan tombol menuju detail offering.

Bukti: `src/pages/ServicesPage.tsx:154-180` dan `:472-521`.

Katalog bahkan sudah mengakui bahwa profil provider tidak selalu berarti ada listing aktif:

> “Profil penyedia tidak selalu berarti ada listing layanan aktif. Buka profil untuk memeriksa keahlian dan informasi lebih lanjut.”

Bukti: `src/pages/ServicesPage.tsx:539`.

Copy ini jujur terhadap model data, tetapi sekaligus mengonfirmasi bahwa status provider dan kesiapan menjual belum tersatukan.

### 8. Booking hanya dapat dibuat terhadap offering

Buyer membuka detail offering dan request dibuat dengan `offering_id`. RPC database juga memeriksa bahwa offering aktif dan terverifikasi, serta profil provider aktif dan terverifikasi.

Bukti UI: `src/pages/ServiceOfferingDetailsPage.tsx`.  
Bukti kontrak database: `supabase/bootstrap/156_20261123170000_service_offerings_and_pricing.sql:155-169`.

Artinya buyer tidak dapat memesan langsung berdasarkan `service_skills`. Skill hanya menjadi kemampuan/kategori referensi; objek transaksi yang sebenarnya adalah offering.

## Diagnosis berdasarkan jenis masalah

### A. Keputusan model produk: masuk akal jika skill berarti capability

`service_skills` dapat dipertahankan jika definisinya adalah:

> “Kategori atau kemampuan resmi yang dimiliki provider.”

Satu provider dapat memiliki banyak skill, sementara hanya sebagian skill yang sedang dijual. Satu skill juga secara teori dapat memiliki beberapa offering berbeda, misalnya:

- servis pompa air per kunjungan;
- servis pompa air paket bulanan;
- pemeriksaan pompa air saja.

Dalam model marketplace yang fleksibel, `service_offerings` memang diperlukan karena menyimpan atribut jual-beli yang tidak cocok ditempelkan pada skill global: deskripsi paket, harga, satuan, minimum quantity, durasi, area, status tayang, dan catatan review.

### B. Masalah UX: provider mengira verifikasi profil berarti siap menerima booking

Ini adalah masalah paling besar. Status provider saat aktif berbunyi:

> “Profil terverifikasi · aktif”  
> “Profil Anda tayang di direktori dan dapat menerima request baru.”

Bukti: `src/components/account/ServiceProviderRegistration.tsx:320-323`.

Pernyataan tersebut benar hanya jika sudah ada offering aktif dan terverifikasi. Secara database, request baru membutuhkan offering terverifikasi. Jadi status tersebut terlalu luas dan dapat menimbulkan ekspektasi yang tidak bisa dipenuhi.

Halaman provider history juga menampilkan empty state:

> “Saat ada pengguna memesan keahlian Anda, statusnya akan muncul di sini.”

Bukti: `src/pages/ServiceProviderHistoryPage.tsx:277-278`.

Kalimat ini kembali menghubungkan booking dengan “keahlian”, padahal booking membutuhkan listing jasa. Provider dapat menunggu order tanpa menyadari bahwa ia belum membuat offering.

### C. Masalah handoff: tidak ada langkah berikutnya yang wajib dan terlihat

Registrasi selesai dengan toast “Pendaftaran lengkap dikirim dan menunggu review admin”, lalu form menutup. Tidak ada indikator:

- Profil provider: menunggu/terverifikasi.
- Jasa yang dijual: belum dibuat/menunggu review/tayang.
- Kesiapan menerima booking: belum siap/siap.

Tiga status tersebut perlu dipisahkan secara visual. Saat ini provider harus menafsirkan sendiri hubungan antara dua halaman dan dua antrean review.

### D. Masalah data: ada duplikasi input yang tidak perlu

Data yang berpotensi tumpang tindih:

1. `headline` pada `service_profiles` versus `title` pada `service_offerings`.
2. `min_price` pada `service_profiles` versus `min_price` pada `service_offerings`.
3. `bio`/informasi layanan provider versus `description` offering.
4. Area layanan pada profil versus `service_area` offering.
5. `service_skills` dipilih saat onboarding, lalu dipilih lagi saat membuat listing.

Sebagian perbedaan ini memang sah jika profil dan listing memiliki tujuan berbeda. Namun pada flow sekarang, provider tidak diberi penjelasan tentang perbedaannya dan harus mengulang data tanpa bantuan prefill.

### E. Masalah semantik: “keahlian”, “layanan”, dan “listing” bercampur

Onboarding menyebut “Keahlian yang ditawarkan”. Halaman provider history menyebut “memesan keahlian Anda”. Halaman listing menyebut “Listing jasa”. Katalog dan booking memakai offering/listing. Bagi user, ketiganya terdengar sebagai benda yang sama.

Tes yang ada sudah mengunci perilaku teknis pemisahan ini, termasuk test bahwa provider dapat memiliki skills tanpa listing bookable. Buktinya terdapat pada `src/pages/ServiceProviderDetailPage.test.tsx:184-192`, `src/lib/serviceMarketplaceUxImprovements.test.ts`, dan `src/lib/serviceMarketplaceContract.test.ts`. Tes tersebut menjaga UX empty state, tetapi belum menguji bahwa provider pasti diarahkan untuk membuat listing setelah verifikasi.

## Apakah sebaiknya skill langsung menjadi jasa yang dijual?

**Ya, dari perspektif pengalaman pengguna, pilihan skill di awal harus menghasilkan atau memulai jasa yang dijual.** Namun itu tidak berarti tabel `service_offerings` harus dihapus.

Pilihan paling aman adalah menganggap skill sebagai template/kategori dan offering sebagai produk transaksi:

```text
Provider memilih skill “Servis pompa air”
→ sistem otomatis membuat draft offering “Servis pompa air”
→ provider melengkapi deskripsi, tarif, satuan, durasi, area
→ provider mengirim offering untuk review
→ admin menerbitkan offering
→ buyer dapat booking offering tersebut
```

Dengan pendekatan ini:

- provider tidak pernah memiliki skill “menggantung” tanpa next step;
- data skill tidak perlu dipilih ulang pada halaman listing;
- judul dan harga onboarding dapat dipakai sebagai nilai awal draft;
- admin tetap dapat memisahkan verifikasi identitas provider dan kualitas/kelayakan jasa;
- model bisnis tetap mendukung lebih dari satu offering untuk skill yang sama di masa depan.

Jika keputusan bisnis benar-benar menetapkan **satu skill = tepat satu jasa**, maka offering dapat diberi constraint unik per `profile_id + subcategory_id`. Tetapi constraint ini sebaiknya tidak diterapkan sebelum dipastikan bahwa provider tidak perlu membuat variasi paket untuk skill yang sama.

## Rekomendasi flow yang paling tidak membingungkan

### Tahap 1 — Registrasi provider dan pilih keahlian

Ubah penjelasan form menjadi:

> “Pilih keahlian yang ingin Anda jual. Setelah profil disetujui, setiap keahlian akan dibuat sebagai draft jasa yang perlu Anda lengkapi.”

Field yang memang hanya milik profil tetap berada di onboarding: identitas, dokumen, bio provider, dan data kontak.

Field yang jelas-jelas milik produk jasa sebaiknya dipindahkan atau dijadikan nilai awal draft: judul jasa, harga, deskripsi, satuan, durasi, dan area.

### Tahap 2 — Setelah submit profil

Tampilkan halaman status yang memiliki dua bagian:

- **Profil penyedia:** Menunggu verifikasi / Terverifikasi.
- **Jasa yang akan dijual:** Draft belum dilengkapi / Menunggu review / Tayang.

Jika profil masih menunggu verifikasi, provider tetap boleh melengkapi draft jasa. CTA utama harus berbunyi **“Lengkapi jasa yang akan dijual”**, bukan hanya “Kelola profil jasa”.

### Tahap 3 — Setelah provider verified

Jika draft belum lengkap, status utama harus berbunyi:

> “Profil Anda sudah terverifikasi. Lengkapi minimal satu jasa agar dapat menerima pesanan.”

CTA langsung ke `/services/provider-listings` dan menampilkan draft hasil pilihan skill. Jangan mengarahkan provider ke history sebagai jalur utama.

### Tahap 4 — Saat listing dibuat

Form listing harus menerima `subcategory_id` dari draft yang dibuat otomatis. Provider tidak perlu memilih ulang skill. Jika beberapa skill dipilih, tampilkan satu kartu draft per skill.

Contoh status per skill:

- “Belum dilengkapi”;
- “Menunggu review jasa”;
- “Tayang dan dapat dipesan”;
- “Perlu diperbaiki”.

### Tahap 5 — Status siap menerima pesanan

Gunakan status gabungan yang hanya menyebut “siap menerima pesanan” jika semua syarat terpenuhi:

```text
provider profile = VERIFIED + active
AND setidaknya satu offering = VERIFIED + active
```

Jika provider verified tetapi belum punya offering aktif, jangan gunakan copy “dapat menerima request baru”. Gunakan copy yang menjelaskan kekurangannya.

## Prioritas perbaikan

### P0 — Wajib agar flow tidak menyesatkan

1. Perbaiki status provider verified agar tidak menyatakan siap menerima request jika belum ada offering aktif.
2. Tambahkan CTA dan handoff dari registrasi/status provider ke “Lengkapi jasa yang akan dijual”.
3. Tampilkan jumlah offering aktif dan status listing pada dashboard provider.
4. Ganti copy “pesan keahlian Anda” menjadi “pesan jasa yang Anda tayangkan”.

### P1 — Wajib agar tidak ada pengulangan data

1. Buat draft offering otomatis dari `service_skills` setelah submit profil, atau minimal buat draft saat provider pertama membuka listing page.
2. Prefill title dari `headline`, harga dari `min_price`, dan deskripsi dari `bio` bila sesuai.
3. Jangan meminta provider memilih ulang subkategori yang sudah dipilih saat onboarding.
4. Beri penjelasan eksplisit bahwa verifikasi profil dan review jasa adalah dua tahap berbeda.

### P2 — Penyempurnaan model

1. Putuskan apakah satu skill dapat memiliki banyak offering.
2. Jika hanya satu, tambahkan unique constraint setelah data existing dibersihkan.
3. Jika banyak, ubah istilah “skill” menjadi “keahlian/kategori” dan “offering” menjadi “paket jasa” secara konsisten.
4. Evaluasi apakah `service_profiles.min_price` masih diperlukan setelah harga ditetapkan per offering.

## Acceptance criteria setelah perbaikan

Flow dianggap jelas apabila skenario berikut terpenuhi:

1. Provider memilih dua keahlian saat registrasi.
2. Setelah profil dikirim, sistem menunjukkan dua draft jasa atau dua tugas yang harus dilengkapi.
3. Provider tidak perlu memilih ulang kedua keahlian.
4. Setelah profil verified tetapi offering belum verified, UI mengatakan provider **belum siap menerima booking** dan memberi CTA yang jelas.
5. Setelah satu offering verified dan active, UI mengatakan provider siap menerima pesanan untuk jasa tersebut.
6. Buyer hanya melihat offering yang benar-benar dapat dipesan.
7. Provider dapat memahami perbedaan “profil terverifikasi” dan “jasa tayang” tanpa membaca dokumentasi tambahan.
8. Tidak ada pengulangan judul dan harga tanpa prefill atau alasan bisnis yang jelas.

## Status repository

Audit ini tidak mengubah kode aplikasi dan tidak membuat commit baru. Repository bersih pada branch `main`, dengan `HEAD` dan `origin/main` berada di commit `dce0a56`:

```text
dce0a56 fix: clarify provider skills versus bookable services
```

## Referensi kode yang diaudit

- `src/components/account/ServiceProviderRegistration.tsx`
- `src/pages/ServiceProviderListingsPage.tsx`
- `src/pages/ServiceProviderHistoryPage.tsx`
- `src/pages/ServicesPage.tsx`
- `src/pages/ServiceOfferingDetailsPage.tsx`
- `src/pages/ServiceProviderDetailPage.tsx`
- `src/pages/AccountPage.tsx`
- `src/pages/admin/AdminServicesPage.tsx`
- `src/pages/admin/AdminServiceOfferingsPage.tsx`
- `supabase/bootstrap/43_20260925130000_service_payment_proof_isolation.sql`
- `supabase/bootstrap/156_20261123170000_service_offerings_and_pricing.sql`
- `supabase/bootstrap/157_20261123180000_service_unit_quotes_and_invoice.sql`
- `supabase/bootstrap/158_20261123190000_service_provider_archive_offering.sql`
- `supabase/bootstrap/163_20261124090000_service_marketplace_phase1_hardening.sql`
- `supabase/bootstrap/165_20261124100000_service_pricing_units_cleanup.sql`
- `src/pages/ServiceProviderDetailPage.test.tsx`
- `src/lib/serviceMarketplaceContract.test.ts`
- `src/lib/serviceMarketplaceUxImprovements.test.ts`
