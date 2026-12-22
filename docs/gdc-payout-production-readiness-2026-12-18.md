# Audit kesiapan production payout live GDC

**Tanggal audit:** 18 Desember 2026  
**Repository:** `/home/ubuntu/Sadesa-fix`  
**Branch:** `staging`  
**Commit terakhir yang diwarisi:** `96bc7834e1993e6ecfb1f74742ad387c0559b608`  
**Keputusan:** **NO-GO untuk mengaktifkan payout live**

Repository sudah memiliki guard fail-closed, single-attempt claim, evidence provider, rekonsiliasi, dan proteksi agar status `PAID` tidak ditetapkan sebelum settlement GDC terkonfirmasi. Payout live belum siap karena jalur deployment production tidak menyebarkan Edge Function payout, daftar pemeriksaan environment belum memvalidasi secret GDC payout, scheduler rekonsiliasi belum aktif, dan kontrak autentikasi callback belum terbukti cocok dengan konfigurasi GDC yang sebenarnya.

## Addendum keputusan flow (20 Desember 2026)

Keputusan flow pada audit historis di bawah telah **digantikan**: payout merchant memakai transfer **B2B partner-account**, sesuai bagian Transfer Bank B2B pada [dokumentasi resmi Neo GDC](https://neo-docs.gdc.co.id/documentation#terminologies). Implementasi mengirim `partnerReferenceNo`, `customerNumber` partner, `accountType`, data beneficiary, `amount` IDR, dan `additionalInfo.remarks` ke `POST /v1.0/emoney/transfer-bank` menggunakan autentikasi partner standar. `sessionId` yang opsional pada skema tidak dikirim pada request B2B; header `Authorization-Customer`, URL authorization, serta PIN tidak dipakai. `GDC_PAYOUT_FLOW` bukan prasyarat endpoint dan telah dihapus dari handler. `GDC_PAYOUT_CUSTOMER_NUMBER` dan `GDC_PAYOUT_ACCOUNT_TYPE` tetap diperlukan karena membentuk field payload.

PIN approval internal Sadesa telah dihapus dari UI dan RPC melalui migration forward-only `280_20261220150000_process_payout_without_admin_pin.sql`. Objek tabel/helper PIN historis dipertahankan untuk kompatibilitas, tetapi tidak lagi menjadi prasyarat payout. Ini tidak mengubah kontrol admin, verifikasi rekening merchant saat approval, maker/checker, satu provider attempt, hold saldo, atau aturan bahwa `PAID` hanya ditetapkan setelah evidence GDC cocok. Perubahan source belum berarti flow sudah di-deploy atau transfer sandbox/live sudah diuji; gate tetap tertutup sampai pengujian staging dan persetujuan operasional selesai.

## Matrix readiness

| Area | Status | Evidence | Risiko | Tindakan wajib |
|---|---|---|---|---|
| Edge Function `gdc-payout` | **BLOCKED** | Ada implementasi `submit`, `reconcile`, `reconcile_queue`, inquiry, gate database, pembatas host staging sandbox, dan approval/allowlist untuk live di `supabase/functions/gdc-payout/index.ts`. Namun `scripts/deploy-supabase-production.sh` menyatakan tidak melakukan deployment Edge Functions. | Database dapat berada pada versi baru sementara function production masih versi lama atau belum ada. | Tambahkan langkah deployment eksplisit untuk `gdc-payout`, verifikasi function version/hash di project target, lalu jalankan smoke test read-only. |
| Edge Function `gdc-withdraw-webhook` | **BLOCKED** | Function dan `verify_jwt = false` tersedia di `supabase/config.toml`, tetapi script production tidak mendeploy function ini dan tidak mendaftarkan callback URL. | Callback GDC bisa menuju endpoint yang tidak ada atau ke kode lama. Settlement dapat tertahan atau gagal diproses. | Deploy eksplisit, daftarkan URL callback pada dashboard GDC, uji callback signed di environment target, dan simpan evidence response `2000000`. |
| Deployment database production | **CONDITIONAL** | Script production hanya menerapkan migration `180_20261125005500_service_operations_audit_actions.sql`, bukan bootstrap payout GDC. Script juga tidak deploy function. Bootstrap staging menerapkan manifest penuh, tetapi production memakai jalur berbeda. | Schema production dapat tertinggal dari migration payout `162`, `205`, `226`, `228`, `229`, atau migration PIN-retirement `280`. | Tetapkan artefak release database yang mencakup seluruh migration payout secara terurut, atau gunakan mekanisme migration production yang benar-benar stateful. Verifikasi fungsi dan tabel payout di target. |
| Secret dan configuration gate | **BLOCKED** | `scripts/check-production-env.sh` hanya memeriksa secret lama dan tidak memvalidasi secret GDC payout. Flow B2B membutuhkan `GDC_API_BASE_URL`, `GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, `GDC_PARTNER_ID`, `GDC_CHANNEL_ID`, `GDC_PAYOUT_CUSTOMER_NUMBER`, `GDC_PAYOUT_ACCOUNT_TYPE`, Supabase keys, dan secret callback; `GDC_PAYOUT_FLOW` bukan prasyarat endpoint. | Function dapat terdeploy tetapi gagal saat runtime. Secret dapat tidak konsisten antara payout submit dan webhook. | Buat preflight secret khusus GDC yang hanya memeriksa keberadaan, format, target project, dan pemisahan secret. Jangan mencetak nilai secret. Pastikan approval live tetap tertutup saat preflight. |
| Gate live dan approval | **READY secara source, CONDITIONAL secara operasi** | `gdc_payout_enabled` tetap menjadi gate database. Host staging hanya diizinkan ke sandbox; host live memerlukan `GDC_PAYOUT_LIVE_APPROVED` dan allowlist hostname yang cocok. Tidak ada `GDC_PAYOUT_SUBMIT_ENABLED` internal pada source terbaru. | Risiko bypass rendah pada source, tetapi approval dan perubahan gate belum diuji pada target production. | Verifikasi gate melalui query read-only. Dokumentasikan owner Finance, approver, rollback, dan change ID. Aktifkan bertahap hanya setelah blocker lain selesai. |
| Transfer Bank flow | **B2B partner-account dipilih; BLOCKED untuk live** | Flow diarahkan ke bagian Transfer Bank B2B di dokumentasi Neo GDC. Source memakai `customerNumber` partner dan `accountType`, satu attempt per withdrawal, endpoint `/v1.0/emoney/transfer-bank`, dan request tanpa `sessionId`. | Semantik akun sumber dan kredensial partner tetap harus dibuktikan dengan akun dan fixture sandbox milik Sadesa; dokumen provider juga memuat deskripsi flow B2B2C terpisah. | Verifikasi `GDC_PAYOUT_CUSTOMER_NUMBER` dan `GDC_PAYOUT_ACCOUNT_TYPE`, lalu lakukan test sandbox terkontrol sesuai kontrak B2B. Jangan aktifkan live sebelum hasil dan rekonsiliasi teruji. |
| PIN dan authorization customer | **Tidak digunakan pada flow B2B** | Flow tidak memakai header `Authorization-Customer`, URL authorization, `sessionId`, maupun PIN GDC. PIN approval internal Sadesa tidak lagi diminta UI/RPC; tabel/helper historis dormant. Hold, rekonsiliasi, dan bukti sukses GDC tetap wajib. | Kontrak provider harus dikonfirmasi dengan akses partner B2B dan hasil sandbox; data legacy `CUSTOMER_ACTION_REQUIRED` perlu ditangani sebagai rekonsiliasi lama, bukan dibuat oleh flow baru. | Deploy source B2B, uji request tanpa `sessionId`, sukses `2004300`/gagal/timeout/mismatch reference, dan pastikan ambiguity tetap `NEEDS_REVIEW` tanpa retry. |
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

### 4. Flow B2B masih perlu bukti runtime

Addendum 20 Desember menggantikan pilihan B2B2C terdahulu dengan transfer B2B partner-account. Request memakai kredensial partner standar serta `customerNumber` dan `accountType` sumber, dan tidak menyertakan `sessionId` atau memulai authorization customer. Merchant mengajukan payout; inquiry rekening terpisah tidak diwajibkan sebagai precondition submit transfer.

Flow source membentuk payload B2B dan menolak submit bila `GDC_PAYOUT_CUSTOMER_NUMBER` atau `GDC_PAYOUT_ACCOUNT_TYPE` tidak dikonfigurasi atau gate database payout tertutup. `GDC_PAYOUT_FLOW` dan `GDC_PAYOUT_SUBMIT_ENABLED` bukan persyaratan endpoint dan tidak lagi dipakai handler. `PAID` hanya berasal dari evidence provider yang cocok. Record lama dengan `CUSTOMER_ACTION_REQUIRED` adalah status legacy untuk rekonsiliasi manual dan tidak dibuat oleh flow B2B baru.

### 5. Rekonsiliasi belum berjalan otomatis

`reconcile_queue` hanya tersedia sebagai action admin. Runbook menyebut scheduler dan alert belum aktif. Payout live tanpa rekonsiliasi terjadwal akan meninggalkan attempt pada `SUBMITTED` atau `NEEDS_REVIEW` tanpa SLA yang dapat dipantau.

## Hal yang sudah cukup kuat

- Gate database dan approval production terpisah; host staging hanya diizinkan ke sandbox.
- Claim attempt memakai lock dan unique withdrawal sehingga satu withdrawal tidak membuat dua attempt internal.
- Timeout submit tidak diulang otomatis.
- Status ambigu diarahkan ke `NEEDS_REVIEW`.
- Status `PAID` dilindungi trigger dan hanya dibuka oleh RPC rekonsiliasi.
- Evidence provider dan provider event disimpan dalam bentuk redacted.
- RLS membatasi data provider dan mutation RPC pada service role.
- Validasi migration dan bootstrap manifest lulus setelah bundle baru ditambahkan. Perubahan source belum dideploy.
- Gate runtime staging tetap `withdrawal_requests_enabled=false`, `gdc_payout_enabled=false`, dan tidak ada transfer/provider call yang dijalankan.

## Rencana verifikasi sebelum keputusan GO

1. Tambahkan deployment function eksplisit untuk `gdc-payout`, `gdc-withdraw-webhook`, dan function callback yang memang digunakan.
2. Tambahkan preflight secret/configuration GDC untuk staging dan production.
3. Verifikasi kontrak transfer B2B partner-account, `customerNumber`, `accountType`, dan response transfer dengan GDC melalui staging sandbox; jangan memasukkan PIN ke Sadesa.
4. Konfirmasi kontrak callback GDC secara tertulis dan tambahkan fixture signed resmi.
5. Jalankan migration dan privilege smoke pada Supabase target.
6. Jalankan sandbox integration tanpa memakai saldo produksi.
7. Uji concurrent submit, timeout-after-submit, duplicate callback, amount mismatch, reference mismatch, unknown status, dan duplicate reconcile.
8. Aktifkan scheduler rekonsiliasi dengan secret scheduler terpisah.
9. Uji alert delivery, acknowledgement, escalation Finance, dan rollback gate.
10. Lakukan controlled production pilot dengan gate dapat ditutup tanpa deploy ulang.

## Kesimpulan

Payout live **belum boleh diaktifkan**. Source code sudah menyediakan fondasi settlement safety yang cukup untuk dilanjutkan, tetapi deployment, callback authentication, secret preflight, verifikasi kontrak B2B dengan akun sandbox, scheduler, dan runtime evidence belum memenuhi syarat operasional production. `GDC_PAYOUT_LIVE_APPROVED` dan `payout_operations_settings.gdc_payout_enabled` harus tetap tertutup sampai blocker tersebut ditutup dan disetujui Finance/owner. `GDC_PAYOUT_SUBMIT_ENABLED` dan `GDC_PAYOUT_FLOW` bukan lagi persyaratan source.

## References

[1]: https://neo-docs.gdc.co.id/documentation%23snap-callback-withdraw "GDC SNAP documentation: Transfer Bank and Callback Withdraw"
[2]: https://neo-docs.gdc.co.id/documentation#terminologies "Neo GDC documentation: Terminologies and B2B Transfer Bank contract"

## Addendum 22 Desember 2026 — provider jasa

Migration `289_20261222180000_service_provider_gdc_payout_adapter.sql` menambahkan adapter GDC SNAP khusus provider jasa. `service_payouts` tetap menjadi canonical payout; `service_gdc_payout_transfer_attempts` hanya mengikat `service_payouts`/`service_requests` dan tidak memakai `payout_withdrawals` atau `payout_ledger`. Metode BANK menyimpan `gdc_bank_code` tiga digit dan kode tersebut ikut dibekukan ke snapshot payout.

Submit provider jasa memakai gate `payout_operations_settings.gdc_payout_enabled`, claim unik per payout, validasi status `PROCESSING`, snapshot tujuan, nominal rupiah bulat, dan `submitGdcTransferOnce`; timeout/response ambigu masuk `NEEDS_REVIEW` tanpa retry. Callback signed dapat menemukan attempt provider jasa melalui partner reference, memeriksa sumber, beneficiary, kode bank, nama, dan nominal, lalu mencatat event/evidence dan memanggil RPC reconcile khusus provider. Callback tidak mengubah jalur merchant/courier.

Status source tetap **NO-GO untuk runtime/live**: migration, Edge Function, secret, callback signing, scheduler, dan target RLS belum divalidasi pada database/GDC runtime. Gate tidak dibuka oleh migration ini. Contract test baru bersifat static.
