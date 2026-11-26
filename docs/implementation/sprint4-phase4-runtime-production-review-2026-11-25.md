# Sprint 4 — Review Rencana Fase 4: Runtime Production

**Tanggal:** 25 November 2026
**Branch:** `work/service-sprint4-operations-observability`
**Status review:** **NO-GO untuk penerapan production saat ini.** Perencanaan dan persiapan staging dapat dilanjutkan; penerapan production belum memiliki prosedur khusus yang dapat disetujui berdasarkan bukti repository saat ini.

## Putusan

Fase 3 telah melewati validasi **code-level** yang dilaporkan: contract/component test terarah 13/13, TypeScript, lint, production build, validasi migration/bootstrap, dan pemeriksaan diff. Itu belum membuktikan migration 180 sudah terpasang pada database, RPC berjalan di bawah identitas autentikasi nyata, atau aplikasi production dapat memakai fitur tersebut. Laporan Fase 3 secara eksplisit menyatakan tidak ada penerapan ke staging/production dan tidak ada runtime RPC validation. [1]

Karena itu, rencana Fase 4 belum boleh dimaknai sebagai izin untuk langsung menerapkan migration ke production. Permintaan saat ini hanya meminta review. Kebijakan repository mensyaratkan otorisasi production yang eksplisit serta rencana pemulihan terverifikasi sebelum migration atau perubahan state dijalankan. [3]

## Temuan yang menghalangi go-live

### Tidak tersedia prosedur deployment production yang sesuai

Repository memiliki `scripts/deploy-supabase-staging.sh`, yang dibatasi untuk staging. Script tersebut menerapkan **seluruh** ordered bootstrap bundles, bukan hanya migration 180, dan secara default juga mencoba deploy Edge Function `process-notification-queue`. Variabel override untuk label non-staging tidak mengubah script ini menjadi prosedur production yang ditinjau atau aman. [4]

`validate-bootstrap-staging.sh` juga khusus staging. Ia menerapkan seluruh bundle, mengulanginya secara default untuk memeriksa idempotency, lalu menjalankan smoke test yang berfokus pada objek POS, subscription, dan notification. Cakupan itu tidak membuktikan RPC operasi jasa Fase 3. Preflight-nya membaca identitas database/user/version dan label target dari environment; label tersebut bukan verifikasi independen bahwa koneksi menunjuk proyek production yang memang disetujui. [5]

Workflow `Production Readiness Gate` menjalankan pemeriksaan statis, kualitas aplikasi, dan integrasi staging opsional. Tidak ada job penerapan migration ke production di workflow yang ditinjau. [6] Dengan demikian, butir rencana “terapkan melalui prosedur deployment production yang digunakan repository” belum memiliki implementasi prosedural yang dapat dirujuk. [2]

Kebijakan repository juga melarang replay bootstrap bundle terhadap database production yang telah berjalan dan menegaskan bahwa smoke test PostgREST bukan bukti migration SQL telah diterapkan. [3] **Jangan** memakai staging script dengan override, jangan replay seluruh bootstrap production sebagai jalan pintas.

### Migration 180 memerlukan rehearsal dan pengendalian kegagalan parsial

Migration Fase 3 menambahkan kolom idempotency, membuat unique partial index pada audit log, membuat tabel acknowledgement beserta RLS/policy/grant, dan mengganti signature dua RPC dengan parameter idempotency opsional. Ada `DROP FUNCTION` terhadap signature lama sebelum fungsi baru dibuat. Migration tidak memiliki pembungkus transaksi file-level; runner repository saat ini memanggil `psql -f` dengan `ON_ERROR_STOP`, sehingga error di tengah file dapat meninggalkan statement sebelumnya yang sudah committed. [7] Deployment production perlu menetapkan dengan jelas apakah migration dapat dijalankan atomik, bagaimana menangani kegagalan parsial, dan bagaimana verifikasi/pemulihannya dilakukan.

Index dibuat tanpa `CONCURRENTLY`. Lama pembuatan dan dampak lock terhadap tabel audit production belum diketahui; ukur volume dan rehearsalkan pada staging yang representatif sebelum menetapkan change window serta strategi index. Jangan mengubah strategi index atau migration setelah approval tanpa meninjau ulang diff, validasi, dan checksum artifact.

Parameter baru memiliki default untuk mempertahankan panggilan RPC lama. Kompatibilitas ini harus dibuktikan di staging dengan payload lama dan baru, terutama karena migration menghapus signature lama lalu membuat signature yang lebih luas. Jangan hanya menganggap klaim backward compatibility sebagai hasil runtime.

### Aksi tulis bukan bagian dari smoke test production yang aman

RPC retry dan update status mengubah case finansial, counter, SLA, dan audit row. Acknowledge juga menulis ke tabel acknowledgement. Walaupun migration menyatakan tidak memicu refund, transfer payout, penghapusan storage, atau notifikasi eksternal, menguji aksi tulis dengan data nyata tetap berisiko menciptakan state operasional yang membingungkan atau memicu proses downstream. [7]

Jalankan aksi mutasi, pengulangan idempotency, dan pengujian kasus overdue/retry hanya di staging dengan data sintetis. Di production, batasi smoke test pada RPC read-only dan query pembanding read-only. Jangan membuat test case, mengirim retry, mengubah status, melakukan acknowledgement, atau menjalankan cleanup/transaksi finansial di production kecuali kelak ada mekanisme test-safe yang terverifikasi dan persetujuan spesifik untuk tindakannya.

## Runbook Fase 4 yang disarankan

1. **Bekukan release candidate dan otorisasi.** Catat commit SHA, migration yang tepat beserta checksum, artifact aplikasi, project ref dan identitas database target, pemilik perubahan, operator, approver independen, change window, dan rencana komunikasi. Otorisasi harus mencakup penerapan production; izin review ini bukan otorisasi tersebut. Pastikan dependency/schema yang dibutuhkan migration sudah ada pada target.

2. **Siapkan pemulihan dan batas observasi.** Sebelum perubahan production, verifikasi backup terbaru dan recovery path yang secara khusus mencakup dampak database migration ini. Tentukan siapa yang dapat menghentikan perubahan, cara mengembalikan aplikasi ke versi kompatibel, dan prosedur forward-fix jika schema sudah berubah. Tetapkan baseline serta ambang yang disetujui untuk error RPC, latency, beban query, dan refresh dashboard; jangan menetapkan klaim “stabil” tanpa threshold yang terukur. Persyaratan ini tidak menggantikan drill backup/restore penuh Fase 6.

3. **Tutup gap deployment tooling.** Tinjau dan setujui prosedur production yang memverifikasi target secara eksplisit, hanya menerapkan artifact yang disetujui, mencatat output tanpa membocorkan secret, memiliki kontrol kegagalan parsial, dan tidak menerapkan bundle lain atau deploy worker yang tidak diminta. Sampai jalur ini tersedia dan ditinjau, gate deployment production tetap tertutup. Skrip staging boleh digunakan hanya pada staging terisolasi; bila worker tidak sedang diuji, hindari side effect deployment worker. Validator bootstrap yang mengulang semua bundle bukan pengganti tes khusus Fase 3.

4. **Rehearsal di staging terisolasi.** Terapkan migration pada staging yang baseline-nya jelas. Verifikasi objek, signature, grants/RLS, schema cache/PostgREST, dan perilaku panggilan RPC lama maupun baru. Jalankan tes sebagai admin, authenticated non-admin, dan anon; pastikan role yang tidak berwenang ditolak. Periksa redaction response inventory/snapshot dan akses provider yang tidak berhak. Karena snapshot ini bersifat agregat admin-wide, uji bahwa data tidak tersedia bagi non-admin/provider; jangan mengasumsikan isolasi per-tenant pada RPC yang memang mengembalikan agregat global untuk admin.

5. **Uji correctness, aksi tulis, dan performa di staging.** Gunakan fixture sintetis untuk acknowledgement, claim, retry, perubahan status, idempotency key, pengulangan payload yang sama, serta penolakan key/payload yang bertentangan. Cocokkan sample count dashboard terhadap query referensi dengan filter dan time window yang sama. Uji beban/latency dengan pola refresh yang diharapkan. Catat bahwa validator bootstrap saat ini tidak mencakup kontrak service RPC tersebut, sehingga suite khusus service runtime dibutuhkan.

6. **Go/no-go production sebelum apply.** Pemilik operasional dan approver meninjau bukti staging, target produksi, backup/recovery, risiko lock index, compatibility, threshold, dan stop criteria. Jika target, prerequisite, duplicate key/index, dependency, akses, atau recovery belum jelas, putuskan **NO-GO**. Jangan mengatasi blocker dengan replay seluruh bootstrap.

7. **Penerapan terkendali dan verifikasi read-only.** Setelah ada persetujuan eksplisit dan prosedur yang disetujui, terapkan hanya release artifact yang tepat. Verifikasi object/function signature, privilege/role, dan schema cache setelah migration. Smoke test production menggunakan akun admin read-only khusus serta akun non-admin/anon untuk memastikan penolakan; jangan menjalankan RPC yang menulis. Cocokkan sample agregat dengan query database read-only yang diaudit, simpan hanya count, timestamp, latency, status, dan bukti redaction yang diperlukan—bukan row sensitif atau credential.

8. **Observasi, stop, dan keputusan akhir.** Pantau pada interval yang disepakati terhadap baseline dan threshold. Hentikan promosi bila muncul kebocoran redaction, akses yang tidak semestinya, perbedaan count yang tak terjelaskan, error/latency di atas ambang, beban query tidak wajar, atau gangguan transaksi. Jika migration gagal sebagian, jangan rerun membabi buta; hentikan dan ikuti recovery/forward-fix yang telah disetujui. Karena migration forward-only, pilihan rollback utama adalah mengembalikan aplikasi ke versi kompatibel sambil mempertahankan schema, lalu melakukan forward-fix yang telah ditinjau—bukan menghapus objek production secara spontan.

## Exit gate Fase 4 yang lebih tegas

Fase 4 baru layak dinyatakan lulus jika bukti menunjukkan bahwa migration/artifact yang tepat diterapkan pada target yang diverifikasi melalui prosedur production yang disetujui; RPC read-only admin berhasil; anon dan non-admin ditolak; data sensitif tidak muncul; sample count cocok atau selisihnya terdokumentasi dan dapat dijelaskan; performa memenuhi threshold yang ditetapkan sebelumnya; serta tidak ada P1 security atau financial-integrity issue. Simpan evidence deployment, query/performance record, keputusan go/no-go, dan incident/rollback signal.

Jika pemeriksaan staging belum selesai, deployment production belum diotorisasi, atau recovery plan belum terverifikasi, status Fase 4 adalah **BLOCKED / NOT RUN**, bukan lulus. Ini selaras dengan rancangan yang menempatkan Fase 4 sebelum Fase 5 dan Fase 6, serta melarang menjadikan build/contract test sebagai pengganti runtime, load, backup/restore, atau pilot. [2]

## Batas Fase 5 dan Fase 6

Fase 5 tetap pekerjaan terpisah untuk channel alert, pengelolaan secret, owner/on-call, deduplication, eskalasi, dan bukti delivery. Jangan menyatakan alert production aktif sebagai hasil Fase 4 bila scheduler/channel belum dipasang dan diuji. Fase 6 tetap mencakup E2E, load test yang lebih luas, backup/restore termasuk object storage, dan pilot terbatas. Fase 4 tidak boleh mengklaim pekerjaan tersebut selesai. [2]

## References

[1]: sprint4-phase3-operational-actions-2026-11-25.md#L17-L32 "Laporan implementasi Fase 3"
[2]: ../service-sprint4-operations-observability.md#L210-L265 "Rancangan Fase 4 hingga Fase 6"
[3]: ../../AGENTS.md#L18-L36 "Kebijakan production, migration, dan batas SQL"
[4]: ../../scripts/deploy-supabase-staging.sh "Script deployment staging"
[5]: ../../scripts/validate-bootstrap-staging.sh "Validator bootstrap staging"
[6]: ../../.github/workflows/production-readiness.yml#L112-L186 "Workflow readiness dan integrasi staging"
[7]: ../../supabase/bootstrap/180_20261125005500_service_operations_audit_actions.sql "Migration audit actions Fase 3"
