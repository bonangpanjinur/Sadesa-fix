# Audit GDC bank inquiry dan transfer — staging

Branch `staging` memiliki ketidaksesuaian pada panggilan pengecekan rekening: semua jalur inquiry memanggil `/v1.0/emoney/bank-account-inquiry` tanpa header `Authorization-Customer` dan mengirim nomor akun sumber sebagai `customerNumber`. Dokumentasi Neo menetapkan header pelanggan B2B2C, nomor ponsel pelanggan, serta `deviceId` pada `additionalInfo` untuk inquiry ini.[1] Kode lokal sudah diperbarui agar inquiry dan transfer URL memakai identitas dari binding B2B2C server-side.

> **Pembaruan (2026-12-26):** Spesifikasi resmi `https://neo-docs.gdc.co.id/documentation#snap-bank-account-inquiry` saat ini mendefinisikan `POST /v1.0/emoney/bank-account-inquiry` sebagai endpoint **B2B** (`Authorization: Bearer {accessToken}` dari `/v1.0/access-token/b2b`, tanpa `Authorization-Customer`), dengan `customerNumber` berupa nomor akun deposit dan `additionalInfo` hanya berisi `beneficiaryBankCode` serta `remarks`. Field opsional `additionalInfo.deviceId` telah dihapus dari keempat fungsi inquiry di `supabase/functions/gdc-payout/index.ts`.

## Temuan pada source code

`supabase/functions/gdc-payout/index.ts` memiliki empat pemanggilan bank-account inquiry untuk tujuan payout, rekening settlement merchant, tujuan payout merchant, dan rekening service provider. Keempatnya sebelumnya memakai konfigurasi `GDC_PAYOUT_CUSTOMER_NUMBER`, tanpa mengirim token pelanggan. Fungsi `gdcPost` sebenarnya mendukung `Authorization-Customer`, tetapi jalur inquiry tidak menggunakannya.

Flow `start_authorization` sudah mendapatkan access token B2B2C dan mengirimkannya saat memanggil transfer bank. Namun body transfer juga memakai `GDC_PAYOUT_CUSTOMER_NUMBER` dan tidak menyertakan device ID binding. Dokumentasi menyebut Transfer Bank B2B2C sebagai proses dua langkah: API menghasilkan URL untuk pelanggan menyelesaikan PIN di halaman GDC.[1]

## Perubahan lokal yang dibuat

File `supabase/functions/_shared/gdcB2b2cToken.ts` sekarang menyediakan context B2B2C berisi access token yang didekripsi hanya di server, nomor ponsel, dan device ID binding. Helper token yang sudah ada menyimpan access/refresh token dengan AES-GCM, memakai key dari environment server, memperbarui token melalui `grantType: refresh_token`, mengenkripsi pasangan token baru sebelum disimpan, dan mengoordinasikan rotasi memakai refresh lock.

Seluruh inquiry terkait payout dan flow transfer URL sekarang memakai `Authorization-Customer` dari binding, `mobile_number` sebagai `customerNumber`, dan `device_id` pada `additionalInfo`. Tidak ada migration database baru karena tabel binding dan kolom ciphertext/expiry/refresh-lock sudah ada di project staging dan bootstrap migration repository.

## Status Supabase staging

Project yang diaudit adalah `Sadesa-Staging` (`oinpwkiztwthtefsrvdo`). Tabel `gdc_b2b2c_bindings` tersedia dan RLS aktif. Tidak ada policy tabel yang terdaftar; akses lewat role pengguna biasa tetap tertutup oleh RLS, sedangkan function memakai service role.

Tidak ada baris binding dalam tabel tersebut. Maka setelah perubahan, inquiry B2B2C akan berhenti dengan keadaan “No active GDC B2B2C customer binding is available” sampai binding operator gateway selesai dan token pasangan tersedia. `payout_operations_settings.gdc_payout_enabled` bernilai `false`; simulasi staging aktif. Payout live tetap tidak diaktifkan.

## Verifikasi dan batas audit

Pemeriksaan statis lulus untuk empat pemanggilan inquiry, penggunaan mobile number dan device ID binding, penyimpanan ciphertext, serta persistensi pasangan token hasil refresh. Dua file kontrak GDC lulus pada Vitest terpilih (11 tes lulus); `git diff --check` juga lulus.

Rerun seluruh Vitest (`pnpm test`) berakhir gagal: 18 file gagal, 320 lulus; 26 tes gagal, 1.570 lulus, dan 27 dilewati. Output kegagalan bernama yang terlihat berasal dari file responsive, payment/fare, pickup landmark, dan static QRIS, bukan dua file kontrak GDC yang lulus pada run terpilih. Kegagalan suite lain belum ditriase satu per satu dan perlu ditindaklanjuti sebelum menganggap seluruh branch hijau. Deno tidak tersedia pada komputer audit. Tidak ada panggilan provider, transfer, deploy, migration, atau perubahan data Supabase. Penyebab runtime sebelumnya belum dapat dipastikan dari log provider; konfigurasi secret dan binding staging harus dipastikan sebelum inquiry diuji ulang.

## File yang berubah

- `supabase/functions/_shared/gdcB2b2cToken.ts`
- `supabase/functions/gdc-payout/index.ts`
- `src/test/gdcBankCatalog.contract.test.ts`
- `src/test/gdcPayoutAuthorization.contract.test.ts`
- `docs/audit-gdc-bank-inquiry-staging-2026-12-19.md`

Perubahan siap di-commit pada branch `staging`; belum di-push.

## References

[1]: https://neo-docs.gdc.co.id/documentation "Neo GDC API documentation: Inquiry Bank Account, Transfer Bank, and B2B2C token lifecycle"
