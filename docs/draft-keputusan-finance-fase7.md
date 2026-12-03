# Draf Keputusan Finance — Fase 7 Ongkir, Earning Kurir, dan Payout

**Status:** Keputusan parsial dikonfirmasi pengguna pada 1 Desember 2026; formula alokasi ongkir/subsidi dan sign-off Finance formal masih terbuka. Bukan instruksi untuk mengaktifkan payout atau mengubah transaksi historis.
**Tanggal draf/konfirmasi:** 1 Desember 2026
**Ruang lingkup:** Alokasi ongkir order marketplace, earning kurir, komisi/fee, subsidi, pengakuan earning, refund, dan hubungan ke payout kurir.

## 1. Tujuan dan batas keputusan

Draf ini meminta Finance menetapkan satu kontrak angka yang dapat direkonstruksi untuk setiap order: apa yang dibayar pelanggan, siapa menanggung diskon/subsidi, berapa gross earning kurir, fee apa yang benar-benar dikenakan, dan berapa net earning yang menjadi hak kurir. Implementasi harus menyimpan snapshot dari keputusan tersebut dan mem-post perubahan saldo secara server-authoritative serta idempotent.

Draf ini **tidak** menganggap `orders.shipping_cost` sebagai pendapatan kurir, tidak menganggap nilai default policy sebagai persetujuan, tidak menyetujui perubahan untuk order historis, dan tidak mengaktifkan policy atau payout. Angka contoh/opsi harus diganti atau disetujui Finance sebelum menjadi spesifikasi final.

## 2. Konteks sistem yang perlu diputuskan

Audit kode menemukan beberapa jalur yang belum menjadi satu kontrak akuntansi:

- `shipping_pricing_contract` menyimpan rincian quote ongkir pelanggan, namun belum menjadi alokasi final untuk bagian kurir, subsidi, dan bagian platform.
- `courier_earning_estimate` dan `courier_platform_fee` disimpan sebagai snapshot order ketika pengiriman selesai; logika lama dapat memakai `shipping_cost` sebagai fallback.
- `payout_ledger` mengkredit earning kurir dari `courier_earning_estimate` dengan fallback ke `shipping_cost`, lalu menghitung komisi dari policy payout yang aktif saat posting.
- `courier_balance_ledger` memiliki debit komisi operasional sendiri berdasarkan `courier_financial_policy`.
- Dashboard pendapatan kurir lama membaca `courier_earnings` dan fee snapshot order, bukan saldo `payout_ledger`.
- Biaya withdrawal pemilik dan provider fee payout adalah jenis biaya berbeda dari komisi delivery; jangan dicampur dengan alokasi ongkir order.

Karena basis dan waktu posting beberapa jalur berbeda, saldo UI, net snapshot, komisi yang ditagihkan, dan saldo withdrawable dapat tidak sama. Sampai keputusan di bawah ditandatangani, jangan melakukan perubahan tarif, backfill, atau aktivasi komisi kurir.

## 3. Keputusan yang telah dikonfirmasi pengguna (1 Desember 2026)

Keputusan berikut berasal dari jawaban pengguna di percakapan terkait task ini dan dikonfirmasi ulang untuk Fase 7. Nama/tanda tangan reviewer Finance kedua dan bukti persetujuan formal organisasi belum dicatat; karena itu keputusan ini menjadi arahan produk untuk implementasi, tetapi tidak membuka feature gate atau mengesampingkan staging/UAT.

| Topik | Keputusan terkonfirmasi | Pemetaan / batas implementasi |
|---|---|---|
| Penerima dana QRIS | Settlement masuk ke akun utama. | Catat akun utama sebagai penerima bisnis. Jangan mengubah kredensial/provider atau menganggap nama akun provider tertentu tanpa bukti konfigurasi operasional. |
| Komisi | Pakai konfigurasi admin yang sudah ada; jangan menanam rate baru di kode. | Untuk `payout_ledger`, repository menandai `payout_commission_settings` sebagai policy canonical yang dikelola admin dan rate-nya disnapshot. Jalur `courier_financial_policy`/`courier_balance_ledger` yang juga dapat mem-post debit delivery harus direkonsiliasi agar tidak terjadi dua potongan ekonomi untuk satu order. |
| Waktu earning | Earning baru eligible setelah pesanan selesai. | Pertahankan pemeriksaan status final server-side. Kode payout saat ini juga mensyaratkan `payment_status = 'PAID'`; syarat bukti bayar tidak boleh dilonggarkan. Eligibility ini tidak dengan sendirinya membuka withdrawal atau membuktikan settlement ke akun utama. |
| Refund setelah payout | Refund dapat menimbulkan saldo negatif/utang kurir. | Persetujuan ini menetapkan kemungkinan recovery, bukan formula prorata, batas utang, auto-netting, approval, atau proses penagihan. Jangan post reversal kurir sampai nilai dan aturan recovery dapat direkonstruksi dari transaksi. |

### Blocker yang masih menahan posting nominal kurir

1. **F7-01/F7-02:** belum ada formula gross earning kurir, pembagian ongkir yang dibayar pembeli, diskon/surcharge, payer subsidi, dan rekonsiliasi tiap komponen. Dilarang menggunakan `shipping_cost` sebagai earning tanpa aturan eksplisit.
2. **F7-03:** nilai komisi harus berasal dari policy admin yang canonical dan hanya dikenakan sekali. Ada jalur terpisah `payout_commission_settings`/`payout_ledger` serta `courier_financial_policy`/`courier_balance_ledger`; ledger kedua dan existing obligations perlu dipetakan sebelum dinonaktifkan atau disatukan.
3. **F7-05:** saldo negatif/utang boleh terjadi, tetapi besar reversal, prorata refund, batas/limit, auto-netting, dan approval belum ditentukan.
4. **F7-06/F7-07/F7-08:** versi/snapshot alokasi dan pembulatan, perlakuan saldo historis/cutover, serta payer biaya provider/withdrawal belum mendapat keputusan khusus Fase 7.

Dengan demikian, empat keputusan terkonfirmasi dapat dipakai untuk audit dan menjaga perilaku yang sudah ada, tetapi belum cukup untuk membuat perubahan yang mem-post angka earning, komisi, subsidi, atau reversal baru. Policy payout tetap fail-closed; tidak ada backfill, deployment, atau aktivasi yang diotorisasi dokumen ini.

## 4. Keputusan yang diminta

Isi kolom **Keputusan Finance** pada setiap bagian. Kolom rekomendasi adalah usulan kerja untuk dibahas, bukan nilai yang telah diputuskan.

### F7-01 — Definisi gross earning kurir

**Pertanyaan:** Apa dasar hak bruto kurir untuk suatu delivery?

**Pilihan untuk diputuskan:**

- **A. Jadwal kompensasi kurir terpisah dari ongkir pelanggan.** Gross kurir dihitung dari formula kompensasi pengiriman (misalnya jarak/band/jenis layanan) yang ditetapkan Finance/operasi. Tarif customer tetap dihitung terpisah.
- **B. Bagian tertentu dari ongkir customer.** Formula/persentase atau tabel alokasi ditetapkan eksplisit dan menjelaskan penanganan diskon.
- **C. Ongkir customer yang benar-benar terkumpul.** Menetapkan dengan jelas apakah nilai sebelum/sesudah diskon yang menjadi basis, serta siapa menanggung potongan.
- **D. Lainnya.** Lampirkan formula, contoh transaksi, dan akun debit/kredit.

**Rekomendasi draf:** Pilih A sebagai model data: nilai gross earning kurir dinyatakan terpisah dan eksplisit oleh resolver/aturan kompensasi, bukan diturunkan dengan fallback dari `shipping_cost`. Ini tidak menetapkan formula atau nilai tarif; Finance dan operasi harus menyepakati tabel/formula yang sebenarnya.

**Keputusan Finance:** `[A / B / C / D]`
**Formula, unit, batas minimum/maksimum, pembulatan, dan contoh:** `[isi]`

### F7-02 — Diskon, promo, surcharge, dan subsidi

**Pertanyaan:** Siapa yang menanggung setiap pengurangan dari tarif referensi dan bagaimana sumber/tujuan dana dicatat?

Keputusan harus membedakan sekurangnya:

- tarif referensi sebelum promo;
- jumlah ongkir yang ditagihkan ke pelanggan;
- diskon yang dibiayai merchant;
- subsidi platform;
- surcharge wilayah/layanan dan penerima alokasinya;
- selisih antara dana yang dialokasikan ke pengiriman dan gross earning/biaya kurir.

**Rekomendasi draf:** Simpan setiap nilai sebagai baris/field terpisah; satu field `shipping_cost` tidak boleh mewakili tarif referensi, pembayaran customer, dan earning kurir sekaligus. Setiap diskon harus memiliki payer dan alasan/kode promo. Tentukan perlakuan promo yang belum mendapat pendanaan eksplisit (mis. tidak boleh dipublikasikan, atau menjadi beban akun yang secara eksplisit disetujui).

**Keputusan Finance:** `[isi payer dan aturan masing-masing komponen]`
**Aturan rekonsiliasi sumber dan penggunaan dana:** `[isi formula yang seimbang]`

### F7-03 — Komisi delivery dan konsolidasi ledger kurir

**Pertanyaan:** Apakah komisi delivery dikenakan pada kurir, dan ledger mana yang menjadi sumber resmi pengakuan/penagihannya?

**Pilihan untuk diputuskan:**

- **A. Satu akrual komisi pada `payout_ledger`.** Debit komisi mengurangi saldo payout kurir satu kali; `courier_balance_ledger` tidak membuat tagihan ekonomi kedua untuk order yang sama.
- **B. Satu akrual pada `courier_balance_ledger`.** Komisi menjadi piutang/utang kurir pada ledger tersebut; hubungan penagihan/pelunasannya dengan saldo payout dinyatakan secara eksplisit agar tidak dipotong ulang.
- **C. Pemisahan berdasarkan kanal transaksi.** Misalnya hanya berlaku pada jalur tertentu. Matriks kanal, akun, nominal, idempotency key, dan rekonsiliasi antar-ledger wajib ditentukan.
- **D. Tidak ada komisi delivery.** Policy delivery untuk payout dinonaktifkan; fee snapshot yang hanya untuk estimasi tidak boleh menciptakan debit.

**Rekomendasi draf:** Tetapkan hanya **satu pengakuan ekonomi komisi per order**. Jika dua ledger tetap dibutuhkan karena satu mencatat hak payout dan yang lain mencatat cara penagihan, keduanya harus terhubung sebagai accrual/settlement yang sama, bukan dua debit terpisah. Jangan menyamakan `commission_fee_settings`, `payout_commission_settings`, dan `courier_financial_policy` tanpa pemetaan kebijakan dan akun yang disetujui.

**Keputusan Finance:** `[A / B / C / D]`
**Rate/basis/tanggal efektif/policy version:** `[isi]`
**Ledger sumber dan perlakuan ledger lain:** `[isi]`

### F7-04 — Waktu pengakuan, status pembayaran, dan saldo tersedia

**Pertanyaan:** Kapan kurir memperoleh earning, dan kapan earning itu boleh ditarik?

**Rekomendasi draf untuk diputuskan:** Pisahkan **earned/accrued**, **held/pending settlement**, dan **available for withdrawal**. Penyelesaian pengiriman saja tidak otomatis membuktikan dana customer sudah diterima. Tetapkan syarat per metode:

- **QRIS/non-COD:** bukti pembayaran terkonfirmasi dari backend/provider serta status pengiriman final.
- **COD:** status pengiriman final ditambah aturan rekonsiliasi uang tunai; tentukan apakah saldo menjadi pending sampai setoran/rekonsiliasi disetujui atau boleh tersedia lebih awal dengan limit/hold.
- **Pembayaran gagal, tertunda, atau `PAID_REVIEW`:** tentukan status hold dan proses eskalasi; tidak boleh masuk available secara optimistis.

**Keputusan Finance/Operations:** `[kondisi earned]`; `[kondisi available]`; `[hold dan SLA]`

### F7-05 — Pembatalan, refund, sengketa, dan koreksi

**Pertanyaan:** Bagaimana earning, subsidi, dan komisi dikoreksi setelah posting?

**Rekomendasi draf:** Jangan mengedit atau menghapus ledger lama. Buat reversal/adjustment baru dengan referensi ke order serta entry asal, alasan, actor/audit, nominal, status approval, dan idempotency key tersendiri. Tentukan prorata untuk refund parsial, perlakuan jika saldo kurir sudah ditarik, batas saldo negatif/penagihan, dan siapa menyetujui adjustment manual. Refund customer tidak otomatis sama dengan reversal penuh earning kurir.

**Keputusan Finance/Operations:** `[matriks peristiwa → debit/kredit, limit, approval, dan recovery]`

### F7-06 — Snapshot, pembulatan, dan kontrak data

**Pertanyaan:** Nilai apa yang dibekukan pada saat order dibuat, dan nilai apa yang ditetapkan saat delivery selesai?

**Rekomendasi draf:** Gunakan field rupiah integer dan versioned policy. Snapshot order setidaknya membedakan:

- quote ongkir referensi/gross;
- nilai ongkir yang ditagihkan kepada pelanggan;
- diskon/promo dan payer subsidy per sumber;
- gross earning kurir;
- fee/komisi kurir yang disetujui;
- net earning kurir;
- komponen platform/merchant yang relevan;
- policy ID/version, resolver/rate card version, timestamps, dan basis kalkulasi.

Tentukan siapa yang berwenang mengubah snapshot, kapan finalisasi terjadi, serta apakah perubahan assignment kurir mengubah penerima tetapi tidak mengubah nominal. Tentukan pembulatan (mis. rupiah bulat) dan pihak penerima sisa pembulatan sehingga semua baris konsisten.

**Keputusan Finance/Product:** `[field wajib, timestamp penguncian, aturan pembulatan, koreksi snapshot]`

### F7-07 — Saldo historis dan cutover

**Pertanyaan:** Apakah saldo/komisi dari sistem lama dipindahkan ke payout baru?

**Rekomendasi draf:** Default aman adalah **forward-only**, tanpa backfill otomatis. Jika saldo awal disetujui, Finance harus menyediakan rekonsiliasi per kurir dan transaksi sumber, saldo pembuka bertanggal, bukti settlement, koreksi outstanding, reviewer kedua, serta mekanisme import yang idempotent. Saldo tak terdukung tetap ditahan untuk investigasi; jangan dibuat dari agregat UI.

**Keputusan Finance:** `[forward-only / backfill terkontrol]`; `[cutover date]`; `[sumber bukti dan reviewer]`

### F7-08 — Fee withdrawal dan biaya provider

**Pertanyaan:** Konfirmasi bahwa fee withdrawal owner, biaya aktual provider, dan komisi delivery adalah kategori terpisah.

**Rekomendasi draf:** Pertahankan pemisahan yang sudah dijelaskan pada `payout-accounting-policy.md`: fee owner adalah debit internal sesuai snapshot policy; provider fee hanya diposting dari bukti provider; komisi delivery berasal dari kontrak F7. Tetapkan siapa menanggung provider fee dan subsidi, tetapi jangan menggabungkannya ke ongkir order tanpa keputusan terpisah.

**Keputusan Finance:** `[disetujui / revisi]`; `[payer provider fee dan bukti sumber]`

## 5. Ringkasan model data yang diusulkan (belum final)

Kontrak pengiriman dan ledger sebaiknya memungkinkan rekonstruksi berikut tanpa membaca policy terkini:

1. **Order allocation snapshot:** nilai customer charge, courier gross, diskon dan payer masing-masing, komisi yang disetujui, net courier earning, policy/version, quote reference, dan status settlement.
2. **Ledger append-only:** entry earning, komisi/fee, hold/release withdrawal, payout, refund/reversal, dan adjustment yang sudah diotorisasi; setiap entry punya source, owner, amount, basis/calculation JSON, actor/system source, timestamp, dan idempotency key.
3. **Dashboard:** label terpisah untuk estimasi quote, earned, held, available, paid, dan utang/komisi operasional bila tetap dipertahankan. Available dibaca dari agregasi server ledger, bukan dihitung dari order atau nilai browser.
4. **Rekonsiliasi:** pisahkan uang COD yang ditagih/diterima dari hak earning kurir; pisahkan komisi delivery dari fee withdrawal dan provider fee.

Nama kolom, event status, dan arah debit/kredit baru ditetapkan setelah jawaban F7-01–F7-08 lengkap. Hindari migration yang menambahkan nilai default komisi atau fallback `shipping_cost` sebelum sign-off.

## 6. Urutan implementasi setelah sign-off

1. **Sign-off kebijakan.** Finance mengisi F7-01–F7-08, menandatangani contoh transaksi, menetapkan effective date/cutover date, lalu menunjuk approver Finance kedua. Product/Operations mengonfirmasi matriks status pengiriman/pembayaran, COD, dan refund.
2. **Spesifikasi akuntansi.** Engineering + Finance menurunkan keputusan menjadi tabel sumber/penggunaan dana per skenario, chart-of-accounts mapping bila diperlukan, definisi earning vs available, aturan rounding, state transition, dan payload snapshot. Setiap contoh harus balance.
3. **Migration aditif dan fail-closed.** Tambahkan kolom/versi contract tanpa menghapus field lama; jangan ubah historical rows. Tambahkan constraint/status, policy gate default disabled, RLS, audit event, dan fungsi server yang hanya dapat dipanggil role yang tepat. Pastikan transaksi tanpa allocation snapshot tidak dikreditkan otomatis; jangan fallback ke customer shipping.
4. **Satu jalur posting otoritatif.** Revisi trigger/RPC completion dan settlement secara atomik: baca snapshot order, validasi status/pembayaran, insert ledger entries ber-key idempotent, simpan komponen gross/fee/net/policy, dan tangani retry/concurrency. Putuskan secara eksplisit apakah `courier_balance_ledger` menjadi subledger/recovery rail atau tidak lagi mencatat komisi order yang sama.
5. **Reversal serta settlement.** Implementasikan event pembatalan/refund/chargeback, partial refund, COD reconciliation, hold/release, dan recovery atas earning yang sudah dibayar sesuai keputusan. Tiap aksi wajib dapat direplay tanpa duplikasi.
6. **UI dan laporan.** Ganti dashboard kurir untuk membedakan earned/held/available/paid dan menunjukkan rincian customer charge, subsidi, courier gross, komisi, serta net. Buat tampilan merchant/admin yang menjelaskan sumber subsidi dan biaya. Jangan menampilkan estimated net sebagai saldo withdrawable.
7. **Tes dan rekonsiliasi staging.** Jalankan unit, RPC/DB integration, dan skenario property/reconciliation; verifikasi total entry per source, idempotency, pembayaran ganda/ulang, policy berubah setelah quote, COD, refund, negative balance, dan withdrawal. Finance memeriksa sampel ledger terhadap kontrak dan bukti provider.
8. **Cutover bertahap.** Uji sandbox/staging dengan policy disabled, dry-run ledger, shadow comparison ke jalur lama, canary terbatas, monitoring mismatch/duplicate, rollback gate, baru kemudian enable per cohort. Backfill hanya jika F7-07 disetujui.
9. **Deaktivasi jalur lama.** Setelah rekonsiliasi dan masa stabilisasi, hentikan trigger/dashboard lama secara terukur. Jangan menonaktifkan sebelum tidak ada entry ganda, saldo opening disahkan, dan Finance menandatangani hasil cutover.

## 7. Kriteria penerimaan sebelum go-live

- Finance mengesahkan pilihan F7-01–F7-08, formula, contoh, effective/cutover date, dan pemilik tiap akun.
- Untuk setiap order, kontrak snapshot menjelaskan sumber setiap rupiah; tidak ada fallback customer shipping sebagai earning kurir.
- Earning, fee, reversal, hold, release, dan withdrawal konsisten terhadap kontrak; retry tidak membuat duplikasi.
- Tidak ada dua ledger yang mengenakan komisi ekonomi yang sama tanpa relasi accrual/settlement yang eksplisit.
- Status `PAID`, COD, refund/partial refund, dan provider reconciliation diuji; amount `NEEDS_REVIEW` tidak otomatis tersedia atau dibayar.
- Dashboard available sama dengan agregasi ledger server; estimated gross/net dilabeli terpisah.
- Staging reconciliation disetujui Finance dan reviewer kedua; feature gate, alert mismatch, log, dan rollback procedure siap.
- Backfill atau perubahan historis tidak berjalan tanpa keputusan dan bukti terpisah.

## 8. Sign-off

| Peran | Nama | Keputusan / catatan | Tanggal |
|---|---|---|---|
| Finance owner | `[isi]` | `[setujui / revisi / tolak]` | `[isi]` |
| Finance reviewer kedua | `[isi]` | `[setujui / revisi / tolak]` | `[isi]` |
| Product/Operations | `[isi]` | `[setujui skenario operasional]` | `[isi]` |
| Engineering owner | `[isi]` | `[konfirmasi kelayakan teknis setelah kebijakan final]` | `[isi]` |
