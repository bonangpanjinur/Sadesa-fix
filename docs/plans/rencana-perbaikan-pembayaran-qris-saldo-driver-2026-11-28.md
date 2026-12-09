# Rencana Perbaikan Pembayaran QRIS, Saldo Merchant, dan Driver

**Status:** Draft rencana tindak lanjut audit; belum merupakan persetujuan perubahan database atau aktivasi fitur<br>
**Tanggal:** 28 November 2026<br>
**Repository/branch acuan:** `bonangpanjinur/Sadesa-fix`, `main`, commit `da8e6f170e5dd256268d421ee05ac2d6a815130c`<br>
**Sumber kebutuhan:** [Product Brief pembayaran QRIS, saldo merchant, dan penghasilan driver](product-brief-pembayaran-qris-saldo-driver-2026-11-28.md)<br>
**Batas:** dokumen rencana saja. Tidak menjalankan migration, mengubah feature gate, deploy function, mengubah credential, atau melakukan transaksi/provider call.

## 1. Tujuan rencana

Menutup celah finansial dan operasional yang ditemukan pada audit agar satu transaksi dapat direkonsiliasi secara aman dari pembayaran awal sampai earning, komisi, refund, saldo dan pencairan. Rencana ini melengkapi—bukan menggantikan—[Rencana Konsolidasi Payout Merchant](rencana-konsolidasi-payout-merchant.md), [Rencana Pengembangan QRIS Dinamis dan Withdrawal GDC](rencana-pengembangan-qris-dinamis-withdrawal-gdc-sadesa-2026-11-25.md), serta [Runbook Aktivasi Payout GDC](../operations/gdc-payout-activation-runbook.md).

Rencana payout sebelumnya telah mencakup fondasi ledger, merchant UI, hold, integrasi dan activation sequence. Dokumen ini memusatkan delta yang menjadi blocker dari audit: komisi platform tidak memiliki posting pendapatan pasangan, payout ledger belum menerima refund reversal, UI pencairan courier masih legacy, pembayaran ride penumpang belum tercatat, dan beberapa jalur QRIS/COD/withdrawal belum memiliki disposition yang jelas.

## 2. Hasil audit yang menjadi dasar prioritas

1. `payout_ledger` mengurangi saldo pemilik dengan komisi, tetapi belum ada entry pendapatan/receivable platform yang seimbang.
2. Refund yang ditemukan membalik `commission_wallet_ledger`, bukan earning/komisi pada `payout_ledger`.
3. `CourierWithdrawalPage` membaca saldo kolom dan request legacy, sedangkan merchant sudah memakai ledger payout baru.
4. Booking penumpang ojek tidak menyimpan pilihan QRIS/cash atau settlement pembayaran/fare; trigger komisi ride bukan bukti fare telah dibayar atau driver telah menerima earning.
5. Webhook untuk QRIS yang telat setelah expiry dapat tertahan sebagai `RECEIVED`; worker reconcile memiliki jalur review late-payment yang belum seragam.
6. Deduplikasi callback berbasis exact raw-body hash belum cukup untuk mengidentifikasi event bisnis yang sama dengan payload berubah.
7. `FAILED`/hasil payout ambigu dapat mempertahankan hold tanpa proses resolusi operasional yang terang; opsi e-wallet di UI belum didukung adapter payout bank.
8. COD memiliki input laporan collection dan review, tetapi belum ditemukan settlement/deposit proof yang menutup siklus kas.
9. Dokumen belum sepenuhnya konsisten soal penerima dana QRIS: MID merchant dibanding rekening perusahaan.

## 3. Prinsip pelaksanaan

- **Fail-closed:** pertahankan earning/withdrawal/payout gates tetap tertutup sampai bukti masing-masing tahap disetujui. Jangan mengubah konfigurasi production sebagai bagian dari rencana ini.
- **Satu sumber kebenaran:** `payout_ledger` menjadi source earning/withdrawal yang ditetapkan setelah rekonsiliasi legacy. Jangan membuat saldo kedua atau menganggap `commission_wallets` sebagai pendapatan yang dapat dicairkan.
- **Jurnal append-only:** jangan mengubah/menghapus sejarah uang; koreksi memakai reversal/adjustment source-linked dan idempoten.
- **Server authoritative:** amount, fee, komisi, owner, status, hold, release dan PAID diverifikasi server-side/transaksional.
- **Pisahkan domain:** marketplace order + delivery, direct COD, ride penumpang QRIS, dan ride cash memiliki source type, reference dan state machine masing-masing.
- **Jangan otomatis mengulang hasil ambigu:** query/reconcile dan manual review sebelum resubmit transfer atau membuat outcome finansial baru.
- **Perubahan production terpisah:** migration, schema, Edge Function, scheduler, secret, provider, dan gate membutuhkan proses deployment/approval dan evidence tersendiri.

## 4. Prioritas dan urutan tahap

| Tahap | Prioritas | Tujuan | Gate keluar |
|---|---|---|---|
| 0. Kontrak bisnis dan baseline | P0 | Memutuskan ownership dana, formula earning/fee/komisi/refund, serta status implementasi/deployment | Finance/Product/Ops menyetujui policy version dan mapping event; baseline rekening/provider tidak diasumsikan |
| 1. Keutuhan ledger, refund, komisi | P0 | Membukukan pendapatan platform dan reversal payout; cegah double counting legacy | Rekonsiliasi source → payee → platform revenue → refund menghasilkan parity; approved DB design/tests |
| 2. Konsolidasi saldo dan payout courier | P0 | Meniadakan dua jalur saldo pencairan driver/courier | Courier, merchant dan admin memakai kontrak saldo/withdraw canonical atau legacy dinonaktifkan terkontrol |
| 3. QRIS dan withdrawal exception handling | P1 | Menutup late payment, duplicate callback, hasil gagal/ambigu dan status tidak sinkron | Unit/contract tests serta error workflow; event tidak hilang dan tidak menggandakan posting |
| 4. Ride cash/QRIS dan COD | P1 | Menambahkan payment/collection lifecycle terpisah dari lifecycle perjalanan/order | Fare/collection/komisi driver dapat direkonsiliasi; cash variance masuk queue review |
| 5. Privasi, laporan dan operasi | P1 | Mengamankan data rekening dan memastikan statement/alert konsisten | RLS, masking, reconciliation report, dashboard dan escalation path diuji di staging |
| 6. Staging UAT dan pilot terbatas | P0 release gate | Membuktikan end-to-end tanpa risiko production | UAT provider/schema lulus dan sign-off terpisah sebelum gate pilot dibuka |

P0 artinya blocker integritas uang/aktivasi; P1 artinya diperlukan untuk alur lengkap dan pilot. P0/P1 tidak sama dengan urutan pengerjaan dalam satu sprint; dependency tahap 0 harus terpenuhi sebelum rancangan perubahan financial dibekukan.

## 5. Tahap 0 — Keputusan bisnis dan baseline

### Tindakan

1. Product + Finance memutuskan model penerima dana per channel: QRIS masuk ke MID merchant, rekening platform, atau model hybrid yang dibedakan jelas.
2. Tetapkan beneficiary, merchant of record, pemilik/refund liability, dan apakah merchant payout ledger merepresentasikan dana dipegang platform atau hanya accrual/kewajiban.
3. Tetapkan formula integer-rupiah untuk:
   - gross merchant entitlement (subtotal, diskon dan pajak);
   - courier delivery earning dan biaya kirim;
   - gross fare perjalanan ojek;
   - komisi platform untuk merchant, courier delivery, dan ride driver secara terpisah;
   - provider fee, withdrawal fee, rounding, min/max, hold dan reserve.
4. Putuskan timing saldo menjadi `available`: setelah provider PAID, fulfillment selesai, settlement bank masuk, refund window, atau gabungannya.
5. Tentukan cara pelunasan komisi untuk ride cash/COD dan bukti collection/deposit yang diwajibkan.
6. Tentukan refund penuh/parsial bila earning sudah pending, available, held, processing atau sudah dibayar; tentukan recovery/negative balance dan siapa yang menyetujui adjustment.
7. Buat canonical financial-event map dengan `source_type`, `source_id`, payment/provider reference, owner, beneficiary, gross, fee, commission, net, currency, policy version, timestamp dan idempotency keys.
8. Catat status deployment aktual hanya melalui akses read-only/proses operasional yang disetujui; jangan menyimpulkan dari source saja. Snapshot saldo/history legacy vs canonical untuk analisis, tanpa backfill atau mutasi data.

### Deliverables

- Finance/Product decision record yang memiliki versi, tanggal efektif dan approver.
- State-transition matrix untuk order, payment, ride, COD/collection, earning, refund dan withdrawal.
- Mapping transaksi ke ledger dan daftar discrepancy historical/legacy.
- Daftar klaim produksi yang terverifikasi versus masih unknown.

### Exit criteria

Tidak ada keputusan beneficiary, formula komisi, liability refund, cash collection atau saldo available yang tersisa tanpa owner dan policy version. Dilarang melanjutkan desain migrasi money-changing jika pemilik dana dan formula net belum diputuskan.

## 6. Tahap 1 — Keutuhan payout ledger, pendapatan platform, dan refund

### 1A. Posting komisi platform

**Tujuan:** setiap debit komisi merchant/driver memiliki posting pendapatan/receivable platform yang bisa dicocokkan.

**Pekerjaan:**

- Definisikan jurnal berpasangan sesuai model penerimaan dana yang disetujui (mis. liability payee berkurang dan revenue platform bertambah; jika QRIS langsung ke merchant, representasikan kewajiban collection/fee secara benar—jangan menciptakan kas fiktif).
- Hubungkan entry platform ke earning event asli dan komisi owner dengan idempotency key deterministik.
- Snapshot dasar komisi, tarif, rounding, payer/beneficiary, source type/ID dan policy version.
- Bangun laporan parity harian: gross eligible = hak payee + komisi platform + provider fee/pajak/komponen lain yang disetujui, dengan reconciliation account/variance yang eksplisit.

**Tests:** tarif 0, tarif normal, rounding/batas, retry, event duplicate, concurrent settlement, multi-owner, amount mismatch; pastikan tidak ada sisi jurnal tanpa pasangan.

### 1B. Refund/reversal

**Pekerjaan:**

- Tambah refund/adjustment event append-only untuk payout earning dan revenue komisi; tautkan ke earning/commission original.
- Dukung full/partial refund, refund ketika balance pending/available/held/processing/paid, double refund, serta refund payment-vs-fulfillment race.
- Putuskan apakah reversal mengurangi saldo available, membatalkan hold, membuat receivable/debt, atau membutuhkan manual recovery saat saldo telah dibayar.
- Jangan mengandalkan trigger refund legacy yang hanya menyentuh `commission_wallet_ledger`.
- Jangan melakukan backfill atau repair massal sebelum finance mapping dan affected-row preview disetujui.

**Tests:** reversal sekali dan retry; reversal tidak lebih dari original eligible; komisi platform dipulihkan sesuai policy; tidak mengubah entry lama; withdraw yang telah diproses/payed menjadi case review bila tidak dapat dipulihkan otomatis.

### 1C. Konsolidasi laporan dan legacy commission

- Tandai atau ubah `MerchantFinancePage` agar tidak menyajikan perkiraan dari tarif saat ini sebagai saldo/statement withdrawable.
- Hentikan perhitungan ganda antara `commission_fee_settings`/`commission_wallet_ledger` dan `payout_commission_settings`/`payout_ledger` untuk satu transaksi yang sama setelah cutover yang disetujui.
- Tampilkan saldo canonical, periode, gross, fee, commission snapshot, refund/reversal, hold dan paid-out terpisah.
- Siapkan rekonsiliasi sejarah tanpa rewrite ledger dan tanpa credit otomatis.

**Owner utama:** Backend/Finance; dukungan Product dan QA.<br>
**Exit criteria:** ledger owner dan platform revenue balance; refund reversal teruji; laporan tidak lagi mencampur saldo legacy dan canonical.

## 7. Tahap 2 — Cutover saldo dan pencairan courier

### Pekerjaan

1. Trace seluruh endpoint/RPC, menu, halaman dan admin workflow untuk courier withdrawal; tetapkan `payout_ledger` dan `payout_withdrawals` sebagai jalur canonical yang disetujui.
2. Ganti pembacaan `couriers.available_balance` dan `courier_withdrawal_requests` pada UI courier dengan summary/history/RPC canonical, atau tulis rencana retirement sementara jika perlu menahan peluncuran driver payout.
3. Tambahkan tipe owner/beneficiary courier yang kompatibel di admin queue, maker-checker dan statement; pastikan merchant/courier tidak dapat membaca withdrawal pihak lain.
4. Rencanakan migrasi saldo/request legacy: read-only inventory, mapping per owner, reconciliation adjustment event yang disetujui, dual-read monitoring bila perlu, freeze writes legacy di cutover, lalu deprecate. Jangan copy total lama menjadi credit baru tanpa idempotent provenance.
5. Pastikan satu courier earning tidak masuk dua ledger dan satu withdrawal tidak dapat diajukan pada sistem lama sekaligus baru.
6. Tampilkan principal, fee, jumlah net transfer, status dan nomor rekening masked; nonaktifkan opsi e-wallet yang belum didukung transfer rail.

### Tests/criteria

- Account courier A tidak dapat melihat saldo/request courier B.
- Legacy balance/request yang belum direkonsiliasi tidak muncul sebagai saldo available baru.
- Retry/concurrent withdrawal dari endpoint lama dan baru tidak dapat menarik dana dua kali.
- Admin dapat memfilter merchant/courier dan melihat owner type/statement yang tepat.
- UI memperlihatkan fee dan net diterima serta metode bank yang didukung.

**Owner utama:** Backend + Frontend; Finance menyetujui cutover dan rekonsiliasi.<br>
**Exit criteria:** untuk setiap role hanya ada satu saldo withdrawable canonical dan satu alur request/pemrosesan yang aktif.

## 8. Tahap 3 — QRIS late payment, dedupe dan exception withdrawal

### 3A. Webhook QRIS dan reconciliation

- Samakan penanganan pembayaran setelah expiry antara webhook dan reconciliation worker: late-paid tidak mengubah order menjadi fulfilled/paid secara otomatis bila aturan settlement menolak; event masuk `PAID_AFTER_EXPIRY_NEEDS_REVIEW`/state canonical yang dipilih dengan evidence provider tersimpan.
- Tambahkan status/outcome callback yang terlihat pada admin queue dan alert jika `RECEIVED`/processing melebihi SLA. Retry provider tidak boleh menciptakan loop event tanpa disposition.
- Tambahkan semantic dedupe menggunakan provider event/payment identity yang sah dari kontrak GDC (provider event ID bila tersedia; jika tidak, kombinasi kunci yang disepakati); raw-body hash tetap disimpan sebagai forensic fingerprint.
- Dokumentasikan sumber status yang canonical untuk payment vs order. Tetapkan matriks `CREATING`, `PENDING`, `UNKNOWN`, `FAILED`, `EXPIRED`, `PAID`, `REFUNDED`, mismatch dan retry/reference replacement.
- Pertahankan query/reconcile sebagai fallback sampai callback signature, timestamp/replay, ACK/retry dan provider contract terverifikasi. Jangan mengaktifkan webhook yang belum memenuhi gate runbook.
- Uji concurrent polling + webhook + worker, order cancel/stock release vs payment settlement, duplicate body dengan JSON format berbeda, out-of-order event, partial failure setelah settlement sebelum posting merchant credit, dan DB/network timeout.

### 3B. Withdrawal `FAILED`/`UNKNOWN` dan hold tua

- Rancang disposition yang diaudit untuk hasil provider: `RECONCILED_PAID`, `CONFIRMED_NOT_PAID` lalu retry/cancel/release yang aman, atau `NEEDS_REVIEW` sampai bukti tersedia.
- Bedakan kesalahan final dari timeout/unknown; jangan release hold jika uang mungkin telah terkirim.
- Tambah action UI Finance sesuai izin dan separation-of-duty yang ditentukan; catat evidence provider, actor, timestamp, reason dan reconciliation ID.
- Alert aged hold/attempt melewati SLA dan dokumentasikan escalation provider.
- Batasi retry berdasar reference/idempotency per provider; tidak ada auto-resubmit transfer yang ambigu.

**Owner utama:** Backend + Operations/Finance; provider liaison untuk kontrak GDC.<br>
**Exit criteria:** callback/reconcile tidak kehilangan late event; duplicate semantik tidak memposting dua kali; setiap failed/unknown hold memiliki owner, SLA dan resolution path.

## 9. Tahap 4 — Pembayaran ojek penumpang (QRIS dan cash) serta COD barang

### 4A. Ojek QRIS

- Tambahkan model payment ride/source type tersendiri, tanpa menggunakan `orders` sebagai proxy.
- Tentukan fare estimate, kapan fare final, actor yang dapat mengunci fare, waktu pembuatan QR dinamis, expiry, retry, cancel, refund dan provider mapping.
- Ikat QR ke `ride_id`, payment attempt dan fare final; validasi amount/currency/merchant/reference server-side.
- Earning driver baru eligible setelah status ride yang sah dan bukti pembayaran/collection tervalidasi; komisi ride satu kali pada driver ledger dan platform ledger.
- Sediakan state payment/fare/commission/earning pada passenger, driver dan admin.

### 4B. Ojek cash

- Terapkan pilihan tunai hanya untuk ride yang eligible; fare final dan aturan pembayaran ditampilkan kepada kedua pihak.
- Definisikan konfirmasi collection (driver, penumpang, atau keduanya), receipt/bukti, expected/collected amount dan laporan varians.
- Finance/Product putuskan penagihan komisi platform: netting saldo, setoran cash atau mekanisme lain. Jangan mengurangi saldo diam-diam; jelaskan dampak dan tunggakan kepada driver.
- Buat workflow dispute/cancel/fare adjustment, dan batasi satu event collection per ride.

### 4C. COD pengantaran barang

- Validasi server-side bahwa COD hanya berlaku pada direct courier/order type yang disetujui, bukan otomatis pada checkout marketplace QRIS.
- Catat expected amount, collected amount, payer/collector, timestamp dan bukti; lakukan review varians.
- Hubungkan uang yang disetor/diterima merchant atau platform ke reconciliation event; jangan menyamakan COD approval dengan saldo payout.
- Pastikan completion/POD tidak otomatis menandakan collection sudah benar tanpa evidence.

### Tests/criteria

- QRIS ride mengikat fare final dan tidak dapat dipakai untuk ride/order lain.
- Ride canceled belum dipotong komisi/credited earning kecuali policy menyatakan ada cancellation fee terpisah.
- QR success setelah expiry masuk review; fare mismatch tidak settle.
- Cash report duplicate/owner mismatch ditolak; varians butuh review; cash receipt dan commission collection dapat direkonsiliasi.
- COD status, POD, cash collection dan payout status tidak disamakan.

**Owner utama:** Product/Ops untuk policy; Backend/Frontend untuk domain flow; Finance untuk settlement/komisi.

## 10. Tahap 5 — Privasi, rekonsiliasi, observabilitas

1. Audit RLS, grants, RPC security definer, JWT dan access policy untuk ledger, payout destination, ride payment, COD evidence dan admin queue; uji owner/cross-owner/admin/anon.
2. Minimalkan raw bank data pada query browser dan state UI; masking default, audited reveal, encryption/tokenization/retention policy sesuai desain Security/Legal.
3. Standardisasi laporan rekonsiliasi yang dapat menelusuri provider payment → order/ride → fulfillment/collection → merchant/courier earning → platform commission → refund/reversal → withdrawal → bank/provider result.
4. Simpan operational events append-only/safe-code only; jangan log secret, full account number, raw provider payload atau signed URL.
5. Buat dashboard/alert untuk amount/reference mismatch, late QRIS, semantic duplicate, ledger counterpart missing, aged cash variance, aged hold/failed payout, reconciliation backlog dan scheduler stale.
6. Tetapkan threshold, SLA, owner, paging/acknowledgement, on-call, manual fallback dan stop/rollback criteria. Dashboard lokal tanpa alert route aktif bukan bukti monitoring.

**Exit criteria:** akses negatif terbukti, data sensitif tereduksi, angka laporan dapat di-recompute dari ledger, alert diterima dan ack pada environment staging.

## 11. Tahap 6 — Uji integrasi staging dan controlled pilot

### Prasyarat

- Project/database staging terisolasi, migration order/checksum diketahui, backup/restore point, fixture sintetik dan commit/version tercatat.
- Provider sandbox/credentials resmi dan kontrak callback/transfer diverifikasi tanpa mengungkap secret.
- Earning, withdrawal request, payout, webhook, scheduler dan alert masing-masing dapat diuji dengan switch per tahap; production gate tetap tertutup.
- Acceptance criteria PB FR-1 sampai FR-7 memiliki test owner dan bukti yang dapat direview.

### Minimum matrix uji

- QRIS: reference/amount/currency/MID mismatch, duplicate semantic event dengan body berubah, callback out-of-order, timeout/unknown, late payment after expiry, cancel/refund race, provider callback hilang dan polling reconcile.
- Settlement/ledger: duplicate/concurrent event; satu payment menghasilkan tepat satu order settlement, credit merchant, courier earning bila eligible, commission owner, revenue platform dan notification; failure setelah sebagian proses tidak meninggalkan ledger setengah jadi.
- Refund: penuh/parsial sebelum dan sesudah saldo available/held/withdrawal processing/paid; reversal source-linked dan idempoten.
- Withdrawal: concurrent request, duplicate client retry, reject/cancel release, inquiry mismatch, success/pending/failed/timeout/unknown, no-auto-resubmit, reconciliation dan hold aged.
- Security: JWT, owner A/B, courier/merchant, admin role, anon, service-role-only mutation, masked raw bank data.
- Ride: QR final fare, QR amount mismatch, cash collection confirmation, duplicate receipt, cancel/no-show, fare adjustment, driver commission dan dispute.
- COD: expected-vs-collected under/over, evidence absent, duplicate report, customer dispute, cash deposit reconciliation dan payout status berbeda.
- UX: payment pending message (jangan bayar ulang), QR expiry, payment verified, saldo breakdown, fee/net withdrawal, error/review/support workflow.

### Pilot/GO-NO-GO

1. Mulai read-only reconciliation dan monitoring tanpa earning baru.
2. Jika evidence lolos, aktifkan earning terbatas sesuai runbook dan allowlist yang disetujui; cocokkan gross/commission/net/platform revenue.
3. Buka request withdrawal terbatas tanpa automatic provider transfer bila itu tahapan policy.
4. Uji payout sandbox, inquiry dan reconciliation. Controlled production dipertimbangkan hanya melalui approval terpisah.
5. Pantau cohort, limit, mismatch, backlog, support incident, refund dan aged hold selama periode yang ditetapkan Finance/Ops.
6. Scale only setelah metrik/policy thresholds tertulis dan owner menyetujui.

**Stop conditions:** ledger tidak seimbang; duplicate credit/commission/transfer; mismatch amount/reference/currency; callback signature/replay failure; cash tanpa bukti atau varians di luar threshold; withdrawal unknown tanpa SLA; alert tidak terkirim; RLS leakage; backup/rollback gagal. Stop berarti menutup tahap/gate baru tanpa menghapus event atau mengubah kasus ambigu menjadi paid/failed secara manual tanpa evidence.

## 12. Pembagian tanggung jawab yang disarankan

| Kelompok | Akuntabilitas |
|---|---|
| Product | Scope, UX, pilihan metode per layanan, status pengguna, prioritas dan acceptance criteria. |
| Finance | Penerima dana, rumus komisi/fee, accounting entries, refund liability, cash netting, withdrawal limits/SLA, reconciliation sign-off. |
| Backend/Database | Event/ledger model, migration/RPC, concurrency/idempotency, provider adapters, reversal dan test transaksi. |
| Frontend | Buyer/merchant/driver/admin status, statement, fee clarity, errors dan review flows; tidak menghitung saldo final. |
| Operations/Support | COD/cash evidence, queue ownership, manual review, SLA/on-call dan incident escalation. |
| Security/Compliance | RLS/access review, data rekening, secrets, retensi dan review data/financial representations. |
| QA/Release | Unit/contract/integration/UAT evidence, regression matrix, commit/environment traceability, rollback evidence. |
| Provider liaison | Kontrak signature/replay/ACK, sandbox, transfer/query/status/history dan escalation contact. |

## 13. Artefak dan tes yang perlu dihasilkan

- Finance decision record + state machine dan canonical event mapping.
- SQL design untuk revenue counterpart, payout refund reversal, ride payment/earning dan cutover driver; source migration canonical ditentukan sebelum implementasi.
- Contract/integration tests untuk lock, race, idempotency, refund, mapping, RLS dan payout exception.
- Reconciliation report dan parity checklist yang dapat dijalankan per transaction ID.
- Runbook callback late-payment, COD/cash dispute, payout unknown/failed, manual resolution, kill switch dan data privacy.
- Staging UAT evidence (commit, schema/deployment version, test IDs, masked provider references, results, approver) dan pilot go/no-go record.

Tidak cukup jika hanya contract test berbasis string lulus. Uji SQL transactional behavior, deployed RPC/RLS, provider sandbox dan nilai ledger perlu bukti terpisah.

## 14. Hubungan dengan rencana dan runbook yang ada

- **Dipertahankan:** prinsip append-only, server-side amount/commission/fee, idempotency, hold/release, merchant withdrawal UI, GDC adapter, fail-closed gates dan aktivasi berurutan dari rencana konsolidasi payout serta runbook GDC.
- **Ditambahkan sebagai blocker:** komisi platform pasangan, refund reversal di payout ledger, canonical payout UI kurir, ride passenger payment/cash, COD collection proof, late-expiry webhook disposition, semantic callback dedupe dan disposition withdrawal FAILED/UNKNOWN.
- **Tidak mengulang/mengganti:** tahap fondasi dan merchant withdrawal yang sudah tercatat implementasi di rencana konsolidasi. Setiap langkah harus diverifikasi lagi terhadap branch dan schema target sebelum klaim selesai.
- **Production:** dokumen ini bukan instruksi untuk menerapkan bundle, mengubah database/secret, membuka gate atau menjalankan transaksi; ikuti deployment/approval proses repository dan runbook environment.

## 15. Definition of Done

Rencana perbaikan dianggap selesai untuk **pilot terbatas** hanya bila:

- Policy dana, gross/net, commission, refund, cash/COD, available/hold dan withdrawal ditandatangani pemilik proses.
- Semua jalur memakai mapping canonical dan source-specific ledger event; platform commission seimbang dengan owner debit/collection accounting.
- Refund/reversal, hold/release, ride/cash/COD, late QRIS, failed/unknown payout teruji dan memiliki operator workflow.
- Driver/courier tidak lagi memiliki dua jalur saldo withdrawable; finance statement, owner UI dan admin queue konsisten.
- RLS, idempotency, concurrent mutation, provider integration, notification failure, monitor dan privacy evidence lulus di staging.
- Alert dan runbook benar-benar dijalankan; backup/recovery, kill switch dan stop conditions terbukti.
- Sign-off Product, Finance, Operations, Engineering, Security dan owner tercatat; tiap activation gate dibuka satu demi satu.

**Kondisi awal audit:** source-level dan dokumentasi saja; tes lokal belum berjalan karena `vitest` belum terpasang dan production/staging runtime tidak diperiksa. Status ini harus diperbarui berdasarkan evidence baru, bukan diasumsikan selesai dari keberadaan source/migration.
