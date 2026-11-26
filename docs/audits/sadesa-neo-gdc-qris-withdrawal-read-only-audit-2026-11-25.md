# Audit Read-only Sadesa terhadap Neo Docs GDC

**Tanggal audit:** 25 November 2026  
**Project Supabase:** Sadesa (`xqdbnlcvboelvkdotilj`)  
**Ruang lingkup:** pencatatan QRIS Dinamis, settlement, saldo merchant, ledger payout, dan withdrawal.  
**Batasan:** audit ini hanya membaca dokumentasi, source repository, metadata schema, konfigurasi gate, dan agregat produksi. Tidak ada API provider yang dipanggil, tidak ada QRIS/withdrawal/settlement yang dibuat, dan tidak ada perubahan database atau repository selain file laporan ini.

## Kesimpulan utama

Sadesa **sudah memiliki sebagian besar fondasi**, tetapi fitur merchant withdrawal dan pencatatan keuangan QRIS Dinamis **belum aktif end-to-end**.

Yang sudah tersedia:

- QRIS MPM Dinamis untuk alur marketplace lama melalui `gdc_qris_mpm_payments`.
- QRIS MPM Dinamis untuk alur service marketplace melalui `service_qris_mpm_payments`.
- Identitas idempotensi `partner_reference_no`, `external_id`, dan `reference_no`.
- Settlement server-only dengan validasi nominal, mata uang, referensi, status order/request, dan window pembayaran.
- `payout_ledger`, `payout_withdrawals`, event history, hold/release, idempotency withdrawal, dan maker-checker admin.
- Adapter GDC bank payout yang fail-closed dan hanya dapat dipanggil service role.

Yang belum aktif atau belum terbukti:

- `earning_credit_enabled = false`.
- `withdrawal_requests_enabled = false`.
- `gdc_payout_enabled = false`.
- `payout_ledger` saat audit berisi 0 baris.
- `payout_withdrawals` saat audit berisi 0 baris.
- `gdc_payout_transfer_attempts` saat audit berisi 0 baris.
- Saldo merchant agregat pada kolom legacy `merchants.available_balance` bernilai Rp0.
- Belum ada bukti runtime callback/query Neo/GDC atau transfer bank sandbox.

Dengan demikian, UI withdrawal yang terlihat di Sadesa saat ini tidak boleh dianggap sebagai fitur pencairan yang sudah aktif. Jalur database memang tersedia, tetapi gate bisnis dan transfer provider masih ditutup.

## Apa yang disediakan Neo/GDC

Dokumentasi Neo/GDC mendefinisikan `partnerReferenceNo` sebagai ID transaksi dari partner dan `referenceNo`/`trxId` sebagai ID transaksi GDC. Ini cocok dengan pola Sadesa yang menyimpan ID partner dan referensi provider secara terpisah.

Untuk QRIS MPM, dokumentasi menyediakan:

1. **QRIS MPM Generate** untuk menghasilkan QR dinamis berdasarkan nominal, merchant ID, dan account number.
2. **QRIS MPM Query** untuk memeriksa status pembayaran QR yang sudah dibuat.
3. **Transaction History List/Detail** untuk rekonsiliasi historis. Dokumentasi membatasi query history maksimal 7 hari, data tertua yang dapat diminta 30 hari, dan page size maksimal 25.
4. **Callback QRIS** sebagai notifikasi asynchronous dari provider. Callback harus diperlakukan sebagai event yang diverifikasi, bukan sebagai bukti yang langsung mengkredit saldo.
5. **Balance Inquiry**, yang memisahkan `availableBalance`, `floatAmount`, dan `holdAmount`. `availableBalance` adalah saldo settled yang dapat digunakan, `floatAmount` adalah dana yang belum settled, dan `holdAmount` adalah dana yang dikunci untuk disbursement/withdrawal.
6. **Bank Account Inquiry** dan **Transfer Bank** untuk transfer ke rekening bank. Dokumentasi menjelaskan bahwa transfer bank adalah proses dua bagian dan dapat memerlukan link konfirmasi/PIN dari pemilik akun.
7. **Callback Withdraw** yang membawa status transfer, referensi transaksi, nominal, rekening penerima, metode transfer, dan transaction ID.

Sumber resmi: [Neo/GDC terminologies dan API documentation](https://neo-docs.gdc.co.id/documentation%23terminologies), [Neo/GDC API documentation](https://neo-docs.gdc.co.id/), dan [Neo/GDC sandbox](https://neo-docs.gdc.co.id/sandbox).

## Pemetaan ke Sadesa

### 1. QRIS Dinamis marketplace

Sadesa memiliki tabel `gdc_qris_mpm_payments` di `supabase/bootstrap/134_20261101143000_gdc_qris_mpm_checkout.sql`. Tabel ini menyimpan `order_id`, `merchant_id`, `partner_reference_no`, `external_id`, `reference_no`, nominal, currency, QR content, status, response code, dan waktu pembayaran.

Settlement yang diperbaiki pada `supabase/bootstrap/149_20261121123000_gdc_qris_mpm_settlement_lifecycle.sql` memeriksa:

- partner reference dan external ID;
- currency IDR;
- nominal provider terhadap nominal order;
- payment channel `QRIS_MPM_GDC` dan payment intent `GDC_MPM`;
- payment window dan stock reservation;
- idempotensi ketika transaksi sudah PAID.

**Temuan penting:** tabel ini sudah mencatat transaksi QRIS per order, tetapi settlement marketplace lama tidak dengan sendirinya membuat entry `payout_ledger`. Kredit merchant baru berasal dari trigger order selesai melalui migration `155`, dan trigger itu tunduk pada `payout_operations_settings.earning_credit_enabled`.

### 2. QRIS Dinamis service marketplace

Sadesa memiliki tabel `service_qris_mpm_payments` di `supabase/bootstrap/174_20261124193000_service_qris_mpm_payments.sql`. Tabel ini menyimpan relasi request, requester, partner reference, external ID, provider reference, nominal, paid amount, platform fee, transfer fee, provider payout, QR content, status, dan waktu settlement.

Settlement service:

- hanya dapat dijalankan oleh `service_role`;
- menolak mismatch identitas, nominal, currency, deadline, fee snapshot, dan payout snapshot;
- memindahkan transaksi tidak valid ke `PAID_REVIEW`, bukan menghilangkan dana;
- menulis event ke service transaction ledger;
- bersifat idempotent untuk pembayaran yang sudah PAID.

**Temuan produksi:** `service_qris_mpm_payments` berisi 0 baris pada saat audit. Jadi schema dan guard tersedia, tetapi belum ada bukti transaksi service QRIS nyata di project tersebut.

### 3. Ledger merchant dan withdrawal

Migration `153_20261123143000_payout_ledger_foundation.sql` sudah menyediakan:

- `payout_ledger` dengan entry `CREDIT`, `COMMISSION`, `HOLD`, `RELEASE`, dan `WITHDRAWAL`;
- `payout_withdrawals` dengan status `PENDING`, `APPROVED`, `PROCESSING`, `PAID`, `REJECTED`, `CANCELLED`, dan `FAILED`;
- `payout_withdrawal_events`;
- fungsi ringkasan saldo;
- fungsi pembuatan withdrawal.

Migration `155_20261123160000_payout_operations_safety_gates.sql` menambahkan:

- idempotency key withdrawal;
- row lock sebelum menghitung saldo dan membuat hold;
- gate `withdrawal_requests_enabled`;
- kredit earning yang idempotent berdasarkan source transaction;
- hold saat withdrawal dibuat;
- release hold saat ditolak/dibatalkan;
- debit final saat PAID.

**Temuan produksi:** semua tabel ada dan RLS aktif, tetapi ledger, withdrawal, dan transfer attempt masih kosong. Konfigurasi saat audit:

```text
earning_credit_enabled       = false
withdrawal_requests_enabled  = false
gdc_payout_enabled            = false
withdrawal fee                = disabled, minimum Rp10.000
```

### 4. Transfer payout GDC

Migration `162_20261124080000_gdc_payout_transfer_adapter.sql` menyediakan `gdc_payout_transfer_attempts` dan fungsi service-role:

- claim transfer satu kali per withdrawal;
- catat hasil submit;
- query/reconcile status provider;
- cocokkan nominal dan provider reference;
- tahan status ambigu sebagai `NEEDS_REVIEW`;
- jangan menandai withdrawal PAID bila settlement GDC belum `SUCCEEDED`;
- release hold dan debit final secara idempotent setelah sukses.

Ini adalah fondasi yang tepat untuk Neo/GDC, tetapi migration secara eksplisit tidak mengaktifkan transfer GDC. Implementasi worker/API provider masih membutuhkan credential sandbox, endpoint contract final, signature implementation, callback endpoint, dan prosedur operasi.

## Apakah pencatatan admin dan merchant sudah sesuai?

**Sebagian, tetapi belum sepenuhnya.**

Sisi admin sudah memiliki model yang lebih kuat untuk payout service: destination disimpan sebagai snapshot privat, akses penuh dicatat lewat audited reveal, approval dan processing dipisahkan dengan maker-checker, transfer reference diwajibkan, dan rekonsiliasi memerlukan admin berbeda.

Sisi merchant sudah dapat dirancang untuk melihat summary dan riwayat withdrawal melalui `get_my_payout_summary`, `payout_ledger`, `payout_withdrawals`, dan event history. Namun fitur itu belum menghasilkan saldo karena earning credit dan withdrawal masih ditutup. Kolom legacy `merchants.available_balance`, `pending_balance`, dan `total_withdrawn` tidak boleh dijadikan sumber kebenaran baru karena ledger payout sudah menjadi model yang lebih aman.

Sumber kebenaran yang disarankan adalah:

```text
saldo tersedia = jumlah seluruh entry payout_ledger
                 - hold aktif
                 - debit withdrawal final
```

Setiap QRIS Dinamis yang sukses harus memiliki satu chain:

```text
QR generated
  -> payment intent
  -> provider callback/query
  -> verified settlement
  -> merchant/order ledger credit
  -> available balance atau pending/float balance
  -> withdrawal hold
  -> provider transfer attempt
  -> provider callback/query
  -> PAID atau FAILED/NEEDS_REVIEW
  -> release/debit ledger
```

## Gap yang harus ditutup sebelum diaktifkan

### A. Satu financial event ledger untuk semua channel

Saat ini ada dua dunia pencatatan:

- `gdc_qris_mpm_payments` untuk marketplace order;
- `service_qris_mpm_payments` dan service transaction ledger untuk service marketplace;
- `payout_ledger` untuk withdrawable merchant/courier earnings.

Agar admin dan merchant melihat angka yang sama, perlu canonical financial event mapping yang menghubungkan QRIS payment ke merchant, order/request, provider reference, gross amount, fee, net amount, settlement status, dan payout eligibility. Tidak boleh mengkredit payout hanya karena QR dibuat atau callback pertama diterima.

### B. Callback dan query reconciliation

Perlu worker server-side yang:

- menerima callback terautentikasi;
- menyimpan event idempotent sebelum memproses state;
- memvalidasi partner reference, provider reference, external ID, nominal, currency, dan merchant/order binding;
- menjalankan query status bila callback hilang atau status ambigu;
- mengambil transaction history per window maksimal 7 hari;
- menandai mismatch sebagai `NEEDS_REVIEW`, bukan sebagai sukses;
- menyediakan evidence request/response yang sudah direduksi dari secret dan data sensitif.

### C. Withdrawal provider integration

Withdrawal saat ini masih dapat diproses manual atau melalui adapter internal, tetapi transfer bank GDC belum aktif. Implementasi berikut harus dipisahkan:

1. inquiry rekening penerima;
2. membuat transfer/disbursement dengan partner reference baru;
3. menerima callback atau melakukan status inquiry;
4. mencocokkan nominal net transfer, bank account, dan provider reference;
5. menyelesaikan ledger hanya setelah hasil provider tidak ambigu.

### D. Kunci idempotensi dan uniqueness lintas provider

Pertahankan uniqueness untuk:

- partner reference;
- external ID;
- provider reference;
- withdrawal idempotency key;
- provider transfer attempt per withdrawal.

Tambahkan aturan bahwa satu provider reference tidak boleh dipakai untuk dua merchant withdrawal atau dua QRIS payment yang berbeda.

### E. Model saldo yang tidak mencampur pending dan settled

Neo membedakan available, float, dan hold. Sadesa perlu menampilkan setidaknya:

- `available`: saldo settled yang dapat ditarik;
- `pending/float`: transaksi sukses secara awal tetapi belum final/reconciled;
- `held`: saldo yang sedang dicadangkan untuk withdrawal;
- `paid_out`: akumulasi transfer yang selesai.

Jangan menghitung saldo dari kolom legacy merchant bila ledger payout sudah aktif.

## Rekomendasi implementasi yang aman

### Fase 1 — Canonical transaction mapping

Tambahkan mapping/event table server-side untuk menghubungkan setiap QRIS payment dengan merchant dan source business transaction. Backfill historical transaction tidak boleh dilakukan otomatis sebelum basis data dan sumber kebenaran disetujui. Untuk transaksi baru, buat entry idempotent saat settlement tervalidasi.

### Fase 2 — Read-only reconciliation worker

Bangun worker yang hanya mengambil query/history dari Neo sandbox terlebih dahulu. Worker menyimpan status dan evidence tanpa melakukan withdrawal. Uji callback duplicate, callback out-of-order, query setelah timeout, amount mismatch, currency mismatch, dan provider reference mismatch.

### Fase 3 — Merchant balance view

Tampilkan `available`, `pending`, `held`, `paid out`, fee, dan transaksi sumber dari ledger. Matikan akses langsung client ke kolom private payout destination. Semua angka di dashboard merchant dan admin harus berasal dari query ledger yang sama.

### Fase 4 — Withdrawal request dengan gate tetap tertutup

Aktifkan request withdrawal hanya pada staging fixture. Uji idempotency, concurrent request, saldo kurang, fee snapshot, cancellation/rejection release, dan retry. Jangan mengaktifkan production sebelum semua entry ledger dapat direkonstruksi dari source transaction.

### Fase 5 — GDC payout sandbox

Setelah credential, signature, bank inquiry, callback, dan status inquiry tersedia, aktifkan hanya `gdc_payout_enabled` pada sandbox. Jalankan satu transaksi sintetis end-to-end. Production tetap tertutup sampai hasil transfer dapat direkonsiliasi dengan nominal dan provider reference.

### Fase 6 — Production pilot terbatas

Aktifkan earning credit dan withdrawal untuk merchant yang dipilih, dengan limit nominal, allowlist destination, manual review untuk mismatch, observability, dan kill switch. Review finance harus menyetujui fee, settlement timing, refund/dispute reserve, cut-off, dan siapa yang berwenang menandai transfer selesai.

## Status audit

| Area | Status | Penilaian |
|---|---|---|
| QRIS MPM Dinamis marketplace | Ada secara schema dan settlement guard | Belum terbukti end-to-end untuk callback/query provider |
| QRIS MPM Dinamis service | Ada secara schema dan service-role settlement | Belum ada row transaksi service di production audit |
| Pencatatan provider reference | Ada | Perlu canonical mapping lintas order/service/payout |
| Payout ledger | Ada, RLS aktif | 0 row; earning credit masih disabled |
| Merchant withdrawal UI/RPC | Ada | Request gate masih disabled |
| Maker-checker admin | Ada untuk payout service | Belum diuji dengan fixture JWT nyata |
| GDC payout adapter | Ada, server-only | Gate disabled; worker/provider call belum aktif |
| Balance available/float/hold | Konsep tersedia di Neo; Sadesa belum menyatukan tampilan canonical | Perlu balance view berbasis ledger |
| Production readiness | Belum siap | Perlu staging sandbox, callback/query reconciliation, dan approval finance |

## Referensi

[1]: https://neo-docs.gdc.co.id/documentation%23terminologies "Neo/GDC Documentation — Terminologies and API definitions"
[2]: https://neo-docs.gdc.co.id/ "Neo/GDC API Documentation"
[3]: https://neo-docs.gdc.co.id/sandbox "Neo/GDC Sandbox API Documentation"
[4]: https://supabase.com/docs/reference/cli/supabase-migration-repair "Supabase CLI migration repair documentation"
