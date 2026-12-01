# RANCANGAN — BELUM BERLAKU

## SURAT KEPUTUSAN MANAJEMEN SADESA
### TENTANG ARAH KEBIJAKAN ALOKASI ONGKIR, EARNING KURIR, KOMISI, SUBSIDI, PAYOUT, DAN REFUND — FASE 7

**Nomor:** ____________________________________
**Tanggal penetapan:** ____________________________________
**Status dokumen:** Rancangan untuk ditinjau dan disahkan; belum merupakan keputusan organisasi yang berlaku.
**Penetap:** Manajemen SaDesa (nama/jabatan pejabat berwenang belum dicantumkan).

> **Peringatan status:** Empat butir di bawah telah dikonfirmasi pengguna sebagai arah kebijakan Fase 7 pada 1 Desember 2026, tetapi belum terdapat bukti sign-off formal Finance/reviewer kedua. Naskah ini meminta ratifikasi dan penetapan formal. Draf ini tidak mengotorisasi perubahan saldo, backfill transaksi historis, aktivasi komisi/payout, atau pelepasan feature gate.

### MENIMBANG

a. bahwa pelaksanaan pengiriman, pencatatan ongkir, pendapatan kurir, komisi, subsidi, payout, dan refund harus mempunyai dasar perhitungan yang konsisten, dapat direkonstruksi, dan dapat diaudit;
b. bahwa hasil telaah Fase 7 menemukan perbedaan antara ongkir yang dibayar pelanggan, estimasi earning kurir, fee/komisi, dan saldo pada jalur ledger yang berbeda;
c. bahwa formula gross earning serta alokasi diskon, surcharge, dan subsidi belum disepakati, sementara penerapan fallback `shipping_cost` sebagai earning berisiko membukukan hak kurir yang tidak ditetapkan;
d. bahwa diperlukan penegasan arah kebijakan yang telah dikonfirmasi serta daftar blocker yang wajib diselesaikan sebelum posting nominal atau payout diaktifkan;

### MENGINGAT

1. Prinsip kehati-hatian, akurasi pencatatan, keterlacakan transaksi, dan pemisahan antara dana pelanggan, subsidi, hak kurir, komisi, biaya provider, serta biaya penarikan;
2. Hasil telaah teknis dan kebijakan Fase 7 dalam dokumentasi SaDesa, termasuk jalur `payout_commission_settings`/`payout_ledger` dan `courier_financial_policy`/`courier_balance_ledger`;
3. Konfirmasi arah kebijakan Fase 7 oleh pemohon pada 1 Desember 2026, yang masih memerlukan ratifikasi formal oleh pejabat berwenang dan Finance;

### MEMUTUSKAN

**Menetapkan:** RANCANGAN KEPUTUSAN MANAJEMEN SADESA TENTANG ARAH KEBIJAKAN ALOKASI ONGKIR, EARNING KURIR, KOMISI, SUBSIDI, PAYOUT, DAN REFUND — FASE 7, dengan ketentuan sebagai berikut.

### KESATU — MAKSUD DAN RUANG LINGKUP

Rancangan ini menjadi dasar peninjauan dan ratifikasi kebijakan terkait penerimaan dana QRIS, alokasi ongkir dan subsidi, pengakuan earning kurir, komisi delivery, saldo payout, refund, koreksi, dan cutover. Ketentuan dalam rancangan ini belum berlaku sampai disahkan oleh pejabat yang berwenang dan blocker pada diktum berikut diselesaikan sesuai gerbang implementasi.

### KEDUA — ARAH KEBIJAKAN YANG DIMINTA UNTUK DIRATIFIKASI

Manajemen diminta meratifikasi empat arah kebijakan berikut, yang telah dikonfirmasi sebagai arahan Fase 7 namun belum menjadi pengesahan organisasi formal:

1. Dana hasil settlement QRIS masuk ke **akun utama**. Diktum ini tidak menetapkan nama bank/provider atau mengubah kredensial dan konfigurasi settlement.
2. Komisi menggunakan **konfigurasi admin yang sudah ada**; tidak boleh menanam rate baru di kode. Finance dan Engineering wajib menetapkan policy canonical, rate/basis/tanggal efektif yang berlaku dari konfigurasi tersebut, menyimpan versinya, dan mencegah komisi ekonomi yang sama terdebit dua kali.
3. Earning kurir baru **eligible setelah pesanan selesai** berdasarkan status final yang diverifikasi server. Persyaratan pembayaran yang berlaku, termasuk bukti status `PAID` untuk jalur non-COD dan penanganan COD/hold, tidak boleh dilonggarkan oleh ketentuan ini. Eligible tidak otomatis berarti available untuk ditarik.
4. Refund setelah payout **dapat menimbulkan saldo negatif/utang kurir**. Ini hanya mengakui kemungkinan recovery; bukan persetujuan formula prorata, batas saldo negatif, auto-netting, penagihan, atau approval adjustment. Nominal reversal wajib dapat direkonstruksi dan mengikuti aturan yang kelak disahkan.

### KETIGA — LARANGAN SEMENTARA DAN PENGAMAN

Sebelum seluruh gerbang pada diktum KELIMA dipenuhi, tim dilarang: (a) menganggap `orders.shipping_cost` sebagai earning kurir atau memakai nilai itu sebagai fallback kredit payout; (b) menerbitkan atau mengubah posting nominal earning, komisi delivery, subsidi, reversal, atau saldo pembuka berdasarkan asumsi/default yang belum disahkan; (c) mengenakan komisi ekonomi yang sama melalui lebih dari satu ledger; (d) mengaktifkan payout/withdrawal untuk nominal yang belum direkonsiliasi; dan (e) mengubah atau melakukan backfill transaksi historis. Policy payout dan feature gate harus tetap fail-closed. Ketentuan ini tidak menghalangi pencatatan operasional yang telah berjalan dan telah disahkan terpisah, sepanjang tidak menciptakan posting baru berdasarkan formula yang belum disetujui.

### KEEMPAT — BLOCKER DAN PENANGGUNG JAWAB

Daftar blocker, materi keputusan yang belum tersedia, penanggung jawab yang disarankan berdasarkan fungsi, dan kriteria penutupannya tercantum dalam **Lampiran I**, yang menjadi bagian tidak terpisahkan dari rancangan ini. Penunjukan dalam lampiran merupakan rekomendasi fungsi; nama pejabat/pemilik aktual wajib ditetapkan Manajemen. Tidak ada nilai formula atau alokasi yang dianggap disetujui hanya karena tercantum sebagai opsi atau rekomendasi teknis.

### KELIMA — GERBANG SEBELUM IMPLEMENTASI DAN PAYOUT

Perubahan yang mem-post nominal hanya dapat diajukan setelah semua syarat berikut terpenuhi dan dibuktikan tertulis:

1. Finance menetapkan F7-01 sampai dengan F7-08, termasuk formula, payer/penerima setiap komponen, contoh transaksi yang seimbang, policy/version, pembulatan, tanggal efektif, dan cutover; keputusan ditandatangani pemilik Finance serta reviewer Finance kedua.
2. Product/Operations mengesahkan matriks status pembayaran dan pengiriman, perlakuan COD, hold/release, pembatalan, refund parsial/penuh, sengketa, serta SLA operasional.
3. Engineering memetakan sumber data, satu jalur posting otoritatif, keterkaitan atau penghentian jalur ledger lain tanpa kehilangan kewajiban yang sah, snapshot versioned, kontrol akses, audit trail, serta idempotency dan concurrency.
4. Tes unit, integrasi database/RPC, rekonsiliasi staging, dry-run/shadow comparison, pengujian retry dan refund, dan pemeriksaan saldo oleh Finance/reviewer kedua dinyatakan lulus; prosedur monitoring, rollback, dan feature gate tersedia.
5. Tidak ada backfill, perubahan saldo historis, atau aktivasi produksi tanpa persetujuan tertulis tersendiri, bukti rekonsiliasi per kurir/transaksi, tanggal cutover, dan approver yang ditunjuk.

### KEENAM — PELAKSANAAN DAN PELAPORAN

Finance mengoordinasikan penetapan kebijakan akuntansi dan rekonsiliasi. Product/Operations menetapkan kebutuhan operasional. Engineering menyiapkan spesifikasi dan implementasi setelah kebijakan ditutup. Setiap pemilik fungsi melaporkan keputusan, bukti, risiko tersisa, dan status blocker kepada Manajemen sebelum permohonan aktivasi. Perubahan kebijakan setelah disahkan harus melalui persetujuan dan pencatatan versi yang dapat diaudit.

### KETUJUH — KETENTUAN BERLAKU

Dalam status sekarang, dokumen ini hanya merupakan rancangan untuk ditinjau; belum menetapkan kewajiban organisasi dan belum berlaku sebagai dasar posting transaksi. Setelah disetujui, nomor, tanggal berlaku, pejabat penetap, dan ruang lingkup implementasi harus diisi pada naskah final. Kebijakan yang telah disahkan pun tidak membuka payout selama blocker material atau gerbang pada diktum KELIMA belum ditutup.

### KEDELAPAN — PENUTUP

Rancangan ini disampaikan untuk memperoleh koreksi dan keputusan Manajemen. Hal yang belum diputuskan tetap berstatus blocker dan wajib diputuskan secara eksplisit; tidak boleh ditafsirkan sebagai delegasi kepada sistem untuk memilih nilai default.

Ditetapkan di: ____________________________________
Pada tanggal: ____________________________________

**PEJABAT MANAJEMEN YANG BERWENANG**
Nama: ____________________________________
Jabatan: ____________________________________
Tanda tangan: ____________________________________

**Persetujuan/ratifikasi Finance**
Pemilik Finance — Nama/Jabatan: ____________________________________  Tanggal: __________
Reviewer Finance kedua — Nama/Jabatan: ____________________________________  Tanggal: __________

---

## LAMPIRAN I — MATRIKS BLOCKER FASE 7

Lampiran ini adalah register keputusan; status “terkonfirmasi” menunjukkan arahan pengguna yang perlu ratifikasi formal, bukan persetujuan Finance final. Penanggung jawab pada kolom berikut adalah fungsi yang disarankan, bukan nama/penunjukan aktual.

| ID | Pokok dan status saat ini | Keputusan/isu yang masih harus ditutup | Pemilik yang disarankan | Syarat penutupan sebelum implementasi |
|---|---|---|---|---|
| F7-01 | Gross earning kurir — **BLOCKER** | Tetapkan basis earning (jadwal kompensasi terpisah, bagian ongkir, atau formula lain), unit, tarif, batas, dan contoh. Jangan fallback ke `shipping_cost`. | Finance + Operations; Engineering memetakan resolver | Formula tertulis dan contoh per skenario disetujui; snapshot dapat merekonstruksi gross earning. |
| F7-02 | Ongkir, diskon, surcharge, subsidi — **BLOCKER** | Tetapkan nilai referensi, tagihan pelanggan, diskon merchant, subsidi platform, payer tiap promo, surcharge, penerima dan aturan rekonsiliasi. **Formula alokasi belum disepakati; tidak diasumsikan dalam SK ini.** | Finance + Product/Operations; Merchant Operations untuk promo merchant | Setiap sumber dan penggunaan dana terdefinisi; contoh transaksi balance dan payer mempunyai otorisasi/bukti. |
| F7-03 | Komisi dan konsolidasi ledger — **ARAH TERKONFIRMASI; DESAIN MASIH BLOCKER** | Gunakan konfigurasi admin yang ada. Tentukan policy canonical/version, rate dan basis efektif, serta rekonsiliasi `payout_commission_settings`/`payout_ledger` dengan `courier_financial_policy`/`courier_balance_ledger`; satu komisi ekonomi tidak boleh dipotong dua kali. | Finance sebagai pemilik kebijakan; Engineering sebagai pemilik integrasi ledger | Pemetaan policy dan kewajiban historis disetujui; uji memastikan hanya satu pengakuan ekonomi atau relasi accrual/settlement eksplisit. |
| F7-04 | Eligibility, pembayaran, saldo available — **ARAH TERKONFIRMASI; ATURAN OPERASIONAL TERBUKA** | Earning eligible setelah pesanan selesai. Tetapkan status `PAID`, metode non-COD/COD, hold/release, rekonsiliasi kas COD, status review dan kapan saldo menjadi available. | Finance + Product/Operations; Engineering menerapkan validasi server | Matriks status dan pembayaran disahkan; eligibility terpisah dari availability; tes `PAID`, COD, gagal/tertunda/`PAID_REVIEW` lulus. |
| F7-05 | Refund, reversal, utang kurir — **KEMUNGKINAN TERKONFIRMASI; FORMULA BLOCKER** | Refund setelah payout dapat membuat saldo negatif/utang. Tetapkan prorata refund, event pembalik, limit/ambang, auto-netting, approval, recovery/penagihan, dispute, dan audit. | Finance + Operations; Legal/Compliance bila ada proses penagihan; Engineering untuk ledger | Matriks event-ke-nominal dan approval disahkan; reversal append-only, tertaut ke transaksi asal, idempotent; skenario saldo negatif diuji. |
| F7-06 | Snapshot, versi, dan pembulatan — **BLOCKER** | Tetapkan field wajib, kapan snapshot dikunci, policy/rate-card version, otoritas koreksi, presisi/pembulatan dan penerima selisih. | Finance + Product; Engineering untuk skema dan audit | Kontrak snapshot disetujui dan cukup untuk menghitung ulang setiap rupiah; pembulatan/replay direkonsiliasi. |
| F7-07 | Saldo lama dan cutover — **BLOCKER** | Putuskan forward-only atau backfill terkontrol, tanggal cutover, sumber bukti, rekonsiliasi per kurir, saldo pembuka, reviewer kedua. | Finance sebagai pemilik cutover; Engineering untuk migrasi idempotent | Keputusan tertulis, daftar saldo dan bukti, rekonsiliasi serta persetujuan reviewer; tidak ada agregat UI sebagai sumber saldo. |
| F7-08 | Fee provider dan withdrawal — **BLOCKER** | Tetapkan payer biaya provider/withdrawal dan bukti sumber; pisahkan provider fee, fee penarikan pemilik, komisi delivery, dan subsidi. | Finance; Treasury/Operations untuk bukti provider; Engineering untuk pencatatan | Kategori/akun, payer dan dokumen pendukung ditetapkan; tidak dicampur ke alokasi ongkir tanpa keputusan eksplisit. |

## LAMPIRAN II — CHECKLIST DOKUMEN PENGESAHAN

Sebelum naskah berubah menjadi keputusan final, lengkapi dan lampirkan: (1) nomor dan tanggal keputusan; (2) nama/jabatan pejabat berwenang; (3) persetujuan Finance owner dan reviewer kedua; (4) jawaban tertulis F7-01–F7-08; (5) contoh transaksi dan rekonsiliasi yang disetujui; (6) tanggal efektif/cutover dan lingkup cohort; serta (7) bukti UAT/staging, monitoring, rollback, dan otorisasi aktivasi yang terpisah.

**Acuan kerja internal:** `docs/draft-keputusan-finance-fase7.md` dan `docs/arsitektur-ongkir-wilayah.md`. Acuan tersebut merupakan bahan kerja teknis; bukan pengganti penetapan formal.
