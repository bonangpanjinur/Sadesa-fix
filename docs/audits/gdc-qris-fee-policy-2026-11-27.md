# Kebijakan fee QRIS GDC — 27 November 2026

Implementasi komisi transaksi SaDesa menggunakan `payout_commission_settings` sebagai sumber rate server-side dan menyimpan snapshot rate serta nominal pada `payout_ledger`. Default rate merchant ditetapkan 0,7% sebagai kebijakan platform untuk transaksi QRIS GDC; fee dipotong dari hasil merchant, bukan ditambahkan ke tagihan konsumen.

Nilai `feeAmount` dari callback GDC tetap dicatat sebagai fee provider pada metadata settlement. Nilai tersebut tidak boleh disamakan otomatis dengan komisi internal aplikasi karena kategori MDR QRIS dapat berbeda.

Bank Indonesia menjelaskan bahwa MDR QRIS ditanggung merchant dan tidak boleh dibebankan kepada konsumen. Untuk merchant reguler, tarif 0,7% berlaku pada kategori UKE/UME/UBE untuk transaksi di atas Rp100.000; kategori UMI memiliki ketentuan berbeda. Karena itu, rate 0,7% di SaDesa adalah default kebijakan komisi platform yang dapat diubah admin, sedangkan `feeAmount` GDC menjadi data provider untuk rekonsiliasi.

Referensi:

[1]: https://neo-docs.gdc.co.id/documentation#terminologies "GDC Neo Documentation"
[2]: https://www.bi.go.id/id/publikasi/ruang-media/cerita-bi/Pages/mdr-qris.aspx "Bank Indonesia — MDR QRIS"
