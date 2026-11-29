# Persiapan pilot finansial terkontrol — runbook lokal

**Status:** persiapan dokumentasi saja. Dokumen ini bukan persetujuan pilot, bukti konfigurasi runtime, atau instruksi untuk mengubah gate. Semua gate tetap tertutup sampai persetujuan tertulis dan prasyarat eksternal dipenuhi.

## Batas keselamatan

Gate finansial yang harus tetap nonaktif:

- `earning_credit_enabled = false`
- `withdrawal_requests_enabled = false`
- `gdc_payout_enabled = false`
- `GDC_PAYOUT_SUBMIT_ENABLED` unset atau `false`
- `GDC_PAYOUT_LIVE_APPROVED` unset atau `false`

Validator lokal hanya membaca file di working tree. Ia tidak memuat `.env`, membaca kredensial, menghubungi Supabase/provider, memeriksa runtime, melakukan deploy, atau membuktikan status staging/production. Jangan mengubah konfigurasi/gate untuk menjalankan checklist ini.

## Go/no-go sebelum pilot

Jangan mulai pilot kecuali seluruh bukti berikut tersedia dan telah ditinjau oleh owner yang berwenang:

- [ ] Keputusan tertulis Finance/owner tentang tipe merchant yang eligible, allowlist merchant, jumlah dan frekuensi maksimum transaksi/withdrawal, batas cohort, biaya, reserve, tujuan payout, dan SLA. Nilai-nilai tersebut **belum ditetapkan** oleh runbook ini.
- [ ] Engineering membuktikan seluruh pengujian staging yang relevan lulus, termasuk JWT/RLS, callback/query, deduplikasi, mismatch, review/ambiguous, idempotency/concurrency, maker-checker, payout sandbox, dan statement/ledger parity. Lampirkan run ID, commit, environment, waktu, serta hasil; jangan menyebut pengujian ini lulus tanpa bukti.
- [ ] Operasi memiliki dashboard/alert dan owner on-call teruji untuk pending terlalu lama, signature failure, amount/reference mismatch, withdrawal stuck, transfer ambiguous, backlog rekonsiliasi, ketidakseimbangan ledger, dan error provider. Ambang/SLA harus disetujui; jangan mengarang nilainya.
- [ ] Kill switch diuji di lingkungan staging terisolasi dengan bukti bahwa tindakan payout/credit baru tertolak, status/hold yang sudah ada dapat direkonsiliasi, dan perubahan tidak menyebabkan debit/kredit ganda. Jangan menjalankan drill di production sebagai bagian runbook ini.
- [ ] Backup dan pemulihan dibuktikan pada lingkungan terisolasi: cakupan data/evidence, waktu/retensi, otorisasi, restore, pemeriksaan konsistensi ledger, dan rekonsiliasi sesudah restore dicatat. Artefak backup harus mengikuti kebijakan akses/retensi dan tidak ditempelkan berisi data sensitif di dokumen ini.
- [ ] Incident commander, Finance, Engineering, Operations, Security, jalur eskalasi/provider, komunikasi merchant, dan pemilik keputusan go/no-go ditetapkan tertulis.
- [ ] Go/no-go disetujui terpisah oleh Engineering, Finance, Operations, Security, dan owner yang ditunjuk. Persetujuan ini tidak dengan sendirinya mengubah gate; aktivasi memerlukan proses dan otorisasi terpisah.

**Keputusan go/no-go:** [ ] NO-GO / [ ] GO setelah seluruh bukti di atas dilampirkan. Catat approver, waktu, lingkup, cohort, masa berlaku, dan referensi bukti di sistem audit internal yang disetujui. Jangan masukkan data rekening, token, secret, atau PII ke catatan ini.

## Kill-switch drill (staging saja)

1. Catat environment staging yang terisolasi, commit, operator, saksi, kondisi awal, dan fixture sintetis. Pastikan tidak ada endpoint/credential production.
2. Ikuti prosedur perubahan staging yang disetujui untuk menutup kontrol yang berlaku; runbook ini tidak memberikan nilai untuk membuka gate. Pastikan submission baru berhenti dan read-only/diagnostik yang aman tetap berfungsi.
3. Jalankan test sintetis terkontrol untuk earning/withdrawal/payout pada batas yang disetujui, termasuk retry/timeout. Pastikan request tidak terkirim ke provider dan tidak ada event/ledger duplikat.
4. Verifikasi antrean pending/ambiguous tetap ditahan untuk rekonsiliasi manual; kill switch bukan cara membatalkan atau menandai transaksi yang telah dikirim sebagai gagal.
5. Pulihkan hanya konfigurasi staging sesuai persetujuan staging; jalankan pemeriksaan kontrak dan rekonsiliasi. Simpan hasil drill yang telah disanitasi dan catat kegagalan/tindak lanjut.

Jika drill gagal atau efeknya tidak pasti: hentikan uji, pertahankan fail-closed, jangan retry transfer, dan eskalasi ke Engineering + Finance.

## Respons insiden

**Pemicu:** mismatch amount/currency/reference; duplikasi provider reference; signature failure berulang; transfer ambiguous tanpa evidence; ledger tidak seimbang; withdrawal tanpa hold/outcome final; backlog review/SLA terlampaui; atau kehilangan bukti/akses audit.

1. Incident commander membuka insiden, merekam waktu dan gejala, serta membatasi akses ke pihak berwenang. Gunakan ID transaksi internal; hindari rekening penuh dan payload/secret mentah.
2. Engineering mempertahankan semua gate tertutup dan menghentikan pemrosesan berisiko melalui prosedur kill switch yang sudah disahkan. Jangan melakukan perubahan production tanpa otorisasi dan prosedur perubahan yang berlaku.
3. Finance/Operations menahan keputusan manual atas transaksi terkait. Jangan mengulang transfer saat timeout/hasil ambigu, jangan menandai paid/failed tanpa bukti final, dan jangan mengkredit mismatch.
4. Simpan log/evidence yang direduksi, provider/internal reference, timestamp, status sebelum/sesudah, actor, dan jejak audit di lokasi akses-terbatas sesuai retention policy yang telah disetujui.
5. Cocokkan payment → canonical event → ledger → withdrawal → provider attempt. Pisahkan confirmed, pending, review, ambiguous; jangan membuat koreksi/backfill tanpa signed reconciliation plan dan persetujuan Finance.
6. Eskalasi ke provider lewat kontak resmi jika diperlukan. Catat kasus dan respons; jangan sertakan secret atau data rekening lengkap.
7. Sebelum menutup insiden: akar penyebab, dampak, ledger balance, outcome setiap hold/attempt, tindak lanjut, owner/deadline, dan persetujuan Finance + Engineering harus tercatat. Reopen hanya melalui go/no-go baru.

## Pemulihan dan rekonsiliasi

- Gunakan prosedur restore yang telah diuji dan disahkan; jangan mengasumsikan backup tersedia/valid hanya dari checklist.
- Restore ke environment terisolasi terlebih dahulu. Catat checksum/manifest, waktu snapshot, recovery point, operator, dan persetujuan akses tanpa mempublikasikan data sensitif.
- Setelah restore, validasi integritas serta saldo dari ledger dan bandingkan dengan event/payment/withdrawal/provider evidence. Identifikasi celah duplikasi atau status yang tidak final.
- Transaksi ambigu tetap `NEEDS_REVIEW`/tertahan sesuai kontrak aplikasi sampai Finance menyetujui resolusi berbasis bukti. Jangan auto-replay transfer atau membuat backfill.
- Pemulihan tidak membuka gate. Aktivasi ulang memerlukan review insiden, rekonsiliasi sign-off, dan go/no-go baru.

## Monitoring dan bukti operasional

Dashboard/alert harus read-only, dibatasi akses dan tidak mengekspos destination payout, secret, atau payload sensitif. Gunakan metrik/status agregat untuk daftar kondisi go/no-go di atas. Pemilik alert wajib menguji jalur notifikasi dan escalation, serta mencatat waktu deteksi, acknowledgement, penyelesaian, backlog aging, provider error, dan rekonsiliasi.

Sebelum pilot, lampirkan tautan internal ke dashboard, definisi metrik, ambang/SLA yang sudah disetujui, pemilik/on-call, bukti simulasi alert, serta prosedur akses. Artefak lokal ini tidak membuat dashboard, mengirim alert, atau membuktikan monitoring aktif.

## Pemeriksaan konfigurasi lokal

Jalankan dari root repository:

```sh
python3 scripts/validate-financial-pilot-gates.py
```

Pemeriksaan statis memeriksa default gate SQL fail-closed, keharusan pemeriksaan server-side payout, serta dokumentasi template environment yang menyatakan gate tidak aktif. Hasil sukses hanya berarti kontrak statis lokal ditemukan; bukan pemeriksaan konfigurasi deployment atau status gate runtime.
