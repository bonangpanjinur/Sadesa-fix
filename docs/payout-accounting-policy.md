# Kebijakan Accounting Payout

Dokumen ini menjelaskan accounting source-of-truth pada ledger payout dan membedakan angka yang sudah ditegakkan server dari angka yang masih menunggu bukti provider.

## Pendapatan dan available

Untuk transaksi baru, kredit merchant dicatat hanya ketika pembayaran berstatus `PAID` dan fulfillment final (`DONE`, `DELIVERED`, atau `COMPLETED`). Ledger menyimpan `CREDIT` sebesar gross order dan `COMMISSION` sebagai debit terpisah. MDR/payment-processing fee tidak dihitung lagi di merchant payout ledger kecuali ada aturan eksplisit dan source transaksi yang dapat direkonsiliasi. Available adalah jumlah bersih seluruh delta ledger pemilik; angka dari browser bukan sumber saldo.

Refund, pembatalan, atau chargeback harus menghasilkan reversal dengan key idempotent dan tautan ke order asal sebelum saldo dianggap final. Saldo pra-cutover tidak otomatis di-credit. Bila opening balance/backfill disetujui kemudian, setiap baris wajib dapat direkonstruksi ke order sumber dan direplay tanpa duplikasi.

## Withdrawal dan fee

`principal_amount_rupiah` adalah jumlah yang dikirim ke penerima. Fee dalam `fee_amount_rupiah` adalah **owner fee** internal dari policy `payout_withdrawal_fee_settings`, bukan biaya provider GDC. Client membaca policy hanya untuk menampilkan estimasi; RPC `create_payout_withdrawal` menghitung ulang fee, validasi minimum/maksimum, saldo, dan snapshot policy secara server-side.

`transfer_amount_rupiah = principal_amount_rupiah`; `total_debit_amount_rupiah = principal_amount_rupiah + owner fee`. Request membuat hold sebesar total debit. Reject/cancel melepas hold satu kali. Saat payout sukses, hold dilepas dan ledger mencatat debit principal (`WITHDRAWAL`) serta debit owner fee (`OWNER_FEE`) dengan idempotency key terpisah. Angka `held_rupiah` mencakup principal + owner fee; `paid_rupiah` hanya principal yang sudah dibayar.

Contoh jika policy menyatakan fee tetap Rp3.000 dibebankan ke pemilik: withdrawal Rp100.000 menghasilkan transfer Rp100.000, owner fee Rp3.000, hold Rp103.000, lalu saat sukses debit ledger Rp100.000 + Rp3.000. Bila policy fee dinonaktifkan atau `charged_to = PLATFORM`, owner fee adalah Rp0. Minimum/maksimum mengikuti nilai aktif di server; contoh ini bukan default kebijakan.

## Provider fee dan platform subsidy

Provider fee GDC adalah biaya eksternal aktual dan harus dipisahkan dari owner fee. Pada cutover source saat ini, `provider_fee_amount_rupiah` diisi nol dan source reconciliation belum mengonfirmasi/posting fee provider aktual dari history provider. Jangan menafsirkan `OWNER_FEE` sebagai provider fee, jangan menganggap nilai estimasi sebagai final, dan jangan memasukkan provider fee ke potongan merchant tanpa kebijakan subsidy/charge yang disetujui finance.

Rekonsiliasi finance per payout seharusnya membandingkan (1) principal yang diminta/dikirim, (2) owner debit dan snapshot fee, (3) provider amount/status/reference/currency, (4) provider fee aktual bila tersedia, serta (5) platform net/subsidy. Status `NEEDS_REVIEW` tetap ditahan dan tidak boleh disubmit ulang otomatis.

## Batas cutover dan bukti

Saldo adalah ledger forward-only sejak cutover; laporan harus menampilkan tanggal cutover dan opening balance secara eksplisit (saat ini tidak ada backfill otomatis). Source code/migration yang lolos validasi tidak membuktikan GDC sandbox, project Supabase staging, credential, worker, atau settlement provider sudah diuji. UAT dan go-live tetap terblokir sampai bukti staging/provider, review finance kedua, feature gates fail-closed, rekonsiliasi harian, dan sign-off tersedia.
