# Status Rencana Implementasi GDC Payout

**Tanggal:** 8 Desember 2026  
**Repository:** `Sadesa-fix`  
**Branch:** `staging`  
**Environment yang diuji:** Supabase `Sadesa-Staging` (`oinpwkiztwthtefsrvdo`)

## Ringkasan eksekutif

Implementasi kode dan deployment staging untuk adapter GDC payout sudah berjalan. Edge Function `gdc-payout` sekarang aktif pada **version 9** dengan JWT verification tetap aktif. Bundle deployment dibuat self-contained agar helper signing GDC ikut terdeploy.

Payout **belum siap diaktifkan**. Semua gate tetap fail-closed:

- `gdc_payout_enabled = false`
- `earning_credit_enabled = false`
- `withdrawal_requests_enabled = false`
- `GDC_PAYOUT_SUBMIT_ENABLED` dan `GDC_PAYOUT_LIVE_APPROVED` belum dibuka.

Tidak ada transfer provider nyata dan tidak ada payout attempt aktif.

## Status per fase

| Fase | Status | Yang sudah selesai | Yang masih belum selesai |
|---|---|---|---|
| 0 — Kontrak GDC dan Finance | **BELUM** | Endpoint dan response dasar sudah dipetakan dari dokumentasi; bank payout ditetapkan sebagai scope. | Konfirmasi tertulis entitlement akun Sadesa, fee/limit/rail, PIN continuation, callback/signature, reversal, SLA, dan formula Finance belum tersedia. |
| 1 — Ledger, saldo, fee, invariant | **SEBAGIAN** | Fondasi ledger, hold/release, idempotency, dan guardrail settlement sudah ada di repository. | Review Finance atas formula gross/net/provider fee/platform fee, acceptance test finansial menyeluruh, concurrency, dan rekonsiliasi sumber saldo belum dinyatakan lulus. |
| 2 — Destination bank dan verifikasi | **SEBAGIAN** | Bank-only policy, bank inquiry server-side, beneficiary matching, masking, dan invalidasi verifikasi saat rekening berubah sudah tersedia. | Bukti runtime inquiry sandbox/staging dengan rekening uji dan acceptance evidence operasional belum dicatat. |
| 3 — Withdrawal merchant | **SEBAGIAN** | Request withdrawal, hold, idempotency, fee snapshot, dan status dasar sudah tersedia. | Validasi end-to-end merchant, minimum/maksimum, release policy, dan bukti saldo canonical belum lengkap. |
| 4 — Approval maker-checker | **SEBAGIAN** | Approval/processing dipisahkan, actor separation ditegakkan server-side, snapshot tujuan immutable, dan `PAID` memerlukan evidence provider. | Uji operasional maker-checker, audited reveal, reason wajib, SLA queue, dan approval lintas fungsi belum lengkap. |
| 5 — Pre-transfer inquiry | **SEBAGIAN** | Pre-transfer inquiry, bank code, account type, nama beneficiary, nominal, dan currency divalidasi. | Uji provider sandbox end-to-end dan bukti response contract untuk akun Sadesa belum tersedia. |
| 6 — Transfer bank/PIN continuation | **SEBAGIAN** | Submission satu kali, no-blind-retry, fail-closed guard, evidence redaction, reference/transaction date, dan continuation state sudah diimplementasikan. | Transfer sandbox sampai completion, PIN URL/continuation, expiry, actor, dan status final belum dibuktikan. |
| 7 — Callback/history/reconciliation | **SEBAGIAN** | History list/detail reconciliation, provider event inbox idempotent, reconciliation cases, redacted evidence, dan bounded `reconcile_queue` sudah tersedia. | Callback/signature contract belum dikonfirmasi; worker/scheduler, alert, SLA, recovery evidence, dan manual resolution procedure belum diuji di staging. |
| 8 — Pengujian staging | **SEBAGIAN** | 42/42 contract tests lulus, lint lulus tanpa error, production build lulus, JWT smoke test menghasilkan 401 tanpa auth, dan function staging version 9 aktif. | Positive/negative provider matrix, concurrency, RLS/JWT runtime, timeout, mismatch, pending, recovery, monitoring, dan read-only provider tests belum lengkap. |
| 9 — Pilot/production activation | **BELUM** | Deployment staging tersedia sebagai dasar pengujian berikutnya; gate tetap tertutup. | Belum ada sandbox evidence lengkap, sign-off Engineering/Finance/Operations/Security, pilot allowlist, on-call owner, rollback drill, atau persetujuan production. |

## Perubahan kode dan deployment terbaru

- `93c2f299` — hardening evidence reconciliation.
- `ce2c5c20` — bounded payout reconciliation queue.
- `e2bdfc08` — self-contained GDC payout bundle.
- Supabase Edge Function `gdc-payout`: **version 9**, `ACTIVE`, JWT verification aktif.
- Smoke test unauthenticated: `401 UNAUTHORIZED_NO_AUTH_HEADER`.

## Checklist blocker sebelum membuka gate sandbox

- [ ] Konfirmasi tertulis GDC untuk PIN/continuation dan status akhir.
- [ ] Konfirmasi fee, rail, limit, SLA, reversal, dan source account oleh Finance/Operations.
- [ ] Siapkan akun/rekening uji sandbox yang disetujui dan fixture provider.
- [ ] Jalankan inquiry positif dan negatif.
- [ ] Jalankan transfer sandbox sukses, pending, failed, timeout, response incomplete, amount mismatch, reference mismatch, dan unknown status.
- [ ] Buktikan satu attempt per withdrawal dan tidak ada blind retry.
- [ ] Buktikan history/callback reconciliation sampai `PAID` hanya dengan evidence cocok.
- [ ] Uji `NEEDS_REVIEW`, exception queue, hold retention, dan recovery.
- [ ] Konfigurasi monitoring, alert, owner, SLA, dan rollback drill.
- [ ] Dapatkan sign-off Engineering, Finance, Operations, dan Security.

## Keputusan gate saat ini

Jangan mengubah `gdc_payout_enabled`, `GDC_PAYOUT_SUBMIT_ENABLED`, atau `GDC_PAYOUT_LIVE_APPROVED`. Deployment function tidak sama dengan persetujuan payout. Gate baru dapat dipertimbangkan setelah checklist sandbox dan sign-off terpenuhi secara terpisah dan terdokumentasi.
