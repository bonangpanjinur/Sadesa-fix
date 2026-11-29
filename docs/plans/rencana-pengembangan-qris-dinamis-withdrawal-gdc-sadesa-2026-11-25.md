# Rencana Pengembangan QRIS Dinamis, Ledger Keuangan, dan Withdrawal Merchant Sadesa

**Tanggal:** 25 November 2026  
**Repository:** `bonangpanjinur/Sadesa-fix`  
**Project Supabase:** Sadesa (`xqdbnlcvboelvkdotilj`)  
**Status awal:** fondasi tersedia, fitur finansial belum aktif end-to-end.

## Tujuan produk

Sadesa harus dapat mencatat transaksi QRIS Dinamis secara otomatis dan dapat direkonstruksi, menampilkan saldo merchant yang konsisten antara merchant dan admin, serta menyediakan withdrawal ke rekening merchant melalui proses yang aman, idempotent, terverifikasi, dan dapat direkonsiliasi dengan Neo/GDC.

Alur target:

```text
Buat QRIS Dinamis
  -> Pembayaran pelanggan
  -> Callback atau status query GDC
  -> Validasi nominal, currency, merchant, dan reference
  -> Settlement final
  -> Entry ledger merchant
  -> Saldo available / pending / held
  -> Merchant mengajukan withdrawal
  -> Hold saldo
  -> Admin approval dan maker-checker
  -> Inquiry rekening
  -> Transfer GDC
  -> Callback atau query transfer
  -> Rekonsiliasi
  -> PAID atau NEEDS_REVIEW
```

## Inventaris: apa yang sudah ada

### QRIS Dinamis

Sadesa sudah memiliki dua alur QRIS MPM:

- Marketplace lama: `gdc_qris_mpm_payments` pada `supabase/bootstrap/134_20261101143000_gdc_qris_mpm_checkout.sql`.
- Service marketplace: `service_qris_mpm_payments` pada `supabase/bootstrap/174_20261124193000_service_qris_mpm_payments.sql`.

Keduanya sudah menyimpan sebagian identitas penting provider, termasuk partner reference, external/provider reference, nominal, currency, QR content, status, response code, dan waktu pembayaran.

Settlement service sudah memiliki guard untuk nominal, currency, reference, payment window, fee snapshot, payout snapshot, dan idempotency. Settlement yang tidak cocok diarahkan ke `PAID_REVIEW`, bukan langsung dianggap sukses.

### Payout ledger

Migration `153_20261123143000_payout_ledger_foundation.sql` sudah menyediakan:

- `payout_ledger`;
- `payout_withdrawals`;
- `payout_withdrawal_events`;
- ringkasan saldo;
- status withdrawal;
- hold, release, dan debit final.

Migration `155_20261123160000_payout_operations_safety_gates.sql` sudah menyediakan:

- idempotency key withdrawal;
- row lock untuk mencegah double spending;
- snapshot fee;
- gate earning dan withdrawal;
- entry credit merchant untuk order yang memenuhi syarat;
- release hold untuk rejection/cancellation;
- debit final saat PAID.

### Admin dan maker-checker

Migration `160_20261123200000_service_provider_payout_controls.sql` sudah menyediakan kontrol payout service:

- destination payout tersimpan sebagai snapshot privat;
- destination hanya dapat dibuka melalui audited reveal;
- approval, processing, transfer, dan reconciliation dipisah;
- admin yang menyetujui tidak boleh menjadi admin yang memulai proses berikutnya;
- status payout memiliki lifecycle yang jelas;
- event payout masuk ke service ledger.

### Adapter GDC

Migration `162_20261124080000_gdc_payout_transfer_adapter.sql` sudah menyediakan fondasi server-side:

- satu transfer attempt per withdrawal;
- partner reference unik;
- status `SUBMITTING`, `SUBMITTED`, `SUCCEEDED`, `FAILED`, `NEEDS_REVIEW`;
- pencocokan nominal dan provider reference;
- penahanan status ambigu;
- finalisasi ledger secara idempotent.

## Inventaris: apa yang belum ada atau belum selesai

### 1. QRIS belum menjadi sumber ledger merchant secara konsisten

Transaksi QRIS sudah disimpan pada tabel payment, tetapi belum seluruh jalur marketplace dan service memiliki mapping canonical yang sama ke ledger merchant. Settlement service menulis service transaction ledger, sementara payout merchant menggunakan `payout_ledger`. Dua ledger tersebut belum dipresentasikan sebagai satu financial statement yang sama.

### 2. Callback dan reconciliation worker belum lengkap

Belum ada bukti worker production yang:

- menerima callback QRIS dan withdrawal;
- memverifikasi signature;
- menyimpan event callback secara idempotent;
- mengulang query status jika callback hilang;
- mengambil transaction history GDC dengan pagination dan batas window provider;
- menandai mismatch sebagai `NEEDS_REVIEW`;
- menyimpan evidence provider yang aman tanpa secret.

### 3. Merchant earning masih fail-closed

Konfigurasi saat audit:

```text
earning_credit_enabled      = false
withdrawal_requests_enabled = false
gdc_payout_enabled          = false
```

Akibatnya, merchant belum memperoleh saldo withdrawable dari transaksi baru dan request withdrawal belum dapat dibuat secara operasional.

### 4. Transfer GDC belum dihubungkan ke API provider

Adapter database sudah ada, tetapi belum ada implementasi final untuk:

- access token dan signature GDC;
- bank account inquiry;
- transfer bank/disbursement;
- callback withdraw;
- status inquiry;
- retry dan timeout policy;
- secret management untuk sandbox dan production.

### 5. Saldo legacy belum menjadi satu sumber kebenaran

Kolom seperti `merchants.available_balance`, `pending_balance`, dan `total_withdrawn` masih ada. Model baru memakai `payout_ledger`, sehingga UI harus berhenti memakai kolom legacy sebagai sumber utama. Saldo perlu dibaca dari ledger dengan pemisahan available, pending/float, held, dan paid out.

### 6. Runtime evidence belum lengkap

Validasi JWT admin dan authenticated non-admin belum dilakukan. Belum ada staging fixture untuk callback, duplicate event, amount mismatch, withdrawal gagal, transfer ambiguous, dan concurrent withdrawal.

## Rencana pengembangan per fase

## Fase 0 — Keputusan keuangan dan kontrak bisnis

**Tujuan:** menetapkan aturan sebelum menyalakan kode finansial.

Lengkapi keputusan berikut:

- siapa penerima payout: merchant marketplace, provider jasa, atau keduanya;
- apakah saldo dapat ditarik langsung setelah QRIS PAID atau menunggu settlement/reconciliation;
- fee platform dan fee withdrawal;
- minimum/maksimum withdrawal;
- reserve untuk refund, chargeback, dispute, dan late settlement;
- cut-off dan SLA transfer;
- destination yang diizinkan: bank saja atau e-wallet juga;
- siapa admin approver, processor, dan reconciler;
- kebijakan transaksi gagal atau provider tidak menjawab;
- aturan pembukuan saat fee ditanggung merchant atau platform.

**Output:** finance policy versioned, status lifecycle, dan approval tertulis.

## Fase 1 — Canonical financial event model

**Tujuan:** membuat setiap pembayaran dan payout dapat ditelusuri dari sumber sampai saldo.

Tambahkan atau sempurnakan mapping server-side yang menyimpan:

- `merchant_id` atau `provider_id`;
- `order_id` atau `request_id`;
- channel `QRIS_MPM_GDC`;
- `partner_reference_no`;
- `provider_reference_no`;
- `external_id`;
- gross amount;
- provider fee;
- platform fee;
- merchant/provider net amount;
- currency;
- settlement status;
- source table dan source ID;
- idempotency key;
- created/settled/reconciled timestamps.

Entry payout tidak boleh dibuat saat QR baru dibuat. Entry hanya boleh dibuat setelah settlement tervalidasi. Semua entry harus memiliki idempotency key deterministik.

**Acceptance criteria:** satu transaksi QRIS tidak dapat menghasilkan dua credit; setiap credit dapat menunjuk balik ke payment record; mismatch masuk review queue; historical backfill tidak berjalan otomatis.

## Fase 2 — QRIS callback, query, dan history reconciliation

**Tujuan:** mencatat pembayaran secara otomatis walaupun callback terlambat, duplikat, atau hilang.

Implementasikan server-side worker/Edge Function dengan fungsi:

1. menerima callback QRIS dari GDC;
2. memverifikasi header, timestamp, signature, dan partner identity;
3. menyimpan callback event sebelum processing;
4. melakukan dedup berdasarkan provider reference, partner reference, external ID, dan payload hash;
5. memvalidasi nominal, currency, merchant, order/request, dan expiry;
6. menjalankan settlement transaction atomik;
7. menjalankan status query untuk transaksi `PENDING`, timeout, atau callback ambigu;
8. mengambil transaction history dengan page size dan date window sesuai batas Neo/GDC;
9. mengarahkan mismatch ke `NEEDS_REVIEW`;
10. menyimpan evidence yang sudah direduksi dari credential dan data sensitif.

**Acceptance criteria:** callback duplicate idempotent; callback out-of-order tidak merusak state; query dapat menyelesaikan callback yang hilang; nominal mismatch tidak mengkredit saldo; semua transaksi memiliki provider reference atau status review eksplisit.

## Fase 3 — Ledger dan balance view merchant/admin

**Tujuan:** merchant dan admin melihat angka yang sama dari sumber data yang sama.

Bangun read model atau RPC yang mengembalikan:

- available balance;
- pending/float balance;
- held balance;
- paid-out total;
- gross received;
- platform/provider fee;
- refund/dispute reserve;
- withdrawal fee;
- net withdrawable;
- daftar transaksi dengan filter tanggal/status/channel;
- referensi QRIS dan withdrawal yang dapat dicocokkan.

Gunakan `payout_ledger` sebagai sumber saldo withdrawable. Jangan lagi menghitung saldo baru dari kolom legacy merchant setelah ledger aktif.

**Acceptance criteria:** dashboard merchant dan admin memakai formula dan RPC yang sama; setiap angka punya periode dan currency; total ledger dapat direkonsiliasi dengan payment records; private payout destination tidak bocor melalui select biasa atau realtime payload.

## Fase 4 — Merchant withdrawal request

**Tujuan:** merchant dapat mengajukan withdrawal tanpa double spending.

Sempurnakan flow yang sudah ada:

- merchant hanya dapat memilih destination miliknya;
- gunakan bank account inquiry sebelum transfer;
- simpan destination snapshot dengan masking pada listing;
- wajibkan idempotency key dari client yang aman;
- lock owner row sebelum menghitung saldo;
- buat hold ledger atomik;
- snapshot fee, minimum, maksimum, dan policy version;
- batasi satu atau lebih withdrawal concurrent sesuai kebijakan;
- sediakan cancel hanya pada status yang diizinkan;
- tampilkan estimasi fee dan transfer amount sebelum submit.

**Acceptance criteria:** retry network tidak membuat withdrawal kedua; saldo kurang ditolak; dua request concurrent tidak dapat menghabiskan saldo yang sama; fee policy historis tidak berubah; hold selalu memiliki release atau paid outcome.

## Fase 5 — Admin operations dan maker-checker

**Tujuan:** admin dapat mengelola antrean withdrawal dengan audit yang kuat.

Lengkapi panel admin dengan:

- filter status, umur, merchant, bank, dan nominal;
- approval terpisah dari processing;
- audited reveal untuk destination;
- inquiry result dan mismatch warning;
- catatan wajib untuk reject, fail, retry, dan manual review;
- transfer reference dan bukti transfer;
- reconciliation reference;
- operator, waktu, dan event history;
- kill switch untuk menghentikan withdrawal baru;
- alert untuk status `NEEDS_REVIEW` dan SLA terlewati.

**Acceptance criteria:** admin yang sama tidak dapat menyetujui dan merekonsiliasi transaksi yang sama bila policy melarangnya; setiap perubahan status punya actor dan timestamp; private data hanya terlihat setelah audited reveal.

## Fase 6 — Integrasi payout Neo/GDC di sandbox

**Tujuan:** menghubungkan adapter Sadesa dengan API GDC tanpa menyentuh production.

Implementasikan:

- secret untuk client key, private key, partner ID, channel ID, dan callback verification;
- access token B2B;
- request signature sesuai kontrak GDC;
- bank account inquiry;
- transfer bank/disbursement;
- callback withdraw;
- status inquiry;
- mapping response code provider ke status Sadesa;
- retry dengan batas dan backoff;
- dead-letter/manual review untuk hasil ambigu.

**Acceptance criteria:** sandbox berhasil menjalankan satu transfer sintetis; nominal yang direkonsiliasi sama dengan net transfer; provider reference disimpan; duplicate callback tidak menggandakan debit; timeout tidak dianggap gagal atau sukses secara sepihak.

## Fase 7 — Runtime test dan pilot terbatas

**Tujuan:** membuktikan keamanan dan rekonsiliasi dengan actor nyata di staging.

Siapkan fixture terisolasi:

- admin A;
- admin B;
- merchant A;
- merchant B;
- payment dan withdrawal sintetis;
- rekening sandbox atau mock provider.

Uji:

- merchant A tidak dapat membaca ledger merchant B;
- merchant tidak dapat memanggil fungsi admin;
- non-admin tidak dapat memproses withdrawal;
- anon tidak dapat membaca private payout data;
- duplicate QRIS callback;
- amount/currency/reference mismatch;
- retry create withdrawal;
- concurrent withdrawal;
- GDC success, pending, failed, dan ambiguous;
- release hold dan final debit;
- maker-checker;
- reconciliation history.

**Acceptance criteria:** semua security, idempotency, ledger, dan reconciliation test lulus sebelum gate dibuka.

## Fase 8 — Production activation bertahap

Aktifkan secara berurutan:

1. read-only balance dan transaction history;
2. earning credit untuk allowlist merchant;
3. withdrawal request dengan transfer manual terbatas;
4. GDC payout sandbox-to-production controlled pilot;
5. merchant cohort kecil;
6. peningkatan limit setelah reconciliation dan incident review stabil.

Gate production harus tetap tertutup bila terjadi:

- provider reference duplicate;
- amount mismatch;
- callback signature failure berulang;
- transfer ambiguous;
- ledger tidak seimbang;
- payout status tanpa evidence;
- backlog review melewati SLA;
- backup/recovery atau kill switch tidak tersedia.

## Prioritas pekerjaan

### Prioritas P0 — wajib sebelum withdrawal aktif

- tetapkan finance policy;
- canonical payment-to-ledger mapping;
- callback/query reconciliation;
- balance RPC berbasis ledger;
- idempotent withdrawal hold/release/debit;
- staging fixtures dan JWT runtime test;
- GDC sandbox integration.

### Prioritas P1 — wajib sebelum pilot

- admin queue lengkap;
- maker-checker dan audited reveal;
- bank account inquiry;
- evidence store dan alert SLA;
- refund/dispute reserve;
- reconciliation report harian.

### Prioritas P2 — penyempurnaan setelah pilot

- auto-retry terkontrol;
- export laporan finance;
- scheduled settlement/history sweep;
- multi-destination policy;
- dashboard margin, fee, dan payout aging;
- automated anomaly detection.

## Yang tidak boleh dilakukan

- Jangan menyalakan `earning_credit_enabled`, `withdrawal_requests_enabled`, atau `gdc_payout_enabled` langsung di production tanpa staging evidence.
- Jangan mengkredit saldo hanya karena QR berhasil dibuat.
- Jangan menganggap callback provider sebagai final tanpa validasi nominal, currency, identity, dan idempotency.
- Jangan memakai `merchants.available_balance` sebagai sumber kebenaran baru setelah ledger aktif.
- Jangan mengizinkan client memanggil service-role settlement atau payout worker.
- Jangan menandai withdrawal PAID hanya karena admin memasukkan catatan tanpa provider reference atau proof yang diwajibkan.
- Jangan melakukan historical backfill otomatis sebelum mapping sumber transaksi dan approval finance disepakati.

## Status awal dan definition of done

Implementasi dianggap selesai hanya jika:

- seluruh QRIS Dinamis baru masuk ke canonical financial mapping;
- status callback/query/history dapat direkonsiliasi;
- saldo merchant dapat dihitung ulang dari ledger;
- merchant dapat membuat withdrawal idempotent;
- admin dapat memproses withdrawal dengan maker-checker;
- transfer GDC sandbox dapat diverifikasi dengan provider reference;
- withdrawal sukses menghasilkan hold release dan debit final tepat satu kali;
- gagal/ambigu masuk review tanpa kehilangan atau menggandakan dana;
- admin dan merchant melihat angka yang konsisten;
- security/JWT runtime test dan staging evidence lulus;
- production activation memiliki kill switch, backup/recovery evidence, monitoring, dan owner operasional.

## Referensi implementasi yang sudah ada

- `supabase/bootstrap/134_20261101143000_gdc_qris_mpm_checkout.sql`
- `supabase/bootstrap/149_20261121123000_gdc_qris_mpm_settlement_lifecycle.sql`
- `supabase/bootstrap/153_20261123143000_payout_ledger_foundation.sql`
- `supabase/bootstrap/155_20261123160000_payout_operations_safety_gates.sql`
- `supabase/bootstrap/160_20261123200000_service_provider_payout_controls.sql`
- `supabase/bootstrap/162_20261124080000_gdc_payout_transfer_adapter.sql`
- `supabase/bootstrap/174_20261124193000_service_qris_mpm_payments.sql`
- `docs/audits/sadesa-neo-gdc-qris-withdrawal-read-only-audit-2026-11-25.md`

## Referensi Neo/GDC

[1]: https://neo-docs.gdc.co.id/documentation%23terminologies "Neo/GDC Documentation — Terminologies and API definitions"
[2]: https://neo-docs.gdc.co.id/ "Neo/GDC API Documentation"
[3]: https://neo-docs.gdc.co.id/sandbox "Neo/GDC Sandbox API Documentation"
