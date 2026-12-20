# Panduan pengujian payout merchant di staging

Panduan ini dipakai untuk memvalidasi payout merchant yang diproses oleh sistem pada branch `staging`. Semua pengujian provider harus memakai akun sandbox. Script bawaan hanya membaca schema dan menjalankan test kontrak. Script tersebut tidak membuat withdrawal, tidak memanggil transfer GDC, dan tidak mengaktifkan gate payout.

## Prasyarat

Gunakan workspace pada branch `staging`.

```bash
git checkout staging
git pull --ff-only origin staging
pnpm install --frozen-lockfile
```

Siapkan environment berikut pada terminal pengujian:

```bash
export SUPABASE_TARGET_LABEL=staging
export SUPABASE_PROJECT_REF=<project-ref-staging>
export SUPABASE_DB_URL='<postgres-url-staging>'
```

`SUPABASE_DB_URL` hanya diperlukan untuk smoke test database. Jangan memakai connection string production. Simpan secret provider hanya sebagai secret Edge Function. Jangan menaruh secret tersebut pada `.env`, log CI, screenshot, atau evidence QA.

## Urutan pengujian otomatis yang aman

Mulai dengan pemeriksaan lokal tanpa koneksi database:

```bash
bash scripts/test-payout-staging.sh --dry-run
```

`--dry-run` diterima untuk kompatibilitas dengan runner staging. Pada mode ini script menjalankan test kontrak, validasi migration, dan pemeriksaan whitespace. Tidak ada request ke Supabase atau GDC.

Jalankan smoke test schema secara read-only setelah migration staging diterapkan:

```bash
bash scripts/test-payout-staging.sh --db-smoke
```

Smoke test memeriksa keberadaan tabel payout, kolom `payout_ledger.available_at`, fungsi `claim_next_payout_withdrawal()`, setting minimum payout, dan ringkasan jumlah ledger. Query tidak melakukan `INSERT`, `UPDATE`, `DELETE`, claim, submit, atau transfer.

Jalankan build frontend sebelum uji UI atau release candidate:

```bash
bash scripts/test-payout-staging.sh --db-smoke --build
```

Validasi migration staging tetap memakai command deployment yang sudah ada:

```bash
pnpm validate:migrations
pnpm validate:bootstrap:staging --dry-run --no-replay --no-smoke
```

Gunakan `pnpm deploy:staging:db` hanya pada project staging yang sudah diverifikasi. Script deployment menerapkan bootstrap SQL; perintah tersebut tidak boleh dijalankan dengan `SUPABASE_TARGET_LABEL` selain `staging`.

## Data uji merchant

Gunakan merchant staging khusus yang memiliki bank account sandbox yang tervalidasi. Catat `merchant_id`, masked destination account, dan correlation ID. Jangan memakai rekening nyata.

| Skenario | Nominal | Hasil yang diharapkan |
| --- | ---: | --- |
| Di bawah minimum | Rp49.999 | Ditolak sebelum membuat withdrawal |
| Tepat minimum | Rp50.000 | Diterima jika saldo matang dan fee mencukupi |
| Di atas minimum | Rp75.000 atau Rp100.000 | Diterima jika saldo matang dan fee mencukupi |
| Saldo belum matang | Nominal valid, seluruh earning berusia kurang dari 24 jam | Ditolak karena saldo payout matang tidak mencukupi |
| Saldo matang | Nominal valid, earning berusia minimal 24 jam | Dapat membuat satu withdrawal |

Jangan mengubah `created_at` secara manual pada database staging untuk melewati maturity. Buat earning melalui alur staging yang sah atau gunakan fixture test yang sudah disetujui. Verifikasi bahwa `available_at` berjarak 24 jam dari waktu credit.

## Uji UI merchant

Pada branch `staging`, merchant dan admin memakai alur withdrawal canonical (`payout_withdrawals`), tanpa tabel/RPC antrean simulasi. Pemeriksaan rekening merchant menghubungi GDC Sandbox; tindakan itu hanya inquiry dan tidak mengirim transfer. Transfer B2B hanya dapat dikirim oleh Admin setelah approval dan semua gate server/database aktif.

1. Buka halaman payout dengan akun merchant staging.
2. Pastikan saldo ditampilkan terpisah sebagai saldo tersedia, saldo menunggu 24 jam, saldo ditahan, dan total dibayar jika komponen menampilkannya.
3. Pastikan nominal Rp49.999 ditolak dengan pesan minimum payout.
4. Pastikan nominal Rp50.000 tidak ditolak oleh validasi minimum apabila saldo matang tersedia.
5. Pastikan input e-wallet tidak tersedia untuk payout merchant.
6. Pastikan bank account yang ditampilkan sudah termasking.
7. Setelah submit berhasil, refresh halaman dan pastikan withdrawal tidak dibuat dua kali.
8. Pastikan status awal menunjukkan `PENDING` dan saldo menjadi `held`, bukan langsung `PAID`.

## Uji idempotency dan concurrency

Gunakan idempotency key yang sama untuk dua request dengan payload identik. Kedua request harus mengembalikan withdrawal ID yang sama dan hanya satu hold yang tercatat.

Gunakan idempotency key yang sama dengan nominal atau destination berbeda. Request kedua harus ditolak sebagai konflik idempotency dan tidak mengubah withdrawal pertama.

Jalankan dua worker staging secara bersamaan saat tersedia satu withdrawal `PENDING`. Hanya satu worker boleh menerima hasil dari `claim_next_payout_withdrawal()`. Worker lain harus menerima hasil kosong. Pastikan status berubah ke `PROCESSING` satu kali.

Jangan melakukan retry terhadap transfer provider setelah timeout atau hasil provider tidak diketahui. Withdrawal tersebut harus masuk antrian review sesuai runbook.

## Uji provider sandbox

Uji provider dilakukan sesudah seluruh pengujian read-only lulus. Pastikan semua gate berikut tetap khusus staging dan sandbox:

- Provider base URL harus tepat `https://neo-sandbox-api.gdc.co.id/snap`; handler payout menolak URL yang bukan HTTPS SNAP endpoint atau host Sandbox resmi. Request dengan `Origin: https://staging.sadesa.id` juga ditolak sebelum diproses bila host GDC bukan Sandbox, sekalipun allowlist endpoint mengizinkan live untuk environment lain.
- Credential hanya berasal dari Edge Function secrets staging.
- Jangan set `GDC_PAYOUT_LIVE_APPROVED` atau `GDC_PAYOUT_LIVE_API_HOST` pada staging. Jalur live memerlukan flag eksplisit dan hostname yang cocok persis dengan allowlist terpisah.
- Kill switch payout provider tersedia dan dapat dibaca operator.
- Tidak ada routing ke bank atau merchant production.
- Limit nominal dan allowlist destination sandbox aktif.

Jalankan skenario berikut melalui Edge Function dengan authenticated merchant atau service worker staging yang sesuai. Simpan request ID, provider reference yang sudah dimasking bila perlu, response status, dan timestamp.

| Skenario | Hasil yang diharapkan |
| --- | --- |
| Bank catalog | Daftar bank sandbox berhasil, secret dan token tidak muncul di response atau log |
| Merchant bank inquiry | Rekening sandbox valid mendapat hasil inquiry yang sesuai |
| Duplicate submit | Request kedua dengan idempotency yang sama tidak mengirim transfer kedua |
| Inquiry sebelum submit | Data amount, destination, dan reference konsisten dengan withdrawal |
| Transfer sandbox sukses | Status hanya menjadi `PAID` setelah evidence provider cocok |
| Transfer `PENDING` | Status tetap menunggu reconciliation; tidak dianggap `PAID` |
| Transfer `FAILED` | Status mengikuti failure policy dan hold ditangani sesuai runbook |
| Timeout atau unknown | Status `NEEDS_REVIEW`; tidak ada retry otomatis yang dapat menggandakan transfer |
| Amount mismatch | Evidence ditolak dan withdrawal tidak menjadi `PAID` |
| Reference mismatch | Evidence ditolak dan withdrawal tidak menjadi `PAID` |
| Callback replay | Callback kedua tidak mengubah hasil final atau menambah ledger |
| Callback out of order | Transition ilegal ditolak atau diabaikan tanpa downgrade status final |

Untuk tahap provider ini, validasi aksi harus menggunakan allowlist yang sudah ditetapkan Edge Function. Aksi `submit` hanya boleh dijalankan dengan fixture sandbox dan persetujuan operator staging. `scripts/test-payout-staging.sh` tidak menjalankan aksi tersebut. Handler lokal default tetap menunjuk ke Sandbox, tetapi gate runtime dan database harus diverifikasi operator secara terpisah sebelum submit; jangan mengaktifkan gate hanya untuk menjalankan contract test.

## Uji reconciliation queue

Masukkan fixture sandbox dengan status `PENDING` atau `NEEDS_REVIEW` sesuai prosedur provider. Jalankan reconcile queue dengan batch kecil. Pastikan batch dibatasi maksimal 20 item per eksekusi.

Verifikasi bahwa item yang sudah final tidak diproses ulang. Verifikasi bahwa error pada satu item tidak menghapus item lain dari queue. Simpan jumlah item sebelum dan sesudah, status tiap item, dan provider reference yang telah dimasking.

## Kill switch dan gate

Sebelum provider test, catat nilai gate. Setelah test selesai, kembalikan gate ke kondisi semula dan catat operator serta timestamp.

Aktifkan kill switch untuk memastikan submit baru ditolak secara fail-closed. Withdrawal yang sudah memiliki hasil provider tidak boleh dipaksa menjadi `PAID` melalui kill switch. Setelah kill switch dikembalikan, ulangi read-only smoke test.

Payout tidak boleh dianggap aktif hanya karena UI dapat dibuka. Aktivasi memerlukan setting database, Edge Function secret staging, provider sandbox, dan approval release yang konsisten.

## Kriteria lulus

Pengujian lulus bila seluruh kondisi berikut terpenuhi:

- Contract test payout/GDC lulus.
- Migration dan bootstrap validation lulus.
- Schema smoke test menemukan seluruh tabel, kolom, dan RPC yang diperlukan.
- Saldo pending tidak dapat dipakai sebelum 24 jam.
- Minimum payout Rp50.000 berlaku di UI dan RPC.
- Idempotency, one-attempt claim, dan concurrent worker tidak menghasilkan duplicate hold atau transfer.
- `PAID` hanya muncul setelah evidence provider cocok.
- Timeout, mismatch, callback replay, dan status out-of-order tidak menghasilkan pembayaran ganda.
- Secret, account, token, dan provider response yang sensitif termasking.
- Tidak ada request provider production atau transfer bank nyata.

Satu kegagalan pada safety gate, target environment, idempotency, evidence mismatch, atau masking membuat release payout gagal.

## Evidence yang harus disimpan

Simpan artifact berikut pada lokasi QA yang disetujui:

- Commit SHA dan branch.
- Output `test-payout-staging.sh`.
- Output `pnpm validate:migrations` dan bootstrap validation.
- Hasil schema smoke test tanpa connection string.
- Nominal, timestamp, merchant fixture ID, dan masked destination.
- Withdrawal ID, idempotency key yang dimasking, provider request ID, dan status transition.
- Bukti callback `PENDING`, `SUCCESS`, `FAILED`, timeout, mismatch, dan replay.
- Nilai gate dan kill switch sebelum serta sesudah test.
- Log Edge Function yang sudah melalui masking.

Jangan menyimpan access token, API key, full rekening, full phone number, response signature, atau connection string pada evidence.

## Rollback pengujian

Jika provider sandbox berperilaku tidak sesuai, hentikan worker payout, aktifkan kill switch, dan jangan retry transfer yang hasilnya tidak diketahui. Biarkan item ambigu berada pada `NEEDS_REVIEW` untuk rekonsiliasi manual.

Rollback kode dilakukan melalui commit yang sudah disetujui pada branch `staging`. Rollback tidak boleh menghapus ledger atau event history. Setelah rollback, jalankan kembali contract test, schema smoke test, dan verifikasi bahwa UI tidak menampilkan payout sebagai aktif tanpa gate yang benar.
