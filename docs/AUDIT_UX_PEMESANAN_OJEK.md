# Audit UX/UI Pemesanan Ojek

## Temuan

1. **Semua keputusan tampil sekaligus.** Peta, jemput, tujuan, patokan, tarif, dan pembayaran berada pada satu layar. Ini meningkatkan beban kognitif dan membuat pengguna belum tahu tindakan berikutnya.
2. **Urutan bisnis belum tegas.** Produk meminta urutan jemput → tujuan → pembayaran, tetapi tujuan dan pembayaran sudah terlihat sebelum titik jemput dikonfirmasi.
3. **Pilihan peta vs alamat belum eksplisit.** Pengguna dapat mengetuk peta atau mengetik alamat, tetapi tidak ada kontrol yang menjelaskan dua cara tersebut sebagai pilihan yang setara.
4. **Konteks ketersediaan ojek kurang spesifik.** Layar menampilkan jumlah ojek aktif global dan satu driver terdekat, namun belum memberi jawaban yang jelas: berapa ojek dalam radius 3 km dari titik jemput.
5. **Aksi utama kurang terlokalisasi.** Tombol lanjut tidak mengikuti tahap; pengguna harus menggulir untuk menemukan pembayaran dan tombol pesan.
6. **Pemulihan kesalahan kurang dekat dengan konteks.** Status GPS, geocoding, dan verifikasi perjalanan aktif tersebar di layar sehingga sulit dipahami saat pengguna berada di tahap tertentu.
7. **Ringkasan sebelum pesan sudah tersedia, tetapi terlambat.** Ringkasan baru muncul dalam dialog konfirmasi, bukan sebagai ringkasan tahap pembayaran yang mudah ditinjau dan diedit.

## Rencana perbaikan

- Jadikan pemesanan sebagai wizard dengan indikator progres: **1 Jemput**, **2 Tujuan**, **3 Bayar**.
- Tahap pertama memprioritaskan peta dan GPS, menyediakan pilihan eksplisit **Pilih di peta** atau **Isi alamat**, lalu menampilkan jumlah ojek aktif dalam radius 3 km dari titik jemput.
- Tahap kedua hanya fokus pada tujuan, dengan pilihan peta/alamat yang sama dan peta tetap menjadi konteks visual.
- Tahap ketiga menampilkan ringkasan jemput, patokan, tujuan, jarak, ETA, tarif, dan metode pembayaran sebelum tombol final.
- Menjaga kontrak RPC `create_ride_request_with_payment`, validasi patokan jemput, pemeriksaan perjalanan aktif, dan navigasi pembayaran yang sudah ada.
- Memastikan status/loading/error tetap terlihat, tombol lanjut disabled sampai data tahap tersebut valid, serta layout tetap touch-friendly di mobile.

## Kriteria penerimaan

- Pengguna melihat peta dan konteks ojek sekitar saat pertama membuka booking.
- Setelah titik jemput dipilih, sistem menjelaskan jumlah ojek aktif dalam radius **3 km** dan jarak ojek terdekat.
- Pengguna dapat memilih titik lewat peta/GPS atau mengisi alamat sebelum lanjut.
- Tujuan baru diminta setelah jemput dikonfirmasi.
- Pembayaran baru diminta setelah tujuan dan patokan jemput valid.
- Pesanan tetap menggunakan validasi server-side dan tidak membuat transaksi ganda.
