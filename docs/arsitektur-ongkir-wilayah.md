# Arsitektur Ongkir Berbasis Wilayah SaDesa

## Status Implementasi

| Fase | Status | Catatan |
|---|---|---|
| Fase 1 — Fondasi database | **Selesai** | Region, assignment, rate card, band, audit log, override, constraint, RLS, dan validasi scope sudah tersedia. |
| Fase 2 — Resolver server | **Selesai** | Resolver rate card wilayah, kalkulasi band, fallback legacy, serta integrasi quote checkout sudah tersedia. |
| Fase 3 — Workflow approval | **Selesai** | RPC draft, submit, approve, reject, publish, scheduled activation, archive, override, validasi transisi, row locking, dan audit log sudah tersedia. |
| Fase 4 — Admin UI | **Selesai** | Konsol manajemen rate card dan antrean approval khusus `/admin/shipping-approval`, filter lifecycle/scope, detail band dan audit, aksi approve/reject/publish, simulator kalkulasi ongkir, validasi scope database, serta RLS band dan audit sudah tersedia. |
| Fase 5 — Verifikator UI | **Selesai** | UI assignment scope, cloning versi baru, editor band/ETA, simulator, status rejection, dan submit approval tersedia di `/verifikator/shipping-rates`. |
| Fase 6 — Checkout | **Implementasi frontend selesai; validasi end-to-end pending** | Quote checkout memakai ID wilayah sampai desa, menampilkan sumber/fallback dan breakdown tarif, serta meminta quote baru setelah 5 menit. Final create order tetap menghitung ulang dan menyimpan snapshot server-side; tes integrasi database/staging masih harus dijalankan. |
| Fase 7 — Finance dan courier | **Kebijakan dirangkum; implementasi dan ratifikasi formal masih diperlukan** | [Final Policy Fase 7](plans/2026-12-02-final-policy-phase7-ongkir-kurir-payout.md) mencatat keputusan earning Rp3.000/km, promo/subsidi, komisi, eligibility, refund, snapshot, cutover, dan biaya. Persetujuan pengguna tidak menggantikan ratifikasi Finance, implementasi, UAT, atau otorisasi payout. |
| Fase 8 — Migrasi dan aktivasi | **Global baseline disetujui sebagai DRAFT; rollout belum dimulai** | Seed idempotent Global DRAFT disiapkan dengan angka yang disetujui; belum diterapkan ke database dan tidak dipakai resolver. Kecamatan Taraju tetap pilot pertama sebagai rate card wilayah `DISTRICT` yang dipilih dinamis dari data aktif admin setelah baseline ditinjau. [Runbook pilot ongkir Taraju](operations/phase-8-shipping-taraju-pilot-runbook.md) menetapkan workflow approval, fallback dan fail-closed. Tidak ada tarif atau trafik yang diaktifkan. |

### Fase 7 — Temuan audit dan gerbang implementasi

Jangan menyamakan `orders.shipping_cost` (ongkir yang dibebankan pada order) dengan earning kurir. `shipping_pricing_contract` dari resolver menyimpan komponen quote pelanggan, tetapi belum menetapkan alokasi final antara bagian kurir, subsidi platform/merchant, dan bagian platform. Checkout dan resolver tidak boleh menentukan sendiri pembagian akuntansi. Pengguna telah mengonfirmasi bahwa dana QRIS masuk ke akun utama, komisi mengikuti konfigurasi admin yang ada, earning baru eligible setelah pesanan selesai, dan refund pascapayout dapat menjadi saldo negatif/utang; konfirmasi ini tidak menetapkan formula ongkir atau membuka payout.

Saat ini terdapat lebih dari satu jalur angka kurir yang harus direkonsiliasi sebelum disebut satu saldo final:

| Jalur | Basis / efek saat ini | Implikasi |
|---|---|---|
| Snapshot order | `snapshot_courier_delivery_earnings()` menetapkan `courier_earning_estimate` dari estimasi order dengan fallback ke `shipping_cost`, lalu menyimpan `courier_platform_fee` berdasarkan `commission_fee_settings` saat status selesai. | Snapshot ini dipakai helper/UI breakdown, tetapi tidak membuktikan bahwa nominalnya identik dengan alokasi ongkir pelanggan atau kredit yang dapat ditarik. |
| `payout_ledger` | Trigger kredit payout kurir memakai `courier_earning_estimate` dengan fallback `shipping_cost`; fungsi ledger menghitung debit komisi dari policy aktif `payout_commission_settings` pada saat posting. | Ini memengaruhi saldo withdrawable. Rate/sumber policy berbeda dari fee snapshot pada order sehingga hasil UI dapat berbeda dari ledger. |
| `courier_balance_ledger` | Trigger penyelesaian order mem-post debit komisi berdasarkan `courier_financial_policy.delivery_commission_percent` (default skema 5%), dengan key idempotensi sendiri. | Ledger saldo/komisi operasional terpisah dari `payout_ledger`; jangan menganggapnya fee yang sama atau menjumlahkannya sebagai earning tanpa keputusan akuntansi. |
| Dashboard pendapatan lama | `CourierEarningsPage` membaca `courier_earnings` dan membentuk angka bersih dari earning serta fee snapshot order. | Statistik ini bukan pembacaan langsung saldo withdrawable `payout_ledger`; label dan rekonsiliasi harus dibenahi saat sumber tunggal disepakati. |

Sebelum perubahan nominal diposting, masih harus ditetapkan (1) definisi gross earning kurir dan apakah terpisah dari tarif yang dibayar pelanggan, (2) pihak yang menanggung diskon/subsidi gratis ongkir, surcharge, serta selisih biaya, (3) rekonsiliasi satu policy komisi delivery antara `payout_commission_settings`/`payout_ledger` dan `courier_financial_policy`/`courier_balance_ledger`, serta (4) formula dan batas reversal/refund/utang. Pengakuan setelah order selesai telah dikonfirmasi, tetapi bukti `PAID`, COD dan syarat saldo available tetap harus ditegakkan. Nilai default atau fallback yang ada di kode bukan persetujuan kebijakan.

Implementasi berikutnya sebaiknya menyimpan snapshot alokasi server-authoritative pada order, mem-post earning/fee/reversal ke satu ledger payout append-only dengan key idempotensi, memisahkan rekonsiliasi kas COD dan fee provider, lalu mengubah dashboard agar membaca ledger yang sama. Sampai itu selesai, tampilkan ongkir pelanggan, estimasi gross kurir, fee snapshot, dan net estimasi sebagai kategori terpisah; jangan menyebut estimasi tersebut sebagai saldo payout tersedia. Backfill saldo lama, aktivasi policy, dan perubahan historis tetap memerlukan persetujuan eksplisit serta rekonsiliasi.

## 1. Tujuan

Membangun sistem ongkir yang:

- Dapat berbeda antara desa, kecamatan, kabupaten/kota, provinsi, merchant, atau wilayah lain.
- Dapat dikonfigurasi oleh admin pusat.
- Dapat diusulkan dan dikelola oleh verifikator sesuai wilayah assignment-nya.
- Menggunakan lokasi tujuan dan koordinat merchant sebagai dasar perhitungan.
- Tetap aman karena nominal final dihitung server-side.
- Menyimpan snapshot tarif pada order sehingga perubahan tarif tidak mengubah transaksi lama.
- Terintegrasi dengan checkout, courier earning, laporan keuangan, dan audit log.

## 2. Kondisi sistem saat ini

Saat ini SaDesa sudah memiliki fondasi berikut:

- `CheckoutPage` mengirim koordinat dan ID wilayah tujuan.
- `quote_marketplace_checkout` menjadi sumber quote server-side.
- Jarak dihitung dari koordinat merchant dan tujuan.
- `marketplace_shipping_contract_quote` menghitung ongkir internal.
- Pengaturan lama masih berada di `app_settings` melalui:
  - `shipping_base_fee`
  - `shipping_zones`
- Tarif lama bersifat global dan menggabungkan tarif dasar, biaya per km, batas minimum/maksimum, gratis ongkir, serta surcharge zona.
- Order sudah menyimpan `shipping_pricing_contract`, sehingga dapat digunakan untuk menyimpan snapshot rate card baru.

Target arsitektur adalah mengganti sumber tarif final dari konfigurasi global menjadi resolver tarif berbasis wilayah, dengan fallback bertahap selama masa migrasi.

## 3. Hierarki wilayah dan prioritas tarif

Wilayah tarif mendukung beberapa scope:

```text
PROVINCE
CITY / REGENCY
DISTRICT
VILLAGE
MERCHANT
GLOBAL
```

Prioritas pemilihan rate card:

```text
Merchant + Village
> Merchant + District
> Village
> District
> City/Regency
> Province
> Global
```

Rate card yang lebih spesifik hanya digunakan jika memenuhi seluruh syarat:

- Status `PUBLISHED`.
- `effective_from <= now()`.
- Belum melewati `effective_until`.
- Delivery type sesuai.
- Scope wilayah sesuai.
- Merchant sesuai jika rate card memiliki merchant tertentu.
- Tersedia band jarak yang cocok.

Jika tidak ada tarif desa, sistem dapat menggunakan tarif kecamatan, lalu kabupaten/kota, provinsi, dan global.

Checkout sebaiknya menampilkan jika terjadi fallback, contoh:

> Tarif desa belum tersedia. Ongkir menggunakan tarif Kecamatan Megamendung.

## 4. Model data utama

### 4.1. `shipping_regions`

Menyimpan hierarki wilayah.

```text
id
region_type          -- PROVINCE, CITY, DISTRICT, VILLAGE
region_code
region_name
parent_region_id
is_active
created_at
updated_at
```

Struktur contoh:

```text
Jawa Barat
└── Kabupaten Bogor
    └── Kecamatan Megamendung
        └── Desa Sukamaju
```

### 4.2. `shipping_scope_assignments`

Membatasi wilayah kerja verifikator atau admin lokal.

```text
id
user_id
scope_type           -- PROVINCE, CITY, DISTRICT, VILLAGE
scope_id
permission_level     -- VIEW, PROPOSE, MANAGE
status               -- ACTIVE, SUSPENDED, REVOKED
assigned_by
starts_at
ends_at
created_at
updated_at
```

Jika verifikator ditugaskan ke kecamatan, assignment dapat berlaku ke desa-desa di bawah kecamatan tersebut.

### 4.3. `shipping_rate_cards`

Menyimpan identitas dan lifecycle aturan tarif.

```text
id
name
scope_type
scope_id
merchant_id
 delivery_type        -- INTERNAL, EXPEDITION
pricing_model         -- DISTANCE_BAND, FLAT, WEIGHT_BASED
version
status                -- DRAFT, SUBMITTED, UNDER_REVIEW, REJECTED,
                      -- APPROVED, SCHEDULED, PUBLISHED, ARCHIVED
priority
effective_from
effective_until
parent_rate_card_id
approval_note
rejection_reason
created_by
submitted_by
approved_by
published_by
published_at
created_at
updated_at
```

Setiap perubahan terhadap rate card yang telah diterbitkan harus membuat versi baru. Rate card lama tidak boleh diedit secara langsung.

### 4.4. `shipping_rate_card_bands`

Menyimpan tarif berdasarkan jarak.

```text
id
rate_card_id
min_distance_km
max_distance_km
base_fee
per_km_fee
flat_fee
zone_surcharge
eta_min_minutes
eta_max_minutes
created_at
```

Contoh:

| Band | Tarif dasar | Tarif per km | ETA |
|---|---:|---:|---:|
| 0–3 km | Rp5.000 | Rp1.500 | 20–40 menit |
| >3–7 km | Rp7.000 | Rp2.000 | 30–60 menit |
| >7–15 km | Rp10.000 | Rp2.500 | 45–90 menit |

Validasi:

- Tidak boleh ada band tumpang tindih.
- `min_distance_km < max_distance_km`.
- Tarif tidak negatif.
- `max_fee >= min_fee`.
- Jarak harus berurutan.
- Harus tersedia band yang cocok untuk jarak checkout.

### 4.5. `shipping_rate_card_audit_logs`

Menyimpan seluruh histori perubahan.

```text
id
rate_card_id
action
before_value
after_value
actor_user_id
actor_role
reason
created_at
```

### 4.6. `shipping_rate_overrides`

Untuk surcharge atau tarif sementara akibat kondisi darurat.

```text
id
scope_type
scope_id
rate_card_id
override_type
override_value
reason
starts_at
ends_at
status
created_by
approved_by
created_at
```

Contoh penggunaan:

- Jalan utama ditutup.
- Banjir atau longsor.
- Kenaikan biaya operasional mendadak.
- Pengiriman harus memakai rute alternatif.

Override harus memiliki waktu mulai dan berakhir, alasan, serta audit.

## 5. Model hak akses

### 5.1. Admin pusat

Boleh:

- Membuat rate card global dan wilayah.
- Menentukan batas tarif minimum dan maksimum.
- Menentukan scope wilayah yang boleh dikelola lokal.
- Menyetujui, menolak, menerbitkan, menjadwalkan, dan mengarsipkan rate card.
- Membuat override darurat.
- Melihat seluruh audit log.
- Melakukan rollback melalui pembuatan versi baru.
- Melihat simulasi dampak perubahan tarif.

Tidak dianjurkan mengubah ongkir order lama secara langsung.

### 5.2. Verifikator lokal

Boleh pada wilayah assignment aktif:

- Melihat rate card wilayah.
- Membuat draft tarif.
- Menyalin rate card aktif menjadi versi baru.
- Mengatur band jarak, surcharge, dan ETA.
- Menjalankan simulasi.
- Mengirim draft untuk approval.
- Melihat status pengajuan dan alasan penolakan.

Tidak boleh:

- Mengubah tarif global.
- Mengubah wilayah di luar assignment.
- Publish langsung jika approval admin diwajibkan.
- Mengubah order lama.
- Menghapus audit log.
- Mengubah batas maksimum platform.

### 5.3. Admin desa / pengelola wilayah

Boleh:

- Melihat tarif aktif di desa.
- Mengusulkan perubahan.
- Memberi catatan kondisi jalan dan biaya operasional.
- Mengajukan area baru atau pengecualian.
- Melihat laporan ongkir wilayah.

Usulan admin desa diperiksa verifikator dan/atau admin pusat.

### 5.4. Merchant

Boleh:

- Melihat tarif yang diterapkan pada order.
- Melihat breakdown ongkir.
- Melihat apakah ongkir disubsidi.
- Mengusulkan rate card khusus merchant.

Merchant tidak boleh mengubah ongkir final secara langsung.

### 5.5. Kurir

Boleh melihat:

- Ongkir yang dibayar pelanggan.
- Pendapatan kotor kurir.
- Biaya platform.
- Surcharge lokal.
- Breakdown pembagian ongkir.

Kurir tidak mengatur tarif.

### 5.6. Pembeli

Boleh melihat:

- Ongkir sebelum checkout.
- Sumber tarif dan wilayah yang dipakai.
- Jarak dan breakdown komponen.
- Estimasi waktu pengiriman.
- Informasi fallback jika tarif desa belum tersedia.

Client tidak boleh mengirim `shipping_cost` sebagai nilai yang dipercaya server.

## 6. Matriks hak akses ringkas

| Aksi | Admin pusat | Verifikator | Admin desa | Merchant | Kurir | Pembeli |
|---|---:|---:|---:|---:|---:|---:|
| Melihat tarif global | Ya | Ya | Terbatas | Tidak | Tidak | Tidak |
| Melihat tarif wilayah sendiri | Ya | Ya | Ya | Relevan | Tidak | Saat checkout |
| Membuat draft tarif | Ya | Ya | Usulan | Usulan | Tidak | Tidak |
| Submit approval | Ya | Ya | Ya | Ya | Tidak | Tidak |
| Approve tarif | Ya | Tidak | Tidak | Tidak | Tidak | Tidak |
| Publish tarif | Ya | Tidak | Tidak | Tidak | Tidak | Tidak |
| Archive tarif | Ya | Tidak | Tidak | Tidak | Tidak | Tidak |
| Rollback versi | Ya | Usulan | Usulan | Tidak | Tidak | Tidak |
| Melihat audit log | Ya | Wilayah sendiri | Wilayah sendiri | Milik sendiri | Tidak | Tidak |
| Menghitung quote | Sistem | Sistem | Sistem | Sistem | Sistem | Sistem |

## 7. Lifecycle rate card

```text
DRAFT
  ↓
SUBMITTED
  ↓
UNDER_REVIEW
  ├── REJECTED → DRAFT_REVISED
  └── APPROVED
          ├── PUBLISHED
          └── SCHEDULED → PUBLISHED
                              ↓
                          ARCHIVED
```

Aturan penting:

- `DRAFT` dapat diedit pembuat.
- `SUBMITTED` dikunci sampai dikembalikan atau diputuskan.
- `REJECTED` wajib memiliki alasan.
- `APPROVED` belum tentu langsung berlaku.
- `SCHEDULED` berlaku pada `effective_from`.
- `PUBLISHED` dipakai resolver untuk order baru.
- `ARCHIVED` tidak berlaku untuk order baru tetapi tetap disimpan untuk histori.

## 8. Alur kerja normal

### 8.1. Pembuatan draft

1. Verifikator membuka wilayah assignment.
2. Sistem menampilkan rate card aktif.
3. Verifikator memilih **Buat versi baru**.
4. Sistem menyalin konfigurasi lama ke draft.
5. Verifikator mengubah band jarak, biaya, surcharge, atau ETA.
6. Sistem menjalankan validasi otomatis.
7. Verifikator mengisi alasan perubahan.

### 8.2. Submit

Status berubah:

```text
DRAFT → SUBMITTED
```

Setelah submit, verifikator tidak dapat mengedit sampai draft ditolak atau dikembalikan.

### 8.3. Review admin

Admin melihat:

- Nilai tarif aktif dan draft.
- Selisih nominal dan persentase.
- Jumlah merchant terdampak.
- Jumlah order historis pada wilayah.
- Dampak terhadap pendapatan kurir.
- Dampak terhadap pembeli.
- Hasil simulasi beberapa jarak.

### 8.4. Keputusan

Jika disetujui:

```text
SUBMITTED → APPROVED → PUBLISHED atau SCHEDULED
```

Jika ditolak:

```text
SUBMITTED → REJECTED
```

Alasan penolakan harus dapat dilihat oleh pengusul.

## 9. Rule engine tarif

Buat resolver server-side:

```sql
resolve_marketplace_shipping_rate(
  p_merchant_id,
  p_delivery_type,
  p_province_id,
  p_city_id,
  p_district_id,
  p_village_id,
  p_distance_km,
  p_subtotal
)
```

Resolver mengembalikan:

```json
{
  "rate_card_id": "uuid",
  "rate_card_version": 4,
  "scope_type": "DISTRICT",
  "scope_id": "3201xx",
  "scope_name": "Kecamatan Megamendung",
  "fallback_used": true,
  "pricing_model": "DISTANCE_BAND",
  "distance_km": 4.8,
  "base_fee": 7000,
  "per_km_fee": 2000,
  "zone_surcharge": 1000,
  "gross_shipping_cost": 17600,
  "free_shipping_discount": 0,
  "shipping_cost": 17600,
  "eta_min_minutes": 30,
  "eta_max_minutes": 60,
  "contract": "LOCAL_REGION_RATE_V1"
}
```

Rumus dasar:

```text
calculated_fee = base_fee
               + round(distance_km × per_km_fee)
               + zone_surcharge

shipping_cost = min(max_fee, max(min_fee, calculated_fee))
```

Jika gratis ongkir berlaku:

```text
gross_shipping_cost = tarif normal
free_shipping_discount = gross_shipping_cost
shipping_cost = 0
```

Dengan cara ini, laporan dapat membedakan tarif normal dan subsidi.

## 10. Perubahan pada checkout

`CheckoutPage` mengirim:

```json
{
  "lat": -7.3274,
  "lng": 108.2207,
  "province_id": "32",
  "province_name": "Jawa Barat",
  "city_id": "3201",
  "city_name": "Bogor",
  "district_id": "3201xx",
  "district_name": "Megamendung",
  "village_id": "3201xxxx",
  "village_name": "Sukamaju"
}
```

Frontend tidak perlu memuat seluruh konfigurasi tarif. Frontend cukup:

1. Mengirim lokasi dan alamat.
2. Memanggil quote server.
3. Menampilkan hasil quote.
4. Menampilkan sumber tarif, fallback, dan expiry.
5. Menggunakan hasil server sebagai total display.

Harga final tetap dihitung ulang pada `create_marketplace_checkout`.

UI checkout dapat menampilkan:

```text
Sumber tarif: Kecamatan Megamendung
Jarak: 4,8 km
Tarif dasar: Rp7.000
Komponen jarak: Rp9.600
Surcharge lokal: Rp1.000
Ongkir: Rp17.600
Estimasi tiba: 30–60 menit
```

Jika wilayah tidak memiliki tarif:

```text
Pengiriman ke wilayah ini belum tersedia.
Silakan pilih ambil sendiri atau hubungi pengelola wilayah.
```

## 11. Quote expiry dan perubahan tarif

Quote dapat memiliki masa berlaku, misalnya 5 menit:

```json
{
  "quote_id": "uuid",
  "rate_card_id": "uuid",
  "rate_card_version": 3,
  "quoted_at": "2026-12-01T12:00:00Z",
  "expires_at": "2026-12-01T12:05:00Z",
  "shipping_cost": 17600
}
```

Saat create checkout:

1. Server menghitung ulang jarak.
2. Server mencari rate card aktif.
3. Server menghitung ulang ongkir.
4. Server membandingkan quote dengan kondisi terbaru.
5. Server membuat order menggunakan rate card yang valid.

Kebijakan yang disarankan:

- Perubahan sampai 5% dapat langsung menggunakan tarif terbaru dengan notifikasi.
- Perubahan lebih dari 5% meminta pembeli refresh dan menyetujui ulang.
- Quote kadaluarsa harus dihitung ulang.

## 12. Snapshot pada order

Saat order dibuat, simpan snapshot lengkap pada `orders.shipping_pricing_contract`:

```json
{
  "contract": "LOCAL_REGION_RATE_V1",
  "rate_card_id": "uuid",
  "rate_card_version": 4,
  "scope_type": "DISTRICT",
  "scope_id": "3201xx",
  "scope_name": "Megamendung",
  "distance_km": 4.8,
  "base_fee": 7000,
  "per_km_fee": 2000,
  "zone_surcharge": 1000,
  "gross_shipping_cost": 17600,
  "free_shipping_discount": 0,
  "shipping_cost": 17600,
  "quoted_at": "2026-12-01T12:00:00Z"
}
```

Order lama tidak berubah jika rate card baru diterbitkan.

## 13. Pembagian ongkir dan pendapatan

Pisahkan komponen berikut:

```text
customer_shipping_cost
courier_gross_earning
platform_shipping_fee
local_operational_surcharge
free_shipping_subsidy
```

Contoh:

```text
Ongkir normal              Rp20.000
Subsidi gratis ongkir      Rp5.000
Dibayar pelanggan          Rp15.000
Pendapatan kotor kurir     Rp16.000
Biaya platform             Rp4.000
```

Aturan payout yang berlaku saat order selesai harus menggunakan snapshot order, bukan rate card aktif terbaru.

## 14. RPC dan keamanan database

Gunakan RPC `SECURITY DEFINER` dengan `search_path` yang aman:

```text
create_shipping_rate_draft()
submit_shipping_rate()
approve_shipping_rate()
reject_shipping_rate()
publish_shipping_rate()
archive_shipping_rate()
create_shipping_override()
resolve_marketplace_shipping_rate()
```

RPC wajib:

- Memvalidasi role.
- Memvalidasi assignment wilayah.
- Memvalidasi status transition.
- Mengunci row dengan `FOR UPDATE`.
- Mencatat audit log.
- Mencegah dua rate card aktif untuk scope dan periode yang sama.
- Mencegah verifikator mengubah scope di luar wilayahnya.
- Tidak mempercayai nominal ongkir dari client.

RLS digunakan sebagai lapisan tambahan, bukan satu-satunya validasi workflow.

## 15. Validasi scope verifikator

Buat fungsi:

```sql
can_manage_shipping_scope(
  p_user_id uuid,
  p_scope_type text,
  p_scope_id text
)
```

Aturan:

```text
Admin pusat:
  selalu boleh

Verifikator:
  boleh jika wilayah berada dalam shipping_scope_assignments aktif

Admin desa:
  hanya boleh mengusulkan untuk desa sendiri

Merchant:
  hanya boleh mengajukan proposal merchant sendiri
```

Assignment harus dicek di database/RPC, bukan hanya disembunyikan pada frontend.

## 16. Notifikasi workflow

Event yang disarankan:

```text
SHIPPING_RATE_SUBMITTED
SHIPPING_RATE_APPROVED
SHIPPING_RATE_REJECTED
SHIPPING_RATE_PUBLISHED
SHIPPING_RATE_ARCHIVED
SHIPPING_RATE_EXPIRING
SHIPPING_OVERRIDE_CREATED
SHIPPING_OVERRIDE_EXPIRED
```

Penerima:

| Event | Penerima |
|---|---|
| Submitted | Admin pusat |
| Approved | Pengusul/verifikator |
| Rejected | Pengusul/admin desa |
| Published | Verifikator wilayah dan merchant terdampak |
| Expiring | Admin dan verifikator |
| Override created | Admin, verifikator, merchant terdampak |

## 17. Simulasi sebelum publish

Admin dan verifikator perlu dapat menguji draft:

```text
Wilayah: Desa Sukamaju
Jarak: 4,8 km
Subtotal: Rp125.000
Delivery type: INTERNAL
```

Hasil:

```text
Tarif aktif Kecamatan v3: Rp15.600
Tarif draft Desa v1:      Rp17.600
Perubahan:                +12,82%

Order terdampak 30 hari: 2.184
Rata-rata perubahan:     +Rp2.000
```

Simulasi tidak mengubah rate card atau order.

## 18. Override darurat

Alur override:

```text
Verifikator mengajukan override
        ↓
Sistem memvalidasi durasi dan batas nominal
        ↓
Admin menyetujui
        ↓
Override aktif pada periode tertentu
        ↓
Sistem otomatis kembali ke rate card normal
```

Override wajib memiliki:

- Scope wilayah.
- Nilai dan tipe override.
- Alasan.
- Waktu mulai.
- Waktu berakhir.
- Pembuat dan approver.
- Audit log.

## 19. Penanganan kondisi error

### Koordinat merchant tidak tersedia

```text
Pengiriman belum dapat dihitung.
Merchant perlu melengkapi koordinat toko.
```

### Koordinat tujuan tidak valid

```text
Lokasi alamat belum dapat diverifikasi.
Silakan pilih alamat dari peta atau lengkapi alamat.
```

### ID wilayah tidak cocok dengan lokasi

Jika tersedia reverse geocoding atau validasi wilayah server, ID wilayah dari client harus dibandingkan. Jika tidak cocok:

- Minta pembeli memilih ulang alamat; atau
- Gunakan wilayah yang divalidasi server.

### Rate card tidak tersedia

```text
Pengiriman ke wilayah ini belum tersedia.
```

Pickup tetap dapat digunakan jika merchant mengizinkannya.

## 20. Alur UI berdasarkan role

### Admin pusat

```text
Admin
└── Pengaturan
    └── Tarif Ongkir Wilayah
        ├── Semua Rate Card
        ├── Menunggu Approval
        ├── Aktif
        ├── Terjadwal
        ├── Arsip
        └── Audit Log
```

### Verifikator

```text
Verifikator
└── Operasional Wilayah
    └── Tarif Pengiriman
        ├── Tarif Aktif
        ├── Draft Saya
        ├── Pengajuan
        └── Simulasi Ongkir
```

### Admin desa

```text
Desa
└── Pengiriman
    ├── Lihat Tarif Aktif
    ├── Ajukan Perubahan
    └── Histori Usulan
```

## 21. Alur lengkap perubahan tarif

```text
1. Admin pusat menetapkan policy dan batas nominal.
2. Admin desa memberi masukan kondisi lokal jika diperlukan.
3. Verifikator membuka wilayah assignment.
4. Verifikator menyalin rate card aktif menjadi draft baru.
5. Verifikator mengubah tarif dan ETA.
6. Sistem menjalankan validasi otomatis.
7. Verifikator mengisi alasan perubahan.
8. Verifikator submit.
9. Admin menerima notifikasi.
10. Admin menjalankan review dan simulasi.
11. Admin approve atau reject.
12. Admin publish langsung atau menjadwalkan.
13. Resolver memakai rate card aktif untuk order baru.
14. Order menyimpan snapshot tarif.
15. Audit log dan laporan menggunakan snapshot tersebut.
```

## 22. Migrasi dari konfigurasi lama

Pengaturan lama:

```text
app_settings.shipping_base_fee
app_settings.shipping_zones
```

Dimigrasikan menjadi:

```text
GLOBAL_DISTANCE_RATE_V1
GLOBAL distance bands
```

Strategi pemilihan tarif selama pilot dan migrasi:

```text
1. Pilih rate card PUBLISHED yang berlaku, memiliki band jarak yang cocok,
   dan paling spesifik sesuai precedence resolver:
   merchant+village > merchant+district > village > district
   > city/regency > province > GLOBAL.
2. Jika tidak ada rate card yang cocok, gunakan app_settings legacy HANYA
   selama masa migrasi, hanya bila konfigurasi aktual telah diperiksa dan
   disetujui untuk fallback, dan tampilkan sumber fallback secara eksplisit.
3. Jika legacy tidak tersedia/tidak valid/tidak disetujui, atau tidak ada
   band/rate yang dapat diterapkan, fail-closed: jangan buat ongkir dari
   nilai default; tahan checkout delivery dan tawarkan pickup bila tersedia.
```

Fallback legacy adalah jembatan sementara, bukan tarif wilayah Taraju atau harga final jangka panjang. Forward migration `219_20261202050500_shipping_resolver_fail_closed.sql` menghapus default harga diam-diam, memvalidasi kedua setting legacy, dan menolak jarak di luar zona terakhir. Migration `220_20261202053000_seed_global_shipping_rate_draft.sql` menyiapkan baseline Global dari angka seed yang disetujui hanya sebagai `DRAFT`; ia idempotent dan tidak mengubah Global card yang sudah ada. Keduanya tersedia di source/manifest tetapi belum diterapkan ke database. Draft tidak dipilih resolver dan tidak menghilangkan error checkout sampai melalui proses review, approval, dan publish yang berwenang. Validasi format database tidak menggantikan persetujuan operasional Finance/Operations untuk menggunakan legacy. Setelah rate card GLOBAL serta rate card pilot lulus rekonsiliasi, fallback legacy dinonaktifkan melalui perubahan terencana dan diuji. Keputusan lokasi pilot/fallback dicatat lebih rinci dalam [runbook pilot ongkir Taraju](operations/phase-8-shipping-taraju-pilot-runbook.md).

## 23. Tahapan implementasi

Status terakhir diperbarui pada 2 Desember 2026. Item bertanda `[x]` adalah keputusan operasional/dokumentasi yang telah dicatat atau kemampuan yang sudah tersedia di repository; item bertanda `[ ]` masih menjadi pekerjaan lanjutan.

### Fase 1 — Fondasi database — **Selesai**

- [x] Buat tabel region, assignment, rate card, band, audit, dan override.
- [x] Tambahkan index dan constraint.
- [x] Tambahkan fungsi validasi scope.

### Fase 2 — Resolver server — **Selesai**

- [x] Buat resolver rate card.
- [x] Buat kalkulator ongkir.
- [x] Integrasikan ke `marketplace_shipping_contract_quote`.
- [x] Pertahankan fallback global dan legacy sementara.

### Fase 3 — Workflow approval — **Selesai**

- [x] Implementasikan RPC create, submit, approve, reject, publish, archive, dan override.
- [x] Tambahkan audit log.
- [x] Tambahkan validasi state transition.

### Fase 4 — Admin UI — **Selesai**

- [x] Daftar rate card.
- [x] Filter wilayah/status.
- [x] Detail versi.
- [x] Perbandingan aktif vs draft secara berdampingan, termasuk perubahan biaya, surcharge, batas tarif, ETA, dan minimum gratis ongkir.
- [x] Approval/rejection melalui konsol tarif dan `/admin/shipping-approval`.
- [x] Simulasi.
- [x] Audit log.

### Fase 5 — Verifikator UI — **Selesai**

- [x] **Backend API:** `list_my_shipping_scope_assignments()` dan `clone_shipping_rate_card_to_draft()` tersedia melalui migration `218_20261201233000_shipping_verifier_backend_api.sql`.
- [x] **Keamanan backend:** cloning hanya menerima rate card `PUBLISHED`, memvalidasi assignment/permission wilayah, mengunci sumber, mencegah konflik versi, menyalin band, dan mencatat audit log.
- [x] **UI:** halaman `/verifikator/shipping-rates` dan menu sidebar verifier tersedia.
- [x] Hanya menampilkan rate card pada scope assignment aktif verifier.
- [x] Membuat draft versi baru dari rate card aktif melalui RPC server-side.
- [x] Mengedit band jarak, tarif dasar, biaya per km, surcharge, batas minimum/maksimum, dan ETA.
- [x] Preview simulasi ongkir dengan formula yang sama dengan konsol admin.
- [x] Submit draft/rejected rate card untuk approval admin.
- [x] Menampilkan status dan alasan rejection pada daftar draft.

### Fase 6 — Checkout

- [x] Kirim ID provinsi, kota/kabupaten, kecamatan, dan desa ke quote server.
- [x] Tampilkan sumber tarif dan informasi fallback dari resolver.
- [x] Tampilkan breakdown dasar, komponen jarak, surcharge, subsidi, dan ETA bila tersedia.
- [x] Gunakan quote server sebagai harga display.
- [x] Batasi quote di UI selama 5 menit dan minta quote baru setelah kedaluwarsa.
- [x] Validasi ulang pada create order dan simpan snapshot rate card pada kontrak ongkir order.
- [ ] Jalankan tes integrasi end-to-end pada database staging untuk expiry, perubahan tarif antara quote/create, dan snapshot order.

### Fase 7 — Finance dan courier

- [ ] Pastikan payout memakai snapshot order.
- [ ] Pisahkan ongkir pelanggan, subsidi, bagian kurir, dan biaya platform.
- [ ] Tampilkan breakdown pada dashboard merchant, courier, dan admin.

### Fase 8 — Migrasi dan aktivasi

- [x] Tetapkan pilot pertama di Kecamatan Taraju, Kabupaten Tasikmalaya; pemilihan scope harus berasal dari wilayah aktif di konfigurasi admin, bukan hard-code.
- [x] Tetapkan urutan fallback: rate card PUBLISHED paling spesifik → parent scope hingga GLOBAL → legacy tervalidasi sementara → fail-closed.
- [x] Tambahkan forward migration `219_20261202050500_shipping_resolver_fail_closed.sql`: validasi eksplisit legacy, tanpa nilai default, dan fail-closed saat legacy/band tidak tersedia.
- [x] Siapkan forward migration `220_20261202053000_seed_global_shipping_rate_draft.sql` untuk membuat baseline Global DRAFT dari nilai yang disetujui; idempotent, tanpa publish, dan tanpa overwrite kartu Global yang sudah ada.
- [ ] Terapkan seed draft ke staging dan verifikasi bands, audit log, serta status `DRAFT`; penerapan di staging/produksi tetap melalui proses deploy terotorisasi.
- [ ] Review dan ajukan baseline Global melalui workflow admin; jangan publish sebelum instruksi/otorisasi eksplisit.
- [ ] Migrasikan/rekonsiliasi tarif global legacy ke baseline Global setelah review.
- [ ] Pastikan wilayah `DISTRICT` Taraju aktif di `shipping_regions`, parent kabupaten benar, dan kode scope cocok dengan ID alamat checkout.
- [ ] Terapkan migration ke staging, uji fallback yang valid dan fail-closed (quote serta create order), lalu lakukan deployment produksi hanya setelah approval.
- [ ] Uji beberapa wilayah.
- [ ] Uji fallback.
- [ ] Uji konflik rate card.
- [ ] Uji approval dan rollback versi.
- [ ] Finance/Operations menyetujui band tarif, payer, dan simulasi sebelum rate card Taraju diajukan/diterbitkan.
- [ ] Aktifkan rate card wilayah secara bertahap.
- [ ] Nonaktifkan sumber legacy setelah stabil.

## 24. Test yang wajib dibuat

### Database dan resolver

- Memilih tarif desa dibanding kecamatan.
- Fallback desa ke kecamatan.
- Fallback kecamatan ke kabupaten.
- Fallback ke global.
- Tidak memilih rate card draft.
- Tidak memilih rate card expired.
- Menolak band jarak tumpang tindih.
- Menolak dua rate card aktif dengan prioritas sama.
- Menghitung gratis ongkir.
- Menghormati minimum dan maksimum ongkir.
- Menyimpan rate card version pada snapshot order.

### Hak akses

- Verifikator hanya dapat membuat draft di wilayahnya.
- Verifikator tidak dapat mengubah wilayah lain.
- Admin dapat approve dan publish.
- Admin desa hanya dapat membuat usulan.
- Merchant tidak dapat mengubah ongkir final.
- Client tidak dapat memaksakan `shipping_cost`.

### Checkout

- Quote memakai ID wilayah yang benar.
- Create checkout menghitung ulang ongkir.
- Perubahan rate card antara quote dan create ditangani dengan benar.
- Quote expired meminta refresh.
- Wilayah tanpa tarif menampilkan fallback atau penolakan sesuai policy.
- Pickup tetap gratis.

### Audit dan workflow

- Semua perubahan menyimpan actor dan role.
- Reject wajib menyimpan alasan.
- Publish membuat audit event.
- Rate card published tidak dapat diedit langsung.
- Archive tidak menghapus histori.

## 25. Keputusan desain yang direkomendasikan

Untuk implementasi SaDesa, gunakan keputusan berikut:

1. Admin pusat menetapkan policy dan approval akhir.
2. Verifikator lokal mengelola draft sesuai assignment wilayah.
3. Admin desa berperan sebagai pengusul kondisi lokal.
4. Tarif dipilih berdasarkan village, district, city/regency, province, lalu global.
5. Resolver tarif berada di database/server, bukan di frontend.
6. Quote dan create checkout memakai resolver yang sama.
7. Setiap order menyimpan snapshot rate card dan breakdown ongkir.
8. Rate card yang sudah published tidak diedit; perubahan membuat versi baru.
9. Fallback tarif harus ditampilkan secara transparan kepada pembeli.
10. Semua perubahan tarif dan override wajib diaudit.
11. Pendapatan kurir memakai snapshot order, bukan tarif aktif terbaru.
12. Migrasi dilakukan bertahap dengan fallback ke konfigurasi global lama.

## 26. Arsitektur akhir

```text
Admin pusat
    │ menetapkan policy, approval, publish
    ▼
Workflow rate card
    ▲
    │ draft dan usulan lokal
Verifikator / Admin desa
    │
    ▼
Resolver tarif wilayah
    │ memilih rate card aktif berdasarkan lokasi
    ▼
Quote server-side
    │ menghitung jarak dan nominal
    ▼
Checkout
    │ validasi ulang pada create order
    ▼
Order + shipping_pricing_contract snapshot
    ├── Laporan admin
    ├── Dashboard merchant
    ├── Pendapatan courier
    └── Rekonsiliasi keuangan
```

Dengan arsitektur ini, SaDesa dapat menerapkan tarif berbeda di setiap wilayah, memberi kewenangan lokal secara terkontrol, dan tetap menjaga harga checkout, payout, serta laporan keuangan konsisten dan dapat diaudit.
