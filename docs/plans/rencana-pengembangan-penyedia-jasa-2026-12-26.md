# Rencana Pengembangan & Perbaikan Penyedia Jasa (SaDesa)

**Tanggal:** 26 Desember 2026  
**Branch:** `staging`

## 1. Arsitektur Pembayaran Jasa (Sudah Terpasang)

Pembayaran jasa menggunakan **1 akun QRIS Dinamis pusat (SaDesa)** — penyedia jasa **tidak perlu** mengajukan QRIS sendiri:

- **Pengaturan Admin:** [AdminServicesPage.tsx](../../src/pages/admin/AdminServicesPage.tsx) menyimpan `gdc_merchant_id` dan `gdc_account_number` ke `app_settings` (`key = 'admin_payment_info'`).
- **Pembuatan QRIS Dinamis:** [gdc-qris-mpm/index.ts](../../supabase/functions/gdc-qris-mpm/index.ts) (`action: 'service_create'`) otomatis membaca `gdc_merchant_id` dan `gdc_account_number` dari `admin_payment_info`.
- **Settlement & Bagi Hasil:** `settle_service_qris_mpm_payment` memisahkan `platform_fee` (komisi SaDesa) dan `provider_payout` (saldo hak penyedia jasa).
- **Pencairan (Payout):** Penyedia jasa hanya perlu mendaftarkan rekening **BANK** terverifikasi di [ServiceProviderPayoutPage.tsx](../../src/pages/ServiceProviderPayoutPage.tsx); pencairan dijalankan melalui `gdc-payout`.

## 2. Perbaikan yang Sudah Diimplementasikan di `staging`

- **Commit `c7f0604b`:** Menyelaraskan payload `bank-account-inquiry` dengan dokumentasi SNAP GDC (menghapus `additionalInfo.deviceId`) dan menampilkan pesan error jelas untuk `4034214` (*Insufficient Funds*).
- **Commit `39fb2c99`:** Menetapkan default `accountType: "account"` untuk `transaction-history-list` dan `transaction-history-detail` di `gdc-payout`.
- **Commit `17f40915`:** Menambahkan guard `saving` pada simpan listing di [ServiceProviderListingsPage.tsx](../../src/pages/ServiceProviderListingsPage.tsx) dan menyelaraskan toast sukses berdasarkan `verification_status`.
- **Commit `050baa15`:** Menambahkan banner CTA handoff di [ServiceProviderDashboardPage.tsx](../../src/pages/ServiceProviderDashboardPage.tsx) saat profil sudah terverifikasi tetapi belum memiliki offering aktif.

## 3. Rencana Pengembangan Fitur Penyedia Jasa (Berikutnya)

Seluruh field baru bersifat **opsional** agar tidak menghambat onboarding penyedia jasa yang belum memilikinya:

| Fitur | Tujuan | Kolom / Desain yang Diusulkan |
| --- | --- | --- |
| **Alat yang dipakai** | Menunjukkan kesiapan kerja penyedia jasa kepada calon penyewa | Field teks/daftar opsional (mis. `tools_used text[]` atau `text`) di `service_profiles` / `service_offerings`, tampil di halaman detail penyedia & jasa |
| **Sertifikat (Opsional)** | Meningkatkan kepercayaan untuk jasa teknis/profesional | Upload file/foto atau metadata opsional (`certificate_urls jsonb` / tabel terpisah) di profil provider, tampil sebagai badge/lampiran opsional |
| **Portofolio (Opsional)** | Menampilkan hasil pekerjaan sebelumnya | Galeri gambar + deskripsi singkat opsional (maks. 5 item) di profil provider / offering |

### Langkah Implementasi Bertahap
1. **Migration DB (forward-only & backward-compatible):** tambah kolom/tabel opsional untuk `tools_used`, `certificates`, dan `portfolio` dengan RLS least-privilege (publik hanya membaca milik provider aktif & terverifikasi).
2. **Form Onboarding & Kelola Jasa:** tambah input opsional di `ServiceProviderRegistration.tsx` dan `ServiceProviderListingsPage.tsx`.
3. **Halaman Publik:** tampilkan section *Alat*, *Sertifikat*, dan *Portofolio* di `ServiceProviderDetailPage.tsx` hanya jika diisi.
