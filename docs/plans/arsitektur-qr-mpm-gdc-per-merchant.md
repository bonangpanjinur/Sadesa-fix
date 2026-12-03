# Arsitektur QR MPM GDC per Merchant

Tanggal analisis: 3 Desember 2026
Cakupan: checkout marketplace satu toko, pengajuan QRIS merchant, pencatatan hasil persetujuan acquirer/GDC, dan pembuatan QR dinamis.

## Keputusan desain

Satu order marketplace tetap milik satu merchant, sesuai validasi checkout yang ada. Setiap merchant memiliki record pengajuan QRIS sendiri di `qris_applications`. Data hasil persetujuan/registrasi acquirer disimpan pada record yang sama, tetapi MPM hanya boleh menggunakan pasangan `gdc_merchant_id` dan `gdc_account_number` dari pengajuan merchant yang terkait dengan order, berstatus `ACTIVE`, dan `gdc_mpm_enabled = true`.

NMID tetap disimpan sebagai identitas QRIS/acquirer. Nilai itu tidak menggantikan `gdc_merchant_id` pada request API: dokumentasi GDC menamai parameter request tersebut `merchantId`, sedangkan contoh request juga menyertakan `additionalInfo.accountNumber`. Nomor rekening payout (`merchants.bank_account_number`) berbeda lagi dan tidak boleh dipakai sebagai `accountNumber` GDC secara implisit.

Endpoint yang tersedia di dokumentasi GDC untuk MPM adalah `POST /v1.0/qr/qr-mpm-generate`. Dokumentasi tersebut tidak menunjukkan API pengajuan atau approval onboarding merchant. Karena itu, pendaftaran/approval merchant dilakukan melalui alur bisnis/acquirer GDC di luar endpoint Generate; admin kemudian mencatat hasil yang sudah disetujui. Jangan menganggap penekanan tombol persetujuan di aplikasi sebagai persetujuan provider.

## Alur operasional

1. **Persiapan toko.** Pemilik toko menyimpan rekening payout dan menjalankan verifikasi nama rekening GDC yang sudah ada. Rekening payout ini menjadi detail settlement, bukan mapping MPM.
2. **Pengajuan merchant.** Pemilik toko mengirim pengajuan QRIS pada halaman pengaturan merchant. Pengajuan memiliki `merchant_id`, nomor pengajuan, detail usaha, akun default yang terkait jika tersedia, dokumen, revision, status, dan activity log. Pemilik dapat memperbaiki/mengirim ulang data sesuai status; identitas GDC MPM tidak diberikan oleh browser merchant.
3. **Review aplikasi dan dokumen.** Admin memeriksa pengajuan. Status bergerak melalui `SUBMITTED`/`IN_REVIEW`, lalu dapat menjadi `NEEDS_CORRECTION`, `REJECTED`, atau `APPROVED_PENDING_ISSUANCE`. Persetujuan ini adalah review administrasi aplikasi.
4. **Registrasi/approval acquirer.** Admin menyelesaikan pendaftaran merchant melalui proses GDC/acquirer yang disepakati. Setelah data resmi tersedia, admin mencatat `nmid`, `gdc_merchant_id`, `gdc_account_number`, dan referensi/artefak QRIS pada pengajuan merchant yang benar. Sistem tidak mengarang NMID atau mengubahnya menjadi MID.
5. **Aktivasi.** Admin mengaktifkan QRIS setelah memastikan identitas milik toko yang tepat dan pasangan MID/account GDC lengkap. Aktivasi QRIS menandai aplikasi `ACTIVE`, tetapi QRIS MPM tetap nonaktif. Admin kemudian secara terpisah memeriksa mapping dan memakai kontrol eksplisit untuk mengaktifkan `gdc_mpm_enabled`; perubahan mapping/enable dicatat tanpa menuliskan nilai identifier sensitif ke metadata audit.
6. **Checkout dan Generate.** Checkout hanya menawarkan QRIS dinamis apabila seluruh item berasal dari satu toko dan readiness merchant lolos. Order dibuat melalui RPC checkout existing. Client kemudian hanya mengirim `order_id` ke Edge Function. Server memverifikasi akses buyer/guest, membaca nilai nominal dari order, lalu memilih aplikasi aktif menggunakan `orders.merchant_id`. Client tidak menentukan MID, account number, atau nominal.
7. **Pembayaran dan konfirmasi.** Server membuat payment record dengan idempotensi per order, mengirim Generate ke GDC, lalu menyimpan reference dan QR content. Halaman pembayaran menampilkan QR. Status diperiksa lewat Query/callback/reconciliation yang sudah ada; settlement hanya dilakukan setelah validasi identitas/reference, nominal, mata uang, dan status terminal.

```text
Merchant owner
    │ submits application and supporting documents
    ▼
qris_applications (merchant_id, status, revision, activity log)
    │ admin review → external acquirer/GDC registration and approval
    ▼
approved mapping on same application
(nmid separate; gdc_merchant_id + gdc_account_number)
    │ QRIS activation → ACTIVE; admin separately enables MPM
    ▼
Checkout → authoritative order (one merchant, server-owned total)
    │ order_id only
    ▼
gdc-qris-mpm → mapping by orders.merchant_id → GDC Generate
    │ QR/reference persisted idempotently
    ▼
Buyer payment page → Query / callback / reconciliation → validated settlement
```

## Kontrak request GDC

Dokumentasi [GDC QRIS MPM Generate](https://neo-docs.gdc.co.id/documentation#terminologies) menyebut body `partnerReferenceNo` dan `amount` sebagai required. Contohnya juga memasukkan `merchantId` dan `additionalInfo.accountNumber`, yang di source harus berasal dari mapping hasil persetujuan merchant tersebut.

Header yang ditandai required adalah `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature`. `CHANNEL-ID` dan `X-DEVICE-ID` tidak diberi tanda wajib pada tabel QRIS MPM. Implementasi MPM sekarang tidak mengirim keduanya untuk Generate, Query, maupun preview admin, walaupun optional secrets masih disetel. Tidak ada sandbox placeholder `95223`. Opsi ini diterapkan pada request MPM secara lokal agar adapter GDC bersama tetap kompatibel dengan endpoint payout/wisata lain.

Catatan rollout penting: log staging 2026-12-02 menunjukkan Generate ditolak dengan `4004702 / Invalid Mandatory Field Channel-Id` ketika header tidak dikirim. Ini bertentangan dengan tabel dokumentasi publik yang diperiksa dan belum membuktikan kontrak production. Sebelum UAT provider atau production, ulangi pengujian sandbox dan minta GDC memastikan secara tertulis apakah partner ini diwajibkan mengirim `CHANNEL-ID` beserta nilai resminya; jangan mengarang nilai atau mengaktifkan header tanpa persetujuan serta perubahan teruji.

## Guardrail data dan akses

- Sumber merchant adalah merchant dari order, bukan parameter bebas dari browser atau merchant pertama dalam sesi pengguna.
- `gdc_merchant_id`, `gdc_account_number`, NMID, rekening payout, dan credential partner adalah konsep/data terpisah.
- MID dan account number untuk setiap Generate harus dibaca dari satu aplikasi yang sama serta merchant-nya harus cocok dengan `orders.merchant_id`.
- Payment dan credential provider tidak dapat dibaca/diputuskan buyer. Handler memvalidasi user/guest token; GDC API key, private key, dan partner secret tetap berada di Edge Function Secrets.
- Aplikasi tanpa status aktif, mapping lengkap, atau enable flag tidak boleh menerbitkan QR. Mapping tidak dipindahkan antar-toko ketika order dibuat.
- Pembayaran retryable tidak boleh membuat dua QR aktif untuk order yang sama. Status provider yang belum pasti bukan bukti paid.

## File dan kontrak kode

- Pengajuan merchant: `src/components/merchant/MerchantQrisApplicationCard.tsx`.
- Review, catatan hasil acquirer, dan aktivasi: `src/pages/admin/AdminQrisApplicationsPage.tsx`.
- Tabel/status aplikasi: `supabase/bootstrap/133_20261026120000_qris_merchant_application_workflow.sql`.
- Guard dan lookup readiness mapping merchant: bootstrap `140`–`143` terkait GDC MPM.
- Checkout merchant readiness dan pemilihan toko: `src/pages/CheckoutPage.tsx`.
- Generate/Query, validasi owner order, dan idempotensi: `supabase/functions/gdc-qris-mpm/index.ts`.
- Settlement/ledger dan histori payment: bootstrap pembayaran QRIS MPM terkait, termasuk `134_20261101143000_gdc_qris_mpm_checkout.sql` dan migrasi lifecycle/reconciliation yang lebih baru.
- Header/signature provider: `supabase/functions/_shared/gdcSnap.ts`.

## Yang diubah dalam implementasi ini

Implementasi tidak membuat skema onboarding duplikat dan tidak mengubah aturan state/database yang sudah ada. Perubahan terisolasi: Generate, Query, dan preview MPM secara eksplisit melewati `CHANNEL-ID` dan `X-DEVICE-ID`; adapter masih bisa mengirim header tersebut untuk panggilan non-MPM bila diperlukan. Regression test dan runbook diperbarui agar tidak lagi mengasumsikan placeholder sandbox.

## Verifikasi yang masih diperlukan saat rollout

Perubahan source dan test tidak membuktikan fungsi atau database sudah ter-deploy. Sebelum UAT, pastikan bootstrap yang mencakup migration MPM/status terbaru sudah diterapkan ke environment staging yang benar dan Edge Function terbaru sudah dideploy. Preview admin harus diaktifkan secara eksplisit dan function tetap memverifikasi bahwa host API GDC adalah sandbox. Jalankan dua toko dengan MID/account berbeda dan buktikan order toko A menghasilkan request ke mapping A, toko B ke mapping B, nominal sama dengan total order, serta duplicate create tidak membuat payment kedua. Uji Generate tanpa kedua header dengan credential sandbox resmi GDC; bila sandbox partner secara nyata mensyaratkan salah satunya, minta kontrak/nilai tertulis dari GDC sebelum mengubah perilaku lagi. Jangan uji atau membayar QR preview pada production.
