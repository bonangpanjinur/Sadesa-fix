# Audit kesiapan production payout live GDC

**Tanggal audit:** 18 Desember 2026  
**Repository:** `/home/ubuntu/Sadesa-fix`  
**Branch:** `staging`  
**Commit terakhir yang diwarisi:** `96bc7834e1993e6ecfb1f74742ad387c0559b608`  
**Keputusan:** **NO-GO untuk mengaktifkan payout live**

Repository sudah memiliki guard fail-closed, single-attempt claim, evidence provider, rekonsiliasi, dan proteksi agar status `PAID` tidak ditetapkan sebelum settlement GDC terkonfirmasi. Payout live belum siap karena jalur deployment production tidak menyebarkan Edge Function payout, daftar pemeriksaan environment belum memvalidasi secret GDC payout, scheduler rekonsiliasi belum aktif, dan kontrak autentikasi callback belum terbukti cocok dengan konfigurasi GDC yang sebenarnya.

## Matrix readiness

| Area | Status | Evidence | Risiko | Tindakan wajib |
|---|---|---|---|---|
| Edge Function `gdc-payout` | **BLOCKED** | Ada implementasi `submit`, `reconcile`, `reconcile_queue`, inquiry, dan gate environment/database di `supabase/functions/gdc-payout/index.ts`. Namun `scripts/deploy-supabase-production.sh` menyatakan tidak melakukan deployment Edge Functions. | Database dapat berada pada versi baru sementara function production masih versi lama atau belum ada. | Tambahkan langkah deployment eksplisit untuk `gdc-payout`, verifikasi function version/hash di project target, lalu jalankan smoke test read-only. |
| Edge Function `gdc-withdraw-webhook` | **BLOCKED** | Function dan `verify_jwt = false` tersedia di `supabase/config.toml`, tetapi script production tidak mendeploy function ini dan tidak mendaftarkan callback URL. | Callback GDC bisa menuju endpoint yang tidak ada atau ke kode lama. Settlement dapat tertahan atau gagal diproses. | Deploy eksplisit, daftarkan URL callback pada dashboard GDC, uji callback signed di environment target, dan simpan evidence response `2000000`. |
| Deployment database production | **CONDITIONAL** | Script production hanya menerapkan migration `180_20261125005500_service_operations_audit_actions.sql`, bukan bootstrap payout GDC. Script juga tidak deploy function. Bootstrap staging menerapkan manifest penuh, tetapi production memakai jalur berbeda. | Schema production dapat tertinggal dari migration payout `162`, `205`, `226`, `228`, atau `229`. | Tetapkan artefak release database yang mencakup seluruh migration payout secara terurut, atau gunakan mekanisme migration production yang benar-benar stateful. Verifikasi fungsi dan tabel payout di target. |
| Secret dan configuration gate | **BLOCKED** | `scripts/check-production-env.sh` hanya memeriksa secret lama dan tidak memvalidasi secret GDC payout. Function membutuhkan `GDC_API_BASE_URL`, `GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, `GDC_PARTNER_ID`, `GDC_CHANNEL_ID`, `GDC_PAYOUT_CUSTOMER_NUMBER`, `GDC_PAYOUT_ACCOUNT_TYPE`, Supabase keys, serta secret callback dan authorization. | Function dapat terdeploy tetapi gagal saat runtime. Secret dapat tidak konsisten antara payout submit dan webhook. | Buat preflight secret khusus GDC yang hanya memeriksa keberadaan, format, target project, dan pemisahan secret. Jangan mencetak nilai secret. Pastikan tiga gate live tetap tertutup saat preflight. |
| Gate live dan approval | **READY secara source, CONDITIONAL secara operasi** | `GDC_PAYOUT_SUBMIT_ENABLED`, `gdc_payout_enabled`, dan `GDC_PAYOUT_LIVE_APPROVED` diperiksa sebelum submit. Default database gate `false`. Host non-sandbox memerlukan approval eksplisit. | Risiko bypass rendah pada source, tetapi approval dan perubahan gate belum diuji pada target production. | Verifikasi gate melalui query read-only. Dokumentasikan owner Finance, approver, rollback, dan change ID. Aktifkan bertahap hanya setelah blocker lain selesai. |
| Direct Transfer Bank flow | **CONDITIONAL** | Dokumentasi GDC mendefinisikan `POST /v1.0/emoney/transfer-bank`, `partnerReferenceNo`, `customerNumber`, `accountType`, beneficiary, amount, dan `sessionId` opsional. Implementasi direct submit mengirim field tersebut dan menerima `2004300`.[1] | Repository juga memiliki flow terpisah `start_authorization` dengan B2B2C token dan URL customer action. Kedua flow memakai model otorisasi berbeda. Pilihan flow produksi belum dikunci dengan bukti kontrak akun GDC yang digunakan. | Pilih secara tertulis apakah payout memakai B2B direct atau B2B2C customer authorization. Uji request/response sandbox sesuai akun yang sama. Jangan mengaktifkan kedua model secara bersamaan tanpa state machine lanjutan yang jelas. |
| Authorization customer/PIN | **BLOCKED untuk flow authorization** | Migration menyimpan URL terenkripsi dan tidak menyimpan PIN. Namun test kontrak `src/test/gdcPayoutAuthorization.contract.test.ts` gagal 2 dari 4 test karena UI admin tidak memanggil `start_authorization` dan tidak menampilkan instruksi customer memasukkan PIN pada halaman GDC. | UI dapat menjalankan direct submit ketika bisnis mengharapkan customer authorization, atau flow authorization tidak dapat diselesaikan dari admin. | Jika flow ini dipakai, implementasikan action UI, continuation callback/status, expiry, dan completion reconciliation. Jika tidak dipakai, hapus atau isolasikan flow B2B2C dari production path dan dokumentasikan keputusan. |
| Callback signature dan bearer token | **BLOCKED** | Dokumentasi callback GDC menyebut header `Authorization: Bearer {accessToken}`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature`.[1] Kode saat ini memverifikasi bearer JWT HS256 dengan secret lokal, lalu memverifikasi RSA SHA-256 atas `METHOD:path:sha256(body):timestamp` memakai `GDC_PUBLIC_KEY_PEM`. Endpoint `gdc-callback-access-token` juga merupakan kontrak custom repository. | Jika GDC memakai signature SNAP callback yang berbeda, semua callback production akan ditolak atau keamanan callback tidak sesuai provider. | Dapatkan spesifikasi callback signing dan token issuance tertulis dari GDC. Cocokkan algoritme, key ownership, canonical path, body hash, timestamp, dan response code. Tambahkan fixture signed resmi dari GDC dan integration test negatif/positif. |
| Provider reference consistency | **CONDITIONAL** | Code menyimpan `referenceNo`, `referenceNumber`, dan `additionalInfo.transactionId`. Rekonsiliasi history memakai `partnerReferenceNo` dan `referenceNo`. Callback memilih `transactionId` lalu fallback ke `referenceNo`. Dokumentasi mendefinisikan `partnerReferenceNo` sebagai ID partner dan `referenceNo`/`trxId` sebagai ID GDC.[1] | Menyimpan dua reference provider sebagai satu nilai dapat menyulitkan pencarian history atau membuat callback tidak cocok dengan detail transaksi. | Tetapkan mapping canonical: partner reference, GDC `referenceNo`, GDC `referenceNumber`, dan callback transaction ID. Simpan masing-masing pada kolom/evidence terpisah dan uji seluruh kombinasi response. |
| Idempotensi submit | **READY secara source, UNKNOWN secara runtime** | `gdc_payout_claim_transfer` mengunci withdrawal dan membatasi satu attempt per withdrawal. `submitGdcTransferOnce` tidak retry pada timeout atau hasil ambigu. | Belum ada runtime test konkurensi terhadap Supabase target dan sandbox GDC. | Uji dua request submit bersamaan. Buktikan hanya satu attempt/provider request. Simulasikan timeout setelah provider menerima request dan pastikan sistem masuk `NEEDS_REVIEW`, bukan resubmit. |
| Idempotensi callback dan RPC | **CONDITIONAL** | `payout_provider_events.event_hash` unik dan RPC mengembalikan event existing pada duplicate. RPC reconciliation memakai row lock dan ledger `ON CONFLICT` idempotency key. | Handler tetap memanggil evidence dan reconciliation setelah duplicate event. Efek samping sebagian besar terlindungi, tetapi duplicate callback belum diuji runtime dan event duplicate tidak ditandai `DUPLICATE` oleh handler. | Tambahkan test duplicate callback berurutan dan bersamaan. Pastikan tidak ada event status ganda, ledger ganda, transisi ganda, atau perubahan `paid_at` yang tidak diinginkan. Tandai duplicate secara eksplisit. |
| `PAID` guard dan ledger | **READY secara source, CONDITIONAL secara runtime** | Trigger menolak `PAID` kecuali attempt `SUCCEEDED`. RPC reconciliation hanya settle jika status `SUCCESS`, reference ada dan cocok, nominal sama, serta currency/type tervalidasi pada history path. Migration `205` merilis hold principal + fee dan menulis debit idempotent. | Belum ada smoke test terhadap schema target dan concurrency runtime. | Jalankan test database pada target: success, amount mismatch, reference mismatch, unknown status, duplicate reconcile, dan status withdrawal berubah di tengah proses. |
| Callback payload validation | **CONDITIONAL** | Handler memvalidasi POST, partner ID, timestamp, external ID, body 64 KiB, UTF-8, IDR, amount, beneficiary, source account, partner reference, dan response `2000000`. Mapping status `00`, `06`, `01/03/04/05/09`, serta unknown tersedia. | Dokumentasi callback mensyaratkan `additionalInfo.transactionId`; parser menerima `referenceNo` sebagai alternatif. Callback dengan field wajib yang tidak lengkap dapat diperlakukan lebih longgar dari kontrak. | Samakan parser dengan fixture resmi GDC. Wajibkan field sesuai kontrak yang benar-benar dipakai. Pastikan unknown status selalu `NEEDS_REVIEW` dan tidak pernah `PAID`. |
| Scheduler dan monitoring | **BLOCKED** | `reconcile_queue` tersedia sebagai action admin dengan batas 20 item. Runbook menyatakan scheduler, channel alert, threshold, owner, acknowledgement policy, dan recovery evidence belum aktif. Tidak ditemukan worker payout khusus atau cron yang menjalankan queue. | `SUBMITTED` dan `NEEDS_REVIEW` dapat menumpuk tanpa settlement atau alert. Payout live dapat menahan dana terlalu lama. | Buat worker terjadwal yang memakai secret scheduler terpisah, bukan service-role JWT. Tambahkan metric/alert untuk backlog, oldest age, mismatch, timeout, dan gate state. Uji alert delivery serta acknowledgement. |
| RLS dan service-role boundary | **READY secara source, UNKNOWN secara runtime** | Attempt, provider event, authorization, dan reconciliation case admin-only untuk SELECT. RPC mutasi hanya grant ke `service_role`. Webhook menggunakan service role setelah validasi provider. | Migration target belum diverifikasi dengan query privilege dan policy. | Jalankan audit RLS/privilege pada staging dan production read-only. Pastikan anon/authenticated tidak dapat membaca rekening, raw provider payload, ciphertext URL, atau melakukan RPC mutasi. |
| Testing dan runtime evidence | **BLOCKED** | Validasi migration dan bootstrap lulus. Test subset payout menghasilkan 27 lulus dan 2 gagal pada authorization contract. Tidak ada koneksi runtime database/GDC yang dilakukan pada audit ini. | Static contract pass dapat memberi kesan siap padahal deployment, secret, callback, dan provider behavior belum terbukti. | Tambahkan integration smoke di sandbox untuk inquiry, transfer response, callback, history, mismatch, timeout, dan duplicate. Jalankan DB smoke pada project target tanpa transfer. |

## Blocker yang harus ditutup sebelum aktivasi

### 1. Deployment production belum mencakup payout

`scripts/deploy-supabase-production.sh` secara eksplisit menyatakan bahwa script tidak mendeploy Edge Functions. Script hanya menerapkan satu migration service operations dan menjalankan verifikasi terkait service operations. Jalur staging hanya mendeploy `process-notification-queue` secara eksplisit. Tidak ada deployment eksplisit untuk `gdc-payout` atau `gdc-withdraw-webhook`.

Ini adalah blocker karena payout live bergantung pada dua function tersebut. Deployment database saja tidak membuat endpoint payout dan callback berubah.

### 2. Secret GDC payout tidak masuk preflight production

`check-production-env.sh` tidak memeriksa secret GDC payout. Runbook internal menyebut secret yang diperlukan, tetapi runbook bukan validasi runtime. Ketiadaan `GDC_PAYOUT_CUSTOMER_NUMBER` sudah pernah menyebabkan inquiry account gagal pada environment staging menurut catatan operasi repository.

Preflight harus membedakan secret shared SNAP, secret payout, secret callback, dan secret authorization. Nilai tidak boleh dicetak. Format minimum yang layak divalidasi mencakup URL HTTPS, UUID partner, channel ID, private key PEM, callback public key PEM, dan AES key 32 byte dalam Base64.

### 3. Kontrak callback belum terbukti

Dokumentasi GDC callback withdraw mendefinisikan header callback dan field payload, termasuk `additionalInfo.transactionId`, tetapi source repository mengimplementasikan bearer token lokal dan RSA callback signature custom. Dokumentasi yang tersimpan tidak memuat bukti bahwa GDC akan menerbitkan token dengan mekanisme tersebut atau menandatangani string canonical yang sama.

Callback harus dianggap belum production-ready sampai GDC mengonfirmasi kontrak signing dan memberikan fixture request yang dapat diverifikasi. Jangan mengganti algoritme secara spekulatif. Yang diperlukan adalah bukti provider.

### 4. Flow direct dan customer authorization belum diputuskan

Direct B2B submit memakai access token partner dan `sessionId` hasil inquiry. Flow authorization memakai `Authorization-Customer`, menghasilkan URL, lalu mengubah withdrawal ke `CUSTOMER_ACTION_REQUIRED`. Keduanya sah sebagai konsep yang berbeda, tetapi state machine production harus memilih salah satu.

Test authorization gagal karena UI admin belum memiliki action `start_authorization` dan belum menampilkan instruksi PIN hanya pada halaman GDC. Jika bisnis memilih direct B2B, flow authorization harus dinonaktifkan dari production path sampai kontraknya selesai.

### 5. Rekonsiliasi belum berjalan otomatis

`reconcile_queue` hanya tersedia sebagai action admin. Runbook menyebut scheduler dan alert belum aktif. Payout live tanpa rekonsiliasi terjadwal akan meninggalkan attempt pada `SUBMITTED` atau `NEEDS_REVIEW` tanpa SLA yang dapat dipantau.

## Hal yang sudah cukup kuat

- Gate environment, gate database, dan approval production terpisah serta default tertutup.
- Claim attempt memakai lock dan unique withdrawal sehingga satu withdrawal tidak membuat dua attempt internal.
- Timeout submit tidak diulang otomatis.
- Status ambigu diarahkan ke `NEEDS_REVIEW`.
- Status `PAID` dilindungi trigger dan hanya dibuka oleh RPC rekonsiliasi.
- Evidence provider dan provider event disimpan dalam bentuk redacted.
- RLS membatasi data provider dan mutation RPC pada service role.
- Migration/bootstrap validation lulus dan working tree bersih pada branch `staging`.

## Rencana verifikasi sebelum keputusan GO

1. Tambahkan deployment function eksplisit untuk `gdc-payout`, `gdc-withdraw-webhook`, dan function callback yang memang digunakan.
2. Tambahkan preflight secret/configuration GDC untuk staging dan production.
3. Tetapkan satu model Transfer Bank: direct B2B atau B2B2C customer authorization.
4. Konfirmasi kontrak callback GDC secara tertulis dan tambahkan fixture signed resmi.
5. Jalankan migration dan privilege smoke pada Supabase target.
6. Jalankan sandbox integration tanpa memakai saldo produksi.
7. Uji concurrent submit, timeout-after-submit, duplicate callback, amount mismatch, reference mismatch, unknown status, dan duplicate reconcile.
8. Aktifkan scheduler rekonsiliasi dengan secret scheduler terpisah.
9. Uji alert delivery, acknowledgement, escalation Finance, dan rollback gate.
10. Lakukan controlled production pilot dengan gate dapat ditutup tanpa deploy ulang.

## Kesimpulan

Payout live **belum boleh diaktifkan**. Source code sudah menyediakan fondasi settlement safety yang cukup untuk dilanjutkan, tetapi deployment, callback authentication, secret preflight, flow authorization, scheduler, dan runtime evidence belum memenuhi syarat operasional production. Gate `GDC_PAYOUT_SUBMIT_ENABLED`, `GDC_PAYOUT_LIVE_APPROVED`, dan `payout_operations_settings.gdc_payout_enabled` harus tetap `false` sampai blocker tersebut ditutup dan disetujui Finance/owner.

## References

[1]: https://neo-docs.gdc.co.id/documentation%23snap-callback-withdraw "GDC SNAP documentation: Transfer Bank and Callback Withdraw"
