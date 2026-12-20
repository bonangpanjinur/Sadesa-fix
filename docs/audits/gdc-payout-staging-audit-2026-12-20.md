# Audit GDC B2B payout staging — 20 Desember 2026

## Scope

Audit ini mencakup branch `staging` repository `Sadesa-fix`, route `/admin/withdrawals`, Edge Function `gdc-payout`, callback `gdc-withdraw-webhook`, schema Supabase project `Sadesa-Staging` (`oinpwkiztwthtefsrvdo`), dan kontrak resmi Neo GDC.

## Bukti eksternal

- Dokumentasi resmi GDC: https://neo-docs.gdc.co.id/documentation#terminologies
- Bagian B2B SNAP: https://neo-docs.gdc.co.id/documentation#b2b-services-snap
- Base URL sandbox yang terdokumentasi: `https://neo-sandbox-api.gdc.co.id/snap`
- Kontrak B2B `transfer-bank`: `POST /v1.0/emoney/transfer-bank`, header `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, `X-Signature`, dan `CHANNEL-ID` bila diwajibkan oleh konfigurasi partner.
- Payload B2B mencakup `partnerReferenceNo`, `customerNumber`, `accountType`, beneficiary account/bank, amount IDR, serta `additionalInfo.remarks`. Dokumentasi menampilkan `sessionId` sebagai field opsional/legacy pada contoh transfer; branch staging sengaja tidak menggunakannya untuk kontrak B2B partner-owned.
- Response transfer sukses pada contoh dokumentasi dapat berupa `2004300` untuk submit dan status akhir `SUCCESS` pada transaction history/detail dengan tipe `WITHDRAWAL`.
- Signature SNAP transactional menggunakan HMAC-SHA512 atas `METHOD:path:tokenB2B:sha256(minified JSON):timestamp`; access-token memakai signature RSA atas `clientKey|timestamp`.

## Temuan repository

1. Branch `staging` berada pada commit `9e5959a0` dan memiliki adapter B2B server-side yang lengkap: bank catalog, balance inquiry, bank-account inquiry, transfer-bank, history list/detail, one-attempt claim, evidence redaction/hash, reconciliation, dan fail-closed live host allowlist.
2. Route `/admin/withdrawals` memanggil RPC `process_payout_withdrawal` untuk transisi status dan Edge Function `gdc-payout` untuk `inquire`, `submit`, `reconcile`, serta `reconcile_queue`.
3. Submit tidak melakukan retry otomatis. Timeout atau hasil provider/storage yang ambigu dicatat sebagai `NEEDS_REVIEW` dan hanya dapat diselesaikan lewat reconciliation.
4. `PAID` tidak ditetapkan dari HTTP 200 submit. Settlement mensyaratkan evidence/reference, nominal, currency, tipe transaction `WITHDRAWAL`, dan status provider yang cocok.
5. Callback `gdc-withdraw-webhook` memvalidasi partner, timestamp, access-token/signature, source account, beneficiary identity, nominal, deduplikasi event, evidence, dan reconciliation.
6. Dokumentasi lama `docs/operations/gdc-b2b-admin-flow.md` masih menyebut PIN internal, maker/checker berbeda, dan `sessionId` sebagai bagian wajib alur. Itu tidak lagi cocok dengan staging saat ini yang memakai satu admin untuk UAT, tanpa PIN, dan payload B2B tanpa `sessionId`.

## Temuan Supabase staging

Project `Sadesa-Staging` aktif dan sehat. Schema canonical payout tersedia, termasuk `payout_withdrawals`, `payout_ledger`, `gdc_payout_transfer_attempts`, provider events, evidence, dan RPC claim/reconcile.

Snapshot read-only saat audit:

- `gdc_payout_enabled = true`
- `withdrawal_requests_enabled = true`
- `earning_credit_enabled = true`
- `staging_simulation_requests_enabled = true`
- `payout_withdrawals`: 1 row berstatus `PROCESSING`
- `gdc_payout_transfer_attempts`: 1 row berstatus `NEEDS_REVIEW`
- Attempt tersebut memiliki `safe_error_code = transport_or_storage_outcome_unknown`, belum memiliki provider reference, dan belum direkonsiliasi.
- Withdrawal dan attempt saling terhubung; transfer reference masih kosong.

Interpretasi: gate aplikasi/database sudah terbuka untuk UAT, tetapi transfer terakhir belum dapat dibuktikan outcome-nya. Jangan mengirim ulang attempt tersebut. Jalankan `reconcile` atau `reconcile_queue` memakai history/callback GDC terlebih dahulu.

## Temuan deployment

Edge Function `gdc-payout` di Supabase staging berstatus `ACTIVE`, `verify_jwt=true`, version 48. Metadata function menunjukkan entrypoint shim yang mengimpor source commit `d3d56d5b` (“Align staging B2B payout with Neo GDC contract”). Commit tersebut masih memuat implementasi payout yang sama dengan branch staging untuk area transfer; namun deployment perlu dicatat dan diverifikasi terhadap SHA source yang akan dipakai setiap kali branch berubah.

Project juga masih memiliki Edge Function `gdc-b2b2c-binding` aktif, meskipun flow, tabel, dan function B2B2C sudah dihapus dari source/migration canonical. Ini adalah residu deployment yang tidak dipakai oleh payout B2B. Jangan mengaktifkannya kembali; hapus melalui proses deployment/management Supabase yang terkontrol setelah memastikan tidak ada route production yang masih memakainya.

## Rencana perbaikan

1. Sinkronkan dokumentasi operasional dengan kontrak staging B2B yang benar.
2. Pertahankan one-attempt/idempotency dan fail-closed reconciliation; jangan menambahkan retry transfer.
3. Verifikasi secrets runtime tanpa mencetak nilainya: GDC sandbox base URL, client key/secret, private key, partner ID, channel ID, payout customer number, dan account type.
4. Jalankan read-only smoke test: `bank_list`, `balance`, `history_list`, lalu `inquire` pada rekening sandbox yang disediakan GDC.
5. Rekonsiliasi attempt `NEEDS_REVIEW` yang sudah ada sebelum membuat transaksi baru.
6. Untuk UAT transfer baru, gunakan rekening sandbox GDC dan catat `partnerReferenceNo`, provider reference, response code, status history, nominal, dan evidence redacted.
7. Setelah source/deployment SHA cocok dan UAT sandbox berhasil, baru pertimbangkan pengaturan live terpisah; staging tidak boleh diarahkan ke host live.

## Hasil implementasi pada audit ini

- Menambahkan dokumen audit ini.
- Memperbarui runbook `docs/operations/gdc-b2b-admin-flow.md` agar tidak lagi menjadikan PIN/session B2B2C sebagai prasyarat.
- Contract test payout dan migration validation lulus sebelum perubahan dokumentasi: 63 test lulus; 286 bundle migration tervalidasi.

Tidak ada transfer baru, perubahan saldo, retry attempt, perubahan secret, atau aktivasi production yang dilakukan selama audit ini.

### Perbaikan kode setelah audit awal

- `reconcileAttempt` sekarang tidak melakukan `bank-account-inquiry` ulang. Ia memakai `GDC_PAYOUT_ACCOUNT_TYPE` yang sama dengan kontrak submit, lalu hanya membaca transaction history/detail.
- Ditambahkan contract assertion bahwa reconciliation tidak memanggil inquiry dan tidak memanggil `transferBank`.
- Tujuan perubahan ini adalah mencegah kegagalan inquiry sementara menutupi outcome transfer yang sudah mungkin diterima GDC. Perubahan ini tidak membuat retry dan tidak dapat menetapkan `PAID` tanpa evidence history/detail yang lolos validasi.

### Validasi akhir

- Focused payout suites: **36 passed**.
- Frontend production build: **berhasil**.
- ESLint: **berhasil**, hanya 5 warning lama di komponen mockup dan `CheckoutPage.tsx`, tanpa error.
- Migration validation: **berhasil**, 286 SQL deployment files tervalidasi; duplicate deployment number hanya warning existing.
- Full repository test: **gagal pada 27 assertion existing yang tidak terkait perubahan payout**, terutama kontrak QRIS/static content dan area lain. Tidak ada failure pada tiga focused payout suites.
