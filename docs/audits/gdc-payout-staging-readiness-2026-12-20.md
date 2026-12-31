# Audit kesiapan GDC payout staging — 20 Desember 2026

## Ringkasan keputusan

Source branch `staging` sudah memiliki alur admin-only GDC B2B untuk bank inquiry, transfer bank, evidence, reconciliation, dan audit queue. Database `Sadesa-Staging` juga sudah memakai schema canonical payout dan tidak lagi memiliki tabel legacy B2B2C.

Transfer nyata **belum disiapkan untuk aktif** dan tidak dijalankan. Semua gate tetap fail-closed. Bank inquiry dapat disiapkan sebagai operasi read-only setelah secret runtime GDC diverifikasi.

## Status source

- Commit branch: `207bf0c0252a2b497a0b417fbfae9c4b0cee15bb`.
- `gdc-payout` mengimplementasikan endpoint bank list, balance inquiry, bank-account-inquiry, transfer-bank, transaction history list/detail, inquiry ulang sebelum submit, one-attempt claim, evidence, dan reconciliation.
- Merchant tidak mengirim token GDC dan tidak mengirim PIN GDC.
- Transfer hanya dapat dilakukan server-side dengan `GDC_PAYOUT_CUSTOMER_NUMBER` partner/admin.
- Submit diblokir jika salah satu dari `GDC_PAYOUT_SUBMIT_ENABLED`, database `gdc_payout_enabled`, atau untuk host non-sandbox `GDC_PAYOUT_LIVE_APPROVED` belum aktif.
- `PAID` hanya dibuat oleh reconciliation sukses dengan nominal, reference, status, tipe transaksi, dan currency yang cocok.

## Status database `Sadesa-Staging`

Project: `oinpwkiztwthtefsrvdo`

- `withdrawal_requests_enabled=false`
- `gdc_payout_enabled=false`
- `earning_credit_enabled=true`
- `payout_withdrawals`: 0 row
- `payout_ledger`: 12 row
- `gdc_payout_transfer_attempts`: 0 row
- Tabel `gdc_b2b2c_bindings`: tidak ada
- Tabel `gdc_payout_authorizations`: tidak ada
- Fungsi claim/reconcile canonical tersedia.
- `gdc_payout_claim_transfer` dan fungsi record/reconcile transfer hanya dapat dieksekusi `service_role`.
- `create_payout_withdrawal` dan `process_payout_withdrawal` tersedia untuk authenticated sesuai policy aplikasi.
- RLS attempt transfer hanya memberi akses baca kepada admin.

## Deployment runtime

- `gdc-payout`: ACTIVE, version 40, `verify_jwt=true`; sudah di-deploy ulang agar menunjuk commit staging `207bf0c0252a2b497a0b417fbfae9c4b0cee15bb`.
- Sebelum deployment ulang, function memakai shim ke commit GitHub lama. Hal tersebut sudah diperbaiki.
- `gdc-withdraw-webhook`: masih ACTIVE version 10 dan perlu verifikasi source/commit runtime sebelum callback transfer dianggap siap.
- `gdc-b2b2c-binding`: masih ACTIVE version 10 di project Supabase walaupun sudah dihapus dari repository dan tabelnya sudah dihapus. Ini adalah residu deployment runtime dan harus dihapus melalui Supabase dashboard/management API sebelum audit B2B2C dianggap selesai.

## Secret runtime yang wajib diverifikasi tanpa mencetak nilainya

Untuk bank inquiry:

- `GDC_API_BASE_URL` harus sandbox GDC untuk staging.
- `GDC_CLIENT_KEY`
- `GDC_CLIENT_SECRET`
- `GDC_PRIVATE_KEY_PEM`
- `GDC_PARTNER_ID`
- `GDC_CHANNEL_ID`
- `GDC_PAYOUT_CUSTOMER_NUMBER`
- `GDC_PAYOUT_ACCOUNT_TYPE` diperlukan untuk submit/reconcile jika inquiry tidak mengembalikan account type.

Untuk webhook/evidence:

- `GDC_PUBLIC_KEY_PEM`
- `GDC_CALLBACK_CLIENT_KEY`
- `GDC_CALLBACK_TOKEN_SECRET`
- `GDC_WITHDRAW_WEBHOOK_SECRET` atau fallback yang disepakati
- `GDC_WITHDRAW_WEBHOOK_BEARER_TOKEN` bila digunakan

Secret hanya boleh berada pada Supabase Edge Function secrets. Jangan masukkan ke `.env`, browser, log, atau repository.

## Urutan uji yang aman

1. Verifikasi secret identifier dan target environment tanpa menampilkan nilai.
2. Panggil `gdc-payout` action `bank_list` sebagai admin.
3. Panggil action `merchant_account_inquiry` atau `merchant_payout_destination_inquiry` dengan rekening sandbox yang diizinkan.
4. Verifikasi kecocokan kode bank tiga digit, nomor rekening, nama beneficiary, nominal IDR, dan response code `2004200`.
5. Uji `balance` dan `history_list` secara read-only.
6. Jangan mengaktifkan submit gate dan jangan memanggil action `submit` pada rekening nyata.
7. Untuk sandbox transfer, buat approval eksplisit terpisah, gunakan rekening sandbox, dan catat evidence provider sebelum mempertimbangkan perubahan gate.

## Validasi yang sudah dilakukan

- Contract tests payout/inquiry/reconciliation: 90/90 lulus.
- Preflight gate source: setelah pembaruan `.env.example`, harus dijalankan ulang dan diharapkan lulus.
- Build frontend sebelumnya lulus.
- Lint source sebelumnya lulus tanpa error; warning existing tetap berada di file non-payout.
- Tidak ada transfer nyata dan tidak ada PIN GDC yang dimasukkan.

## Addendum penyesuaian kontrak transfer B2B

Source pada branch `staging` diperbarui setelah audit awal ini. `GDC_PAYOUT_FLOW=b2b` dan `GDC_PAYOUT_SUBMIT_ENABLED=true` bukan syarat dokumentasi Neo GDC dan tidak lagi diwajibkan oleh handler. Request B2B tetap membentuk seluruh field wajib (`partnerReferenceNo`, `customerNumber`, `accountType`, beneficiary, amount/currency, dan `additionalInfo.remarks`), tanpa `sessionId`; response sukses `2004300` dicatat sebagai `SUBMITTED`, bukan langsung `PAID`.

Kontrol aplikasi yang tetap berlaku adalah autentikasi Admin, gate database payout, bank dari katalog GDC, one-attempt claim, evidence, dan settlement melalui reconciliation. Origin staging tetap hanya boleh mengarah ke host GDC sandbox; host live tetap memerlukan approval serta hostname allowlist. Inquiry rekening merupakan endpoint terpisah dan bukan prasyarat protokol transfer-bank. Addendum ini adalah perubahan source/dokumentasi saja: belum di-deploy dan tidak ada request transfer atau transaksi yang dikirim.
