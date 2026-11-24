# Sprint 4 — Fase 2: Dashboard Operasi Admin Read-only

**Tanggal:** 25 November 2026  
**Branch:** `work/service-sprint4-operations-observability`  
**Status:** Exit gate code-level Fase 2 **LULUS** berdasarkan suite terarah, TypeScript, lint, build, accessibility smoke test, dan review visual responsive. Suite Vitest penuh masih memiliki tiga kegagalan pada test yang tidak diubah. Tidak ada commit, publish, deployment, atau penerapan migration.

## Implementasi

Halaman `/admin/services/operations` ditambahkan dengan `ProtectedRoute` khusus role `admin`, tautan pada sidebar admin, dan route yang disinkronkan ke `public/manus-routes.json`. Data diminta hanya melalui RPC `service_admin_get_operations_snapshot`; dashboard tidak melakukan query raw table dan tidak memuat aksi mutasi. React Query cache key menyertakan filter window.

Dashboard menyediakan window 1 jam, 24 jam, 7 hari, dan 31 hari; sembilan kartu KPI Sprint 4.4; severity, count/coverage, owner-role, SLA, detail agregat, tren/oldest timestamp jika disediakan; daftar alert terurut berdasarkan severity, umur kasus bila timestamp tersedia, lalu owner-role; refresh manual; `generated_at` dan umur snapshot; serta loading, error dengan retry, empty alert, dan stale-data state. `NULL`, `NOT_INSTRUMENTED`, dan `CURRENT_COUNTS_ONLY` tetap dibedakan dari angka nol. Umur yang tidak dikirim RPC ditandai tidak tersedia, bukan direka.

Tautan KPI menuju payment review, payment exception, provider review, dan payout hanya ketika tab terkait tersedia. Tidak ada tab inventory dokumen atau antrean reconciliation khusus pada UI admin yang ada: CTA yang sebelumnya mengarah ke provider/payment exception secara keliru telah dihapus, dan keterbatasan tersebut dijelaskan di kartu. Filter tab deep link pada halaman escrow membuka tab yang sesuai. Inventory dokumen dan reconciliation queue khusus tetap menjadi gap operasional yang belum disediakan UI.

Halaman memakai `Card`, `Badge`, `Button`, `Select`, `AdminStatePanel`, dan token semantic global. Grid KPI menggunakan 1 kolom, 2 kolom pada layar lebar, dan 4 kolom pada layar ekstra lebar. Review visual menemukan kontras foreground badge `WARNING` perlu ditingkatkan; komponen kini memakai `warning-foreground`, dan snapshot fresh memakai token semantic `success`.

## Validasi yang lulus

- Suite terarah Fase 1+2: `pnpm exec vitest run --config vitest.config.ts src/lib/serviceOperationsSnapshot.test.ts src/lib/serviceOperationsDashboard.test.ts src/pages/admin/AdminServiceOperationsPage.test.tsx` — **20/20 test lulus** (6 kontrak snapshot, 7 helper dashboard, 7 component).
- `pnpm exec tsc --noEmit` — lulus.
- `pnpm lint` — lulus tanpa error; empat warning `react-refresh/only-export-components` yang sudah ada di `artifacts/mockup-sandbox`.
- `pnpm build` — lulus, termasuk build service worker PWA.
- `npm run validate:migrations` — lulus; 186 SQL deployment files. Validator tetap menampilkan peringatan timestamp numerik duplikat yang sudah ada, dengan urutan nama lengkap deterministik.
- `npm run validate:db-bootstrap` — lulus; 392 sumber migration dalam 186 ordered bundles.
- Manifest route valid JSON dan mencantumkan `/admin/services/operations` (253 route); whitespace check sumber baru dan `git diff --check` lulus.
- Review visual Chromium pada **1440×1000**, **1680×1100**, **900×1000**, dan **390×844**. Tidak terlihat horizontal overflow; grid KPI beralih 2/4 kolom saat tersedia ruang, tablet tetap 1 kolom saat sidebar tampil, dan mobile memakai satu kolom dengan filter/refresh bertumpuk. Label serta teks detail membungkus tanpa memotong konten.
- Accessibility smoke test memastikan filter berlabel dan dapat menerima focus; tidak menggantikan audit WCAG/contrast otomatis.

Screenshot dihasilkan dengan fixture snapshot sintetis serta mock `AdminLayout` yang meniru dimensi sidebar/padding dari shell repository, sementara halaman dashboard dan global stylesheet adalah kode asli. Ini bukan authenticated Preview penuh dan bukan runtime test terhadap RPC Supabase.

## Pemeriksaan penuh dan batasan

Suite Vitest penuh: **243 file lulus, 3 gagal; 1.089 test lulus dan 27 diskip** dari 1.119 test. Tiga kegagalan berada pada test yang tidak diubah: `src/lib/checkoutP2Contracts.test.ts`, `src/lib/homeServiceCards.test.ts`, dan `src/lib/paymentFareHardening.test.ts`; assertion-nya terkait copy instruksi pembayaran, kategori Wisata homepage, dan kondisi expired payment. Test terarah Fase 1+2 lulus pada checkout yang sama. Kegagalan penuh dicatat sebagai hasil yang belum terselesaikan, bukan diasumsikan sebagai baseline bersih.

Migration Fase 1 `179_20261124234000_service_operations_snapshot_admin.sql` belum diterapkan ke Supabase staging/production. Tidak ada runtime RPC validation, akses production, deploy, publish, atau commit pada pekerjaan ini. Validasi lokal bukan bukti operasi staging/production; tindak lanjut tersebut berada pada gate/runtime fase berikutnya dan memerlukan prosedur serta otorisasi yang sesuai.
