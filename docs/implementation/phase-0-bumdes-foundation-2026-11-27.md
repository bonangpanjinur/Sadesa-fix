# Verifikasi Fondasi BUMDes — Fase 0

**Tanggal pemeriksaan:** 27 November 2026
**Branch yang diaudit:** `feat/next-feature` (sama dengan `main` pada commit `84e2091e3209c684fd93a00bacb0d139512d9612`)
**Status:** **Belum lulus gate Fase 0** — inventaris dan baseline selesai; masih ada blocker akses dan keputusan bisnis yang memerlukan persetujuan.

## Ringkasan eksekutif

Implementasi BUMDes sudah ada di branch: onboarding toko, operasi desa, dan laporan finansial read-only. Di project Supabase aktif `Sadesa` (`xqdbnlcvboelvkdotilj`), katalog database juga memuat tabel `bumdes_entities`, RPC BUMDes, dan policy terkait. Namun migration ledger yang dikembalikan konektor hanya mencatat 14 versi sampai 25 November 2026 dan tidak menautkan bootstrap bundle 185/186/188 dengan versi/checksum deployment. Keberadaan objek membuktikan sebagian skema/fungsi terpasang, tetapi **belum membuktikan seluruh bundle sesuai checksum repo telah diterapkan**.

Ditemukan blocker keamanan P0: database aktif memiliki policy `products` bernama `Admin desa can manage BUMDes products` dengan `cmd = ALL`, memakai helper `can_manage_bumdes_merchant(...)` yang mengizinkan Admin Desa pada desa assignment terkait. Role `authenticated` memiliki privilege tabel `INSERT`, `UPDATE`, `DELETE`, **dan `TRUNCATE`**. Policy `ALL` membuka jalur mutasi langsung produk BUMDes yang lebih luas daripada RPC terbatas di bootstrap 186. Selain itu, privilege `TRUNCATE` tidak dibatasi RLS dan dapat berdampak pada seluruh tabel `products`, bukan hanya toko BUMDes. Ini harus segera ditinjau oleh pemilik database/deployment melalui proses incident/security yang sesuai. Policy dan helper tersebut tidak ditemukan di source branch yang diaudit. **Jangan lanjutkan rollout atau memperluas CRUD Admin Desa sebelum privilege ini direkonsiliasi dan akses dibatasi.** Pemeriksaan ini hanya baca-saja; tidak ada perubahan yang diterapkan ke database.

## Cakupan dan bukti yang diperiksa

- Source branch/repo: `origin/feat/next-feature`; commit di atas. `feat/next-feature` dan `main` menunjuk commit yang sama.
- Bootstrap files: `185_20261126070000_bumdes_store_onboarding.sql`, `186_20261126110000_bumdes_village_operations.sql`, dan `188_20261126161500_bumdes_financial_read_only_reporting.sql`; manifest memuat checksum masing-masing.
- Supabase MCP: project `Sadesa`, status `ACTIVE_HEALTHY`. Pemeriksaan read-only pada migration list, katalog tabel, fungsi dan policy; tidak membaca data order/pengguna dan tidak melakukan DML/DDL.
- Source flows/contracts: `bumdesStore`, `bumdesOperations`, financial report helper, halaman Admin Desa BUMDes dan halaman laporan finansial.
- Tidak menjalankan atau menerapkan migration; tidak mengubah konfigurasi, data, policy, atau fungsi production.

## Inventaris migration dan status deployment

| Bundle | SHA-256 di manifest repo | Byte | Bukti katalog DB aktif | Status verifikasi |
|---|---|---:|---|---|
| 185 — onboarding toko | `d372d6e26fb4b0602c00410b94a507dfcee7d5c1359183affd08add7fe82f915` | 7,562 | `bumdes_entities`, `merchants.is_bumdes`, `register_bumdes_store_atomic`, policy legal-data, dan policy marker guard terkait tersedia | Objek inti teramati; checksum/kelengkapan bundle belum dibuktikan |
| 186 — operasi Admin Desa | `58aedaac19689de9779da68dbd2967934214ea57dd1b46288e4eec66d0f2b907` | 12,829 | RPC transisi order, ringkasan, status toko, policy baca desa terlihat. Policy tambahan `products ... cmd=ALL` juga ditemukan dan tidak ada di bundle/source branch | Ada drift penting; belum dapat dinyatakan cocok/aman |
| 188 — laporan finansial read-only | `9b0036130b6acae539ada3a2b9439f1f4a29caa4e7c98f18d3499a8c934b4c81` | 10,923 | RPC `admin_desa_bumdes_financial_report` tersedia | Fungsi ada; checksum dan definisi aktual penuh belum dibandingkan |

Catatan: `list_migrations` mengembalikan 14 versi, yang terakhir bernama `merchant_alerts_after_payment_success_20261125080000`. Nomor bundle manual 185/186/188 tidak muncul sebagai versi di daftar itu. Pemeriksaan katalog terpisah mendapati objek di atas; karena itu kesimpulan yang benar adalah **“objek inti tersedia, bukti penerapan bundle persis belum lengkap”**, bukan “migration belum diterapkan” ataupun “sudah terverifikasi seluruhnya”. Sebelum rollout, pemilik deployment perlu memberi bukti proses penerapan bundle/versi dan checksum yang cocok dengan manifest, atau melakukan rekonsiliasi resmi dari snapshot schema target.

## Matriks akses minimum (kontrak yang disarankan)

| Aktor | Resource dan operasi yang disetujui sebagai minimum | Scope | Enforcemen server yang harus berlaku | Status/keputusan |
|---|---|---|---|---|
| Operator/pemilik toko BUMDes | Workspace merchant bersama: katalog, stok, pesanan dan pengaturan toko yang diperlukan operasional | Hanya merchant yang terhubung ke akun/otorisasi operator | RLS/RPC harus memeriksa `auth.uid()`, kepemilikan/delegasi aktif, merchant BUMDes approved, dan record target; mutasi stok/pesanan tercatat | Prinsip minimum; pemetaan pemilik/delegasi pada flow yang ada perlu dikonfirmasi |
| Admin Desa | Monitor toko, produk, pesanan, histori, serta ringkasan/laporan read-only; tindakan operasional hanya yang telah disetujui dan melalui RPC terlingkup | Hanya desa pada `user_villages` yang ditugaskan dan hanya merchant BUMDes approved | RLS/RPC memeriksa role dan assignment desa. Transisi/status menyimpan actor, waktu, alasan; tidak ada mutasi finansial atau rekening | Sumber menyertakan mutasi status toko, active produk, dan fulfillment. Persetujuan tertulis cakupan tindakan masih diperlukan. Policy live `products ALL` melanggar prinsip ini dan menjadi blocker |
| Admin platform | Operasi lintas desa sesuai peran admin platform dan kebijakan platform | Platform-wide; bukan akibat role Admin Desa | Gate role platform terpisah dari assignment desa, setiap operasi sensitif diaudit | Harus tetap dibedakan dari Admin Desa |
| Admin Desa untuk keuangan/payout | Laporan transaksi read-only; tidak mengubah rekening, ledger, withdrawal, atau payout | Desa assignment saja untuk laporan | RPC laporan server-side read-only; payout memerlukan gate/model terpisah dan keputusan penerima, verifikasi, rekonsiliasi serta approval | Belum ada keputusan bisnis payout; jangan bangun atau tampilkan sebagai tersedia |

### Kontrak order dan keuangan yang dapat dibuktikan dari source

Bootstrap 186 membatasi transisi melalui RPC dan `FOR UPDATE` pada order: `NEW`/`PENDING_CONFIRMATION → PROCESSED`, `PROCESSED → READY`, `READY → DONE` hanya untuk `PICKUP`, dan `DELIVERED`/`SENT → DONE`; perubahan tercatat di `order_status_history`. Namun implementasi yang diperiksa memilih transisi berdasarkan status order dan `delivery_type`, **tanpa gate eksplisit pada `payment_status`**, jadi matriks metode pemenuhan × status pembayaran belum tervalidasi. Ini perlu diuji/ditetapkan sebelum Fase 2.

RPC laporan 188 menamai agregat finansial sebagai `recorded_order_total`. Komentar dan kontrak UI menyatakan nilainya adalah nilai order tercatat, bukan pendapatan bersih, settlement, komisi, saldo ledger, atau saldo yang dapat dicairkan. RPC menggabungkan status pembayaran, status/nominal QRIS dan event ledger bila ada; laporan bersifat read-only. Definisi resmi KPI/omzet dan sumber authoritative belum disetujui.

### Isu identitas operator yang perlu keputusan

`register_bumdes_store_atomic` memvalidasi pemanggil sebagai Admin Desa berassignment, lalu memanggil onboarding merchant dengan `p_user_id = auth.uid()` dan menyimpan `created_by = auth.uid()`. Dengan demikian, pemohon/Admin Desa saat ini juga menjadi akun `merchants.user_id` pada jalur pendaftaran tersebut. Pemilik/operator toko yang kelak mengelola katalog dan workspace harus dipastikan: apakah Admin Desa memang juga pemilik toko, atau ada proses eksplisit untuk mengundang/menetapkan operator yang terpisah. Jangan menganggap dua aktor ini identik tanpa persetujuan produk.

## Temuan prioritas

### P0 — Policy live produk lebih luas daripada source/tujuan fase

Policy aktif `Admin desa can manage BUMDes products` berlaku `ALL`, dengan `qual` dan `with_check` memanggil `can_manage_bumdes_merchant(merchant_id)`. Fungsi live tersebut mengizinkan Admin Desa yang memiliki assignment pada desa merchant (serta admin platform). Role `authenticated` memiliki privilege `INSERT`, `UPDATE`, `DELETE`, serta `TRUNCATE` pada `public.products`. Policy RLS mengizinkan mutasi langsung atas produk BUMDes dalam scope desa, termasuk field lain sesuai grants. Privilege `TRUNCATE` melewati RLS sehingga berpotensi menghapus seluruh baris `products` oleh role tersebut; jangan menganggap policy tenant melindungi operasi ini. Policy/helper tidak ditemukan dalam source `origin/feat/next-feature` yang diperiksa. **Tindakan segera:** pemilik database/deployment harus meninjau dan menghilangkan privilege `TRUNCATE` yang tidak semestinya melalui prosedur resmi; bekukan perluasan permission; telusuri asal deployment policy/helper; sinkronkan source/migration canonical; batasi role desa ke RPC field-level yang disetujui (misalnya toggle aktif saja) atau workflow persetujuan; uji akses positif/negatif lintas toko/desa pada staging sebelum rilis. Jangan menjalankan perubahan production tanpa proses deployment resmi dan rollback plan.

### P1 — Status payment belum menjadi bagian eksplisit gate fulfillment

RPC di bootstrap 186 tidak memeriksa status pembayaran saat memajukan order. Definisikan kombinasi metode pemenuhan/status pembayaran dan kondisi mana yang boleh diproses, termasuk COD, pembayaran pending, refund, dan state terminal; lalu tambahkan contract/integration tests. Belum ada implementasi koreksi pada Fase 0.

### P1 — Model operator versus Admin Desa belum diputuskan

Flow pendaftaran melekatkan Admin Desa yang memulai pendaftaran sebagai `merchants.user_id`. Setujui apakah operator toko merupakan orang yang sama atau memerlukan ownership/delegasi eksplisit. Ini memengaruhi akses katalog, stok, pesanan, rekening, dan audit trail.

### P1 — Payout dan KPI masih memerlukan sign-off

Belum ada keputusan tertulis apakah penerima payout adalah owner toko, badan usaha kolektif/desa, atau tidak diperlukan. Tetapkan juga definisi metrik dan istilah yang boleh disebut omzet/pendapatan. Sampai itu disetujui, hanya laporan read-only dengan label nilai order tercatat yang boleh digunakan; tidak boleh mengimplikasikan saldo dapat dicairkan.

## Baseline quality checks

| Check | Hasil |
|---|---|
| `pnpm install --frozen-lockfile` (Node `v22.23.4`, pnpm `9.15.9`) | Berhasil; lockfile tidak berubah |
| `npm run validate:migrations` | Lulus: 196 SQL deployment files; validator memberi peringatan timestamp numerik duplikat yang sudah ada, urutan full filename deterministik |
| `npm run validate:db-bootstrap` | Lulus: 402 migration source dalam 196 ordered bundles |
| `npm run validate:package-manager` | Lulus: pnpm 9.15.9 selaras dengan deklarasi |
| 7 suite BUMDes terpilih | Lulus: 7 file, 21 test |
| Full `pnpm test` | 269 file lulus, 1 gagal; 1,201 test lulus, 27 skipped. Kegagalan tunggal `src/lib/serviceSprint4PaidReviewCaseContract.test.ts` pada assertion kontrak transfer/refund/payout, di luar area BUMDes |
| `pnpm lint` | Tidak ada error; 4 warning Fast Refresh di `artifacts/mockup-sandbox/src/components/ui/{badge,button-group,button,toggle}.tsx` |
| `pnpm exec tsc --noEmit -p tsconfig.app.json` | Gagal pada 2 error narrowing union `.error` di `src/components/account/ServiceProviderRegistration.tsx:247` dan `src/pages/desa/DesaPemanduPage.tsx:51`; keduanya di luar file BUMDes |
| `pnpm build` | Lulus; ada peringatan kelas Tailwind, anotasi dependensi, dan dynamic/static import campuran |

Hasil ini adalah baseline branch yang tidak dimodifikasi, bukan bukti bahwa regresi test/typecheck tersebut disebabkan oleh pekerjaan Fase 0.

## Keputusan yang masih membutuhkan persetujuan tertulis

1. Apakah Admin Desa hanya memantau, atau boleh mengubah status fulfillment, status toko, dan ketersediaan produk? Jika mutasi dibolehkan, field dan alasan apa saja?
2. Siapa operator/pemilik sah tiap toko, dan bagaimana akun merchant ditetapkan atau didelegasikan dari Admin Desa yang mendaftarkan BUMDes?
3. Apakah payout BUMDes diperlukan; siapa penerima hukum dan siapa berwenang memverifikasi/mengubah rekening serta membuat/menyetujui pencairan?
4. Metrik apa yang resmi boleh disebut omzet/pendapatan, bagaimana refund/cancel/diskon/ongkir diperlakukan, zona waktu apa yang digunakan, dan apa sumber kebenarannya?
5. Apakah prioritas stok/order → analitik → promosi sesuai kebutuhan lapangan? Tidak ada kampanye kolektif atau CRUD katalog lintas toko sebelum kebijakan dan approval disetujui.

## Gate dan langkah lanjut

Fase 0 **belum dinyatakan selesai**. Gate minimum sebelum memasuki implementasi lanjutan:

1. Selesaikan investigasi policy/helper live yang tidak ada di source; sediakan patch/migrasi canonical dengan scope yang disetujui, review keamanan dan tes negatif.
2. Berikan bukti penerapan bundle 185/186/188 yang terikat ke commit/checksum manifest, atau rekonsiliasi resmi antara schema aktif dan source.
3. Tulis persetujuan aktor, ownership operator, tindakan Admin Desa, dan keputusan payout/KPI/status order.
4. Perbaiki atau triage baseline failure typecheck/test secara terpisah; pertahankan hasil baseline agar regresi berikutnya dapat dibedakan.
5. Jalankan integration RLS/RPC dan acceptance tests di staging setelah gate di atas, bukan di production.

**Tidak ada migration, perubahan data, atau policy database yang dijalankan selama pemeriksaan ini.**
