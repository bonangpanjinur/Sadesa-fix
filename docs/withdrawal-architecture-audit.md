# Audit arsitektur withdrawal admin dan merchant

Audit pada branch `staging` menemukan bahwa masalah “setelah disetujui tidak ada riwayat” berasal dari dua jalur yang berbeda. Payout live sudah menyimpan event status di `payout_withdrawal_events`, tetapi komponen merchant tidak pernah membaca tabel itu. Jalur simulasi staging sengaja berada di luar `payout_withdrawals`, sehingga sebelumnya approval hanya mengubah status antrean tanpa audit timeline.

> **Kebijakan B2B terkini (22 Desember 2026):** alur payout tidak memakai PIN internal admin Sadesa. Migration `280` sudah menyediakan RPC tanpa PIN; migration `287` menghapus sisa helper dan tabel hash PIN, tetapi belum diterapkan ke database. Rujukan di bawah ke migration `228` adalah jejak historis.

## Perubahan yang diterapkan

`WithdrawalManager` sekarang mengambil event payout yang boleh dibaca oleh merchant melalui RLS dan menampilkan timeline di setiap kartu riwayat. Timeline mencatat perubahan seperti `PENDING → APPROVED`, `APPROVED → PROCESSING`, callback atau rekonsiliasi yang mengubah status, serta alasan admin bila tersedia.

Migration `236_20261218190000_staging_payout_simulation_audit.sql` menambahkan `staging_payout_simulation_events`. Trigger mencatat status awal, approval simulasi, dan penolakan simulasi. Policy hanya mengizinkan merchant pemilik dan admin membaca event. Tabel ini tetap terpisah dari ledger live dan tidak dapat memulai transfer GDC.

Halaman admin staging kini mempertahankan request simulasi yang sudah `APPROVED_SIMULATED` atau `REJECTED` sebagai riwayat review. Tombol tindakan hanya muncul untuk `PENDING_REVIEW`, sehingga approval tidak menghilang dari layar setelah dilakukan.

## Model status yang menjadi acuan

Payout live menggunakan urutan internal `PENDING → APPROVED → PROCESSING`. Status akhir `PAID` hanya boleh ditetapkan setelah bukti atau referensi transfer tersedia, dan jalur GDC menerapkan rekonsiliasi provider sebelum settlement. Status `FAILED` tetap dapat masuk ke `PROCESSING` untuk retry yang diaudit atau ditutup sebagai `CANCELLED`.

GDC Transfer Bank dapat melibatkan tahap otorisasi yang di-host provider; penerapannya pada payout merchant B2B harus mengikuti kontrak GDC yang disetujui. Tahap provider tersebut berbeda dari PIN internal admin Sadesa, yang tidak digunakan oleh alur B2B ini. Dokumentasi GDC mendefinisikan `partnerReferenceNo` sebagai ID transaksi partner dan `referenceNo` atau `trxId` sebagai ID transaksi GDC. Dokumentasi yang sama membedakan saldo tersedia, saldo float, dan saldo hold; eligibility payout harus memakai saldo tersedia. [1]

Callback Withdraw GDC mengirim `partnerReferenceNo`, nominal, tujuan beneficiary, source account, tanggal transaksi, dan status terbaru di `additionalInfo`. Callback sukses harus dijawab dengan `responseCode` `2000000`. Status `00` berarti sukses dan `06` berarti gagal pada contoh kontrak callback yang digunakan. Callback harus tetap idempotent berdasarkan event provider dan referensi partner sebelum mengubah withdrawal menjadi `PAID`. [2]

## Kontrol keamanan dan rekonsiliasi

RLS pada `payout_withdrawals` dan `payout_withdrawal_events` sudah membatasi merchant pada withdrawal miliknya dan memberi admin akses operasional. RPC `process_payout_withdrawal` versi staging menyimpan setiap transisi tanpa PIN internal admin; kontrol peran, state machine, evidence, dan trigger maker-checker tetap berlaku. Merchant payout juga mewajibkan alasan perubahan status sepanjang 5–300 karakter.

GDC attempt, provider event, evidence, dan reconciliation case tetap dipisahkan dari timeline status internal. Pemisahan ini benar karena status internal menjawab “apa yang dilakukan Sadesa”, sedangkan provider event menjawab “apa yang dikonfirmasi GDC”. Status yang belum dapat dipetakan tidak boleh diselesaikan sebagai `PAID`; jalur `NEEDS_REVIEW` harus dipertahankan untuk investigasi manual.

Staging tetap fail-closed. Pengajuan merchant pada hostname staging masuk ke antrean simulasi, tidak membuat hold ledger, tidak memanggil inquiry live, dan tidak mengirim transfer GDC. Pengujian callback GDC harus dilakukan melalui konfigurasi provider dan environment khusus yang memang diizinkan untuk transaksi uji, bukan dengan mengaktifkan transfer uang nyata pada staging aplikasi.

## Validasi

Contract test payout merchant lulus dengan 11 dari 11 test. Build produksi Vite berhasil. Validasi migration dan bootstrap berhasil. `git diff --check` berhasil.

Lint repository masih gagal karena satu error lama pada `supabase/functions/gdc-transaction-history/index.ts` terkait `no-control-regex`; terdapat juga lima warning yang tidak berasal dari perubahan withdrawal. Pemeriksaan TypeScript repository juga masih memiliki dua error lama pada halaman service provider, yaitu fallback query yang tidak memenuhi tipe field jadwal dan scope kerja.

## Referensi kode

- `src/components/merchant/WithdrawalManager.tsx` — query dan render timeline merchant.
- `src/pages/admin/AdminWithdrawalsPage.tsx` — riwayat review simulasi admin.
- `supabase/bootstrap/153_20261123143000_payout_ledger_foundation.sql` — tabel live payout dan policy ownership.
- `supabase/bootstrap/228_20261216180000_admin_payout_pin_security.sql` — implementasi PIN historis, sudah disupersesi oleh RPC tanpa PIN di migration 280 dan cleanup helper/tabel di migration 287 (belum diterapkan).
- `supabase/bootstrap/229_20261211210000_gdc_payout_authorization_state.sql` — state URL otorisasi Transfer Bank GDC.
- `supabase/bootstrap/236_20261218190000_staging_payout_simulation_audit.sql` — audit trail simulasi staging.

**References**

[1]: https://neo-docs.gdc.co.id/documentation#terminologies "GDC Terminologies, Transfer Bank, Transaction History, and Balance Inquiry"
[2]: https://neo-docs.gdc.co.id/documentation#snap-callback-withdraw "GDC SNAP Callback Withdraw"
