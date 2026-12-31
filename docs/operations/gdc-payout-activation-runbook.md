# Runbook Fase 8 — GDC Payout Activation dan Monitoring

**Status:** code-level readiness; belum merupakan persetujuan aktivasi produksi  
**Scope:** earning credit, withdrawal request, bank inquiry sandbox, GDC payout sandbox, dan controlled production  
**Canonical adapter:** `supabase/functions/gdc-payout/index.ts`  
**Canonical tables:** `payout_operations_settings`, `payout_withdrawals`, `gdc_payout_transfer_attempts`, `payout_withdrawal_events`, `payout_ledger`

## Safety boundary

Runbook ini tidak mengaktifkan gate, tidak mengubah credential, dan tidak melakukan transfer. Semua gate tetap tertutup sampai evidence sandbox/staging disetujui oleh pemilik bisnis dan Finance. Jangan menaruh secret, access token, provider response mentah, nomor rekening lengkap, atau signed URL pada tiket, screenshot, log, maupun dashboard.

Production submission hanya boleh dipertimbangkan jika seluruh kondisi berikut terpenuhi:

- `payout_operations_settings.gdc_payout_enabled=true` diset melalui prosedur admin yang disetujui.
- Untuk host live saja: `GDC_PAYOUT_LIVE_APPROVED=true` dan `GDC_PAYOUT_LIVE_API_HOST` harus diset setelah persetujuan eksplisit Finance/owner; staging wajib memakai host sandbox.
- Host provider production, credential, origin, dan account configuration sudah diverifikasi.
- Evidence sandbox/staging dan rollback owner tercatat.

Untuk live, jika salah satu kondisi tidak terpenuhi, submit harus tetap ditolak oleh fail-closed guard. Staging sandbox tidak memerlukan flag `GDC_PAYOUT_FLOW` atau `GDC_PAYOUT_SUBMIT_ENABLED`; keputusan aktivasi staging tetap memerlukan gate database. Tidak boleh menggunakan perubahan langsung pada database untuk melewati prosedur persetujuan.

## Activation sequence

Aktivasi dilakukan satu tahap pada satu waktu dan setiap tahap membutuhkan evidence serta sign-off:

1. **Read-only audit.** Semua gate `false`. Verifikasi source, migration checksum, deployment version, dan akses admin. Balance inquiry/history boleh diuji read-only.
2. **Read-only reconciliation.** Uji Query/History dan mapping `NEEDS_REVIEW` tanpa membuat transfer baru atau saldo withdrawable baru.
3. **Earning pilot.** Jika settlement evidence disetujui, buka `earning_credit_enabled` untuk pilot merchant. Verifikasi gross, commission snapshot, net, idempotency, dan statement.
4. **Withdrawal request pilot.** Jika ledger evidence disetujui, buka `withdrawal_requests_enabled`. Verifikasi hold, idempotency key, minimum/maximum amount, dan release policy. Transfer provider tetap mati.
5. **Bank inquiry sandbox.** Verifikasi bank code tiga digit, account number, beneficiary name normalization, dan response code inquiry.
6. **GDC payout sandbox.** Buka `gdc_payout_enabled` hanya pada environment sandbox. Uji success, pending, failed, timeout, response incomplete, amount mismatch, reference mismatch, dan unknown status.
7. **Controlled production.** Batasi pilot, siapkan owner on-call, pantau queue secara manual, dan pertahankan kemampuan menutup gate tanpa deploy ulang.
8. **Production payout.** Hanya setelah approval eksplisit dan semua guard production terpenuhi. Jangan mengaktifkan seluruh gate dalam satu perubahan.

## Evidence checklist sebelum setiap tahap

- [ ] Commit/deployment yang diuji tercatat.
- [ ] Migration bootstrap dan schema target cocok dengan repository.
- [ ] Environment host, credential identifier, origin, dan account type diverifikasi tanpa menampilkan secret.
- [ ] Positive dan negative case provider tersimpan dengan reference yang dimasking.
- [ ] Payout memiliki `partner_reference_no`, satu transfer attempt, hasil inquiry, dan hasil reconciliation.
- [ ] Amount, currency, provider reference, transaction type, dan provider status cocok.
- [ ] Tidak ada automatic resubmit untuk attempt ambigu.
- [ ] Tidak ada credit ledger QRIS kedua.
- [ ] Owner Finance, engineering on-call, dan escalation provider tercatat.
- [ ] Rollback: gate dapat dikembalikan `false` dan queue `NEEDS_REVIEW` tidak dihapus.

## Monitoring queue

Gunakan admin-only access dan agregat seperlunya. Jangan mengekspos `destination_account`, credential, raw provider payload, atau signed URL.

Indikator minimum yang harus dipantau:

- `NEEDS_REVIEW`: jumlah active attempt dan usia attempt tertua.
- `FAILED`: attempt baru, withdrawal yang masih menahan dana, dan usia kasus.
- `SUBMITTED`/`SUBMITTING`: attempt yang melewati SLA rekonsiliasi.
- `provider_status_unresolved`: status provider tidak dikenali.
- `amount_or_reference_mismatch`: mismatch nominal atau reference.
- Inquiry failure/timeout: jumlah dan tren pada window operasional.
- Reconciliation age: waktu dari `created_at` attempt sampai `reconciled_at`.
- Gate state: gate database, host sandbox/live, serta live approval bila relevan.

Contoh query agregat untuk admin/DBA (hasil harus dimasking sebelum dibagikan):

```sql
select status, count(*) as attempt_count, min(created_at) as oldest_created_at
from public.gdc_payout_transfer_attempts
group by status
order by status;

select safe_error_code, count(*) as case_count, min(updated_at) as oldest_updated_at
from public.gdc_payout_transfer_attempts
where status = 'NEEDS_REVIEW'
group by safe_error_code
order by oldest_updated_at;

select
  count(*) filter (where status = 'PROCESSING') as processing_withdrawals,
  count(*) filter (where status = 'PAID') as paid_withdrawals,
  count(*) filter (where status in ('FAILED', 'CANCELLED', 'REJECTED')) as terminal_non_paid
from public.payout_withdrawals;
```

Dashboard/alert channel belum dianggap aktif hanya karena query atau halaman admin tersedia. Scheduler, notification channel, threshold, owner, dan acknowledgement policy harus dikonfigurasi serta diuji pada environment target.

## Batch history reconciliation

Adapter menyediakan action admin `reconcile_queue` untuk memproses antrean attempt berstatus `SUBMITTED` atau `NEEDS_REVIEW` secara terbatas. Parameter `limit` dibatasi server maksimal 20 record per pemanggilan. Setiap record menjalankan history list/detail dan validasi reference, nominal, currency, tipe transaksi, serta status provider yang sama dengan rekonsiliasi satu withdrawal.

Action ini hanya melakukan operasi read-only ke provider dan tidak pernah membuat `gdc_payout_claim_transfer` atau memanggil `transfer-bank`. Timeout, status tidak dikenal, dan mismatch tetap menghasilkan `NEEDS_REVIEW`, membuka atau mempertahankan case pada `payout_reconciliation_cases`, dan tidak melepaskan hold. Scheduler belum boleh dianggap aktif hanya karena action tersedia; jadwal, owner, alert, dan bukti recovery harus dikonfigurasi di environment staging terlebih dahulu.

## Prosedur `NEEDS_REVIEW`

1. **Stop.** Jangan menekan submit ulang dan jangan membuat attempt baru untuk withdrawal yang sama.
2. **Capture safe evidence.** Catat withdrawal ID internal, partner reference, attempt ID, waktu, safe error code, dan status gate. Masking seluruh nomor rekening dan credential.
3. **Reconcile.** Jalankan action `reconcile` melalui adapter canonical. Cari Transaction History dalam window tanggal terbatas dan filter `WITHDRAWAL`.
4. **Validate.** Terima settlement hanya jika partner reference, provider reference, tipe, currency `IDR`, nominal, dan status provider semuanya cocok.
5. **Escalate.** Jika tetap ambigu, pertahankan `NEEDS_REVIEW`, tahan dana, assign owner Finance, dan eskalasi ke provider. Keputusan manual harus memiliki actor, timestamp, alasan, dan evidence.
6. **Close.** Hanya reconciliation sukses yang boleh membuat status `PAID` dan release hold. Unknown status, mismatch, atau timeout tidak boleh diperlakukan sebagai sukses.

## Rollback dan stop conditions

Tutup gate baru pada tahap berikutnya jika ada credential mismatch, host tidak sesuai, response code tidak sesuai kontrak, reconciliation backlog melewati SLA, duplicate attempt, amount/reference mismatch, atau alert channel tidak menerima event uji. Penutupan gate tidak menghapus attempt dan tidak mengubah ambiguous case menjadi `FAILED` atau `PAID` tanpa prosedur resolution yang sah.

**Batasan saat ini:** repository telah memiliki guard source/contract dan contract test Fase 5–7. Runtime GDC sandbox/staging, scheduler monitoring, external alert channel, dan production approval belum dilakukan.
