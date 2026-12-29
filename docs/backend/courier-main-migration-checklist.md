# Checklist Migrasi SQL Role Courier / Ojek ke Branch `main`

Dokumen ini merangkum daftar migrasi SQL terkait **role `courier` / Ojek**, **QRIS Dinamis global**, **radius cek kurir 2 km**, **batas daya jelajah ojek**, serta **saldo refund pembeli** yang perlu diverifikasi dan diterapkan saat promosi dari `staging` ke `main` (production).

> **Catatan keamanan:** Jangan pernah menjalankan migrasi langsung ke produksi tanpa verifikasi terlebih dahulu di **staging** dan rencana backup/rollback.

---

## 1. Wajib Dimigrasi ke `main` (Baru dari `staging`)

Jalankan secara berurutan di Supabase SQL Editor (atau proses migrasi resmi) setelah diuji tuntas di staging:

| Urutan | File Migrasi | Fungsi / Perubahan Utama | Dampak Role Courier / Ojek |
| :---: | :--- | :--- | :--- |
| 1 | `supabase/bootstrap/239_20261227170000_ride_global_qris_payment.sql` | Membuat tabel `ride_qris_payments` (RLS pakai `ride_requests.driver_id`), menambah entry type `RIDE_QRIS_EARNING` pada `courier_balance_ledger`, mengizinkan `CASH` & `QRIS_MPM_GDC`, serta RPC `settle_ride_qris_payment` dan `credit_courier_ride_qris_earning`. | Ojek dapat menerima pembayaran QRIS Dinamis global dan otomatis mendapat kredit saldo bersih (`tarif - komisi ojek`). |
| 2 | `supabase/bootstrap/240_20261227173000_notification_jobs_idempotency_default.sql` | Menetapkan `DEFAULT gen_random_uuid()::text` pada `notification_delivery_jobs.idempotency_key`. | Memperbaiki error `NOT NULL` saat dispatch notifikasi pesanan ojek baru. |
| 3 | `supabase/bootstrap/241_20261229170000_check_nearby_couriers_2km.sql` | Menambahkan RPC `merchant_check_nearby_couriers(p_merchant_id, p_radius_km DEFAULT 2)`. | Merchant hanya dapat melihat ketersediaan kurir/ojek aktif (`APPROVED`, `ACTIVE`, `is_available = true`) dalam radius 2 km. |
| 4 | `supabase/bootstrap/242_20261229171500_buyer_balance_ledger.sql` | Membuat tabel `buyer_balance_ledger` dan RPC `buyer_balance_rupiah`, `my_buyer_balance_rupiah`, `credit_buyer_refund_balance`, `debit_buyer_balance_for_order`. | Menampung refund pembeli ketika pesanan ditolak akibat tidak ada ojek di radius 2 km. |
| 5 | `supabase/bootstrap/243_20261229190000_ojek_max_range_km.sql` | Menambahkan `courier_financial_policy.max_ride_distance_km` (default `20` km), RPC `get_ojek_max_range_km()`, `admin_configure_ojek_max_range()`, dan trigger `enforce_ojek_max_range_km` pada `ride_requests`. | Membatasi jarak perjalanan ojek agar tidak melebihi batas dinamis yang diatur admin (default 20 km). |

---

## 2. Migrasi Prasyarat Courier yang Harus Sudah Ada di `main`

Pastikan migrasi fondasi berikut **sudah terpasang** di database `main` sebelum menjalankan daftar bagian 1:

- `207_20261128194500_courier_qris_balance_policy.sql` — tabel `courier_financial_policy`, `courier_qris_accounts`, `courier_balance_ledger`, `courier_qris_topups`.
- `230_20261210114000_courier_qris_topup_security_and_cash_only_ride.sql` — tabel singleton `courier_qris_topup_config` (`id = true`) dan RPC `admin_get_courier_qris_topup_config` / `admin_configure_courier_qris_topup`.
- `232_20261212130000_courier_operational_balance_threshold.sql` — ambang saldo operasional kurir (`minimum_operational_balance_rupiah`).
- `233_20261212143000_ride_financial_snapshot_and_commission_link.sql` — snapshot finansial & relasi komisi perjalanan.

---

## 3. Edge Functions yang Harus Di-deploy Bersamaan

Setelah migrasi SQL selesai di `main`, deploy Edge Functions berikut ke project produksi:

```cmd
npx -y supabase functions deploy gdc-qris-mpm --project-ref <PROD_PROJECT_REF>
npx -y supabase functions deploy gdc-payout --project-ref <PROD_PROJECT_REF>
```

---

## 4. Checklist Verifikasi Pasca-Migrasi di `main`

- [ ] Admin dapat mengatur **QRIS Dinamis Ojek Global** di `/admin/settings` → tab **Pembayaran & API**.
- [ ] Admin dapat mengatur **Batas Daya Jelajah Ojek (km)** di `/admin/ojek-settings` (default `20` km).
- [ ] Pembeli dapat memesan ojek dengan **Tunai** tanpa error `idempotency_key`.
- [ ] Pembeli **ditolak** jika memesan ojek melebihi batas jarak yang diatur admin.
- [ ] Merchant dapat menekan **Cek Ojek Terdekat (2 km)**.
- [ ] `gdc-payout` menolak transfer `< Rp10.000` dengan `BELOW_MINIMUM_AMOUNT` (`4004300`).
