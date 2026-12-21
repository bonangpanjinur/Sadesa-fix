# Audit dan Rencana Perbaikan Transfer B2B Admin

**Tanggal:** 21 Desember 2026  
**Repository:** `Sadesa-fix`  
**Provider:** Neo / GDC SNAP

## Ringkasan audit

Repository sudah memiliki fondasi transfer bank B2B server-to-server, bukan implementasi transfer baru dari nol. Halaman `src/pages/admin/AdminWithdrawalsPage.tsx` sudah menampilkan antrean `payout_withdrawals`, tombol inquiry rekening, tombol **Mulai transfer B2B**, tombol kirim ke GDC, serta rekonsiliasi antrean. Edge Function canonical berada di `supabase/functions/gdc-payout/index.ts`.

Alur saat ini adalah:

1. Admin menyetujui withdrawal dari `PENDING` menjadi `APPROVED` menggunakan PIN admin.
2. Admin memulai proses menjadi `PROCESSING`.
3. Server mengulang bank-account inquiry dan mencocokkan bank, nomor rekening, nama beneficiary, nominal, dan currency.
4. Server melakukan satu kali `POST /v1.0/emoney/transfer-bank` menggunakan token B2B dan `partnerReferenceNo` yang sama dengan attempt.
5. Provider response disimpan sebagai evidence ter-redaksi.
6. Status `PAID` hanya boleh muncul setelah transaction history/detail mengonfirmasi reference, nominal, currency IDR, tipe `WITHDRAWAL`, dan status `SUCCESS`.

Temuan utama: implementasi transfer sudah sesuai struktur endpoint B2B yang didokumentasikan Neo, tetapi submit sengaja fail-closed dan tidak memberi visibilitas yang cukup ketika gate atau konfigurasi belum tersedia. Gate yang memblokir submit adalah `GDC_PAYOUT_SUBMIT_ENABLED=true`, `payout_operations_settings.gdc_payout_enabled=true`, dan untuk host produksi `GDC_PAYOUT_LIVE_APPROVED=true`. Selain itu diperlukan secret server-side `GDC_PAYOUT_CUSTOMER_NUMBER` dan `GDC_PAYOUT_ACCOUNT_TYPE`.

## Kontrak payload Neo yang dipastikan

Transfer menggunakan:

```json
{
  "partnerReferenceNo": "<UUID attempt>",
  "customerNumber": "<deposit/source account>",
  "accountType": "<account type from inquiry/config>",
  "beneficiaryAccountNumber": "<destination account>",
  "beneficiaryBankCode": "<three digit bank code>",
  "amount": { "value": "10000.00", "currency": "IDR" },
  "sessionId": "<inquiry session or empty>",
  "additionalInfo": { "remarks": "..." }
}
```

Endpoint: `POST /v1.0/emoney/transfer-bank`. Credential, signing key, access token, source account, dan account type tidak boleh berada di browser atau repository.

## Perubahan yang diimplementasikan

- Menambahkan action admin-only `preflight` pada `gdc-payout` yang hanya mengembalikan status aman: host provider, status gate, dan apakah konfigurasi source account/account type tersedia. Tidak ada secret, token, atau nomor rekening yang dikembalikan.
- Menampilkan kartu **Kesiapan transfer B2B** pada halaman admin agar operator langsung mengetahui apakah environment submit, gate database, rekening sumber, dan account type sudah tersedia.
- Mengganti error submit generik menjadi daftar kontrol yang belum aktif, tanpa melewati fail-closed guard.
- Menambahkan contract test untuk preflight dan seluruh field wajib payload transfer-bank B2B.
- Mempertahankan one-attempt-per-withdrawal, tidak melakukan retry otomatis atas hasil timeout/ambigu, dan tetap mewajibkan rekonsiliasi sebelum `PAID`.

## Langkah aktivasi yang diperlukan di environment

1. Pastikan secret Edge Function tersedia: `GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, `GDC_PARTNER_ID`, `GDC_CHANNEL_ID`, `GDC_PAYOUT_CUSTOMER_NUMBER`, dan `GDC_PAYOUT_ACCOUNT_TYPE`. Nilai hanya disimpan sebagai Supabase Edge Function secrets.
2. Deploy migration dan Edge Function dari commit yang sama.
3. Jalankan preflight dari halaman admin. Untuk sandbox, host harus `neo-sandbox-api.gdc.co.id`.
4. Aktifkan `GDC_PAYOUT_SUBMIT_ENABLED=true` pada environment sandbox/staging yang sudah disetujui.
5. Aktifkan `gdc_payout_enabled=true` melalui prosedur operator/Finance pada database target. Migration tidak mengaktifkan gate otomatis.
6. Jalankan satu transfer sandbox dengan nominal uji yang disetujui, lalu rekonsiliasi melalui history provider.
7. Hanya setelah bukti sandbox/staging lengkap, pertimbangkan production dan set `GDC_PAYOUT_LIVE_APPROVED=true` dengan approval eksplisit.

## Acceptance criteria

- Preflight terlihat oleh admin tanpa membocorkan credential atau rekening lengkap.
- Transfer tidak dapat dikirim jika salah satu gate atau konfigurasi wajib tidak tersedia.
- Request provider memuat `customerNumber`, `accountType`, beneficiary, amount IDR, session ID, dan reference idempoten.
- Withdrawal yang sama tidak dapat menghasilkan attempt transfer kedua.
- Timeout, response tidak lengkap, reference mismatch, nominal mismatch, atau status provider tidak dikenal tetap `NEEDS_REVIEW`.
- `PAID` dan settlement ledger hanya dibuat dari rekonsiliasi sukses yang cocok.
- Tidak ada secret atau access token yang masuk ke frontend, log, atau evidence.

## Status

Implementasi kode dan contract test sudah ditambahkan. Aktivasi transfer nyata masih membutuhkan konfigurasi secret, migration pada environment target, sandbox evidence, dan approval Finance. Perubahan kode ini tidak menjalankan transfer eksternal secara otomatis.
