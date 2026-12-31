# QRIS Dinamis Utama (Terpusat) — Ojek Desa, Top-up Kurir, & Penyedia Jasa

Dokumen ini menjelaskan konsep, konfigurasi admin, serta arsitektur penggunaan **QRIS Dinamis Utama** (`platform_qris_primary`) sebagai satu sumber konfigurasi QRIS platform yang dapat dipakai bersama oleh:

- Pembayaran perjalanan **Ojek Desa** (`QRIS_DYNAMIC`)
- **Top-up saldo kurir/ojek** melalui QRIS dinamis
- Pembayaran **Penyedia Jasa**

---

## 1. Mengapa Terpusat?

- Ojek/kurir dan penyedia jasa **tidak perlu mengajukan mapping QRIS sendiri**.
- Cukup **1 akun QRIS utama platform** yang diinput dan dikelola oleh Admin.
- Mengurangi risiko mismatch konfigurasi per-user serta menyederhanakan rekonsiliasi.

---

## 2. Lokasi Pengaturan di Admin

- **Halaman Admin:** `Pengaturan QRIS Merchant` ([AdminQrisMerchantSettingsPage.tsx](../../src/pages/admin/AdminQrisMerchantSettingsPage.tsx))
- **Komponen:** [PrimaryQrisSettingsCard.tsx](../../src/components/admin/PrimaryQrisSettingsCard.tsx)
- **Penyimpanan:** tabel `app_settings` dengan key `platform_qris_primary`

### Field yang Disimpan (`qr-mpm-generate`)

| Field | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `enabled` | `boolean` | Ya | Mengaktifkan/menonaktifkan QRIS utama platform |
| `merchantId` | `string` | Ya (jika aktif) | Merchant ID dari GDC untuk endpoint `/v1.0/qr/qr-mpm-generate` |
| `storeId` | `string` | Opsional | Store ID dari GDC |
| `terminalId` | `string` | Opsional | Terminal ID dari GDC |
| `nmid` | `string` | Opsional | NMID resmi QRIS |
| `serviceCode` | `string` | Opsional | Service Code dari GDC |

### Contoh Nilai JSON di `app_settings`

```json
{
  "enabled": true,
  "merchantId": "M123456789",
  "storeId": "S001",
  "terminalId": "T001",
  "nmid": "ID1020000000001",
  "serviceCode": "47"
}
```

> **Keamanan:** Secret API seperti `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, `GDC_PUBLIC_KEY_PEM`, dan `GDC_CALLBACK_TOKEN_SECRET` **tidak boleh** disimpan di `app_settings`. Semua secret tetap disimpan di **Supabase Edge Function Secrets**.

---

## 3. Alur Pengguna

### A. Pembayaran Ojek Desa (`QRIS_DYNAMIC`)
1. Penumpang memilih titik jemput & tujuan di `/ride` ([RideBookingPage.tsx](../../src/pages/ride/RideBookingPage.tsx)).
2. Patokan titik jemput bersifat **opsional**.
3. Penumpang memilih metode pembayaran **QRIS dinamis**, lalu menekan **Lanjutkan**.
4. Sistem membuat transaksi pembayaran QRIS dinamis menggunakan konfigurasi `platform_qris_primary` melalui Edge Function `gdc-qris-mpm`.

### B. Top-up Saldo Kurir / Ojek
1. Kurir membuka menu **Saldo & Top-up** (`/courier/deposit`, [CourierDepositPage.tsx](../../src/pages/courier/CourierDepositPage.tsx)).
2. Form setor manual & info transfer bank manual sudah dihapus; top-up hanya melalui **QRIS dinamis**.
3. Kurir memasukkan nominal (minimal Rp 10.000) dan menekan **Buat QR**.
4. QR yang dihasilkan mengacu ke akun QRIS utama platform.

### C. Penyedia Jasa
- Menggunakan konfigurasi `platform_qris_primary` yang sama untuk generate QR dinamis pembayaran jasa melalui backend Edge Function.

---

## 4. Batasan & Langkah Integrasi Backend

Perubahan saat ini sudah menyediakan **UI Admin, penyimpanan `app_settings` (`platform_qris_primary`), pembersihan menu kurir, dan alur UI Ojek Desa**.

Untuk mengaktifkan end-to-end di runtime provider:
1. Pastikan Edge Function `gdc-qris-mpm` membaca `app_settings` dengan `key = 'platform_qris_primary'` ketika membuat QR untuk order Ojek Desa, top-up saldo kurir, dan penyedia jasa.
2. Validasi `enabled === true` dan `merchantId` tidak kosong sebelum memanggil `/v1.0/qr/qr-mpm-generate`.
3. Kembalikan error terstruktur jika QRIS utama belum aktif atau belum lengkap.
4. Tetap gunakan callback & rekonsiliasi server-authoritative untuk memperbarui status pembayaran menjadi `PAID`.
