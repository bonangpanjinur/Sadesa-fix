# Rencana Implementasi Revisi QRIS, Saldo Merchant, Komisi, dan Withdrawal Sadesa

**Status dokumen:** Fase 0–8 selesai pada level source/contract/operational-readiness sesuai scope implementasi; Fase 9 sudah didefinisikan tetapi belum dimulai. Validasi runtime GDC sandbox/staging, scheduler monitoring, dan aktivasi gate belum dilakukan
**Repository yang diaudit:** `/home/ubuntu/Sadesa-fix`
**Branch/commit audit:** `main` / `2908bd13`
**Tanggal audit:** 27 November 2026

**Status implementasi:** Fase 0 — **SELESAI**. Fase 1 — **IMPLEMENTASI GAP SELESAI** untuk jalur settled event ke merchant credit. Fase 2 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI** untuk statement read-only dan pagination. Fase 3 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI** untuk komisi dinamis. Fase 4 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI** untuk Balance Inquiry read-only. Fase 5 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI** untuk Bank Account Inquiry, bank code, dan bank list dinamis dari GDC. Fase 6 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI** untuk lifecycle withdrawal yang terhubung ke submit/reconcile GDC. Fase 7 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI** untuk fallback rekonsiliasi Transaction History List/Detail. Fase 8 — **OPERATIONAL READINESS SOURCE/CONTRACT SELESAI; AKTIVASI BELUM** untuk runbook activation, monitoring queue, dan prosedur `NEEDS_REVIEW`. Fase 9 — **BELUM DIMULAI** untuk validasi runtime GDC, controlled pilot, monitoring operasional, dan evaluasi pembukaan production payout. Runtime provider/staging, scheduler monitoring, dan seluruh activation gate tetap belum dijalankan.

**Ringkasan status fase:**

- Fase 0 — **SELESAI**: contract freeze, audit provenance deployment, contract tests, dan validasi bootstrap.
- Fase 1 — **SELESAI untuk implementasi source/contract**: bridge settled QRIS event ke merchant credit telah diperbaiki dan diuji; runtime GDC/staging masih belum dijalankan.
- Fase 2 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI**: read-only financial statement dan rekonsiliasi QRIS.
- Fase 3 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI**: komisi admin dinamis dan earning pilot siap diaudit; activation gate tetap tertutup.
- Fase 4 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI**: Balance Inquiry GDC read-only pada boundary admin; runtime provider belum dijalankan.
- Fase 5 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI**: Bank Account Inquiry, kontrak bank code, dan daftar bank dinamis dari endpoint `/v1.0/bank/list` GDC; runtime sandbox belum dijalankan.
- Fase 6 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI; RUNTIME BELUM**: lifecycle withdrawal sudah terhubung ke submit/reconcile GDC dengan one-attempt claim dan status ambigu fail-closed; simulasi/runtime provider belum dijalankan.
- Fase 7 — **IMPLEMENTASI SOURCE/CONTRACT SELESAI; RUNTIME BELUM**: Transaction History List/Detail dibatasi untuk withdrawal, memakai pencarian ber-window tanggal dan maksimal 20 halaman, serta memvalidasi reference, tipe, nominal, currency, dan status sebelum settlement.
- Fase 8 — **OPERATIONAL READINESS SOURCE/CONTRACT SELESAI; AKTIVASI BELUM**: runbook activation/monitoring dan contract test fail-closed tersedia; production activation, scheduler, alert channel, dan runtime provider belum dilakukan.
- Fase 9 — **BELUM DIMULAI**: validasi runtime sandbox/staging, controlled pilot, konfigurasi alert operasional, dan evaluasi production payout menunggu credential provider, environment target, evidence Fase 8, serta approval Finance.

## 1. Kesimpulan audit

QRIS MPM Generator sudah berjalan pada alur checkout Sadesa. Pekerjaan berikutnya **bukan membuat QRIS MPM Generate baru**. `CheckoutPage.tsx` sudah mengirim `p_payment_channel: 'QRIS_MPM_GDC'` ke RPC `create_marketplace_checkout`, membatasi satu merchant dalam satu checkout, dan mengarahkan pembeli ke halaman pembayaran. `PaymentConfirmationPage.tsx` kemudian memanggil fungsi QRIS untuk membuat atau mengambil QR, melakukan Query Payment berkala, dan membaca status pembayaran dari order.

Komponen server QRIS juga sudah tersedia. `gdc-qris-mpm` menangani action `create` dan `status`, sedangkan `_shared/gdcSnap.ts` menangani Access Token B2B, RSA signature, HMAC signature, cache token, dan request HTTPS ke GDC. Worker `gdc-qris-reconcile` sudah menjadi tempat rekonsiliasi status QRIS dan settlement. Komponen-komponen tersebut harus dipakai sebagai jalur canonical.

Fondasi saldo internal juga sudah ada. `financial_transaction_events` mencatat event finansial QRIS, `post_qris_merchant_credit` menjembatani event settlement ke `payout_ledger`, dan RPC `get_my_financial_balance` serta `get_my_financial_transactions` dipakai oleh halaman statement merchant. Dengan demikian, Balance Inquiry GDC tidak boleh diperlakukan sebagai saldo merchant Sadesa. Balance Inquiry GDC adalah saldo account perusahaan/provider di GDC; saldo merchant berasal dari ledger internal Sadesa.

Fondasi payout sudah cukup lengkap, tetapi masih fail-closed. Database gate `earning_credit_enabled`, `withdrawal_requests_enabled`, dan `gdc_payout_enabled` default-nya tertutup. Adapter `gdc-payout` sudah memiliki Bank Account Inquiry, Transfer Bank, Transaction History List/Detail untuk rekonsiliasi transfer, serta status `NEEDS_REVIEW` untuk hasil provider yang ambigu. Aktivasi bertahap dan perbaikan kontrak harus dilakukan sebelum produksi.

## 2. Matriks kondisi repository

| Area | Kondisi audit | Komponen canonical | Keputusan implementasi |
|---|---|---|---|
| QRIS MPM Generate marketplace | **Sudah ada dan aktif di jalur checkout** | `CheckoutPage.tsx`, RPC `create_marketplace_checkout`, `gdc-qris-mpm` action `create` | Jangan dibuat ulang. Hanya uji regression dan sambungkan hasil settlement ke ledger yang sudah ada. |
| QRIS MPM Query Payment | **Sudah ada** | `gdc-qris-mpm` action `status`, `gdcQrisMpmApi.ts`, polling di `PaymentConfirmationPage.tsx` | Jangan membuat Edge Function/RPC baru. Periksa retry, expiry, rate limit, dan handoff ke worker. |
| QRIS settlement/reconciliation | **Sudah ada, perlu validasi integrasi end-to-end** | `gdc-qris-reconcile`, migration QRIS 149, settlement/credit RPC | Pastikan status PAID yang tervalidasi menghasilkan event finansial dan credit ledger tepat satu kali. |
| Financial event QRIS | **Sudah ada** | `financial_transaction_events`, trigger `capture_qris_financial_event()` | Jangan membuat tabel event baru. Perbaiki hanya jika hasil audit menemukan mismatch kolom/status atau event belum dipanggil oleh settlement aktual. |
| Saldo merchant internal | **Sudah ada** | `payout_ledger`, `get_my_financial_balance`, `get_my_payout_summary` | Gunakan sebagai sumber saldo merchant. Jangan mengganti dengan Balance Inquiry GDC. |
| Riwayat transaksi merchant | **Ada fondasi read-only** | `get_my_financial_transactions`, `MerchantFinancialStatementPage.tsx` | Lengkapi filter, pagination, label, dan keterhubungan dengan event settlement bila diperlukan; jangan membuat RPC riwayat kedua. |
| Komisi admin dinamis | **Sudah ada secara database** | `payout_commission_settings`, `payout_active_commission_rate()`, `payout_credit_ledger_entry()` | Gunakan migration final 160 sebagai kontrak. Rate harus disnapshot ke ledger dan tidak berubah untuk transaksi historis. |
| Credit merchant dari QRIS | **Ada, perlu dibuktikan pada alur settlement aktual** | `post_qris_merchant_credit()`, `gdc-qris-reconcile` | Pastikan worker memanggil bridge yang sama setelah event `SETTLED`; jangan menambah trigger credit kedua. |
| Balance Inquiry GDC | **Sudah tersedia pada source/contract; runtime belum** | Adapter `_shared/gdcSnap.ts` dan action `balance` pada `gdc-payout` | Tetap read-only untuk monitoring account GDC, bukan saldo merchant. Validasi provider ditunda ke staging/sandbox. |
| Bank Account Inquiry | **Implementasi source/contract selesai; runtime belum** | `gdc-payout` action `inquire`, endpoint `/v1.0/emoney/bank-account-inquiry` | Kode bank tiga digit divalidasi terhadap daftar bank dinamis GDC sebelum inquiry. |
| Bank list dan bank code | **Implementasi source/contract selesai; tidak ada katalog/tabel bank lokal** | GDC `GET /v1.0/bank/list`, `gdcGet`, `normalizeGdcBankOptions()` | UI mengambil daftar bank dari GDC; hanya kode tiga digit dan nama non-kosong yang ditampilkan. Kode tetap dikirim sebagai `beneficiaryBankCode`. |
| Transfer Bank | **Adapter source tersedia tetapi gated; sandbox belum divalidasi** | `gdc-payout` action `submit`, endpoint `/v1.0/emoney/transfer-bank` | Pertahankan one-attempt claim, inquiry sebelum transfer, fail-closed gate, dan larangan retry otomatis pada hasil ambigu. |
| Transaction History List/Detail | **Implementasi source/contract selesai; runtime provider belum** | `gdc-payout`, endpoint history list/detail | Jangan membuat adapter kedua. Bedakan history QRIS dari history withdrawal dan verifikasi field di sandbox sebelum aktivasi. |
| Withdrawal RPC contract | **Sudah ada dengan kontrak enam argumen final** | `create_payout_withdrawal(..., p_idempotency_key)` pada migration 155/yang paling akhir | Cocokkan frontend dengan signature canonical. Jangan menghidupkan overload lima argumen lama. |
| Withdrawal UI | **Implementasi source/contract Fase 6 selesai; transfer sandbox belum dijalankan** | `WithdrawalManager.tsx`, `AdminWithdrawalsPage.tsx` | Summary/riwayat berasal dari ledger internal; pilihan bank dinamis dari GDC; admin memakai submit/reconcile provider dan tidak dapat menandai PAID secara manual. |
| Activation controls | **Ada dan default tertutup** | `payout_operations_settings`, environment gates di `gdc-payout` | Buka bertahap setelah evidence staging. Tidak boleh dibuka hanya karena UI sudah tersedia. |

## 3. Alur QRIS existing yang harus dipertahankan

Alur canonical marketplace saat ini adalah:

1. Pembeli memilih item dari satu merchant. `CheckoutPage.tsx` menolak cart lintas merchant.
2. Client memanggil RPC `create_marketplace_checkout` dengan `p_payment_channel = 'QRIS_MPM_GDC'` dan `p_payment_method = 'TRANSFER'`.
3. Wrapper pada migration `150_20261121174000_qris_checkout_channel_binding.sql` memvalidasi channel, mengatur transaction-local configuration, lalu memanggil `create_marketplace_checkout_core`. Wrapper ini menetapkan deadline pembayaran tanpa menggandakan pembuatan order.
4. Pembeli diarahkan ke `PaymentConfirmationPage.tsx`.
5. Halaman tersebut memanggil `gdc-qris-mpm` action `create`. Edge Function membuat atau mengembalikan QR yang idempotent untuk order yang sama.
6. Saat pembayaran menunggu, halaman melakukan Query Payment dengan interval lima detik dan worker rekonsiliasi tetap menjadi sumber pemrosesan settlement yang tahan terhadap pembeli menutup halaman.
7. Setelah status provider tervalidasi, settlement existing memperbarui payment/order dan menghasilkan financial event melalui mapping QRIS yang sudah ada.
8. `post_qris_merchant_credit()` meneruskan event settlement ke `payout_ledger` secara idempotent. Setelah gate earning dibuka, `payout_credit_ledger_entry()` membuat credit gross dan debit commission dengan rate yang disnapshot.
9. Saldo dan statement merchant dibaca dari RPC yang sudah tersedia, bukan dari QR response atau Balance Inquiry GDC.

Tidak boleh ada `gdc-qris-mpm` kedua, generator QR baru di frontend, RPC checkout baru, tabel payment QRIS baru, trigger settlement kedua, atau polling flow baru yang bersaing dengan flow ini.

## 4. Fase implementasi berdasarkan gap nyata

### Fase 0 — Contract freeze dan inventory canonical — **SELESAI**

**Tujuan:** memastikan tim bekerja pada kontrak terakhir, bukan definisi historis yang tertimpa migration berikutnya.

**Pekerjaan:**

- Jadikan `manifest.json` dan urutan bootstrap sebagai daftar migration yang dijalankan.
- Tandai definisi final untuk `create_marketplace_checkout`, `create_payout_withdrawal`, `payout_credit_ledger_entry`, `get_my_financial_balance`, `get_my_financial_transactions`, dan RPC settlement.
- Pastikan hanya signature enam argumen `create_payout_withdrawal` yang diberi akses ke `authenticated`, termasuk `p_idempotency_key`.
- Audit deployment database aktual terhadap repository. Periksa apakah migration terbaru benar-benar sudah diterapkan.
- Jalankan contract tests yang sudah ada untuk checkout, QRIS, ledger, payout, RLS, dan security boundary.

**File yang dipakai:** `supabase/bootstrap/manifest.json`, migration 150, 155, 160, 162, 181, test contract yang sudah ada.

**Acceptance criteria:** tidak ada overload aktif yang membingungkan frontend; semua test contract lolos; deployment checksum/urutan migration terdokumentasi; belum ada perubahan bisnis atau pembukaan gate.

**Hasil pelaksanaan Fase 0:**

- Working tree source tetap bersih dan tidak ada migration, RPC, Edge Function, atau gate yang diubah.
- Contract test QRIS, checkout, payout, ledger, dan security lulus: 8 test file dan 55 test berhasil.
- `validate:migrations` dan `validate:db-bootstrap` lulus. Manifest repository memuat 408 source migration dalam 202 bundle; source migration 181 tercatat tepat satu kali dengan checksum yang sesuai.
- Database Supabase aktif memiliki signature checkout QRIS delapan argumen dengan `p_payment_channel`, signature withdrawal enam argumen dengan `p_idempotency_key`, serta overload withdrawal lima argumen tidak executable untuk `authenticated`.
- Database memiliki tabel, RPC, dan trigger financial mapping dari migration 181, termasuk `financial_transaction_events`, `get_my_financial_balance`, `get_my_financial_transactions`, `post_qris_merchant_credit`, dan trigger capture QRIS.
- Provenance mismatch terjelaskan: deployment memakai `supabase/bootstrap` yang dijalankan langsung melalui `psql`, sehingga objek bootstrap tidak otomatis masuk ke `supabase_migrations.schema_migrations`. Migration 181 tidak di-replay dan tidak ditambahkan manual ke tracking table.
- Semua activation gate tetap tertutup: `earning_credit_enabled = false`, `withdrawal_requests_enabled = false`, dan `gdc_payout_enabled = false`.

**Catatan blocker sebelum Fase 1:** validasi keseluruhan project masih menemukan tiga error TypeScript yang tidak terkait langsung dengan QRIS/payout. Error tersebut belum diperbaiki agar scope Fase 0 tidak melebar. Fase 1 hanya boleh dimulai setelah target environment dan evidence staging ditetapkan.

### Fase 1 — Regression QRIS checkout dan settlement, tanpa membuat QRIS baru — **IMPLEMENTASI GAP SELESAI**

**Tujuan:** membuktikan bahwa QRIS MPM Generate yang sudah ada benar-benar menghasilkan financial event dan credit path yang konsisten.

**Pekerjaan:**

- Uji satu order merchant dengan nominal, currency, expiry, partner reference, external ID, dan reference provider yang valid.
- Uji create berulang pada order yang sama untuk memastikan tidak membuat payment/provider request duplikat.
- Uji Query Payment untuk `PENDING`, `PAID`, `FAILED`, dan expiry.
- Uji worker ketika halaman pembayaran ditutup sebelum Query Payment selesai.
- Uji amount mismatch, reference mismatch, late payment, provider failure, dan retry worker.
- Pastikan hanya satu `financial_transaction_events` berstatus settlement yang valid dan hanya satu rangkaian ledger credit/commission yang tercatat.

**File yang dipakai:** `CheckoutPage.tsx`, `PaymentConfirmationPage.tsx`, `gdcQrisMpmApi.ts`, `gdc-qris-mpm/index.ts`, `gdc-qris-reconcile/index.ts`, migration 149 dan 181.

**Acceptance criteria:** checkout, Generate, Query, settlement, financial event, dan ledger dapat ditelusuri memakai satu order/reference; replay worker tidak menggandakan saldo; tidak ada generator atau tabel baru.

**Hasil pelaksanaan Fase 1 (implementasi source dan contract):**

- Ditemukan dan diperbaiki gap nyata pada `gdc-qris-mpm`: setelah `settle_gdc_qris_mpm_payment` berhasil, handler sekarang mencari event `SETTLED` untuk payment tersebut dan memanggil `post_qris_merchant_credit` yang sudah canonical.
- Jalur order yang sudah `PAID` juga menjalankan bridge yang sama saat status dibuka atau di-query ulang. Ini memberi retry alami untuk kegagalan sementara tanpa menambah worker, tabel, RPC, atau Edge Function baru.
- Bridge tetap idempotent karena memakai `post_qris_merchant_credit`/ledger contract existing; gate `earning_credit_enabled` tidak dibuka dan hasil gate tertutup tetap tidak membuat earning.
- Contract test QRIS/financial mapping/checkout/payment confirmation lulus: 5 file, 37 test. `validate:migrations`, `validate:db-bootstrap`, dan production build juga lulus.
- Full repository test belum seluruhnya lulus karena satu test existing di `src/lib/serviceSprint4PaidReviewCaseContract.test.ts` gagal terhadap migration service yang sudah ada: regex test mendeteksi kata `transfer` pada isi migration. Hasil full run: 278 file lulus, 1 file gagal, 1.255 test lulus, 27 skipped. Kegagalan ini tidak menyentuh file atau kontrak QRIS yang diubah dan tidak diperbaiki agar scope Fase 1 tidak melebar.
- Runtime GDC/staging belum dijalankan. Pembuktian end-to-end provider, replay worker, dan validasi ledger aktual tetap menjadi evidence sebelum Fase 2/aktivasi earning.

### Fase 2 — Read-only financial statement dan rekonsiliasi QRIS — **IMPLEMENTASI SOURCE/CONTRACT SELESAI**

**Tujuan:** membuat statement merchant dapat dipercaya sebelum saldo bisa ditarik.

**Pekerjaan:**

- Cocokkan `gross_settled`, `pending_review`, `available`, `held`, dan `paid_out` dengan ledger serta financial event.
- Pastikan event `REVIEW` tidak masuk saldo withdrawable.
- Pastikan statement hanya mengembalikan owner dari session merchant yang sedang login.
- Tambahkan pagination/filter UI bila dibutuhkan, dengan tetap memakai `get_my_financial_transactions(p_limit, p_offset)`.
- Verifikasi bahwa Transaction History List provider tidak dianggap sebagai saldo langsung. Jika history provider dibutuhkan untuk QRIS reconciliation, extend worker/adapter existing dan simpan hasil pada struktur existing; jangan membuat tabel history merchant baru.

**File yang dipakai:** `MerchantFinancialStatementPage.tsx`, `181_...qris_financial_mapping_and_balance.sql`, `gdc-qris-reconcile`, `gdcSnap.ts`.

**Acceptance criteria:** saldo statement sama dengan perhitungan ledger; event pending/review tidak dapat ditarik; merchant A tidak bisa membaca event merchant B; pagination tidak melampaui limit RPC.

**Hasil pelaksanaan Fase 2 (implementasi source dan contract):**

- Pull pertama dari `bonangpanjinur/Sadesa-fix` berhasil pada `main` commit `1d0fcc4f`; working tree bersih sebelum perubahan fase 2.
- Ditemukan mismatch pada `get_my_financial_balance()`: `gross_settled` menjumlahkan `net_amount`. Migration forward-only `196_20261127143000_qris_financial_statement_phase2.sql` memperbaikinya menjadi `gross_amount` untuk event `SETTLED`, sementara `REVIEW` tetap hanya masuk `pending_review` dan tidak masuk `available_rupiah`.
- Isolasi owner tetap memakai `payout_owner_for_session()` dan query transaksi canonical `get_my_financial_transactions(p_limit, p_offset)`; tidak ada tabel atau RPC riwayat baru.
- `MerchantFinancialStatementPage.tsx` sekarang memakai pagination server-side berbasis sentinel row (`PAGE_SIZE + 1`), tanpa count RPC baru atau pengambilan tak terbatas, serta menandai event `REVIEW` sebagai tidak dapat ditarik.
- Regression contract fase 2, QRIS financial mapping, dan JWT/RLS boundary lulus: 3 test file, 16 test. Production build lulus. Bootstrap validator lulus dengan 409 migration dalam 203 bundle; migration validator lulus dengan warning duplicate timestamp historis yang sudah ada. Lint lulus dengan 4 warning Fast Refresh pada artifact mockup yang tidak terkait perubahan ini.
- Runtime GDC/staging belum dijalankan. Tidak ada activation gate earning, withdrawal, atau GDC payout yang dibuka.

### Fase 3 — Komisi admin dinamis dan earning pilot — **IMPLEMENTASI SOURCE/CONTRACT SELESAI**

**Tujuan:** mengaktifkan earning hanya setelah perhitungan gross, komisi, dan net terbukti.

**Pekerjaan:**

- Halaman admin sekarang menulis snapshot baru ke `payout_commission_settings`, termasuk `rate_percent`, `effective_from`, `is_enabled`, dan `updated_by`; historical ledger tidak di-update.
- Migration final 160 menjadi basis satu credit gross dan satu commission debit negatif untuk owner yang sama, dengan snapshot `rate_percent` dan calculation pada setiap row.
- Regression contract mencakup rate 0%, rate normal, perubahan rate efektif berdasarkan tanggal, pembulatan rupiah deterministik, batas 0–100%, dan idempotensi key credit/commission.
- Contract QRIS tetap memakai `post_qris_merchant_credit()` sebagai bridge canonical dan earning gate `earning_credit_enabled` tetap `false`; tidak ada pilot atau deployment yang diaktifkan.
- Validasi: focused Fase 3/payout tests 18/18 lulus; production build lulus; bootstrap validator lulus dengan 409 migration dalam 203 bundle; migration validator lulus dengan warning duplicate timestamp historis; lint lulus dengan 4 warning Fast Refresh lama pada artifact mockup; full suite 1.265 lulus, 27 skipped, 1 gagal pada test lama `src/lib/serviceSprint4PaidReviewCaseContract.test.ts` karena regex mendeteksi kata `transfer` pada migration service yang sudah ada.

**File yang dipakai:** `160_...repair_payout_earning_commission_basis.sql`, `payout_commission_settings`, `payout_credit_ledger_entry`, `post_qris_merchant_credit`, dashboard/admin setting yang sudah ada.

**Acceptance criteria:** rate yang dipakai tersimpan di `payout_ledger.rate_percent` dan `calculation`; saldo owner = gross credit - commission debit; replay settlement tidak menambah earning; transaksi historis tidak berubah saat rate baru dibuat. Runtime staging/provider dan activation gate masih menjadi pekerjaan Fase 8.

### Fase 4 — Balance Inquiry GDC sebagai monitoring provider — **IMPLEMENTASI SOURCE/CONTRACT SELESAI**

**Tujuan:** menambahkan observabilitas saldo account GDC tanpa mencampurnya dengan saldo merchant.

**Pekerjaan:**

- Balance Inquiry ditambahkan pada adapter GDC existing `gdc-payout` menggunakan Access Token B2B dan signing shared `gdcSnap.ts`; tidak dibuat Edge Function provider kedua.
- Action `balance` memakai boundary admin yang sudah ada, timeout shared 12 detik, dan tidak memerlukan `withdrawal_id`; action payout transfer tetap memakai gate existing.
- Response provider harus `2001100`, account number harus cocok, currency harus `IDR`, dan nominal harus whole-rupiah non-negatif; respons invalid/error menjadi `502` fail-closed.
- Tidak ada tabel monitoring baru; endpoint mengembalikan data operasional ternormalisasi saja, tanpa credential atau raw response sensitif.
- Response hanya berisi account number masked, balance type, `balance_rupiah`, dan currency; tidak menyentuh `payout_ledger`, `available_rupiah`, atau RPC saldo merchant.
- Contract test Fase 4 lulus 34/34 bersama adapter/reconcile tests. Dokumentasi GDC mengonfirmasi endpoint `/v1.0/balance-inquiry` dan response code `2001100`; runtime sandbox/provider belum dijalankan.

**File yang dipakai:** `_shared/gdcSnap.ts`, Edge Function existing yang dipilih setelah inventory, test adapter GDC.

**Acceptance criteria:** response sukses `2001100` tervalidasi; currency dan nominal diperiksa; kegagalan/timeout fail-closed; saldo merchant UI tetap berasal dari `payout_ledger`/RPC internal. Terpenuhi pada level source/contract; verifikasi runtime provider ditunda ke staging/production activation plan.

### Fase 5 — Bank Account Inquiry dan kontrak bank code — **IMPLEMENTASI SOURCE/CONTRACT SELESAI; RUNTIME BELUM**

**Tujuan:** memastikan rekening tujuan benar sebelum withdrawal diproses.

**Pekerjaan:**

- Ubah pilihan bank pada `WithdrawalManager.tsx` agar value yang dikirim adalah bank code tiga digit, sedangkan label tetap nama bank.
- Jangan membuat tabel/katalog bank lokal. Ambil daftar bank secara dinamis dari endpoint resmi GDC `/v1.0/bank/list`.
- Pastikan `gdc-payout` tetap menolak provider yang bukan kode tiga digit.
- Tambahkan langkah inquiry sebelum withdrawal berstatus siap transfer, lalu tampilkan nama rekening hasil GDC untuk dikonfirmasi merchant/admin.
- Cocokkan nama hasil inquiry dengan destination name secara normalisasi yang sama dengan adapter.

**File yang dipakai:** `WithdrawalManager.tsx`, `gdc-payout/index.ts`, `162_...gdc_payout_transfer_adapter.sql`.

**Acceptance criteria:** BCA, BNI, dan bank lain mengirim kode yang benar; inquiry sukses hanya jika account number, bank code, dan nama beneficiary tervalidasi; input nama bank lama tidak dapat lolos ke provider.

**Hasil pelaksanaan Fase 5 (implementasi source dan contract):**

- `WithdrawalManager.tsx` tidak lagi memakai `GDC_BANKS` atau katalog bank hardcoded. UI memanggil action `bank_list` pada `gdc-payout` dan menampilkan hasil normalisasi GDC.
- `gdc-payout` memanggil `GET /v1.0/bank/list` dengan signed GET SNAP, memvalidasi response code `200B000`, dan hanya menerima item dengan kode tiga digit serta nama non-kosong.
- Bank Account Inquiry memvalidasi `destination_provider` terhadap daftar bank GDC terbaru sebelum mengirim `beneficiaryBankCode`; inquiry tetap memeriksa account number, bank code, dan beneficiary name.
- Katalog server hardcoded `supabase/functions/_shared/gdcBankCatalog.ts` dihapus. Tidak ada tabel daftar bank baru yang dibuat.
- Contract test dynamic bank list, adapter payout, dan UI sebelumnya lulus **19/19**; validasi terpisah terbaru untuk Balance Inquiry dan bank catalog lulus **7/7**. Production build lulus; lint lulus dengan 4 warning Fast Refresh lama pada artifact mockup.
- Runtime credential/provider GDC sandbox belum tersedia untuk pengujian langsung; Fase 5 dinyatakan selesai hanya pada level source/contract, bukan sebagai aktivasi payout.

### Fase 6 — Withdrawal sandbox dengan Transfer Bank — **IMPLEMENTASI SOURCE/CONTRACT SELESAI; RUNTIME BELUM**

**Tujuan:** menguji payout end-to-end tanpa membuka transfer produksi.

**Pekerjaan:**

- Pastikan request merchant memakai kontrak RPC enam argumen dengan `p_idempotency_key`.
- Pastikan request membuat hold pada ledger dan tidak dapat menghabiskan saldo yang sama dua kali.
- Admin memproses lifecycle yang sudah tersedia: `PENDING` → `APPROVED` → `PROCESSING`.
- `gdc-payout` melakukan inquiry ulang tepat sebelum submit.
- `gdc_payout_claim_transfer()` membuat satu attempt saja; Transfer Bank dikirim satu kali untuk partner reference yang sama.
- Simulasikan response sukses, pending, failed, timeout, response tidak lengkap, amount mismatch, dan reference mismatch.

**File yang dipakai:** `WithdrawalManager.tsx`, `create_payout_withdrawal`, `process_payout_withdrawal`, `gdc-payout/index.ts`, migration 155 dan 162.

**Acceptance criteria:** nominal di-hold saat request; tidak ada submit tanpa inquiry; timeout menjadi `NEEDS_REVIEW`, bukan retry otomatis; status `PAID` hanya boleh setelah rekonsiliasi sukses; saldo dan hold konsisten setelah sukses/gagal.

**Hasil pelaksanaan Fase 6 (implementasi source dan contract):**

- `WithdrawalManager.tsx` tetap memakai kontrak RPC enam argumen dengan `p_idempotency_key`; request withdrawal membuat hold melalui RPC server-authoritative yang sudah canonical.
- `AdminWithdrawalsPage.tsx` sekarang menghubungkan lifecycle `APPROVED` → `PROCESSING` ke action `submit` pada `gdc-payout`, sehingga inquiry rekening dilakukan ulang sebelum transfer dan provider hanya dapat diklaim satu kali.
- Tombol manual `Tandai dibayar` dan retry otomatis dihapus. Admin memakai action `reconcile` untuk memeriksa history provider; status `PAID` hanya ditetapkan oleh rekonsiliasi sukses di server.
- Hasil `PENDING`, `FAILED`, timeout, response tidak lengkap, amount mismatch, reference mismatch, dan status provider ambigu tetap fail-closed atau masuk `NEEDS_REVIEW`; tidak ada automatic resubmit.
- Regression contract Fase 5–6 sebelumnya lulus **42/42**; validasi terpisah terbaru untuk adapter, sandbox helper, migration safety, dan UI lulus **35/35**. Production build lulus; lint lulus dengan 4 warning Fast Refresh lama pada artifact mockup yang tidak terkait perubahan ini.
- Runtime credential/provider GDC sandbox belum tersedia untuk pengujian langsung. Karena itu acceptance end-to-end provider dan pembukaan gate payout belum dianggap selesai.

### Fase 7 — Transaction History List/Detail untuk rekonsiliasi provider — **IMPLEMENTASI SOURCE/CONTRACT SELESAI; RUNTIME BELUM**

**Tujuan:** menjadikan history provider sebagai fallback rekonsiliasi, bukan sebagai sumber saldo merchant.

**Pekerjaan:**

- Pertahankan adapter history list/detail yang sudah ada di `gdc-payout`.
- Gunakan partner reference, provider reference, tanggal, tipe transaksi, nominal, dan status sebagai kunci pencarian yang ketat.
- Batasi jendela tanggal dan jumlah halaman seperti implementasi existing; jangan melakukan pencarian tanpa batas.
- Bedakan transaksi withdrawal dari transaksi pembayaran QRIS. Jangan menggabungkan keduanya ke satu saldo tanpa mapping business source yang eksplisit.
- Untuk QRIS, gunakan Query Payment sebagai jalur normal dan Transaction History sebagai fallback/reconciliation ketika query tidak cukup, setelah kontrak GDC dan mapping field diverifikasi di sandbox.

**Acceptance criteria:** setiap hasil history yang diterima cocok pada reference, tipe, nominal, currency, dan status; hasil ambigu masuk review; tidak ada automatic resubmit transfer; history tidak menciptakan credit ledger kedua.

**Hasil pelaksanaan Fase 7 (implementasi source dan contract):**

- Adapter `gdc-payout` mempertahankan Transaction History List/Detail sebagai fallback rekonsiliasi withdrawal, bukan sebagai sumber saldo merchant dan bukan sebagai jalur submit baru.
- History List dibatasi pada tanggal transaksi attempt, `pageSize` 25, maksimal 20 halaman, dan `type: "WITHDRAWAL"`; kandidat harus cocok dengan partner reference sebelum detail diambil.
- History Detail divalidasi terhadap partner reference, provider reference, tipe `WITHDRAWAL`, currency `IDR`, nominal rupiah, dan status provider. Status tidak dikenal, reference mismatch, atau amount mismatch masuk `NEEDS_REVIEW`.
- Rekonsiliasi hanya memanggil RPC payout canonical dan tidak memanggil `post_qris_merchant_credit` atau membuat credit ledger QRIS kedua. Transfer tidak pernah di-submit ulang dari jalur history.
- Validasi terpisah terbaru untuk kontrak Transaction History List/Detail lulus **4/4**; seluruh regression contract Fase 5–7 lulus **46/46**. Production build lulus; lint lulus dengan 4 warning Fast Refresh lama pada artifact mockup yang tidak terkait perubahan ini.
- Runtime credential/provider GDC sandbox belum tersedia untuk memverifikasi field provider secara langsung. Karena itu validasi sandbox dan activation gate tetap menjadi pekerjaan Fase 8.

**Validasi ulang terpisah Fase 5–7 (27 November 2026):**

- Fase 5: `gdcBalanceInquiry.contract.test.ts` dan `gdcBankCatalog.contract.test.ts` — **2 file, 7/7 test lulus**.
- Fase 6: `gdcPayoutAdapter.contract.test.ts`, `gdcPayoutSandbox.test.ts`, `payoutOperationsSafetyMigration.contract.test.ts`, dan `payoutUiMigration.contract.test.ts` — **4 file, 35/35 test lulus**.
- Fase 7: `gdcPayoutHistory.contract.test.ts` — **1 file, 4/4 test lulus**.
- Total validasi terpisah Fase 5–7 — **7 file, 46/46 test lulus**. Working tree bersih dan `HEAD` sama dengan `origin/main` pada `2c96fc39` sebelum artefak Fase 8 ditambahkan.
- Validasi ini membuktikan kontrak source/migration/UI dan helper lokal. Uji runtime terhadap endpoint provider GDC sandbox/staging, credential, signature, response nyata, serta activation gate belum dilakukan.

### Fase 8 — Production activation dan monitoring — **OPERATIONAL READINESS SOURCE/CONTRACT SELESAI; AKTIVASI BELUM**

**Tujuan:** membuka layanan secara bertahap setelah staging evidence lengkap.

**Pekerjaan:**

- Review evidence seluruh fase oleh admin/finance.
- Aktifkan earning lebih dahulu, lalu withdrawal request, kemudian GDC payout submission.
- Pastikan base URL, credential, origin, dan environment flag production benar.
- Tetapkan dashboard untuk pending review, amount mismatch, reference mismatch, provider timeout, unresolved attempt, dan reconciliation age.
- Siapkan runbook untuk `NEEDS_REVIEW`: larangan retry, pencarian history, keputusan manual, dan eskalasi provider.

**Acceptance criteria:** tidak ada gate produksi yang aktif tanpa bukti sandbox/staging; production submission tetap diblokir jika `GDC_PAYOUT_LIVE_APPROVED` belum eksplisit; setiap payout memiliki partner reference, attempt, hasil inquiry, dan hasil rekonsiliasi yang dapat diaudit.

**Hasil pelaksanaan Fase 8 (operational readiness source/contract):**

- Runbook `docs/operations/gdc-payout-activation-runbook.md` ditambahkan dengan urutan gate bertahap, checklist evidence, indikator monitoring, query agregat admin/DBA, prosedur `NEEDS_REVIEW`, rollback, dan stop conditions.
- Runbook secara eksplisit melarang automatic resubmit, credit ledger QRIS kedua, bypass database guard, dan pembukaan seluruh gate sekaligus.
- Contract test `src/test/payoutPhase8Activation.contract.test.ts` memastikan tiga gate database default `false`, submit membutuhkan `GDC_PAYOUT_SUBMIT_ENABLED=true`, live production membutuhkan `GDC_PAYOUT_LIVE_APPROVED=true`, serta monitoring/runbook mencakup mismatch, unresolved status, reconciliation age, dan safe review flow.
- Contract test Fase 8 lulus **4/4**; regression suite gabungan Fase 5–8 lulus **8 file, 50/50 test**. Production build lulus; lint lulus tanpa error dengan 4 warning Fast Refresh lama pada artifact mockup. Tidak ada gate, credential, scheduler, alert channel, atau provider runtime yang diaktifkan oleh perubahan ini.
- Production activation tetap tertunda sampai evidence sandbox/staging, konfigurasi environment, approval Finance, scheduler/alert channel, dan owner on-call tersedia.

### Fase 9 — Runtime validation, controlled pilot, dan operasi berkelanjutan — **BELUM DIMULAI**

**Tujuan:** membuktikan perilaku provider dan kesiapan operasional di environment nyata secara bertahap, tanpa membuka production payout sebelum evidence dan approval lengkap.

**Prasyarat mulai:** credential GDC sandbox/staging yang sah, environment target yang dapat diakses, mapping account/provider yang disetujui, owner Finance dan engineering on-call, scheduler/alert channel, serta persetujuan untuk menjalankan test transaction yang dapat direkonsiliasi.

**Pekerjaan:**

- Menjalankan validasi GDC sandbox/staging untuk bank list, account inquiry, Balance Inquiry read-only, Transfer Bank, Transaction History List/Detail, dan reconciliation menggunakan credential resmi.
- Menguji skenario success, pending, failed, timeout, response incomplete, amount mismatch, reference mismatch, currency/type mismatch, dan unknown provider status.
- Membuktikan bahwa setiap payout memiliki satu partner reference, maksimal satu provider attempt, hasil inquiry, hasil history/detail, dan hasil reconciliation yang dapat diaudit.
- Menguji idempotency, hold/release ledger, status `PAID`, status `NEEDS_REVIEW`, serta memastikan tidak ada automatic resubmit atau credit ledger QRIS kedua.
- Mengonfigurasi dan menguji scheduler monitoring serta alert channel untuk `NEEDS_REVIEW`, provider timeout, mismatch, failed transfer, reconciliation age, dan backlog.
- Menjalankan earning pilot dan withdrawal request pilot secara terbatas sesuai urutan gate; transfer production tetap tertutup sampai review evidence.
- Menyusun laporan pilot harian/mingguan, incident timeline, owner, SLA, escalation provider, dan keputusan go/no-go.

**Acceptance criteria:** seluruh skenario provider sandbox/staging memiliki evidence yang aman dan dapat ditelusuri; monitoring mengirim alert uji ke channel yang disetujui; tidak ada duplicate attempt atau duplicate ledger; kasus ambigu tetap `NEEDS_REVIEW`; Finance menyetujui hasil pilot; dan production payout hanya dapat dibuka setelah `GDC_PAYOUT_SUBMIT_ENABLED=true`, `gdc_payout_enabled=true`, konfigurasi production benar, serta `GDC_PAYOUT_LIVE_APPROVED=true` melalui persetujuan eksplisit.

**Status awal:** belum dimulai. Fase 9 tidak boleh diklaim selesai berdasarkan contract test saja; runtime provider, scheduler, alert channel, controlled pilot, dan approval harus dibuktikan pada environment target.

## 5. Komponen yang tidak boleh dibuat ulang

Komponen berikut ditetapkan sebagai canonical dan tidak boleh diduplikasi:

- `src/pages/CheckoutPage.tsx` sebagai entry point checkout marketplace.
- `src/pages/PaymentConfirmationPage.tsx` sebagai UI QRIS/payment confirmation.
- `src/lib/gdcQrisMpmApi.ts` sebagai client frontend QRIS.
- `supabase/functions/gdc-qris-mpm/index.ts` sebagai Edge Function Generate/Query QRIS MPM.
- `supabase/functions/_shared/gdcSnap.ts` sebagai adapter Access Token B2B dan request signing GDC.
- `supabase/functions/gdc-qris-reconcile/index.ts` sebagai worker settlement/reconciliation QRIS.
- `gdc_qris_mpm_payments` sebagai tabel payment QRIS marketplace.
- `financial_transaction_events` sebagai mapping event finansial QRIS.
- `payout_ledger` sebagai ledger saldo internal merchant/courier.
- `payout_withdrawals`, `payout_withdrawal_events`, dan `gdc_payout_transfer_attempts` sebagai lifecycle withdrawal dan attempt provider.
- `create_marketplace_checkout`, `post_qris_merchant_credit`, `get_my_financial_balance`, `get_my_financial_transactions`, `get_my_payout_summary`, dan `create_payout_withdrawal` sebagai RPC canonical yang sudah tersedia.
- `supabase/functions/gdc-payout/index.ts` sebagai adapter inquiry, transfer, history, dan reconciliation payout.

Migration baru hanya boleh dibuat jika audit menemukan perubahan kontrak yang benar-benar diperlukan. Migration tersebut harus forward-only, memakai nama/kontrak canonical terakhir, dan tidak mendefinisikan ulang fungsi lama dengan signature ambigu.

## 6. Urutan activation gates

Urutan pembukaan fitur yang disarankan adalah:

1. **Read-only audit:** seluruh gate earning, withdrawal, dan GDC payout tetap `false`. Checkout QRIS dan statement boleh diuji.
2. **Read-only reconciliation:** worker boleh membaca Query/History dan membuat hasil review internal, tetapi belum membuat saldo withdrawable baru jika evidence belum disetujui.
3. **Earning pilot:** buka `earning_credit_enabled` untuk merchant pilot. Validasi gross, commission, net, idempotency, dan statement.
4. **Withdrawal request pilot:** buka `withdrawal_requests_enabled`. Merchant dapat membuat request dan hold internal; transfer provider masih belum otomatis.
5. **Bank inquiry sandbox:** uji mapping bank code dan nama beneficiary pada environment sandbox.
6. **GDC payout sandbox:** buka `gdc_payout_enabled` dan environment submit sandbox. Uji Transfer Bank serta semua status ambiguity.
7. **Controlled production:** earning dan withdrawal dibuka terbatas, dengan monitoring manual dan runbook review.
8. **Production payout:** hanya setelah `GDC_PAYOUT_SUBMIT_ENABLED=true`, `gdc_payout_enabled=true`, base URL/credential production benar, dan `GDC_PAYOUT_LIVE_APPROVED=true` melalui persetujuan eksplisit.

Tidak ada fase yang boleh mengaktifkan semua gate sekaligus. `NEEDS_REVIEW` harus diperlakukan sebagai status final sementara yang memblokir resubmit sampai rekonsiliasi atau keputusan manual selesai.

## 7. Prioritas pemeriksaan sebelum implementasi dimulai

Prioritas pertama adalah memastikan database deployment memakai signature final `create_payout_withdrawal` yang menerima `p_idempotency_key` dan tidak mengekspos overload lama. Prioritas kedua adalah memperbaiki mismatch bank name-to-code pada UI sebelum sandbox payout, karena adapter saat ini memang fail-closed untuk provider yang bukan tiga digit.

Prioritas ketiga adalah membuktikan bahwa worker QRIS existing memanggil financial event dan merchant credit tepat satu kali setelah settlement. Prioritas keempat adalah memisahkan secara eksplisit tiga konsep saldo: saldo provider GDC dari Balance Inquiry, saldo internal merchant dari `payout_ledger`, dan event/history provider untuk rekonsiliasi.

Sebelum semua bukti tersebut tersedia, jangan mengubah source code, membuat migration baru, membuka gate payout, atau menganggap QRIS checkout perlu dibangun ulang.

## Referensi repository dan dokumentasi

- [CheckoutPage.tsx](/home/ubuntu/work-sadesa-fix/src/pages/CheckoutPage.tsx)
- [PaymentConfirmationPage.tsx](/home/ubuntu/work-sadesa-fix/src/pages/PaymentConfirmationPage.tsx)
- [gdcQrisMpmApi.ts](/home/ubuntu/work-sadesa-fix/src/lib/gdcQrisMpmApi.ts)
- [gdc-qris-mpm Edge Function](/home/ubuntu/work-sadesa-fix/supabase/functions/gdc-qris-mpm/index.ts)
- [gdc-qris-reconcile worker](/home/ubuntu/work-sadesa-fix/supabase/functions/gdc-qris-reconcile/index.ts)
- [gdcSnap adapter](/home/ubuntu/work-sadesa-fix/supabase/functions/_shared/gdcSnap.ts)
- [gdc-payout Edge Function](/home/ubuntu/work-sadesa-fix/supabase/functions/gdc-payout/index.ts)
- [Migration 150 — QRIS checkout channel binding](/home/ubuntu/work-sadesa-fix/supabase/bootstrap/150_20261121174000_qris_checkout_channel_binding.sql)
- [Migration 155 — payout safety gates](/home/ubuntu/work-sadesa-fix/supabase/bootstrap/155_20261123160000_payout_operations_safety_gates.sql)
- [Migration 160 — final commission basis](/home/ubuntu/work-sadesa-fix/supabase/bootstrap/160_20261124070000_repair_payout_earning_commission_basis.sql)
- [Migration 162 — GDC payout transfer adapter](/home/ubuntu/work-sadesa-fix/supabase/bootstrap/162_20261124080000_gdc_payout_transfer_adapter.sql)
- [Migration 181 — QRIS financial mapping and balance](/home/ubuntu/work-sadesa-fix/supabase/bootstrap/181_20261125070000_qris_financial_mapping_and_balance.sql)
- [Laporan riset Neo/GDC dan mapping awal](/home/ubuntu/neo-gdc-sadesa-mapping.md)
- [Dokumentasi Neo/GDC] (https://neo-docs.gdc.co.id/documentation)
