# FINAL POLICY DOCUMENT — SADESA FASE 7
## Kebijakan Ongkir, Earning Kurir, Komisi, Subsidi, Payout, dan Refund

**Versi:** 1.0 — ringkasan kebijakan berdasarkan persetujuan pengguna tanggal 2 Desember 2026
**Tanggal cutover yang disetujui:** 8 Desember 2026, pukul 00.00 WIB
**Status:** Isi kebijakan telah disepakati pengguna untuk Fase 7. Dokumen ini bukan bukti ratifikasi Finance/Manajemen, bukan otorisasi aktivasi produksi, dan tidak menggantikan validasi teknis, staging/UAT, rekonsiliasi, maupun persetujuan pejabat berwenang.

> **Ringkasan inti:** earning kurir = Rp3.000 × jarak server (km, dibulatkan ke 0,1 km); transaksi non-COD berstatus `PAID`; saldo dapat ditarik setelah pengantaran/order dinyatakan selesai dan 24 jam tanpa komplain; COD tidak diizinkan untuk saat ini; komisi mengikuti konfigurasi admin yang berlaku dan diposting satu kali melalui `payout_ledger`; transaksi historis tidak di-backfill; saldo negatif dapat di-auto-net dari earning berikutnya dengan batas Rp10.000 dan pelunasan via top-up/QRIS dinamis; seluruh perubahan ledger harus dapat diaudit.

## 1. Tujuan dan cakupan

Dokumen ini menetapkan kontrak kebijakan Fase 7 untuk komponen ongkir marketplace, diskon dan subsidi, earning bruto kurir, komisi, eligibility dan ketersediaan saldo, refund/reversal, snapshot dan pembulatan, cutover, serta biaya provider dan penarikan. Harga dan saldo harus dapat dijelaskan per order; sistem harus menggunakan kalkulasi server-side, menyimpan snapshot yang dapat direkonstruksi, dan mencegah posting ganda.

Kebijakan ini tidak mengizinkan penggunaan `orders.shipping_cost` sebagai fallback earning kurir. Ongkir yang dibayar pelanggan, earning kurir, subsidi, komisi, biaya provider, dan biaya penarikan adalah komponen yang berbeda.

## 2. F7-01 — Formula earning bruto kurir

1. Earning bruto kurir ditetapkan **Rp3.000 per kilometer** untuk pengiriman internal, seragam antarwilayah dan pengiriman dalam cakupan kebijakan ini.
2. Jarak dihitung server-side; nilai dari browser/kurir tidak dipercaya sebagai nominal final.
3. Jarak dibulatkan ke **0,1 km terdekat** dengan aturan half-up (nilai tepat di tengah dibulatkan naik), lalu dihitung proporsional; bukan dibulatkan ke kilometer penuh. Formula: `earning_bruto = jarak_server_km_0,1 × Rp3.000`.
4. Contoh: 2,4 km × Rp3.000 = **Rp7.200**; 2,45 km dibulatkan menjadi 2,5 km, sehingga earning bruto menjadi Rp7.500. Aturan pembulatan half-up diterapkan server dan disimpan/diuji konsisten.
5. Earning ini adalah hak bruto sebelum komisi yang berlaku; bukan sama dengan ongkir pelanggan dan tidak boleh diturunkan dari `shipping_cost`.
6. Jarak, metode perhitungan/rute, versi kalkulator, dan hasil jarak yang dipakai wajib disimpan dalam snapshot order.

## 3. F7-02 — Ongkir, diskon, surcharge, dan subsidi

1. Diskon atau promosi ongkir umum yang dibuat platform ditanggung **100% oleh platform**.
2. Promosi atau diskon ongkir yang dibuat merchant ditanggung **100% oleh merchant**.
3. Subsidi ongkir bersama yang dinyatakan sebagai subsidi bersama dibagi **50% platform dan 50% merchant** atas nilai subsidi yang disetujui.
4. Surcharge wilayah/layanan berada pada alokasi **platform**, kecuali keputusan tertulis khusus menetapkan pihak atau penerima lain untuk program tertentu.
5. Pembagian subsidi bukan formula earning kurir. Earning kurir tetap dihitung memakai F7-01; diskon/subsidi tidak mengubah tarif Rp3.000/km.
6. Untuk setiap order, sistem harus merekam secara terpisah: ongkir referensi, nilai yang ditagihkan ke pelanggan, diskon platform, diskon merchant, subsidi bersama dan porsi masing-masing, surcharge, earning bruto kurir, komisi, serta net earning. Penanggung dana dan kode promo harus jelas.
7. Finance menyetujui prinsip alokasi di atas. Sebelum rollout, Finance wajib menyetujui contoh rekonsiliasi yang menunjukkan jumlah sumber dan penggunaan dana; tidak boleh ada komponen tak terdanai atau residual yang otomatis dibebankan ke kurir.

## 4. F7-03 — Komisi dan sumber ledger

1. Rate komisi mengikuti **konfigurasi admin yang sudah ada**; rate tidak ditanam sebagai konstanta baru di kode. Perubahan rate/policy hanya dilakukan melalui kontrol admin yang berwenang.
2. `payout_commission_settings` menjadi konfigurasi/policy canonical untuk komisi payout. **`payout_ledger` menjadi ledger otoritatif saldo payout dan posting komisi**.
3. Komisi dihitung dari basis dan rate yang ditentukan konfigurasi admin yang berlaku. Finance harus menetapkan/meninjau nilai konfigurasi dan basis sebelum aktivasi; setiap transaksi menyimpan policy ID/version, basis, rate, nominal komisi, dan hasil perhitungannya.
4. Komisi atas satu order hanya boleh diakui/didebit **satu kali**. `courier_balance_ledger` tidak boleh menciptakan potongan komisi kedua. Bila tetap diperlukan untuk pencatatan operasional/recovery, relasinya harus berupa pencatatan pendamping atau penyelesaian dari kewajiban yang sama, bukan debit ekonomi tambahan.
5. Engineering dan Finance harus memetakan entry/kewajiban yang mungkin sudah ada di kedua jalur sebelum menggabungkan, menonaktifkan, atau mengubah jalur lama. Saldo lama tidak boleh dihapus atau diam-diam digabung.
6. Konfigurasi digunakan untuk transaksi baru sesuai cutover F7-07. Tidak ada posting retroaktif hanya karena konfigurasi memiliki tanggal yang lebih awal.

## 5. F7-04 — Eligibility, saldo tersedia, hold, dan COD

1. Earning menjadi eligible setelah pengantaran/pesanan dinyatakan selesai dengan status final yang diverifikasi server. Konfirmasi pedagang menjadi bagian workflow penyelesaian; definisi event final harus disamakan oleh Product/Operations dan Engineering.
2. Untuk non-COD, status pembayaran **wajib `PAID`**. Status pembayaran gagal, tertunda, atau `PAID_REVIEW` tidak boleh masuk saldo tersedia.
3. Pesanan selesai belum otomatis dapat ditarik. Saldo menjadi available setelah: (a) pesanan/pengantaran final; (b) status pembayaran `PAID`; (c) masa tunggu **24 jam penuh** setelah selesai terlewati; (d) tidak ada komplain yang tercatat selama masa tersebut; dan (e) tidak ada hold atau kewajiban lain yang memblokir saldo.
4. Jika ada komplain dalam 24 jam, saldo ditahan sampai admin meninjau dan melepas hold dengan alasan serta catatan audit. Admin juga melepas hold untuk pembayaran/status review setelah verifikasi; sistem tidak melepasnya otomatis.
5. **COD tidak diizinkan untuk saat ini.** Sistem harus menolak/mencegah COD pada alur yang dicakup kebijakan ini sampai ada keputusan dan prosedur rekonsiliasi COD baru.
6. Status eligible, held, available, paid, dan negative/utang ditampilkan terpisah; available harus berasal dari ledger server, bukan kalkulasi klien.

## 6. F7-05 — Refund, reversal, saldo negatif, dan koreksi

1. Refund penuh/parsial yang berkaitan dengan layanan pengiriman menghasilkan reversal sesuai porsi ongkir yang benar-benar direfund, dengan nilai reversal maksimum sebesar earning/komisi terkait yang sebelumnya diakui. Refund barang saja setelah layanan kurir selesai tidak otomatis membalik earning kurir.
2. Pembatalan atau kegagalan layanan pengiriman dapat membalik earning/komisi penuh hanya sesuai bagian layanan yang tidak terlaksana dan aturan refund yang disahkan. Finance/Operations harus memvalidasi pemetaan event refund ke persentase/nominal reversal sebelum aktivasi.
3. Entry lama tidak diedit/dihapus. Reversal atau penyesuaian dibuat sebagai entry baru yang mengacu pada order serta entry asal dan mencatat nominal, basis/prorata, alasan, actor/approver, waktu, status, serta idempotency key.
4. Refund setelah payout boleh menimbulkan saldo negatif/utang kurir. Saldo negatif dapat dikompensasikan otomatis dari earning kurir berikutnya (*auto-netting*) sampai kewajiban lunas.
5. Batas saldo negatif yang diizinkan adalah **Rp10.000**. Ketika batas tersebut tercapai, penarikan diblokir sampai kewajiban dibayar atau saldo pulih. Perlakuan persis untuk transaksi yang akan melewati batas wajib fail-closed dan menunggu admin; sistem tidak boleh diam-diam memperbesar limit.
6. Kurir dapat melunasi melalui top-up yang disetujui atau alur **QRIS dinamis** yang mengkredit saldo/kewajibannya secara teridentifikasi. Pembayaran QRIS harus cocok ke akun utama dan referensi kewajiban; jangan mengambil dana QRIS lain atau pendapatan lain tanpa otorisasi dan pencatatan eksplisit.
7. Admin berwenang menyetujui koreksi manual; setiap tindakan memerlukan alasan, bukti sumber, actor, waktu, nominal sebelum/sesudah, tautan ke transaksi asal, dan audit trail. Persetujuan manual tidak boleh mengubah ledger historis.

## 7. F7-06 — Snapshot, versi, dan pembulatan

1. Snapshot order harus menyimpan sekurangnya: ongkir referensi dan tagihan pelanggan; diskon/promo per sumber beserta payer; subsidi platform, merchant, dan porsi subsidi bersama; surcharge; jarak server dan metode kalkulasi; earning bruto; konfigurasi komisi beserta basis/rate/versi dan nominal; net earning; status pembayaran/pengantaran; waktu kalkulasi/finalisasi; serta identifier order dan sumber transaksi.
2. Snapshot harga dikunci saat order dibuat dari kalkulasi server. Komponen earning dan komisi final dikunci saat syarat pengakuan terpenuhi, menggunakan policy yang berlaku sesuai aturan cutover dan menyimpan versi yang benar-benar dipakai.
3. Admin dan super admin dapat mengotorisasi koreksi. Koreksi dilakukan melalui entry penyesuaian baru, tidak dengan mengedit/menghapus snapshot atau ledger asal. Setiap koreksi wajib memiliki alasan dan jejak audit.
4. Nilai uang disimpan sebagai **rupiah bulat integer**. Jarak dibulatkan ke 0,1 km sebelum formula F7-01. Aturan pembulatan tarif/fee lainnya harus konsisten, ditulis dalam spesifikasi, dan diuji.
5. Sisa pembulatan pembagian subsidi 50:50 ditanggung platform dan merchant sesuai porsi masing-masing; tidak dialihkan ke earning kurir. Metode alokasi rupiah ganjil harus deterministik dan tercatat pada snapshot.

## 8. F7-07 — Saldo historis dan cutover

1. Kebijakan ini berlaku **forward-only** untuk transaksi baru mulai **8 Desember 2026 pukul 00.00 WIB**.
2. Tidak dilakukan backfill atau pemindahan saldo historis ke ledger baru. Tidak ada saldo pembuka kurir berdasarkan agregat dashboard.
3. Sebelum aktivasi, Finance/Engineering harus memeriksa dan mencatat bahwa tidak ada saldo atau transaksi kurir yang perlu dimigrasikan. Pernyataan pengguna bahwa saat ini tidak ada transaksi kurir menjadi konteks, bukan pengganti verifikasi ledger.
4. Jika ditemukan transaksi, saldo, atau kewajiban lama, tahan aktivasi untuk akun/kelompok terdampak dan lakukan rekonsiliasi berdasarkan bukti transaksi sumber. Setiap pengecualian/backfill memerlukan keputusan tertulis terpisah dan persetujuan Finance owner serta reviewer kedua.
5. Cutover wajib memiliki checklist, bukti pemeriksaan, timestamp, versi konfigurasi aktif, persetujuan reviewer kedua, dan rencana rollback/feature gate.

## 9. F7-08 — Biaya provider dan penarikan

1. Biaya penarikan yang dilakukan merchant ditanggung **merchant**. Biaya penarikan yang dilakukan kurir ditanggung **kurir**.
2. Biaya provider aktual dicatat hanya berdasarkan bukti transaksi/provider—misalnya ID transaksi/payout, waktu, nilai bruto, nilai biaya, nilai bersih, dan laporan settlement atau receipt provider. Referensi bukti disimpan pada ledger/audit.
3. Biaya provider yang terkait penarikan dibebankan kepada pihak yang melakukan penarikan sesuai konfigurasi yang ditampilkan dan disetujui sebelum penarikan; bila tidak dapat dipetakan secara andal, transaksi ditahan untuk review Finance, bukan diestimasi.
4. Fee penarikan, biaya provider, komisi delivery, dan subsidi ongkir dicatat pada kategori/entry terpisah. Biaya-biaya tersebut tidak boleh dimasukkan ke ongkir pelanggan atau earning kurir tanpa keputusan eksplisit.

## 10. Kontrol dan persyaratan implementasi

- Seluruh kalkulasi final dan posting ledger bersifat server-authoritative, append-only, transaksional, ber-audit, serta idempotent.
- Tidak ada fallback dari ongkir customer (`shipping_cost`) ke earning kurir.
- Tidak ada potongan komisi ganda; payout balance bersumber dari `payout_ledger`.
- Tidak ada COD sampai ada kebijakan baru.
- Tidak ada available balance sebelum syarat F7-04 terpenuhi.
- Tidak ada perubahan historis/backfill untuk cutover ini.
- Tidak ada posting nominal apabila snapshot atau policy version yang diperlukan tidak tersedia; sistem fail-closed.
- Pengujian wajib mencakup jarak 0,1 km dan pembulatan, diskon/promo per payer, subsidi bersama termasuk sisa rupiah, perubahan policy admin, idempotency/retry, `PAID`/`PAID_REVIEW`, masa komplain 24 jam, COD ditolak, refund penuh/parsial, saldo negatif dan limit Rp10.000, auto-netting, pelunasan QRIS, biaya provider, withdrawal fee, serta rekonsiliasi ledger.
- Sebelum produksi: Finance owner dan reviewer kedua memeriksa contoh rekonsiliasi dan hasil staging/UAT; Engineering menyiapkan monitoring, alert, feature gate dan rollback.

## 11. Matriks ringkasan keputusan

| ID | Kebijakan yang disetujui | Kondisi/kontrol penting |
|---|---|---|
| F7-01 | Rp3.000 per km; jarak server, 0,1 km proporsional | Snapshot jarak dan aturan pembulatan; jangan pakai ongkir sebagai earning |
| F7-02 | Promo platform 100% platform; promo merchant 100% merchant; subsidi bersama 50:50; surcharge platform | Pencatatan payer per komponen dan rekonsiliasi sumber/penggunaan dana |
| F7-03 | Konfigurasi admin existing; `payout_ledger` otoritatif; tidak boleh komisi ganda | Snapshot policy/rate/basis dan pemetaan kewajiban ledger lama |
| F7-04 | Selesai + `PAID` + 24 jam tanpa komplain + tanpa hold; admin melepas hold; COD tidak boleh | Eligible tidak sama dengan available |
| F7-05 | Refund layanan proporsional; auto-netting; limit negatif Rp10.000; lunasi via top-up/QRIS dinamis; koreksi admin | Reversal append-only; refund barang saja tak otomatis membalik earning |
| F7-06 | Snapshot rinci; rupiah integer; admin/super admin otorisasi koreksi; sisa subsidi 50:50 ditanggung para pihak sesuai porsi | Versioned, auditable, no edit/delete history |
| F7-07 | Forward-only mulai 8 Desember 2026 00.00 WIB; no backfill | Verifikasi saldo nol/tiada kewajiban; reviewer kedua |
| F7-08 | Merchant membayar penarikan merchant; kurir membayar penarikan kurir; biaya aktual pakai bukti provider | Pisahkan fee provider, fee withdrawal, komisi, subsidi |

## 12. Status persetujuan dan hal yang harus ditutup sebelum go-live

Pengguna telah menyatakan setuju terhadap kebijakan yang dirangkum di sini. Untuk penggunaan organisasi dan produksi, Finance owner serta reviewer kedua tetap perlu menandatangani/meratifikasi kebijakan dan memeriksa contoh jurnal/transaksi. Engineering dan Product/Operations perlu mengubah keputusan ini menjadi spesifikasi status, ledger, snapshot, migration, UI, dan test. Persetujuan pengguna atas policy bukan bukti bahwa perubahan kode telah dilaksanakan atau diuji.

**Finance owner:** ______________________________  **Tanggal:** ______________
**Finance reviewer kedua:** _______________________  **Tanggal:** ______________
**Product/Operations:** __________________________  **Tanggal:** ______________
**Engineering owner:** ___________________________  **Tanggal:** ______________
**Pejabat Manajemen/otorisasi go-live:** __________________  **Tanggal:** _________
