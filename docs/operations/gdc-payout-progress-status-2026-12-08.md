# Status Rencana Implementasi GDC Payout

**Tanggal audit:** 8 Desember 2026
**Repository/branch:** `Sadesa-fix` / `staging`
**Commit yang diaudit:** `a9364390`
**Environment staging:** Supabase `Sadesa-Staging` (`oinpwkiztwthtefsrvdo`)

> **Pembaruan kebijakan (22 Desember 2026):** payout merchant B2B tidak menggunakan PIN internal admin. Penyebutan kontrol PIN pada snapshot audit di bawah adalah konteks historis; migration 280 sudah menyediakan RPC tanpa PIN dan migration 287 menghapus helper/tabel hash, tetapi migration 287 belum diterapkan ke database.

## Ringkasan eksekutif

Fondasi source/contract payout tersedia, tetapi payout **belum siap diaktifkan**. Ada blocker kontrak eksternal, penerimaan Finance, dan runtime sandbox yang tidak dapat dibuktikan hanya dari source atau mock test. Semua gate wajib tetap tertutup; tidak ada gate yang diubah dalam audit ini.

- Source memuat gate database default `false` dan guard submit/live fail-closed. Nilai aktual di database/environment **tidak dibaca ulang dalam audit ini**.
- Metadata Supabase staging diverifikasi read-only: Edge Function `gdc-payout` berstatus `ACTIVE`, **version 9**, `verify_jwt=true`.
- Tidak ada request ke provider GDC, transfer, deploy, atau perubahan database yang dilakukan.
- Project ref staging sesuai dengan dokumen. `supabase/config.toml` menunjuk project `Sadesa` (`xqdbnlcvboelvkdotilj`), jadi proses staging harus tetap diberi ref staging secara eksplisit.

## Status per fase

| Fase | Status | Yang terverifikasi di source/repo | Yang belum selesai / blocker |
|---|---|---|---|
| 0 — Kontrak GDC dan Finance | **BELUM — blocker eksternal** | Endpoint dan response dasar bank payout sudah dipetakan. | Belum ada konfirmasi tertulis entitlement, fee/limit/rail, kebutuhan otorisasi/continuation provider (bila berlaku), callback/signature, reversal, SLA, atau formula Finance. Perlu resolusi Finance atas perbedaan catatan kebijakan: bootstrap 204 menetapkan komisi merchant 5% dan `provider_fee_percent` 0,7%, sementara audit fee GDC menyebut 0,7% sebagai default platform commission. Jangan menetapkan formula baru tanpa persetujuan Finance. |
| 1 — Ledger, saldo, fee, invariant | **SEBAGIAN — source ada, acceptance belum** | Ledger, hold/release, idempotency, fee snapshot, minimum/maksimum, row locking pada request, dan guard settlement tersedia di bootstrap 153/204/205. UI memakai ringkasan/ledger payout. | Review Finance atas gross/net/provider fee/platform fee; resolusi formula; acceptance finansial menyeluruh; uji concurrency runtime; serta rekonsiliasi saldo canonical belum dinyatakan lulus. Static contract bukan bukti concurrency atau saldo staging. |
| 2 — Destination bank dan verifikasi | **SEBAGIAN — source ada, runtime belum** | Bank-only, inquiry server-side, beneficiary matching, masking, snapshot tujuan immutable, dan invalidasi verification saat rekening berubah tersedia di function/migration 211/225. | Belum ada bukti inquiry positif/negatif dengan rekening sandbox yang disetujui atau acceptance operasional. |
| 3 — Withdrawal merchant | **SEBAGIAN — source ada, E2E belum** | Request, hold, idempotency, fee snapshot, konfigurasi min/max, dan pelepasan hold pada rejection/cancellation tersedia di migration 204; saldo berasal dari ledger internal. | E2E merchant, pembuktian saldo canonical, serta penerimaan Finance/Ops atas min/max dan release policy belum dicatat. |
| 4 — Approval maker-checker | **SEBAGIAN — guard inti ada; reason source ditambahkan** | Migration 225 merekam maker dan menolak maker/checker yang sama; snapshot tujuan immutable; `PAID` mensyaratkan attempt sukses dengan nominal/reference cocok. Migration 227 menambahkan alasan 5–300 karakter pada RPC dan UI untuk setiap perubahan status merchant. | Migration 227 belum diterapkan ke staging. Belum ada uji operasional maker-checker atau sign-off lintas fungsi. Audited reveal payout belum ada; admin list saat ini mengambil `destination_account` utuh lalu hanya memask di UI, sehingga kontrol reveal yang benar perlu mengubah boundary pembacaan data. SLA/alert antrean belum diuji. |
| 5 — Pre-transfer inquiry | **SEBAGIAN — source/contract ada** | Adapter memvalidasi bank code/list, account type, reference, nominal, currency, response code, dan nama beneficiary; submit melakukan inquiry ulang sebelum transfer. Contract tests mencakup jalur source. | Tidak ada positive/negative inquiry ke provider sandbox atau bukti response contract untuk akun Sadesa. |
| 6 — Transfer bank dan rekonsiliasi | **SEBAGIAN — one-shot transfer ada; continuation belum diimplementasikan** | Claim satu attempt, larangan blind retry, guard fail-closed, redaksi evidence, dan pencatatan reference/date tersedia. Submit response bukan status `PAID`; settlement perlu rekonsiliasi history. | Kolom/status continuation di migration 226 hanya scaffolding skema; adapter belum mengelola URL otorisasi provider/expiry (jika kontrak mengharuskannya), callback/continuation, atau penyelesaian continuation. Kontrak GDC perlu dikonfirmasi sebelum flow itu diimplementasikan. Transfer sandbox sampai status final belum dibuktikan. |
| 7 — Callback/history/reconciliation | **SEBAGIAN — history ada; callback/worker belum** | History list/detail memakai window/pagination terbatas serta validasi reference, tipe, currency, nominal, dan status. Inbox/event hash dan reconciliation case ada di skema; `reconcile_queue` adalah action admin read-only yang dibatasi maksimal 20 item. Runbook manual `NEEDS_REVIEW` tersedia. | Belum ditemukan callback endpoint/signature verifier atau pemanggil payout untuk record-event RPC. `reconcile_queue` bukan scheduler/worker. Jadwal, alert, owner, SLA operasional, recovery evidence, dan uji manual resolution staging belum tersedia/teruji. |
| 8 — Pengujian staging | **SEBAGIAN — local checks lulus; provider/runtime matrix belum** | Audit lokal terbaru: 48/48 test pada 7 suite payout, `pnpm exec tsc --noEmit`, `pnpm lint` tanpa error (6 warning di area lain), `pnpm build`, dan validator bootstrap lulus. Metadata staging function version 9/JWT aktif diverifikasi read-only. | Positive/negative provider matrix, concurrency, RLS/JWT runtime, timeout/mismatch/pending/recovery provider, monitoring, dan read-only provider tests belum dijalankan ulang/dibuktikan dalam audit ini. Mock/contract tests bukan sandbox evidence. Smoke 401 sebelumnya tercatat pada laporan terlampir, tetapi tidak diulang pada audit ini. |
| 9 — Pilot/production activation | **BELUM — tidak disetujui** | Runbook dan fail-closed guards tersedia sebagai dasar proses. | Belum ada sandbox evidence lengkap, sign-off Engineering/Finance/Operations/Security, pilot allowlist, on-call owner, rollback drill, atau persetujuan production. Tidak ada aktivasi dilakukan. |

## Pekerjaan yang selesai pada audit repository ini

- [x] Membandingkan status lampiran dengan branch `staging` dan memeriksa source/test terkait.
- [x] Memverifikasi metadata project staging dan Edge Function secara read-only: `ACTIVE`, version 9, JWT verification aktif.
- [x] Menjalankan ulang suite payout lokal. Menambah mock regression cases untuk response transfer yang tak terkonfirmasi, partner reference hilang, dan reference mismatch; semua tetap menghasilkan `NEEDS_REVIEW` tanpa retry.
- [x] Menambahkan migration bootstrap forward-only `227_20261208110000_merchant_payout_admin_reason.sql`, mewajibkan alasan 5–300 karakter di RPC admin untuk perubahan status merchant, serta membuat UI meminta alasan tersebut. Manifest/checksum bootstrap ikut diperbarui. Migration **belum diterapkan** ke staging.
- [x] Menjalankan 48 test payout, TypeScript typecheck, lint, production build, dan validator bootstrap. Lihat ringkasan hasil di Fase 8.
- [x] Mempertahankan gate fail-closed dan tidak mengirim request ke provider.

Perubahan source/test ini **tidak** menggantikan bukti provider sandbox, staging runtime, Finance review, maupun sign-off. Migration bootstrap hanya menjadi perubahan repository sampai diterapkan melalui proses staging yang disetujui.

## Checklist blocker sebelum membuka gate sandbox

Semua item berikut tetap terbuka; tidak ada yang dapat ditandai selesai hanya berdasarkan mock test atau source code.

- [ ] Konfirmasi tertulis GDC untuk entitlement, otorisasi/continuation provider (bila berlaku), callback/signature, dan status akhir; PIN internal admin bukan bagian dari alur B2B.
- [ ] Konfirmasi Finance/Operations atas formula, fee, rail, limit, SLA, reversal, dan source account; selesaikan perbedaan kebijakan fee yang tercatat.
- [ ] Siapkan akun/rekening uji sandbox yang disetujui dan fixture provider resmi.
- [ ] Jalankan inquiry positif dan negatif ke sandbox.
- [ ] Jalankan transfer sandbox: sukses, pending, failed, timeout, response incomplete, amount mismatch, reference mismatch, dan unknown status.
- [ ] Buktikan di environment uji satu attempt per withdrawal dan tidak ada blind retry.
- [ ] Buktikan history/callback reconciliation sampai `PAID` hanya dengan evidence yang cocok.
- [ ] Uji `NEEDS_REVIEW`, exception queue, hold retention, dan recovery.
- [ ] Konfigurasi serta uji monitoring, alert, owner, SLA, dan rollback drill.
- [ ] Dapatkan sign-off Engineering, Finance, Operations, dan Security.
- [ ] Review dan terapkan migration 227 hanya pada staging melalui prosedur deployment yang disetujui; uji alasan kosong/pendek/panjang dan pencatatan event/audit.
- [ ] Implementasikan audited reveal payout dengan audit log server-side; hentikan pengambilan rekening penuh di admin list sebelum menyebut maker-checker siap operasional.

## Keputusan gate saat ini

Jangan mengubah `gdc_payout_enabled`, `GDC_PAYOUT_SUBMIT_ENABLED`, atau `GDC_PAYOUT_LIVE_APPROVED`. Deployment function tidak sama dengan persetujuan payout. Gate baru boleh dipertimbangkan setelah bukti sandbox, kontrak tertulis, review kebijakan Finance, dan sign-off terpisah tercatat. Audit ini tidak mengubah gate, secret, database, atau deployment.
