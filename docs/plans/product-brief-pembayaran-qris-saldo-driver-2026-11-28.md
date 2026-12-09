# Product Brief: Pembayaran QRIS, Saldo Merchant, dan Penghasilan Driver

**Status:** Draft untuk review Product, Finance, Operations, dan Engineering<br>
**Tanggal:** 28 November 2026<br>
**Repository/branch acuan:** `bonangpanjinur/Sadesa-fix`, `main`, commit `da8e6f170e5dd256268d421ee05ac2d6a815130c`<br>
**Sumber:** Audit kode dan dokumentasi repository; belum membuktikan kondisi production. Lihat juga [Audit QRIS MPM](../audits/audit-checkout-gdc-qris-mpm-2026-11-01.md), [Audit komisi dan saldo](../audits/audit-komisi-saldo-gdc-qris-2026-11-27.md), [Kebijakan biaya QRIS GDC](../audits/gdc-qris-fee-policy-2026-11-27.md), [Runbook sandbox QRIS](../operations/gdc-qris-mpm-sandbox-runbook.md), dan [Runbook aktivasi payout](../operations/gdc-payout-activation-runbook.md).

## 1. Ringkasan

Sadesa membutuhkan alur pembayaran dan pembukuan yang dapat menjelaskan perjalanan uang dari pembeli/penumpang hingga menjadi penghasilan merchant dan driver, potongan komisi platform/admin, serta pencairan ke rekening penerima. Pembayaran marketplace menggunakan QRIS dinamis; perjalanan ojek penumpang perlu mendukung QRIS dinamis dan tunai. Pengantaran barang memiliki alur tersendiri, termasuk opsi COD jika kebijakan produk mengizinkannya.

Produk harus menyimpan status pembayaran, pemenuhan layanan, earning, komisi, refund, dan withdrawal sebagai status yang berbeda. QRIS sukses tidak otomatis berarti merchant atau driver sudah memiliki saldo yang tersedia dicairkan. Semua mutasi uang wajib berasal dari event tervalidasi, dicatat idempoten, dapat direkonsiliasi, dan terlindungi dari pembayaran atau potongan ganda.

## 2. Masalah yang ingin diselesaikan

Audit repository menemukan fondasi QRIS marketplace dan payout, tetapi belum satu rangkaian finansial yang konsisten di semua tipe transaksi. Potongan komisi belum mempunyai posting pendapatan pasangan untuk platform; refund belum membalik earning pada payout ledger; UI pencairan driver masih menggunakan saldo/withdrawal lama; dan flow ojek penumpang belum merekam pilihan pembayaran atau rekonsiliasi fare. QRIS yang terlambat setelah expiry dan cash/COD juga memerlukan proses review/settlement yang eksplisit.

Dampak bagi pengguna dan operasi:

- Merchant atau driver dapat melihat nilai yang tidak konsisten antara halaman keuangan, saldo, dan pencairan.
- Platform belum dapat membuktikan secara akuntansi bahwa potongan komisi menjadi pendapatan platform satu kali.
- Refund berisiko tidak mengurangi kembali saldo yang sudah dikreditkan.
- Penumpang, driver, admin, dan Finance tidak memiliki satu status pembayaran yang sama untuk perjalanan tunai/QRIS.
- Event provider yang duplikat, terlambat, atau ambigu berisiko memerlukan intervensi manual yang tidak terstruktur.

## 3. Visi dan prinsip produk

**Visi:** setiap transaksi marketplace, pengantaran, dan ojek memiliki jejak uang yang dapat dipahami pengguna dan direkonsiliasi admin dari pembayaran awal sampai pencairan akhir.

Prinsip:

1. **Server authoritative:** jumlah, status final, komisi, dan saldo tidak ditentukan oleh browser atau input nominal pengguna.
2. **Satu transaksi, satu posting:** retry, callback, polling, dan rekonsiliasi tidak membuat kredit atau potongan ganda.
3. **Pisahkan domain:** pesanan barang, jasa pengantaran, COD, dan perjalanan penumpang memiliki reference, lifecycle, dan basis biaya yang sesuai; jangan memakai status order sebagai status ride.
4. **Saldo yang jujur:** pisahkan pending, available, held, paid, fee/commission, refund/reversal, dan needs-review.
5. **Gagal tertutup:** mismatch, timeout, signature tidak sah, atau status provider yang belum final tidak dianggap sukses dan tidak memicu payout.
6. **Jejak audit lengkap:** tiap mutasi punya source ID, reason, idempotency key, waktu, policy/rate snapshot, dan referensi ke mutasi yang dibalik.
7. **Privasi:** data rekening dilindungi, dimasking, dan hanya dapat diakses pihak berwenang dengan audit.

## 4. Pengguna dan kebutuhan

| Pengguna | Kebutuhan utama |
|---|---|
| Pembeli marketplace | Membayar total order dengan QRIS dinamis; melihat status pembayaran, expiry, dan instruksi saat status masih diverifikasi. |
| Merchant | Melihat pesanan dibayar, rincian gross/komisi/net, saldo pending/available/held, refund, dan status pencairan. |
| Driver/courier pengantar barang | Melihat penghasilan delivery yang terpisah dari nilai barang; mengetahui komisi, status saldo, COD dan rekonsiliasi, serta mencairkan saldo. |
| Penumpang ojek | Memilih QRIS dinamis atau tunai (sesuai cakupan lokasi/layanan), mengetahui fare final dan bukti/status pembayaran. |
| Driver ojek | Melihat fare, metode/status pembayaran, earning bersih dan komisi sekali untuk perjalanan yang diselesaikan, serta penyelesaian tunai/pencairan. |
| Admin/Finance/Ops | Memetakan dan merekonsiliasi pembayaran, earning, komisi, refund, COD, withdrawal, dispute, dan anomali tanpa mengedit ledger secara langsung. |

## 5. Cakupan

### In scope

- QRIS MPM dinamis untuk checkout produk marketplace, nominal terikat ke total order server-side.
- Komponen uang pesanan: nilai barang untuk merchant, biaya delivery dan earning courier sesuai formula bisnis yang disetujui, komisi platform, biaya provider, pajak/biaya lain jika berlaku.
- QRIS dinamis dan tunai untuk transaksi ojek penumpang, dengan state pembayaran dan fare yang terpisah dari `orders`.
- Saldo/ledger merchant dan driver, potongan komisi sekali per earning event, hold withdrawal, pencairan, fee, refund/reversal, dan reconciliation.
- COD pada tipe pemesanan yang disetujui: expected cash, bukti/laporan collection, varians dan review admin.
- UI status dan statement untuk buyer, merchant, driver, admin/Finance.
- Monitoring untuk callback terlambat, mismatch, withdrawal/settlement ambigu, backlog, saldo tertahan, dan hasil rekonsiliasi.

### Out of scope untuk rilis awal

- Otomatisasi refund provider live sebelum kontrak dan kontrol staging terverifikasi.
- Pencairan instan tanpa approval/reconciliation.
- Payout untuk e-wallet atau bank/provider yang belum didukung secara teknis dan operasional.
- Menggabungkan merchant marketplace, provider jasa, kurir barang, dan driver ride ke satu rumus saldo tanpa pemetaan source yang eksplisit.
- Mengklaim saldo sebagai rekening bank, escrow, atau laporan keuangan resmi tanpa validasi Finance/legal/regulasi.

## 6. Alur produk yang diusulkan

### A. Checkout marketplace dengan delivery

1. Buyer membuat order; server memvalidasi harga, stok, ongkos/jenis delivery, merchant, total, serta channel pembayaran.
2. Server membuat satu QRIS dinamis untuk payment attempt yang terikat pada order, merchant mapping, amount, currency, external/provider reference dan batas waktu.
3. Buyer membayar. Status `PAID` hanya ditetapkan setelah query/callback provider tervalidasi atau proses settlement resmi lainnya mencocokkan identitas dan nominal.
4. Order diproses dan delivery diselesaikan melalui lifecycle order/courier tersendiri.
5. Setelah eligibility earning terpenuhi menurut kebijakan refund/fulfillment, sistem membukukan earning merchant dan earning courier (jika delivery berbayar), potongan platform masing-masing satu kali, dan posting pendapatan platform berpasangan.
6. Refund, pembatalan, selisih COD atau koreksi menghasilkan reversal/adjustment terhubung ke event asal; tidak menghapus jejak transaksi.
7. Saldo yang eligible dapat diminta untuk dicairkan; request membuat hold, lalu diproses/diinquiry dan direkonsiliasi. Hasil ambigu masuk needs-review, bukan retry otomatis.

**Catatan:** QRIS MPM merchant dapat melakukan settlement langsung ke rekening/MID merchant. Jika demikian, ledger harus menyatakan apakah saldo merupakan catatan earning net/komisi atau kewajiban yang benar-benar dipegang platform. Product dan Finance wajib menentukan model penerima dana sebelum rilis.

### B. Ojek penumpang dengan QRIS

1. Penumpang membuat ride request; fare awal/estimasi ditandai sebagai estimasi dan tidak dianggap final.
2. Setelah driver menerima dan fare final dapat ditentukan sesuai aturan tarif, backend membuat QRIS dinamis yang terikat ke ride/payment attempt.
3. Provider memvalidasi pembayaran terhadap ride ID/reference, fare final, currency, expiry dan merchant mapping.
4. Ride selesai dan earning driver dikreditkan setelah status ride serta bukti pembayaran memenuhi aturan eligibility.
5. Sistem membukukan komisi platform satu kali pada ledger driver dan ledger pendapatan platform; statement menunjukkan gross fare, potongan, net, dan statusnya.

### C. Ojek penumpang tunai

1. Fare final ditampilkan sebelum/ketika perjalanan selesai sesuai kebijakan tarif.
2. Penumpang membayar langsung kepada driver; driver/penumpang mengonfirmasi collection sesuai kontrol yang disetujui.
3. Sistem mencatat `CASH_COLLECTED` (atau status setara), bukti/aktor/waktu, fare final dan potensi selisih. Status perjalanan selesai tidak dengan sendirinya menjadi bukti cash diterima.
4. Komisi platform dihitung sekali dan mekanisme pelunasannya ditentukan Finance: netting saldo/withdrawal, setoran, atau cara lain. Hindari saldo negatif yang tidak diberitahu kepada driver dan hindari potongan ganda.
5. Perselisihan, laporan tidak cocok, atau pembatalan masuk review; tidak diubah diam-diam menjadi paid.

### D. Pengantaran barang COD (jika tetap didukung)

COD bukan metode tunai umum untuk semua checkout. Sistem menetapkan tipe order yang eligible dan jumlah tagihan tunai server-side, mengumpulkan bukti penerimaan/penyerahan, mencatat expected vs collected dan varians, serta mengaitkan setoran/review admin ke transaksi. Kebijakan siapa menerima cash dan kapan merchant/courier memperoleh earning harus jelas.

### E. Saldo dan withdrawal

- Mutasi kredit, komisi, refund, hold, release, debit payout dan adjustment selalu append-only dan idempoten.
- Request withdrawal memeriksa saldo available secara atomik dan membuat hold untuk mencegah double spend.
- Admin/Finance memakai state transition berizin dan tercatat; `PAID` hanya setelah bukti provider/settlement cocok.
- `PENDING`, `PROCESSING`, `FAILED`, `UNKNOWN`, `NEEDS_REVIEW`, `REJECTED` dan `PAID` memiliki semantik dan tindakan yang eksplisit.
- Fee, principal, nilai bersih yang diterima, serta syarat minimum/maksimum tampil sebelum konfirmasi.

## 7. Kebutuhan fungsional dan acceptance criteria

### FR-1 — QRIS dinamis marketplace

- QRIS unik per payment attempt dan terikat pada order/merchant mapping yang tervalidasi.
- Amount/currency berasal dari server; client tidak dapat mengubah nilai transaksi.
- Status provider, signature/identity/reference dan jumlah diperiksa sebelum settlement.
- Duplicate/out-of-order event tidak menggandakan settlement, earning, notifikasi atau komisi.
- Expiry, pembayaran terlambat, timeout, mismatch dan callback gagal masuk state yang dapat ditindaklanjuti; transaksi ambigu tidak ditandai gagal/sukses secara spekulatif.

### FR-2 — Earning dan komisi

- Untuk tiap source earning tersedia snapshot gross, rate, basis, komisi, net, source type/ID, policy version dan timestamp.
- Merchant earning, courier delivery earning dan driver ride earning adalah source/event berbeda.
- Komisi dipotong tepat sekali sesuai tarif dan formula yang disetujui; platform memiliki posting pendapatan pasangan yang dapat direkonsiliasi.
- Tidak ada kredit earning hanya karena status pembayaran buyer; syarat fulfillment, refund window/hold dan collection harus terpenuhi.
- Statement menjelaskan setiap baris dan saldo berjalan.

### FR-3 — Tunai dan COD

- Cash hanya tersedia pada tipe layanan yang disetujui dan server memvalidasi jenis transaksi.
- Tunai yang dilaporkan memiliki actor, waktu, nominal expected/collected, bukti atau konfirmasi, serta audit status.
- Varians, duplikasi, laporan tanpa order/ride yang sah, dan upaya modifikasi setelah final ditolak atau diarahkan ke review.
- Proses komisi cash tidak membuat pemotongan dua kali atau saldo negatif tanpa kebijakan dan notifikasi.

### FR-4 — Saldo dan pencairan

- Merchant dan driver memakai API/ledger canonical yang sama untuk ringkasan, history, create withdrawal, dan admin review.
- Withdrawal request atomik, idempoten, hold hanya sekali, dapat dilepas saat reject/cancel yang sah, dan tidak dibelanjakan bersamaan.
- Transfer hanya didukung ke metode payout yang benar-benar tersedia.
- Hasil ambigu atau provider timeout tidak memicu resubmit otomatis; operator dapat melakukan inquiry, reconcile, dan disposition dengan audit.
- `PAID` memerlukan bukti transfer yang dapat direkonsiliasi; bukan sekadar tombol manual tanpa evidence.

### FR-5 — Refund, pembatalan dan koreksi

- Refund penuh/parsial memetakan dampaknya kepada amount order/ride, merchant, courier, komisi platform dan saldo yang sudah dibayar.
- Reversal bersifat idempoten, source-linked dan tidak menghapus entry awal.
- Sistem menangani refund saat earning pending, available, held, withdrawal processing dan sudah paid.
- Refund/payment race menghasilkan state review yang dapat dioperasikan dan tidak membuat kredit/deduksi ganda.

### FR-6 — Privasi, keamanan, audit

- RLS/RPC hanya memperbolehkan owner membaca data saldo miliknya; admin akses terkontrol dan cross-owner diblokir.
- Penulisan ledger hanya dari service-authorized server path; tidak ada direct browser insert/update.
- Data rekening dimasking dan tidak ditampilkan dalam log/telemetry; akses raw dibatasi dan diaudit.
- Kunci idempotensi unik mencegah duplikasi mutation lintas retry dan concurrent request.

### FR-7 — Rekonsiliasi dan operasi

- Dashboard/statement membandingkan provider payment, order/ride, ledger payee, commission revenue, refund, withdrawal dan bukti bank.
- Mismatch amount/reference/currency, payment terlambat, missing ledger counterpart, aged hold, webhook backlog, payout unknown/failed dan COD variance menghasilkan alert serta queue review.
- Setiap review memiliki owner, SLA, tindakan, evidence dan alasan resolusi.

## 8. Kebijakan bisnis yang harus diputuskan sebelum implementasi

| Keputusan | Pertanyaan yang harus dijawab | Pemilik keputusan |
|---|---|---|
| Penerima dana QRIS | Dana masuk langsung ke MID merchant atau rekening platform? Apakah model berbeda untuk ride/merchant tertentu? Siapa bertanggung jawab atas refund? | Product + Finance + Legal/Compliance |
| Basis commission merchant | Subtotal produk, total setelah diskon, atau nilai lain? Apakah ongkir/provider fee dikecualikan? | Product + Finance |
| Basis commission driver | Gross earning delivery/fare atau ongkir/fare tertentu? Bagaimana rounding, minimum dan perubahan tarif? | Product + Finance + Operations |
| Timing saldo available | Paid saja atau menunggu fulfillment/settlement/refund window? Berapa reserve dan SLA? | Finance + Operations |
| Tunai ride | Siapa menerima fare? Bagaimana komisi platform dilunasi dan disetor? Apa bukti yang diwajibkan? | Product + Finance + Operations |
| COD parcel | Kapan COD tersedia, siapa menerima cash, bagaimana uang disetor, dan kapan earning menjadi available? | Operations + Finance |
| Refund/dispute | Refund penuh/parsial; siapa menanggung komisi/provider fee; bagaimana bila earning sudah dicairkan? | Finance + Support |
| Withdrawal | Min/max, fee dan pihak penanggung, bank yang didukung, maker-checker, cut-off dan SLA? | Finance + Operations |
| Retensi & data rekening | Akses, enkripsi/tokenisasi, masking, retention dan deletion policy? | Security + Legal |

**Gate:** keputusan yang memengaruhi pemilik dana, komisi, atau liability tidak boleh ditentukan hanya oleh Engineering atau diasumsikan dari implementasi lama.

## 9. Ukuran keberhasilan

Target angka ditetapkan setelah baseline staging/pilot dan persetujuan Finance/Ops. Metrik yang perlu diukur:

- Persentase payment QRIS yang direkonsiliasi otomatis tanpa mismatch.
- Jumlah/durasi payment `PENDING`, webhook/reconcile backlog, late-paid, dan needs-review.
- Selisih nilai provider vs order vs ledger payee vs revenue komisi platform.
- Duplicate credit/commission/withdrawal atau saldo negatif yang tidak disengaja (target operasional: nol).
- Persentase withdrawal yang selesai sesuai SLA; jumlah dan usia saldo held/unknown/failed.
- COD/ride cash variance, bukti collection lengkap, dan waktu penyelesaian dispute.
- Persentase refund yang menghasilkan reversal ledger lengkap sebelum/bersamaan dengan penyelesaian refund.
- Tingkat sukses pengguna menyelesaikan pembayaran dan melihat status konsisten pada buyer, merchant, driver, dan admin.

## 10. Rencana delivery dan release gates

1. **Discovery & finance sign-off:** selesaikan kebijakan pada bagian 8 dan satu skema financial event/mapping untuk order, delivery, ride, cash, QRIS, commission, refund, dan withdrawal.
2. **Ledger correctness:** posting revenue platform; payout reversal; rekonsiliasi historical/legacy; cutover UI kurir/finance ke canonical ledger; definisi refund hold.
3. **State and operations:** late-payment review, semantic webhook idempotency, COD/cash audit trail, payout failed/unknown resolution, dashboard dan alert.
4. **Staging UAT terisolasi:** uji schema/RLS dan provider sandbox, seluruh mismatch/retry/race/expiry/refund/withdrawal/cash scenario; lampirkan evidence per commit dan environment.
5. **Controlled pilot:** cohort dan limit kecil dengan owner on-call, kill switch, runbook, refund manual fallback, dan sign-off Product/Finance/Ops/Security.
6. **Scale-up:** hanya jika rekonsiliasi dan metrik stabil selama periode pilot yang disepakati.

Semua gate earning/withdrawal/payout tetap fail-closed sebelum tahap masing-masing. Deployment migration/function, secrets/provider config, dan aktivasi production merupakan aktivitas terpisah; PB ini **tidak mengotorisasi perubahan production atau transaksi live**.

## 11. Risiko dan mitigasi

- **Risiko accounting tidak seimbang:** platform memotong komisi tapi tidak mencatat penerimaannya. Mitigasi: ledger/journal dua sisi dan rekonsiliasi wajib.
- **Risiko refund setelah payout:** saldo tersedia melebihi hak bersih. Mitigasi: reversal idempoten, reserve/hold, debt/recovery policy, alert.
- **Risiko double count antar legacy dan canonical:** satu transaksi dipotong dua kali atau dua saldo berbeda. Mitigasi: cutover satu peran/sumber, backfill tervalidasi, nonaktifkan penulisan legacy secara terkontrol.
- **Risiko dana dipegang pihak yang berbeda dari asumsi produk:** liability dan refund tidak jelas. Mitigasi: model per kanal dan beneficiary mapping yang disetujui sebelum aktivasi.
- **Risiko callback/provider ambigu:** user membayar tetapi order/payout belum final. Mitigasi: pending/review, reconciliation, event semantic idempotency dan operasi ber-SLA.
- **Risiko fraud cash/COD:** laporan collection tidak sama dengan uang diterima. Mitigasi: bukti, batas, review varians, audit actor dan collection/deposit reconciliation.
- **Risiko kebocoran rekening:** raw bank details dapat terekspos. Mitigasi: minimisasi, masking, encryption/tokenization dan akses auditable.

## 12. Definition of Ready dan Definition of Done

### Ready untuk implementasi

- Keputusan kebijakan finansial dan rumus per tipe transaksi telah ditandatangani Product/Finance/Ops.
- Schema event, source IDs, beneficiary, policy version, ledger posting/reversal dan idempotency disepakati.
- State machine order, ride, payment, earning, COD dan withdrawal ditinjau.
- Test cases, data staging non-produksi, peran operator, runbook, alert dan recovery path ditetapkan.

### Done untuk pilot terbatas

- Acceptance criteria FR-1 sampai FR-7 lulus pada unit/contract dan integration tests yang sesuai.
- Migration/RPC/RLS/functions diverifikasi pada schema staging dari commit yang dirilis; akses authorized/unauthorized diuji.
- Transaksi sandbox end-to-end berhasil direkonsiliasi sampai payout/hold/refund tanpa double entry.
- Late payment, timeout, callback duplicate/out-of-order, cash variance, withdrawal unknown/failed dan refund setelah earning diuji serta memiliki instruksi operasi.
- UI saldo dan statement merchant/driver cocok dengan ledger canonical; tidak ada layar pencairan aktif yang menggunakan source saldo berbeda.
- Dashboard, alert, log redaction, kill switch, backup/rollback dan escalation owner terverifikasi.
- Approval terpisah Engineering, Finance, Operations, Security dan Product/owner tercatat sebelum gate pilot dibuka.

## 13. Batasan PB

PB ini berangkat dari audit source-level pada commit yang disebutkan di atas. Tes lokal pada saat audit tidak dapat dijalankan karena `vitest` belum terpasang, dan deployment/database/provider production tidak diverifikasi. PB bukan bukti seluruh temuan masih sama setelah commit baru, bukan persetujuan aktivasi, serta bukan keputusan legal/regulasi, perpajakan atau akuntansi formal. Sebelum implementasi, cocokkan kembali dengan branch/release terbaru serta keputusan pemilik proses.
