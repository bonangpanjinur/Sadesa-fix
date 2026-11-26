# Sprint 4 — Fase 1: Snapshot Admin dan Contract Test

**Tanggal:** 24 November 2026  
**Branch:** `work/service-sprint4-operations-observability`  
**Status:** exit gate code-level Fase 1 **LULUS**. Contract test, pemeriksaan project, dan uji PostgreSQL lokal sintetis lulus. Migration belum diterapkan ke Supabase staging atau production.

## Implementasi

Migration `supabase/bootstrap/179_20261124234000_service_operations_snapshot_admin.sql` menambahkan RPC `public.service_admin_get_operations_snapshot(p_from, p_to)`. RPC menerima hanya authenticated admin melalui `auth.uid()` dan `public.is_admin()`, memakai `SECURITY DEFINER` dengan `search_path` terbatas, membatasi rentang query hingga 31 hari, dan mengembalikan data agregat tanpa detail identitas atau nilai finansial sensitif.

Snapshot memuat kartu untuk payment review, exception/refund SLA, webhook failure dan duplicate, requirement review, document inventory/cleanup, payout, reconciliation backlog, dan denied-event security. Metrik yang belum punya telemetry tepercaya memberikan `count: null` dengan `availability: NOT_INSTRUMENTED`; inventory dokumen hanya memberi count saat ini dengan `CURRENT_COUNTS_ONLY`, bukan tren pertumbuhan yang direka. Kartu dan alert menyertakan severity serta owner-role dan SLA bila relevan. Tidak ada operasi refund, transfer provider, atau penghapusan dokumen.

Migration juga menambahkan indeks untuk review requirement dan antrean payout. Alert payout mencakup status processing aktif yang berlevel `WARNING`, dan cleanup due ikut menghasilkan alert. Jumlah alert dokumen dihitung dari gabungan path unik inventory dan queue agar objek yang sama tidak dihitung dua kali.

`src/lib/serviceOperationsSnapshot.ts` mendefinisikan kontrak response TypeScript. `src/lib/serviceOperationsSnapshot.test.ts` memeriksa authorization, batas window, redaction, status coverage, severity, batas tindakan finansial, deklarasi tipe, dan bentuk empty snapshot.

Fase 2 dashboard UI belum dikerjakan. Caller UI, query state, filter waktu, accessibility, dan review visual lintas breakpoint tetap berada pada fase tersebut.

## Validasi yang lulus

- `pnpm install --frozen-lockfile --ignore-scripts` — lulus dengan package manager kanonis repository `pnpm@9.15.9`; lockfile pnpm tidak berubah.
- `pnpm exec vitest run --config vitest.config.ts src/lib/serviceOperationsSnapshot.test.ts` — **6/6 test lulus**.
- `pnpm exec tsc --noEmit` — lulus untuk TypeScript project.
- `pnpm lint` — lulus tanpa error; terdapat empat warning `react-refresh/only-export-components` pada file UI di `artifacts/mockup-sandbox`, di luar perubahan Fase 1.
- `pnpm build` — lulus, termasuk build service worker PWA.
- `npm run validate:migrations` — lulus; 186 SQL deployment files. Validator menampilkan peringatan timestamp numerik duplikat yang sudah ada, sementara urutan nama lengkap tetap deterministik.
- `npm run validate:db-bootstrap` — lulus; 392 sumber migration dalam 186 ordered bundles.
- `git diff --check` — lulus.

## Uji PostgreSQL lokal

PostgreSQL 16.15 di sandbox menjalankan migration pada database sementara dengan schema sintetis yang menyediakan role `anon`/`authenticated`, fungsi tiruan `auth.uid()`/`public.is_admin()`, dan tabel dengan kolom yang dirujuk migration. PostgreSQL menerima definisi function PL/pgSQL, dan pemanggilan RPC memicu parse/eksekusi query internalnya.

Assertion lokal lulus untuk privilege EXECUTE (authenticated tersedia, anon ditolak), penolakan tanpa autentikasi dan non-admin, penolakan window lebih dari 31 hari, snapshot kosong, representasi webhook tidak terinstrumentasi sebagai `NULL`, severity payment/refund/approval/payout, agregat dokumen dengan path unik, redaction payload sensitif, serta `auto_refund` dan `provider_transfer` tetap `false`.

Ini adalah uji database lokal terhadap schema sintetis, bukan replay keseluruhan bootstrap Supabase. Stub auth tidak membuktikan integrasi JWT/Supabase Auth, dan uji ini tidak menggantikan validasi terhadap staging atau production. Database temporer dibuang setelah test.

## Batas validasi dan sisa pekerjaan

Repository menetapkan `pnpm@9.15.9`; instalasi frozen pnpm berhasil dan membuka Vitest. `npm ci` tetap tidak cocok karena `package-lock.json` lama tidak sinkron dengan `package.json` pada dependency `body-parser` dan `zod`. Package manager kanonis memakai `pnpm-lock.yaml`; kedua lockfile tidak diubah selama perbaikan ini. Jika dukungan `npm ci` juga diharapkan, package-lock perlu diselaraskan terpisah.

Migration belum diterapkan ke database Supabase mana pun. Belum ada runtime/API smoke test, verifikasi RLS di lingkungan Supabase, pemeriksaan query plan/load, maupun validasi frontend dashboard. Deployment migration dan pengujian production tetap memerlukan jalur berwenang tersendiri.

## Keterkaitan dengan Fase 0

Definisi owner, SLA, severity, redaction, dan batas produksi dicatat dalam [baseline Fase 0](sprint4-phase0-baseline-2026-11-24.md). Owner yang dicatat adalah peran, bukan penunjukan orang atau rotasi on-call.
