# Rencana Implementasi Saldo Pembeli (Buyer Wallet) — SaDesa

**Tanggal:** 26 Desember 2026  
**Branch:** `staging`  
**Status Default:** **NONAKTIF (`buyer_wallet_enabled = false`)** — menunggu izin legal/regulasi & persetujuan GDC sebelum diaktifkan di production.

## 1. Prinsip Arsitektur & Kepatuhan
1. **Feature Flag Admin (On/Off):** disimpan di `app_settings` (`key = 'buyer_wallet_config'`) dengan field:
   - `enabled: boolean` (default `false`)
   - `topup_admin_fee_rupiah: number` (contoh: `500` atau `1500`)
   - `min_topup_rupiah: number` (contoh: `10000`)
   - `max_balance_rupiah: number` (contoh: `2000000` untuk batas risiko awal)
2. **Ledger Terpisah (Least Privilege & Audit-Friendly):**
   - **Jangan** menggabungkan satu tabel saldo untuk Pembeli, Merchant, dan Ojek/Kurir.
   - Saldo Pembeli memiliki ledger sendiri (`buyer_wallet_accounts` + `buyer_wallet_ledger` append-only).
   - Opsi pindah saldo dari hasil penjualan Merchant / saldo Ojek ke Saldo Pembeli dibuat melalui **RPC transfer internal** yang tercatat di kedua ledger secara atomik.
3. **Server-Authoritative & Idempoten:**
   - Seluruh mutasi saldo (top-up, debit checkout, refund, transfer internal) wajib melalui RPC PostgreSQL dengan row lock (`FOR UPDATE`) dan `idempotency_key` unik.
   - Client tidak pernah memiliki izin `INSERT`/`UPDATE`/`DELETE` langsung ke tabel akun maupun ledger.

## 2. Rancangan Database (Fase Implementasi)
- `buyer_wallet_accounts`:
  - `user_id uuid PRIMARY KEY REFERENCES auth.users(id)`
  - `balance_rupiah bigint NOT NULL DEFAULT 0 CHECK (balance_rupiah >= 0)`
  - `status text NOT NULL DEFAULT 'ACTIVE'`
  - `updated_at timestamptz NOT NULL DEFAULT now()`
- `buyer_wallet_ledger`:
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `user_id uuid NOT NULL`
  - `entry_type text NOT NULL` (`TOPUP`, `CHECKOUT_DEBIT`, `REFUND`, `INTERNAL_TRANSFER_IN`)
  - `amount_rupiah bigint NOT NULL` (net delta; `+` kredit, `-` debit)
  - `admin_fee_rupiah bigint NOT NULL DEFAULT 0`
  - `balance_after_rupiah bigint NOT NULL`
  - `reference_type text NOT NULL`, `reference_id text NOT NULL`
  - `idempotency_key text UNIQUE NOT NULL`
  - `created_at timestamptz NOT NULL DEFAULT now()`
- `buyer_wallet_topups`:
  - Menyimpan intent top-up QRIS Dinamis (`gross_amount`, `admin_fee`, `net_amount`, `status`, `partner_reference_no`, `reference_no`, `qr_content`, `expires_at`, `paid_at`).

## 3. Rencana Tahap Implementasi
1. **Fase 1 (Foundation):** Blueprint ini + migration SQL forward-only + RLS ketat.
2. **Fase 2 (Admin Feature Flag):** Pengaturan On/Off `buyer_wallet_enabled`, biaya admin top-up, dan batas maksimum saldo di dashboard Admin.
3. **Fase 3 (UI Halaman Depan):** Kartu **Saldo SaDesa** di beranda hanya tampil saat `buyer_wallet_enabled === true` (menampilkan saldo, tombol *Isi Saldo*, dan *Riwayat*).
4. **Fase 4 (Top-Up QRIS Dinamis Pusat & Checkout):** Integrasi dengan `gdc-qris-mpm` akun utama SaDesa (`admin_payment_info`) dan metode bayar *Saldo SaDesa* di checkout.
