# Fase 8 — Runbook Pilot Ongkir Kecamatan Taraju

**Status:** keputusan operasional pilot dan fallback dicatat; belum ada tarif yang disetujui atau diaktifkan.
**Tanggal keputusan:** 2 Desember 2026.
**Ruang lingkup:** migrasi dan aktivasi rate card ongkir internal berbasis wilayah; bukan pilot chat Fase 8.

## 1. Keputusan pilot

Pilot wilayah pertama adalah **Kecamatan Taraju, Kabupaten Tasikmalaya, Jawa Barat** dengan scope rate card `DISTRICT`. Rate card khusus Taraju dikelola dinamis dari data admin setelah baseline Global ditinjau; draft Taraju wajib disimulasikan, diajukan, disetujui, lalu diterbitkan melalui workflow admin.

Pengguna menyetujui angka berikut sebagai **baseline Global DRAFT saja**. Forward migration `220_20261202053000_seed_global_shipping_rate_draft.sql` menyiapkan seed idempotent dan mempertahankan status `DRAFT`; migration tidak mengubah atau menerbitkan rate card Global yang sudah ada. Batas band adalah setengah terbuka `[min, max)`, sehingga tepat 50 km dan jarak di atas 50 km tidak tercakup.

| Jarak | Tarif dasar | Tarif per km | Surcharge | Min–maks | Gratis ongkir |
|---|---:|---:|---:|---:|---|
| 0–<5 km | Rp5.000 | Rp2.000/km | Rp5.000 | Rp5.000–Rp50.000 | Subtotal ≥Rp100.000 |
| 5–<15 km | Rp5.000 | Rp2.000/km | Rp10.000 | Rp5.000–Rp50.000 | Subtotal ≥Rp100.000 |
| 15–<30 km | Rp5.000 | Rp2.000/km | Rp20.000 | Rp5.000–Rp50.000 | Subtotal ≥Rp100.000 |
| 30–<50 km | Rp5.000 | Rp2.000/km | Rp20.000 | Rp5.000–Rp50.000 | Subtotal ≥Rp100.000 |

Jangan submit, approve, jadwalkan, atau publish baseline ini tanpa instruksi/otorisasi lanjutan. Draft belum dipakai resolver, sehingga tidak memperbaiki quote checkout yang gagal ketika belum ada rate card `PUBLISHED` atau fallback legacy valid. Seed berlaku setelah migration diterapkan; saat ini migration masih artefak repository.

Pemilihan wilayah memang dinamis: `AdminShippingRatesPage.tsx` memuat opsi dari `shipping_regions` dengan filter `is_active = true`, dan scope `DISTRICT` tersedia. Oleh karena itu nama/kode Taraju **tidak ditanam hard-code di UI**. Sebelum rate card dibuat, operator wajib memastikan data `shipping_regions` memiliki satu record aktif bertipe `DISTRICT` untuk Taraju dan parent wilayahnya adalah Kabupaten Tasikmalaya. Tes alamat checkout dalam repo menggunakan `city_id=3206` dan `district_id=320612` untuk Kabupaten Tasikmalaya/Taraju; angka ini adalah petunjuk untuk rekonsiliasi, bukan pengganti verifikasi kode resmi pada data `shipping_regions` dan sumber alamat runtime. Draft memakai `region_code` kanonis dari record aktif itu.

## 2. Aturan fallback yang ditetapkan

Untuk order `INTERNAL`, resolver memilih rate card berstatus `PUBLISHED`, sedang berlaku, dan memiliki band yang mencakup jarak order. Urutan spesifisitas yang dijalankan resolver:

1. Rate card merchant untuk desa (`merchant + VILLAGE`).
2. Rate card merchant untuk kecamatan (`merchant + DISTRICT`).
3. Rate card umum untuk desa (`VILLAGE`).
4. Rate card umum untuk kecamatan (`DISTRICT`), termasuk Taraju.
5. Rate card kota/kabupaten (`CITY`/`REGENCY`) yang cocok.
6. Rate card provinsi (`PROVINCE`) yang cocok.
7. Rate card umum (`GLOBAL`).

Untuk pilot Taraju, rate card distrik Taraju yang berlaku diutamakan, namun aturan precedence sistem tetap berlaku: rate card desa yang lebih spesifik dapat menang; bila rate distrik tidak tersedia/cocok, resolver mencari Kabupaten Tasikmalaya, Jawa Barat, lalu `GLOBAL` sesuai data dan scope yang tersedia. Hanya tarif yang cocok dengan band jarak dapat dipakai; rate card yang published tetapi tidak memiliki band yang mencakup jarak tidak dianggap fallback valid.

Jika tidak ada rate card wilayah maupun `GLOBAL` yang valid, `app_settings.shipping_base_fee` dan `app_settings.shipping_zones` boleh menjadi **fallback migrasi sementara**, dengan semua syarat berikut:

- nilai aktual telah diperiksa, lengkap, masuk akal, dan disetujui Finance/Operations untuk masa transisi;
- fallback ditandai pada quote/order sebagai sumber legacy, ditampilkan ke operator, dan dapat dihitung dalam laporan pemantauan;
- penggunaan fallback dicatat dan ditinjau selama pilot; ia bukan dasar untuk menganggap migrasi selesai.

**Fail-closed:** bila konfigurasi legacy tidak ada, tidak valid, tidak disetujui, atau tidak dapat menghasilkan tarif yang valid, jangan membuat ongkir menggunakan angka default. Tolak/hold checkout jenis delivery dengan pesan operasional yang jelas; pickup tetap dapat digunakan bila tersedia. Jangan mengubah ongkir menjadi nol atau memakai tarif default diam-diam.

### Perubahan resolver dan gerbang sebelum pilot

Forward migration `219_20261202050500_shipping_resolver_fail_closed.sql` memperbarui `marketplace_shipping_contract_quote`: fallback legacy kini mensyaratkan kedua record pengaturan tersedia dan lolos validator database, tidak mengisi komponen dari `COALESCE` default, tidak memakai surcharge zona terakhir untuk jarak di luar cakupan, dan melempar error terkontrol bila tarif tidak tersedia. Quote berisi `fallback_source=app_settings` serta `legacy_config_validated=true` hanya pada fallback legacy yang lolos validasi.

Migration 219 dan seed draft 220 tersedia di repository/bootstrap manifest, tetapi belum diterapkan ke database mana pun. Menerapkan seed hanya membuat draft, bukan memulihkan quote checkout. Sebelum pilot, deploy ke staging, jalankan kasus uji pada bagian 4, pastikan quote UI dan pembuatan order sama-sama gagal secara terkendali ketika tidak ada tarif published/fallback valid, lalu dapatkan persetujuan sebelum rollout produksi. Sampai deployment, konfigurasi, approval/publish yang berwenang, dan tes tersebut lulus, pilot tidak boleh menerima checkout delivery produksi.

## 3. Konfigurasi dan persetujuan

Sebelum membuat draft:

- Validasi record wilayah aktif: `region_type=DISTRICT`, nama Taraju, kode sesuai alamat checkout, dan parent Kabupaten Tasikmalaya; periksa pula kecocokan identitas provinsi Jawa Barat.
- Rekonsiliasi format kode wilayah pada alamat checkout dengan `shipping_regions.region_code`; jangan menebak atau mengganti kode hanya berdasarkan nama tampilan.
- Untuk rate card khusus Taraju, Finance/Operations menentukan komponen, band, min/max, ETA, dan kebijakan wilayah; jangan menyalin angka UI `EMPTY_BAND` tanpa review. Angka Global di atas hanya patokan draft yang telah disetujui, bukan tarif aktif.
- Buat rate card `INTERNAL` ber-scope `DISTRICT` Taraju sebagai draft berversi. Jalankan simulasi untuk jarak di dalam, tepat pada batas, dan di luar setiap band.
- Jalankan siklus submit → review/approve → publish sesuai pemisahan kewenangan yang berlaku. Gunakan waktu efektif yang disetujui; jangan publish hanya untuk mencoba.
- Tinjau Global baseline DRAFT dari seed migration 220; jika disetujui, lanjutkan melalui workflow admin terpisah. Kehadiran draft tidak membuat resolver memilihnya dan tidak mengesahkan fallback legacy.

## 4. Rencana uji staging wajib

| Kasus | Hasil yang diharapkan |
|---|---|
| Taraju dengan rate distrik aktif dan band cocok | Rate distrik dipakai; snapshot memuat ID/versi/scope dan komponen quote yang sama. |
| Taraju memiliki rate desa yang lebih spesifik dan aktif | Rate desa menang sesuai precedence; sumber fallback terjelaskan. |
| Rate distrik Taraju tidak ada, rate Kabupaten Tasikmalaya aktif | Rate Kabupaten dipakai. |
| Tidak ada rate kabupaten tetapi rate Jawa Barat aktif | Rate provinsi dipakai. |
| Tidak ada rate lokal tetapi rate GLOBAL aktif | Rate GLOBAL dipakai. |
| Tidak ada rate card yang cocok; legacy eksplisit valid dan fallback diizinkan | Quote memakai legacy, menandai `fallback_used`/`fallback_source`, dan tercatat untuk monitoring. |
| Tidak ada rate card dan legacy kosong/tidak valid | Delivery gagal secara terkendali; tidak ada nilai default, quote nol, atau pembuatan order delivery. |
| Rate card ada tetapi band tidak mencakup jarak | Coba scope berikutnya; bila seluruh fallback habis, berlaku legacy valid atau fail-closed. |
| Konflik beberapa kartu pada scope sama, versi/schedule/archive/rollback | Hanya versi PUBLISHED yang berlaku dan lolos precedence/priority; audit log utuh. |
| Pickup dan expedition | Perilakunya tidak berubah oleh kebijakan fallback `INTERNAL`. |

Staging juga harus memeriksa validasi final server-side saat membuat order (bukan hanya quote UI), snapshot tarif, audit perubahan, serta checkout serentak selama publish/rollback.

## 5. Aktivasi bertahap, pemantauan, dan rollback

1. Jalankan tes unit/integrasi database dan checkout penuh di staging; simpan hasil, sampel quote, ID rate card/versi, dan bukti approval.
2. Jalankan dry-run/simulasi untuk Taraju dan sedikitnya satu wilayah di luar Taraju. Rekonsiliasi nilai yang dipilih resolver terhadap kartu yang seharusnya menang.
3. Finance/Operations menyetujui tarif dan fallback; engineering mengesahkan fail-closed dan snapshot; pemilik operasional memberi persetujuan terpisah sebelum ada aktivasi produksi.
4. Terbitkan rate card dengan effective time yang disetujui dan batasi rollout sesuai kemampuan feature flag/konfigurasi yang sudah tersedia. Keputusan pilot ini sendiri bukan instruksi mengaktifkan produksi dan tidak otomatis bertepatan dengan cutover payout Fase 7.
5. Pantau jumlah quote per sumber (Taraju, parent, GLOBAL, legacy), kegagalan tanpa tarif, selisih simulasi, dan komplain pelanggan. Setiap penggunaan legacy selama pilot harus terlihat serta ditinjau; lonjakan legacy atau mismatch menghentikan perluasan pilot.
6. Untuk rollback, arsipkan/nonaktifkan versi yang bermasalah melalui workflow, pulihkan versi sebelumnya yang telah disetujui atau hentikan sementara checkout delivery. Jangan mengedit snapshot order yang sudah dibuat; koreksi mengikuti proses audit tersendiri.
7. Hentikan legacy hanya setelah rate card global dan pilot tervalidasi, penggunaan legacy nol/terjelaskan selama periode stabilitas yang disetujui, serta pemilik sistem menyetujui penonaktifan. Buat perubahan terencana, uji ulang fail-closed, lalu hapus fallback legacy.

## 6. Batas keputusan

Keputusan yang ditetapkan di sini hanya lokasi pilot dan urutan/kondisi fallback. Belum ditetapkan nilai rate card, target tanggal aktivasi, periode stabilitas, otorisasi publish produksi, maupun perubahan langsung pada database produksi. Jangan mengaktifkan payout atau mengubah kebijakan payout Fase 7 sebagai akibat dari aktivasi tarif ongkir.
