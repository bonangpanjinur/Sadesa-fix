# Rencana Migrasi Checkout QRIS Dinamis ke GDC QRIS MPM Kanonis

**Status:** Implementasi kode lokal selesai; validasi runtime dan rollout belum dilakukan
**Repository/branch yang ditinjau:** `bonangpanjinur/Sadesa-fix`, `main`
**Tanggal:** 2 Desember 2026
**Batasan:** Implementasi ini tidak menerapkan perubahan database, mengubah konfigurasi provider, atau melakukan deployment.

## 1. Sasaran dan keputusan desain

SaDesa sudah memiliki dua jalur aplikasi yang berkomunikasi dengan kontrak provider QRIS MPM GDC:

- Jalur checkout aktif saat ini: `src/pages/CheckoutPage.tsx` memanggil `src/lib/gdcQrisApi.ts`, yang berkomunikasi dengan `supabase/functions/gdc-qris-payment/index.ts`. Jalur ini memakai tabel `gdc_qris_payment_attempts` dan RPC legacy `process_gdc_qris_status`.
- Jalur MPM kanonis yang sudah tersedia: `src/lib/gdcQrisMpmApi.ts`, `supabase/functions/gdc-qris-mpm/index.ts`, `supabase/functions/gdc-qris-reconcile/index.ts`, tabel `gdc_qris_mpm_payments`, `financial_transaction_events`, dan bridge ledger `post_qris_merchant_credit()`.

Dokumentasi GDC menyebut endpoint provider `POST /v1.0/qr/qr-mpm-generate` dan `POST /v1.0/qr/qr-mpm-query`. Karena itu, sasaran migrasi bukan mengganti jenis produk atau endpoint provider. Sasaran migrasi adalah menyatukan pemrosesan order, settlement, rekonsiliasi, dan ledger pada jalur MPM yang telah ditetapkan sebagai kanonis oleh rencana finansial repository.

**Keputusan tujuan:** checkout baru marketplace menggunakan jalur `gdc-qris-mpm`. Pertahankan implementasi legacy hanya untuk membaca/menangani transaksi lama yang belum terminal sampai transaksi tersebut selesai atau direview. Jangan menghapus tabel atau fungsi legacy dalam migrasi awal.

Dokumen repository menyatakan komponen MPM dan financial mapping tersebut canonical, tidak boleh dibuat ulang, dan migration baru hanya dibuat untuk perubahan kontrak yang benar-benar perlu. Ikuti keputusan itu: utamakan perubahan frontend dan perluasan aman atas boundary yang sudah ada; jangan membuat tabel, worker, ledger, atau Edge Function paralel.

## 2. Fakta repo dan hal yang perlu dibuktikan

Fakta yang terlihat di source saat audit:

1. Checkout mengirim `p_payment_method: 'TRANSFER'` dan `p_payment_channel: 'QRIS_MPM_GDC'`, tetapi membuat QR lewat `createGdcQrisPayment()` dan menuju `/payment/gdc/:orderId/:attemptId`.
2. Settlement canonical MPM mengunci payment dan order serta memeriksa channel/intent, nominal, batas pembayaran, reservasi stok, dan status order sebelum menandai lunas.
3. Endpoint `gdc-qris-mpm` saat ini mewajibkan Bearer session dan mengikat order ke `buyer_id`. Ini tidak melayani guest order yang `buyer_id`-nya null.
4. Checkout saat ini mendukung guest lewat token guest pada jalur legacy. Memindahkan pemanggilan tanpa mengembangkan boundary guest akan merusak checkout guest.
5. Mapping laporan/financial event QRIS merujuk `gdc_qris_mpm_payments`. Belum boleh diasumsikan seluruh transaksi dari jalur legacy pasti tidak tercermin atau pasti bermasalah; buktikan dengan kontrak database dan data staging sebelum migrasi.
6. GDC mendefinisikan `partnerReferenceNo` sebagai ID transaksi partner, `referenceNo` sebagai ID transaksi GDC; pada Query, `00` berarti sukses dan `06` gagal. Generate mengembalikan `responseCode 2004700`; Query mengembalikan `2005100` dan memuat identitas referensi, service code, nominal, mata uang, status, dan paid time.

### Pemeriksaan sebelum implementasi

- Telusuri seluruh caller `gdc-qris-payment`, trigger/status order, RPC yang dipakai, jalur webhook/callback, cron, notifikasi, dan rekonsiliasi.
- Periksa migration final yang benar-benar diterapkan di target staging, bukan hanya berkas bootstrap. Pastikan signature RPC dan trigger yang terpasang sesuai bundle terakhir.
- Verifikasi apakah settlement legacy menghasilkan/memicu `financial_transaction_events`, apakah bridge credit dijalankan, dan bagaimana order tersebut muncul pada statement merchant. Gunakan data sintetis/staging; hindari mengekspor data sensitif.
- Inventarisasi jumlah dan status attempt legacy: `CREATING`, `PENDING`, `UNKNOWN`, `SUCCEEDED`, `FAILED`, `EXPIRED`. Kaitkan ke order, batas bayar, reference provider, dan ledger/event yang ada.
- Konfirmasi dengan owner operasi/finance bahwa merchant mapping MPM yang aktif, konfigurasi sandbox/staging, webhook, serta worker reconcile tersedia pada environment yang akan diuji.

**Go/no-go:** bila pemetaan transaksi legacy, fungsi settlement, atau kontrak guest tidak dapat dibuktikan, jangan alihkan checkout production. Selesaikan bukti tersebut dahulu.

## 3. Fase migrasi

### Fase 0 — Baseline dan perlindungan transaksi aktif

**Tujuan:** mengetahui keadaan deployment dan mencegah perubahan memengaruhi pembayaran yang sudah dimulai.

Pekerjaan:

- Catat commit, bundle/migration deployment, konfigurasi Edge Function, scheduler, webhook, feature flag, dan environment provider.
- Buat baseline agregat untuk jumlah transaksi per status/provider/table; jangan menyalin QR payload atau credential ke laporan.
- Tentukan prosedur operasional untuk transaksi yang berhasil di provider tetapi belum memperoleh settlement internal.
- Nyatakan aturan: transaksi legacy yang sudah dibuat tetap diproses melalui identifier dan jalur asal; tidak membuat QR baru dari jalur lain untuk order yang sama.

Kriteria selesai:

- Daftar state legacy aktif dan pemilik eskalasinya tersedia.
- Ada bukti jalur settlement dan ledger saat ini, atau daftar gap eksplisit untuk diperbaiki.
- Tidak ada perubahan source atau runtime sebelum baseline disimpan.

### Fase 1 — Lengkapi boundary guest pada jalur kanonis

**Tujuan:** mendukung buyer login dan guest tanpa memperluas otorisasi pembayaran.

Pekerjaan:

- Rancang otorisasi guest untuk `gdc-qris-mpm` menggunakan token akses guest yang diverifikasi server-side terhadap order dan masa berlakunya. Jangan menerima `order_id` saja sebagai otorisasi dan jangan mempercayai token/owner yang dikirim client tanpa verifikasi.
- Terapkan aturan yang sama pada action create dan status/query; batasi response pada payment milik order yang lolos verifikasi.
- Cegah token guest muncul di log, telemetry, error message, URL yang tidak diperlukan, atau payload provider.
- Untuk login, pertahankan ikatan order ke `auth.uid()` seperti boundary yang ada.
- Pilih satu route/UI kanonis untuk buyer login dan guest. Pertahankan akses historis ke `/payment/gdc/...` bagi order legacy.

Perubahan DB/RPC hanya jika dibutuhkan kontrak otorisasi guest dan setelah ditinjau terhadap fungsi guest order yang ada. Jangan membuka akses langsung anon ke tabel payment; operasi payment tetap melalui Edge Function dengan validasi server.

Kriteria selesai:

- Guest dapat membuat dan memeriksa payment hanya dengan token valid untuk order tersebut.
- Token salah, kedaluwarsa, order lain, atau tanpa token mendapat respons ditolak yang tidak membocorkan keberadaan order.
- Buyer login hanya dapat mengakses order miliknya.
- Tes RLS/JWT/guest-access membuktikan tidak ada akses lintas buyer.

### Fase 2 — Alihkan checkout dan UI untuk order baru

**Tujuan:** semua order marketplace QRIS baru menggunakan satu client/API/settlement MPM.

Pekerjaan:

- Ubah `CheckoutPage.tsx` untuk memanggil `createOrGetGdcQrisMpm(orderId)` setelah order berhasil dibuat. Jangan mengubah kontrak checkout atau field `payment_channel` tanpa bukti kebutuhan; nilai `QRIS_MPM_GDC` dan intent `GDC_MPM` harus tetap konsisten.
- Navigasikan ke UI pembayaran MPM kanonis dengan cara yang mendukung sesi login dan akses guest yang dirancang pada Fase 1. Pastikan refresh, membuka ulang dari daftar pesanan, retry, dan pemeriksaan status tetap memakai order yang sama.
- Tampilkan nominal authoritative dari response/server serta QR content dari payment row. Jangan menerima status PAID dari frontend sebagai bukti settlement.
- Gunakan Query manual atau polling UI secukupnya untuk pengalaman pembeli; worker rekonsiliasi tetap menjadi mekanisme penyelamat ketika halaman ditutup. Jangan membuat provider request kedua hanya karena response create timeout.
- Sesuaikan tes checkout yang saat ini mengharapkan `createGdcQrisPayment()` agar mengunci jalur MPM baru, sekaligus mempertahankan tes kompatibilitas untuk order legacy.

Kriteria selesai:

- Order baru membuat paling banyak satu row payment MPM dan paling banyak satu Generate provider request efektif per idempotency contract.
- Checkout retry menghasilkan payment/QR yang sama selama payment masih berlaku.
- Tidak ada fallback diam-diam ke QR statis, transfer manual, Xendit, atau jalur legacy untuk channel yang sama.

### Fase 3 — Pastikan settlement, callback, reconcile, dan ledger satu kontrak

**Tujuan:** setiap payment baru hanya dapat menjadi lunas melalui settlement canonical serta menghasilkan posting finansial yang tepat satu kali.

Pekerjaan:

- Pastikan status `00` dari Query atau callback melalui validasi identitas, nominal, mata uang, timestamp, eligibility order, batas bayar, dan reservasi stok sebelum memanggil settlement canonical.
- Pastikan response Query `2005100`, `originalReferenceNo`, `originalPartnerReferenceNo`, `originalExternalId`, dan `serviceCode` diverifikasi terhadap row payment sebelum menerima status.
- Pastikan status `06` hanya menandai FAILED untuk state yang memang masih eligible; status pending tidak boleh dianggap sukses.
- Uji callback signature, partner ID, external ID, signature replay/duplikasi, digest deduplication, dan provider retry. Pastikan callback yang belum diproses dapat dicoba ulang dan callback duplicate tidak menggandakan event/credit.
- Pastikan settlement yang berhasil menemukan financial event `SETTLED` dan memanggil `post_qris_merchant_credit()` melalui bridge existing. Verifikasi idempotensi ledger, komisi, dan saldo; gate earning tetap mengikuti konfigurasi yang sudah disetujui.
- Pertahankan hasil mismatch/late payment dalam status review dan jangan otomatis mengkreditkan atau mengirim ulang transaksi.

Kriteria selesai:

- Satu order/provider payment menghasilkan paling banyak satu settlement event dan satu rangkaian credit/commission ledger.
- Pembayaran terlambat atau stok/order yang tidak lagi eligible tidak menjadi PAID normal dan tidak dikreditkan; tercatat sebagai kasus review sesuai kontrak yang ada.
- Replay callback, Query, Edge Function, atau worker tidak menggandakan saldo.
- Statement merchant dapat ditelusuri dari `order_id` → payment row → financial event → ledger.

### Fase 4 — Cutover staging dan canary production

**Tujuan:** membuktikan alur penuh dengan risiko terbatas.

Urutan:

1. Jalankan migration yang memang diperlukan melalui proses normal dan validasi signature/RPC/RLS. Hindari DDL yang menghapus jalur legacy.
2. Deploy Edge Function MPM, UI, dan worker yang cocok sebagai satu release terkoordinasi; cek secret, webhook URL, cron secret/scheduler, health, dan versi staging.
3. Jalankan test sandbox/staging untuk buyer login dan guest dengan nominal rendah/test account yang diizinkan.
4. Jalankan canary pada merchant terbatas; pantau Generate, Query, callback, settlement, review, ledger, dan order status sebelum memperluas.
5. Setelah kriteria terpenuhi, arahkan seluruh checkout QRIS marketplace baru ke jalur MPM kanonis. Catat waktu cutover dan commit/migration/deployment.

Kriteria go:

- Test Generate/Query cocok dengan kontrak provider.
- Callback dan worker reconcile sama-sama dapat menyelesaikan payment tanpa duplikasi.
- Test pembatalan, expired, pembayaran telat, mismatch nominal/reference, timeout, retry, dan concurrency lulus.
- Finance/ops menyetujui rekonsiliasi jumlah serta nominal payment provider, order, event, statement, dan ledger.
- Dashboard/logging tidak membocorkan API key, guest token, QR content, atau data pribadi.

### Fase 5 — Drain legacy dan retirement terpisah

**Tujuan:** berhenti membuat transaksi legacy tanpa merusak transaksi yang sudah ada.

- Setelah cutover, matikan pembuatan attempt legacy untuk checkout baru dengan kontrol server-side yang dapat diaudit; jangan menghapus query/status yang diperlukan untuk transaksi legacy aktif.
- Biarkan semua attempt legacy terminal atau selesaikan melalui review manual. Jangan memindahkan ID/reference secara langsung ke tabel MPM dan jangan membuat QR MPM kedua untuk order lama.
- Rekonsiliasi transaksi legacy yang status provider dan status order tidak cocok secara manual/terkontrol. Gunakan bukti provider; jangan melakukan update massal `payment_status = PAID` atau insert ledger manual.
- Setelah periode retensi/operasional disetujui dan tidak ada attempt legacy aktif, ajukan pekerjaan retirement tersendiri untuk RPC, Edge Function, halaman, tests, tabel, grants, dan secret yang tidak lagi dibutuhkan.
- Retire dalam release/migration forward-only yang terpisah, setelah backup/retention dan audit akses disetujui. Jangan memasukkan penghapusan ke cutover awal.

## 4. Matriks skenario tes wajib

| Area | Skenario | Hasil yang diharapkan |
|---|---|---|
| Akses | Buyer pemilik order dan buyer lain | Pemilik dapat mengakses; buyer lain ditolak tanpa kebocoran data |
| Akses guest | Token valid, tidak valid, kedaluwarsa, token order berbeda | Hanya token yang valid untuk order tersebut diterima |
| Generate | Timeout client setelah provider menerima request lalu retry | Tidak membuat payment/provider QR kedua; row idempotent dipulihkan |
| Identitas | Partner reference, reference GDC, external ID, atau service code mismatch | Tidak settlement; ditandai/audit untuk review |
| Amount | Nominal tepat, selisih, currency bukan IDR | Hanya nominal dan IDR yang cocok dapat settlement |
| Query | `00`, `06`, pending, response error | Success/failure/pending dipetakan sesuai dokumentasi dan kode internal |
| Expiry | Order masih aktif, tepat melewati deadline, provider paid terlambat | Settlement hanya sesuai batas kontrak; late payment direview |
| Stok | Reservation aktif, habis, atau sudah dilepas | Hanya reservation valid yang dapat settlement normal |
| Callback | Signature valid/tidak valid, replay, event duplicate, processing retry | Authenticated callback diproses; replay aman dan idempotent |
| Rekonsiliasi | Browser ditutup; Query/webhook tidak tersedia sementara | Worker reconcile memulihkan status tanpa menggandakan posting |
| Finansial | Statement/event/ledger sebelum dan setelah retry | Event dan ledger tepat satu kali; REVIEW bukan saldo tersedia |
| Legacy | Attempt lama pending/unknown/succeeded | Tetap ditangani di jalur legacy; tidak dipindah otomatis |

## 5. Strategi rollback

- Cutover dilakukan melalui perubahan route/client atau flag server-side yang dapat dikembalikan. Pertahankan kedua implementasi selama fase drain.
- Jika MPM kanonis gagal membuat QR bagi order baru, hentikan pembuatan order QRIS baru atau alihkan kembali hanya setelah dibuktikan fallback tersebut aman untuk channel/settlement dan ledger. Jangan membuat attempt legacy kedua untuk order yang sudah memiliki payment MPM.
- Jangan rollback dengan menghapus payment row, mereset order PAID, menghapus financial event, membalik ledger langsung, atau menyalin satu payment ke tabel lain.
- Jika provider menyatakan paid tetapi SaDesa belum settle, biarkan kasus masuk rekonsiliasi/review dan ikuti runbook/manual approval; jangan menerbitkan QR baru atau kredit manual.
- Setiap rollback harus memelihara source-of-truth per payment: payment lama ditangani jalur legacy, payment baru ditangani jalur MPM. Simpan correlation `order_id`, partner reference, GDC reference, dan external ID pada audit yang sesuai, tanpa menyimpan secret/QR content ke log umum.

## 6. File/komponen sasaran

Perubahan implementasi nantinya diharapkan terbatas pada komponen existing berikut, kecuali audit Fase 0 membuktikan kebutuhan lain:

- `src/pages/CheckoutPage.tsx`
- `src/pages/PaymentConfirmationPage.tsx` atau route pembayaran MPM yang dipilih
- `src/lib/gdcQrisMpmApi.ts`
- `supabase/functions/gdc-qris-mpm/index.ts`
- `supabase/functions/gdc-qris-reconcile/index.ts`
- Callback `supabase/functions/gdc-webhook/index.ts`
- Tes checkout, payment confirmation, guest security, webhook, reconciliation, financial mapping, dan migration contract
- Migration forward-only hanya bila batas guest/security atau settlement canonical benar-benar memerlukan perubahan DB

Jangan menambahkan generator QR, tabel payment, worker, ledger, atau RPC baru bila kontrak canonical yang ada dapat digunakan.

## 7. Syarat penutupan migrasi

Migrasi dinyatakan selesai hanya setelah checkout buyer login dan guest melewati jalur MPM kanonis; legacy tidak menerima payment baru; semua transaksi lama telah terminal atau direview; dan hasil provider, order, financial event, statement, serta ledger cocok pada evidence staging/canary. Source/contract test saja tidak membuktikan runtime GDC atau staging. Simpan hasil runtime dan persetujuan finance/ops pada catatan release.

## Status implementasi kode lokal (2 Desember 2026)

Tahap implementasi lokal telah mengalihkan checkout dan pemulihan pembayaran baru ke `gdc-qris-mpm`, menambahkan dukungan guest melalui token akses yang di-hash dan diverifikasi terhadap order/expiry, serta mengubah pembukaan order MPM yang sudah ada menjadi status-only. Pembuatan/retry baru dibatasi pada channel MPM yang sesuai, mapping merchant aktif dengan `gdc_mpm_enabled`, dan order tanpa attempt legacy aktif. Route `/payment/gdc/...` dan alur pembayaran legacy tetap dipertahankan.

Tes regresi terfokus yang dijalankan lulus **43/43** dan `npm run build` berhasil. Tes source/komponen ini tidak menggantikan pengujian GDC sandbox, rekonsiliasi/callback/ledger, atau validasi deployment. Kolom guest dan flag `gdc_mpm_enabled` memang sudah didefinisikan pada artefak bootstrap repository, tetapi keberadaan/versi penerapannya di environment tujuan tetap harus diverifikasi.

Tidak ada migrasi SQL yang dijalankan, perubahan database produksi, atau deployment Edge Function/frontend. Commit/push source code dilakukan terpisah setelah validasi lokal dan atas permintaan pengguna; itu bukan bukti rollout. Sebelum deployment, selesaikan bukti staging dan pemeriksaan go/no-go pada Fase 0, Fase 3, dan Fase 4 di atas.

## Referensi

- [Repository `CheckoutPage.tsx`](https://github.com/bonangpanjinur/Sadesa-fix/blob/main/src/pages/CheckoutPage.tsx)
- [Client QRIS MPM](https://github.com/bonangpanjinur/Sadesa-fix/blob/main/src/lib/gdcQrisMpmApi.ts)
- [Edge Function `gdc-qris-mpm`](https://github.com/bonangpanjinur/Sadesa-fix/blob/main/supabase/functions/gdc-qris-mpm/index.ts)
- [Worker `gdc-qris-reconcile`](https://github.com/bonangpanjinur/Sadesa-fix/blob/main/supabase/functions/gdc-qris-reconcile/index.ts)
- [Webhook `gdc-webhook`](https://github.com/bonangpanjinur/Sadesa-fix/blob/main/supabase/functions/gdc-webhook/index.ts)
- [Migration 149 — MPM settlement lifecycle](https://github.com/bonangpanjinur/Sadesa-fix/blob/main/supabase/bootstrap/149_20261121123000_gdc_qris_mpm_settlement_lifecycle.sql)
- [Migration 181 — QRIS financial mapping and balance](https://github.com/bonangpanjinur/Sadesa-fix/blob/main/supabase/bootstrap/181_20261125070000_qris_financial_mapping_and_balance.sql)
- [Rencana finansial QRIS dan payout yang ada di repository](https://github.com/bonangpanjinur/Sadesa-fix/blob/main/rencana-implementasi-qris-saldo-withdraw-sadesa-revisi.md)
- [Dokumentasi Neo/GDC](https://neo-docs.gdc.co.id/documentation)
