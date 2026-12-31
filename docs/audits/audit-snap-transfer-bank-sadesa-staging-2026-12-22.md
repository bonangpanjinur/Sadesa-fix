# Audit SNAP Transfer Bank untuk Sadesa-fix — branch staging

Branch `staging` pada commit `929c4f9daaf7f1e97fe35173a5d5cb01cc2d5e71` sudah memiliki fondasi payout GDC yang cukup lengkap, tetapi fitur tersebut terdiri dari dua jalur yang harus dipisahkan secara tegas: payout produksi melalui `payout_withdrawals`, dan antrean `staging_manual_transfer_requests` untuk uji transfer GDC Sandbox. Jalur manual staging tidak boleh dianggap sebagai settlement payout karena tidak membuat hold, tidak mengubah ledger, dan tidak mengubah status `payout_withdrawals`.

## Dasar aturan Neo SNAP Transfer Bank

Dokumentasi Neo/GDC memuat lebih dari satu kontrak transfer bank. Kontrak B2C/B2B2C dan kontrak B2B memakai field serta header yang berbeda. Branch `staging` sudah memilih kontrak B2B server-to-server untuk payout produksi dan mempensiunkan alur B2B2C payout.

### Signature dan autentikasi

Untuk API SNAP, setiap request memakai `X-Signature` simetris berbasis HMAC-SHA512 dengan `client secret`. String yang ditandatangani adalah:

```text
<METHOD>:<FULL_HTTP_PATH>:<B2B_ACCESS_TOKEN>:<hex(sha256(minify(payload))>:<timestamp>
```

Timestamp memakai format ISO 8601. Access token B2B memakai signature asimetris RSA PKCS#1 v1.5 SHA-256 atas string `<client key>|<timestamp>`. [1]

Header transaksi yang diwajibkan dokumentasi adalah `Authorization`, `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan `X-Signature`. `CHANNEL-ID` bersifat opsional pada bagian transfer B2B yang dibaca. [1]

### Bank account inquiry

Endpoint inquiry adalah:

```text
POST /v1.0/emoney/bank-account-inquiry
```

Pada kontrak B2C/B2B2C, request membutuhkan `Authorization-Customer`, `customerNumber` berupa nomor ponsel pelanggan, `amount`, nomor rekening tujuan, dan `additionalInfo` yang memuat `deviceId`, kode bank, serta remarks. Response sukses memakai kode `2004200` dan memuat nama beneficiary, nomor rekening, kode bank, nama bank, serta amount. [1]

Dokumentasi menyebut inquiry dapat gagal jika akun sumber belum premium, melewati limit transaksi, atau diblokir. Sadesa harus memperlakukan kondisi tersebut sebagai kegagalan inquiry dan tidak melanjutkan transfer.

Di branch `staging`, inquiry payout memakai akun sumber B2B `GDC_PAYOUT_CUSTOMER_NUMBER`. Ini sesuai dengan keputusan arsitektur B2B-only saat ini, tetapi berbeda dari kontrak B2C/B2B2C pada halaman dokumentasi. Karena itu, konfigurasi akun sumber, `accountType`, dan credential B2B harus diverifikasi bersama GDC sebelum aktivasi.

### Transfer bank

Endpoint transfer adalah:

```text
POST /v1.0/emoney/transfer-bank
```

Kontrak B2C/B2B2C memakai `Authorization-Customer`, `customerNumber` berupa nomor ponsel pelanggan, amount, beneficiary, dan metadata device. Dokumentasi juga menjelaskan proses tersebut sebagai dua tahap yang dapat menghasilkan URL konfirmasi PIN. [1]

Kontrak B2B yang digunakan branch `staging` memakai:

- `partnerReferenceNo` sebagai identitas transaksi partner.
- `customerNumber` sebagai nomor rekening sumber/deposit account.
- `accountType` sebagai tipe rekening sumber.
- `beneficiaryAccountNumber`.
- `beneficiaryBankCode`.
- `amount.value` dengan format string rupiah dua desimal.
- `amount.currency = IDR`.
- `additionalInfo.remarks`.
- `sessionId` bersifat opsional pada kontrak B2B.

Response sukses B2B memakai `responseCode = 2004300` dan dapat memuat `referenceNo`, `referenceNumber`, `partnerReferenceNo`, serta `transactionDate`. [1]

Kode `2004300` hanya membuktikan bahwa request transfer diterima atau diproses oleh provider. Kode tersebut tidak boleh langsung mengubah payout menjadi `PAID`. Status final harus diperoleh melalui callback yang tervalidasi atau transaction history/detail yang cocok dengan partner reference, provider reference, amount, currency, dan tipe transaksi.

### Callback, status, dan rekonsiliasi

Callback harus diverifikasi pada level header, timestamp, signature/token, body, partner reference, source account, beneficiary, nominal, dan currency. Status provider harus dinormalisasi menjadi:

| Status provider | Status internal |
|---|---|
| `00` atau `SUCCESS` | `SUCCESS` |
| `06` atau `FAILED` | `FAILED` |
| `01`, `03`, `04`, `05`, `09`, `PENDING`, `PROCESSING` | `PENDING` |
| Nilai lain atau tidak dikenal | `UNKNOWN` / `NEEDS_REVIEW` |

Callback duplikat harus aman diproses ulang. Kunci idempotensi yang sesuai adalah hash body callback atau kombinasi identitas event provider yang stabil. Timestamp penerimaan tidak boleh menjadi bagian dari kunci duplikat.

## Audit repository branch staging

### Komponen yang sudah benar

`supabase/functions/_shared/gdcSnap.ts` sudah menerapkan access token B2B, RSA SHA-256 untuk token, HMAC-SHA512 untuk request SNAP, timeout 12 detik, `X-PARTNER-ID`, `X-EXTERNAL-ID`, dan redaksi error provider. Source menggunakan `JSON.stringify` untuk payload sebelum SHA-256. Karena `JSON.stringify` menghasilkan JSON tanpa whitespace tambahan, hal tersebut sesuai dengan kebutuhan payload minified pada dokumentasi.

`supabase/functions/gdc-payout/index.ts` sudah memisahkan action `bank_list`, `balance`, `inquire`, `submit`, `reconcile`, `reconcile_queue`, `history_list`, dan `history_detail`. Submit memeriksa environment gate, database gate, hostname Sandbox/live, status withdrawal, katalog bank, dan tipe akun sebelum request provider dikirim.

Submit menggunakan `gdc_payout_claim_transfer()` untuk membuat satu attempt per withdrawal. `partner_reference_no` memakai ID withdrawal yang sama. Jika attempt sudah ada, handler mengembalikan konflik dan meminta rekonsiliasi. Transfer tidak dibungkus retry otomatis. Ini penting karena timeout setelah request dikirim dapat menghasilkan outcome ambigu dan retry dapat membuat transfer ganda.

`gdc_payout_transfer_attempts` menyimpan status `SUBMITTING`, `SUBMITTED`, `SUCCEEDED`, `FAILED`, atau `NEEDS_REVIEW`. Trigger dan RPC menahan perubahan ke `PAID` apabila attempt belum `SUCCEEDED`.

`gdc-withdraw-webhook` sudah membatasi ukuran body, memeriksa partner ID, timestamp, external ID, signature/token, validitas UTF-8, currency IDR, provider reference, source account, beneficiary, dan nominal. Payload yang disimpan sudah dimasking untuk nomor rekening sumber dan tujuan.

`payout_provider_events` memakai `event_hash` unik sehingga callback dapat diproses idempotent. `payout_reconciliation_cases` membuka antrean Finance ketika status provider ambigu atau evidence tidak cocok.

RLS membatasi tabel attempt, event provider, dan kasus rekonsiliasi. Operasi yang dapat mengubah attempt atau settlement menggunakan `service_role`. Browser tidak menerima private key, client secret, access token, atau service role key.

### Temuan yang perlu diperbaiki atau dikunci

**1. Kontrak B2B dan dokumentasi B2C/B2B2C masih mudah tertukar.** Source final memakai B2B, tetapi dokumentasi pada bagian Transfer Bank yang paling awal menjelaskan B2C/B2B2C. Field `customerNumber`, kebutuhan `Authorization-Customer`, dan proses PIN berbeda. Dokumentasi internal dan nama helper harus menuliskan dengan eksplisit bahwa payout produksi Sadesa menggunakan B2B server-to-server dan tidak menggunakan PIN customer.

**2. `GDC_PAYOUT_ACCOUNT_TYPE` menjadi dependency wajib yang tidak dibuktikan oleh inquiry provider.** Inquiry dapat mengembalikan `accountType`, tetapi source submit mengambil `GDC_PAYOUT_ACCOUNT_TYPE` dari environment. Nilai provider dan nilai konfigurasi harus dibandingkan saat preflight. Jika berbeda, submit harus diblokir. Fallback konfigurasi hanya boleh digunakan jika kontrak GDC sandbox memang mengonfirmasi bahwa response inquiry tidak selalu mengembalikan tipe akun.

**3. Jalur manual staging memiliki lifecycle terpisah dan berisiko membingungkan operator.** `staging_manual_transfer_requests` memiliki status `NEEDS_REVIEW`, `SUBMITTED`, `SUCCEEDED`, dan `FAILED`. Jalur ini dapat melakukan inquiry lalu satu submit ke GDC Sandbox, tetapi tidak membuat `gdc_payout_transfer_attempts`, tidak mengubah payout ledger, dan tidak menyelesaikan `payout_withdrawals`. UI harus menampilkan label jelas seperti `Sandbox manual transfer — no ledger settlement`.

**4. Migration history sangat bertumpuk.** Validasi migration berhasil membaca 295 file, tetapi validator memberi peringatan duplicate deployment number pada banyak file. Sistem masih menentukan urutan secara natural filename order. Sebelum perubahan lanjutan, migration final perlu dipastikan sudah masuk ke bootstrap bundle yang benar dan tidak hanya berada sebagai file sumber individual.

**5. Verifikasi runtime belum lengkap.** Audit source tidak membuktikan bahwa secret staging menunjuk Sandbox, `GDC_PAYOUT_CUSTOMER_NUMBER` valid, `GDC_PAYOUT_ACCOUNT_TYPE` benar, bank code tersedia, dan callback URL sudah menunjuk function terbaru. Hal ini harus diuji memakai transaksi Sandbox yang disetujui GDC.

**6. Coverage test belum dapat dijalankan pada komputer audit.** `pnpm vitest` berhenti karena `node_modules` tidak tersedia. `validate:migrations` berhasil, tetapi `validate:bootstrap:staging` berhenti karena `SUPABASE_DB_URL` tidak tersedia. Hasil ini bukan bukti bahwa contract test gagal; test perlu dijalankan di CI atau workspace yang sudah memasang dependency dan terhubung ke database staging terisolasi.

## Rancangan database Supabase yang disarankan

Rancangan ini mempertahankan tabel canonical yang sudah ada dan hanya menegaskan boundary data. Jangan membuat tabel baru yang menggantikan `payout_ledger`, `payout_withdrawals`, atau `gdc_payout_transfer_attempts`.

### 1. `payout_ledger`

Tabel ini adalah sumber saldo internal Sadesa. Semua nilai rupiah memakai `bigint` dalam satuan rupiah penuh.

Kolom penting:

```text
id uuid primary key
owner_type MERCHANT | COURIER
merchant_id atau courier_id
entry_type CREDIT | COMMISSION | OWNER_FEE | HOLD | RELEASE | WITHDRAWAL | ADMIN
source_type ORDER | RIDE | COURIER_DELIVERY | WITHDRAWAL | ADMIN
source_id uuid
idempotency_key text unique
amount_delta_rupiah bigint not null
calculation jsonb
created_at timestamptz
```

Aturan:

- `HOLD` mengurangi saldo tersedia saat withdrawal dibuat.
- `RELEASE` mengembalikan hold saat withdrawal dibatalkan atau saat settlement provider sukses sesuai kontrak ledger yang dipilih.
- `WITHDRAWAL` mencatat debit pokok saat payout benar-benar settled.
- Fee pemilik harus dibedakan dari provider fee.
- Tidak ada callback provider yang boleh langsung menulis saldo tanpa melewati RPC settlement.

### 2. `payout_withdrawals`

Tabel ini adalah lifecycle permintaan penarikan milik merchant atau courier.

Kolom yang harus dipertahankan:

```text
id uuid primary key
owner_type text
merchant_id uuid null
courier_id uuid null
principal_amount_rupiah bigint
fee_amount_rupiah bigint
transfer_amount_rupiah bigint generated
provider_fee_amount_rupiah bigint default 0
destination_type BANK | E_WALLET
destination_provider text
destination_account text
destination_name text
status PENDING | APPROVED | PROCESSING | PAID | REJECTED | CANCELLED | FAILED
fee policy snapshots
destination_snapshot_hash text
inquiry_snapshot_hash text
transfer_reference text
approved_by uuid
approved_at timestamptz
processed_by uuid
paid_at timestamptz
created_at timestamptz
updated_at timestamptz
```

Aturan:

- Snapshot tujuan tidak boleh diubah setelah request dibuat.
- Untuk payout GDC bank, `destination_provider` harus berupa bank code tiga digit dari katalog GDC.
- `PAID` hanya boleh terjadi setelah evidence provider sukses cocok dengan nominal dan reference.
- Status ambigu tidak boleh berubah menjadi `FAILED`, `CANCELLED`, atau `PAID` melalui aksi manual biasa.
- `PENDING -> APPROVED -> PROCESSING` harus melalui kontrol approval yang ditetapkan environment staging/production.

### 3. `gdc_payout_transfer_attempts`

Satu withdrawal hanya boleh memiliki satu attempt provider.

```text
id uuid primary key
withdrawal_id uuid unique references payout_withdrawals
partner_reference_no text unique
provider_reference_no text unique null
provider_reference_number text null
expected_amount_rupiah bigint
status SUBMITTING | SUBMITTED | SUCCEEDED | FAILED | NEEDS_REVIEW
provider_response_code text
provider_status text
safe_error_code text
transaction_date timestamptz
evidence_hash text
redacted_evidence jsonb
created_at timestamptz
updated_at timestamptz
reconciled_at timestamptz
```

Constraint penting:

```text
unique (withdrawal_id)
unique (partner_reference_no)
unique (provider_reference_no) where provider_reference_no is not null
```

### 4. `payout_provider_events`

Tabel inbox append-oriented untuk callback atau simulasi staging.

```text
event_hash text unique
event_id text
partner_reference_no text
provider_reference_no text
event_type WITHDRAW | TRANSFER_BANK | UNKNOWN
signature_status VERIFIED | UNVERIFIED | REJECTED | SIMULATED
redacted_payload jsonb
processing_result RECEIVED | DUPLICATE | IGNORED_UNVERIFIED | QUEUED | PROCESSED | REJECTED
received_at timestamptz
processed_at timestamptz
```

Payload mentah yang memuat token, signature, private data, atau nomor rekening penuh tidak boleh disimpan. Evidence yang disimpan harus sudah direduksi dan memiliki hash.

### 5. `payout_reconciliation_cases`

Tabel ini menyimpan pekerjaan Finance untuk status ambigu.

```text
withdrawal_id uuid
attempt_id uuid
reason_code text
mismatch_fields jsonb
status OPEN | ASSIGNED | RESOLVED | CLOSED
owner_id uuid
sla_due_at timestamptz
resolution_note text
resolved_by uuid
resolved_at timestamptz
```

Harus ada unique partial index agar satu attempt tidak memiliki lebih dari satu case `OPEN` atau `ASSIGNED`.

### 6. `payout_withdrawal_events`

Tabel audit status internal.

```text
withdrawal_id uuid
from_status text
to_status text
note text
transfer_reference text
proof_path text
actor_id uuid
created_at timestamptz
```

Event callback provider tidak menggantikan event status internal. Callback dicatat di `payout_provider_events`, lalu RPC rekonsiliasi menulis perubahan status ke `payout_withdrawal_events`.

### 7. `staging_manual_transfer_requests`

Tabel ini boleh dipertahankan hanya sebagai harness Sandbox.

```text
id uuid primary key
withdrawal_id uuid null
amount_rupiah bigint
bank_name text
gdc_bank_code text
account_number text
beneficiary_name text
status NEEDS_REVIEW | SUBMITTED | SUCCEEDED | FAILED
gdc_inquiry_started_at timestamptz
gdc_partner_reference_no text
gdc_provider_status text
transfer_reference text
admin_note text
created_by uuid
processed_by uuid
created_at timestamptz
updated_at timestamptz
processed_at timestamptz
```

Aturan boundary:

- `withdrawal_id` hanya referensi konteks, bukan foreign key settlement.
- Jalur ini tidak boleh menulis `payout_ledger`.
- Jalur ini tidak boleh mengubah `payout_withdrawals.status`.
- Jalur ini hanya boleh berjalan jika origin staging, host GDC Sandbox, dan flag simulasi/manual staging aktif.
- Setiap correction bank harus dicatat di `staging_manual_transfer_bank_corrections`.

## Alur kode target

### Alur payout produksi

```text
Merchant/Courier
  -> create_payout_withdrawal RPC
  -> INSERT payout_withdrawals(PENDING)
  -> INSERT payout_ledger(HOLD)

Admin approval
  -> process_payout_withdrawal(APPROVE)
  -> PENDING -> APPROVED
  -> payout_withdrawal_events

Approved payout worker
  -> claim_next_payout_withdrawal()
  -> APPROVED -> PROCESSING
  -> payout_withdrawal_events

Admin/worker submit
  -> gdc-payout?action=submit
  -> cek environment + DB gate + host
  -> cek bank catalog
  -> claim gdc_payout_transfer_attempts sekali
  -> POST /v1.0/emoney/transfer-bank
  -> simpan SUBMITTED atau NEEDS_REVIEW
  -> simpan redacted evidence

Provider callback atau history reconciliation
  -> verifikasi signature dan timestamp
  -> cocokkan partner reference
  -> cocokkan source, beneficiary, bank, amount, currency
  -> simpan payout_provider_events secara idempotent
  -> simpan evidence
  -> gdc_payout_reconcile_transfer()

SUCCESS valid
  -> attempt SUCCEEDED
  -> payout_withdrawals PAID
  -> ledger RELEASE hold + WITHDRAWAL debit
  -> payout_withdrawal_events

PENDING/UNKNOWN/mismatch
  -> attempt SUBMITTED atau NEEDS_REVIEW
  -> payout tetap PROCESSING
  -> payout_reconciliation_cases OPEN
  -> tidak boleh submit ulang otomatis
```

### Alur bank inquiry sebelum payout

Bank inquiry digunakan untuk validasi tujuan, bukan untuk mengubah saldo dan bukan untuk mengirim transfer.

```text
Admin pilih bank dari bank_list GDC
  -> simpan bank code tiga digit di snapshot withdrawal
  -> gdc-payout?action=inquire
  -> POST /v1.0/emoney/bank-account-inquiry
  -> validasi 2004200
  -> validasi partnerReferenceNo
  -> validasi bank code dan rekening
  -> validasi currency IDR dan amount
  -> validasi nama beneficiary
  -> simpan inquiry evidence/hash
  -> lanjutkan approval atau tampilkan mismatch
```

Inquiry ulang tepat sebelum submit masih dapat dipakai sebagai kontrol aplikasi, tetapi hasil inquiry tidak boleh menghapus atau menutupi outcome transfer yang sudah dikirim. Rekonsiliasi setelah submit harus memakai provider history/detail atau callback.

### Alur callback

```text
GDC callback
  -> cek method POST dan body size
  -> cek X-PARTNER-ID
  -> cek X-TIMESTAMP dan freshness window
  -> cek X-EXTERNAL-ID
  -> verifikasi X-Signature/token
  -> parse payload
  -> validasi amount IDR
  -> cari attempt dari partnerReferenceNo
  -> cocokkan source account dan beneficiary snapshot
  -> hash body
  -> insert payout_provider_events ON CONFLICT DO NOTHING
  -> simpan evidence redacted
  -> panggil gdc_payout_reconcile_transfer
  -> balas 2000000 hanya setelah event/evidence/reconciliation berhasil
```

Jika event sudah pernah masuk, handler harus tetap idempotent. Jika persistence internal gagal, callback harus mengembalikan error 5xx agar provider dapat mengirim ulang sesuai mekanismenya.

## Rencana perbaikan prioritas

1. Tetapkan dokumentasi internal sebagai `GDC B2B payout contract`, lalu pindahkan pembahasan B2C/B2C2C ke catatan historis. Hindari nama fungsi atau UI yang menyiratkan PIN customer masih digunakan.
2. Tambahkan preflight yang memverifikasi `GDC_API_BASE_URL`, hostname Sandbox/live, `GDC_PAYOUT_CUSTOMER_NUMBER`, `GDC_PAYOUT_ACCOUNT_TYPE`, partner ID, channel ID, dan callback secret tanpa mencetak nilai secret.
3. Pastikan UI membedakan `SUBMITTED`, `PENDING`, `NEEDS_REVIEW`, `SUCCEEDED`, dan `PAID`. `SUBMITTED` bukan `PAID`.
4. Jadikan `staging_manual_transfer_requests` menu dan label uji Sandbox yang terpisah dari admin payout production queue.
5. Tambahkan test untuk empat kontrak yang paling berisiko: tidak ada retry submit, tidak ada `PAID` tanpa provider evidence, callback duplikat idempotent, dan amount/reference mismatch masuk `NEEDS_REVIEW`.
6. Jalankan seluruh contract test di CI setelah `pnpm install --frozen-lockfile`. Jalankan bootstrap validation pada database staging terisolasi dengan `SUPABASE_DB_URL` yang benar.
7. Lakukan satu transaksi Sandbox terkontrol untuk inquiry, submit, callback/status pending, callback/status success, duplicate callback, dan mismatch amount. Jangan membuka live gate sebelum semua evidence tersimpan dan direview.
8. Setelah migration terakhir stabil, gabungkan perubahan payout ke bundle deployment yang benar atau tetapkan aturan deployment yang tidak bergantung pada nomor prefix duplicate.

## Status audit

| Area | Status |
|---|---|
| Branch yang diaudit | `staging` |
| Commit | `929c4f9daaf7f1e97fe35173a5d5cb01cc2d5e71` |
| Dokumentasi Neo dibaca | Ya |
| Source payout dan webhook dibaca | Ya |
| Validasi natural migration order | Lulus, 295 file |
| `git diff --check` | Lulus |
| Contract test | Belum berjalan; dependency belum terpasang |
| Validasi database staging | Belum berjalan; `SUPABASE_DB_URL` tidak tersedia |
| Transfer live | Tidak dijalankan |
| Perubahan kode di repository | Tidak ada |

## References

[1]: https://neo-docs.gdc.co.id/documentation#snap-transfer-bank "Neo GDC API Documentation — SNAP Transfer Bank, Inquiry, Transfer, Signature, and B2B Contract"
[2]: https://github.com/bonangpanjinur/Sadesa-fix/tree/staging "Sadesa-fix — staging branch"
[3]: https://github.com/bonangpanjinur/Sadesa-fix/blob/staging/supabase/functions/gdc-payout/index.ts "Sadesa-fix — gdc-payout Edge Function"
[4]: https://github.com/bonangpanjinur/Sadesa-fix/blob/staging/supabase/functions/_shared/gdcSnap.ts "Sadesa-fix — GDC SNAP adapter"
[5]: https://github.com/bonangpanjinur/Sadesa-fix/blob/staging/supabase/functions/gdc-withdraw-webhook/index.ts "Sadesa-fix — GDC withdrawal webhook"
