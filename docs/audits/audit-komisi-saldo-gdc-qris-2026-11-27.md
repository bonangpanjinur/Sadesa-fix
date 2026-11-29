# Audit Fitur Komisi Saldo — GDC QRIS Dinamis

**Tanggal audit:** 27 November 2026  
**Ruang lingkup:** tarif persentase, saldo wallet, tunggakan, refund, top-up, quota legacy, dan hubungan dengan settlement QRIS dinamis GDC.

## Kesimpulan eksekutif

Fitur **belum sepenuhnya cutover dari kuota transaksi ke model persentase GDC**.

Fondasi wallet komisi, persentase fee, tunggakan, refund reversal, top-up manual/Xendit, dan payout ledger sudah tersedia. Namun, jalur quota legacy masih dipakai oleh storefront ketika mode komisi belum aktif atau ketika wallet gate tidak tersedia. Selain itu, terdapat dua model komisi yang berjalan berdampingan:

1. `commission_fee_settings` + `commission_wallets`: memotong saldo wallet dan membuat tunggakan.
2. `payout_commission_settings` + `payout_ledger`: menghitung gross → komisi → net untuk saldo payout/withdrawal.

Jika keduanya diaktifkan untuk tujuan bisnis yang sama, satu transaksi dapat terkena **dua pencatatan potongan persentase**. Ini harus diputuskan sebelum production cutover.

## Temuan prioritas

### P0 — Kuota masih menjadi hard gate di katalog

**Bukti source:**

- `src/lib/api.ts:76-179` menamai dan menjalankan helper `getMerchantsWithActiveQuota`.
- Saat `get_merchant_wallet_gate` belum aktif atau error kompatibilitas, kode fallback ke `free_tier_quota`, `merchant_subscriptions`, `transaction_quota`, `used_quota`, dan hitungan order bulanan.
- `src/lib/api.ts:563-588` masih memanggil `checkMerchantHasActiveQuota` pada detail produk.
- `src/lib/quotaHelpers.ts:45-119` masih menghitung paket aktif dan fallback Free Tier 100 transaksi.
- `src/lib/productAvailability.ts:55-64` masih menghasilkan alasan `Kuota Habis`.
- `src/components/merchant/QuotaAlertBanner.tsx` masih menampilkan ajakan upgrade/beli kuota.
- `src/components/merchant/QuotaStatusCard.tsx` masih menampilkan sisa kuota.
- `src/components/admin/AdminSidebar.tsx` masih menampilkan `Paket Kuota Marketplace`.

**Dampak:** merchant dapat tetap terlihat tutup/tidak tersedia karena kuota walaupun bisnis sudah menyatakan tidak ada kuota transaksi lagi.

**Status:** belum selesai.

**Perbaikan yang disarankan:**

- Hapus quota sebagai availability gate storefront.
- Ganti dengan `merchant_active` sebagai gate dasar dan, bila kebijakan bisnis mengharuskan pre-funding, gunakan satu RPC gate baru yang menjelaskan `wallet_debt`/`wallet_funded`, bukan `remaining_quota`.
- Jangan memakai fallback Free Tier ketika RPC wallet gagal; error operasional tidak boleh diam-diam mengaktifkan model bisnis legacy.
- Pertahankan tabel dan histori quota hanya sebagai read-only migration/rekonsiliasi.
- Hapus atau tandai legacy seluruh banner, card, route, helper, dan notifikasi yang menyuruh merchant membeli quota.

### P0 — Dua sumber komisi yang berbeda

**Bukti source:**

- Halaman screenshot `src/pages/admin/AdminWalletCommissionPage.tsx` mengubah `commission_fee_settings`.
- RPC `apply_transaction_commission` pada `supabase/bootstrap/88_20261009092000_commission_wallet_operations.sql` memotong `commission_wallets`, memasukkan `COMMISSION`, dan menambah `debt_rupiah` jika saldo tidak cukup.
- `src/pages/admin/AdminCommissionSettingsPage.tsx` mengubah tabel berbeda, yaitu `payout_commission_settings`.
- `supabase/bootstrap/154_20261123150000_payout_earning_credit.sql` memakai `payout_commission_settings` untuk menghitung `payout_ledger` gross/net.
- `supabase/bootstrap/155_20261123160000_payout_operations_safety_gates.sql` tetap menyediakan earning credit dan withdrawal sebagai sistem terpisah.

**Dampak:** admin dapat mengira tarif di satu halaman berlaku untuk wallet, padahal tarif tersebut hanya memengaruhi payout ledger. Jika wallet fee dan payout commission sama-sama diaktifkan, accounting dapat terlihat sebagai potongan ganda.

**Keputusan bisnis yang wajib dibuat:**

- **Model A:** GDC settlement hanya memotong persentase sebagai platform fee, lalu merchant menerima net melalui `payout_ledger`; `commission_wallets` tidak lagi menjadi kewajiban transaksi.
- **Model B:** GDC settlement mencatat pembayaran gross, lalu wallet merchant membayar fee dan tunggakan; payout ledger tidak boleh memotong fee kedua.
- **Model C:** Keduanya memang berbeda secara legal/akuntansi; bila demikian, tampilkan dua label dan dua basis perhitungan secara eksplisit di admin/merchant, termasuk total effective fee.

Sebelum keputusan ini ada, jangan mengaktifkan kedua rate pada merchant yang sama.

### P1 — Settlement GDC belum otomatis berarti payout merchant tersedia

Settlement GDC pada `supabase/bootstrap/149_20261121123000_gdc_qris_mpm_settlement_lifecycle.sql` mengubah order menjadi paid/processed sesuai lifecycle. Payout earning dipicu oleh trigger `payout_credit_merchant_for_paid_order` pada migration `154`/`155`, tetapi versi safety gate hanya memproses ketika order sudah `PAID` dan status fulfillment selesai (`DONE`, `DELIVERED`, atau `COMPLETED`).

**Implikasi:** pembayaran QRIS berhasil tidak otomatis berarti merchant boleh menarik dana. Ini aman, tetapi UI dan dokumentasi harus membedakan:

- pembayaran buyer berhasil;
- order selesai;
- earning merchant eligible;
- saldo payout tersedia;
- withdrawal telah dibayar.

### P1 — Refund membalik wallet commission, tetapi perlu rekonsiliasi payout ledger

`reverse_commission_for_refund` pada migration `90_20261009094000_commission_refund_policy.sql` membalik baris `commission_wallet_ledger` secara proporsional setelah refund settlement berhasil.

Audit belum menemukan kontrak setara yang secara jelas membuat reversal `payout_ledger` untuk earning merchant yang sudah dikreditkan. Jika payout ledger dipakai sebagai sumber saldo merchant, refund setelah earning credit berpotensi membuat saldo payout terlalu besar kecuali ditahan oleh status/release window atau reversal terpisah.

**Perbaikan yang disarankan:** tetapkan satu mekanisme resmi:

- earning ditahan sampai refund window lewat; atau
- refund settlement membuat ledger `REFUND`/`ADJUSTMENT` idempotent pada payout ledger; atau
- payout ledger tidak dianggap withdrawable sebelum rekonsiliasi refund selesai.

### P1 — Top-up sudah cukup kuat, tetapi jalur manual dan otomatis harus dipisahkan secara operasional

**Yang sudah baik:**

- `commission_wallet_topup_requests` memiliki satu request pending per owner.
- Bukti transfer disimpan private pada bucket `commission-topup-proofs`.
- Beneficiary ditentukan dari `auth.uid()`, bukan dari input client.
- Approval admin dan kredit wallet dilakukan atomik melalui `process_commission_wallet_topup`.
- `credit_commission_wallet` melunasi `debt_rupiah` lebih dahulu lalu memasukkan sisa ke saldo.
- Top-up Xendit dikreditkan melalui callback terverifikasi server-side.
- Idempotency key mencegah kredit ganda.

**Risiko/persyaratan operasional:**

- Pastikan webhook Xendit/GDC dan top-up tidak dapat memanggil fungsi kredit yang sama dengan nominal berbeda menggunakan reference yang sama.
- Pastikan request invoice kadaluarsa tidak dapat dikreditkan setelah status final.
- Pastikan admin tidak menyetujui request Xendit secara manual; UI saat ini sudah menolak hal tersebut.

### P1 — Kebijakan saldo dan tunggakan konsisten di wallet, tetapi tidak boleh dianggap sebagai quota

`apply_transaction_commission` pada migration `88`/versi lanjutan:

- menghitung fee dari basis server-side;
- mendebit saldo yang tersedia;
- memasukkan kekurangan ke `debt_rupiah`;
- mempertahankan order yang sudah selesai;
- menahan aktivitas baru sampai tunggakan dilunasi;
- menonaktifkan courier availability bila courier memiliki debt.

Model ini adalah **receivable/wallet policy**, bukan quota. Pesan UI sebaiknya menyebut “saldo komisi tidak mencukupi” atau “tagihan komisi”, bukan “kuota habis”.

### P2 — Label dan navigasi legacy masih membingungkan

UI screenshot sudah benar menjelaskan transisi, tetapi masih menampilkan:

- tombol `Buka histori legacy`;
- langkah `Rekonsiliasi legacy`;
- sidebar `Paket Kuota Marketplace`;
- komponen `QuotaStatusCard` dan `QuotaAlertBanner`;
- route `/admin/transaction-quota`.

Ini boleh dipertahankan untuk rekonsiliasi historical, tetapi harus diberi label jelas **read-only legacy**, tidak boleh tampak sebagai cara operasional normal untuk menerima transaksi baru.

## Matriks status fitur

| Area | Status audit | Bukti |
|---|---|---|
| Tarif wallet `commission_fee_settings` | Tersedia | `AdminWalletCommissionPage`, migration 86/88 |
| Potongan persentase wallet | Tersedia secara source | `apply_transaction_commission` |
| Saldo tidak negatif | Tersedia | update atomik + `CHECK balance >= 0` |
| Tunggakan | Tersedia secara source | `debt_rupiah`, ledger `debt_delta_rupiah` |
| Top-up manual | Tersedia secara source/test | private proof + admin RPC |
| Top-up Xendit | Tersedia secara source | Edge Function + callback |
| Refund reversal wallet | Tersedia secara source | `reverse_commission_for_refund` |
| GDC QRIS settlement | Tersedia secara source | settlement RPC, webhook/polling |
| Payout ledger | Tersedia, tetapi berbeda model | migration 153–155 |
| Tidak ada quota transaksi di storefront | **Belum selesai** | fallback quota masih ada |
| Satu sumber kebenaran komisi | **Belum selesai** | dua tabel/rantai komisi |
| Refund reversal payout ledger | **Perlu dikonfirmasi/ditutup** | belum ada kontrak yang jelas |
| Production/staging runtime | **Belum terbukti** | perlu deployment dan transaksi uji |

## Acceptance test yang wajib sebelum cutover

1. Merchant aktif tanpa subscription/quota dapat tampil dan menerima order.
2. Merchant aktif dengan fee 0% tidak diblokir oleh quota maupun wallet.
3. Merchant dengan fee aktif dan saldo cukup: satu order GDC settled menghasilkan tepat satu pembebanan sesuai model bisnis yang dipilih.
4. Merchant dengan saldo kurang: order selesai tidak rusak; tunggakan tercatat satu kali; transaksi baru mengikuti kebijakan debt yang disepakati.
5. Retry settlement/webhook/reconcile tidak menggandakan payout, komisi, saldo, atau top-up.
6. Refund penuh dan parsial membalik fee secara proporsional pada seluruh ledger yang menjadi sumber saldo.
7. Top-up sejumlah RpX: debt dibayar lebih dahulu, sisa saldo tepat RpX-debt, dan retry tidak menggandakan kredit.
8. Perubahan tarif hanya berlaku pada transaksi baru; snapshot transaksi lama tidak berubah.
9. Tidak ada UI buyer/merchant yang menampilkan `Kuota Habis`, `beli kuota`, atau fallback Free Tier setelah cutover.
10. Admin dapat merekonsiliasi gross GDC, fee, net merchant, wallet debt, payout ledger, refund, dan withdrawal dalam satu laporan.

## Rekomendasi urutan pengerjaan

1. Putuskan Model A/B/C dan dokumentasikan basis fee resmi.
2. Hapus fallback quota dari `src/lib/api.ts` dan seluruh hard gate storefront.
3. Tambahkan contract test yang gagal bila storefront masih memanggil `free_tier_quota`, `merchant_subscriptions`, atau `check_merchant_quota` sebagai availability gate.
4. Tambahkan reversal/hold payout ledger untuk refund sesuai model yang dipilih.
5. Satukan nama UI: “Komisi Saldo” untuk wallet atau “Payout Earnings” untuk payout; jangan memakai dua halaman sebagai sumber tarif yang tampak sama.
6. Jalankan staging E2E GDC untuk paid, duplicate, timeout, mismatch, debt, top-up, refund, dan withdrawal.
7. Baru setelah itu matikan menu/route operasional quota; histori quota tetap read-only untuk audit.

## Bukti audit lokal

Audit ini dilakukan melalui pemeriksaan source dan migration repository. Contract test GDC/observability yang dijalankan sebelumnya lulus **43/43**, tetapi angka tersebut bukan pengganti uji staging/provider maupun bukti bahwa quota sudah dihapus dari runtime storefront.
