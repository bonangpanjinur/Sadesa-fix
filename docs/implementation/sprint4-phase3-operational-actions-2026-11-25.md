# Sprint 4 — Fase 3: tindakan operasional dan audit trail

**Tanggal:** 25 November 2026

**Branch:** `work/service-sprint4-operations-observability`

**Baseline:** commit Fase 2 `41cc127b4aba889b5fee029d19e7190a43eea004`

## Implementasi

Acknowledge alert disimpan per jenis alert dan bucket jam UTC dengan constraint unik. RPC hanya dapat dipanggil admin; panggilan berulang mengembalikan acknowledgement yang sama. Acknowledge tidak mengubah snapshot, menutup exception, atau menghapus alert dari antrean. UI menunggu hasil RPC, menampilkan error tanpa sukses optimistis, kemudian membaca ulang status acknowledgement.

RPC claim exception menulis actor, status lama/baru, catatan, dan timestamp audit dalam transaksi yang sama. Claim ulang oleh admin pemilik bersifat idempotent; claim oleh admin lain ditolak. RPC retry dan perubahan status/resolution menerima idempotency key UUID dan menyimpan key itu pada audit row, dengan indeks unik per case. UI mempertahankan key ketika respons gagal sehingga retry jaringan memakai key/payload yang sama; key baru dibuat bila intent berubah. RPC legacy tetap memiliki parameter idempotency `NULL` default untuk kompatibilitas; jalur UI Fase 3 selalu mengirim key.

Tab inventory dokumen ditambahkan pada halaman admin services. RPC membatasi page size, memeriksa role admin, dan hanya mengembalikan state serta waktu observasi/retention; path object, identitas profil, error mentah, dan signed URL tidak diserialisasi. UI tidak menawarkan penghapusan atau cleanup. Alert diarahkan ke tab yang tersedia: payment proof, exception (`status=ALL`), payout, provider review, dan inventory dokumen.

## Validasi lokal

| Gate | Hasil |
|---|---|
| Contract migration + component tests terarah | 13/13 lulus |
| TypeScript (`tsc --noEmit`) | Lulus |
| Bootstrap bundle validator | Lulus: 393 source migration, 187 bundle |
| Migration validator | Lulus; ada peringatan timestamp duplikat pada migration lama, urutan numeric/natural tetap deterministik |
| ESLint | Lulus: 0 error, 4 warning Fast Refresh lama di file lain |
| Production build | Lulus; PWA inject-manifest selesai |
| `git diff --check` | Lulus |
| Responsive visual review fixture | Dashboard di 1440×1000, 900×1000, 390×844; inventory di 1440×1000 dan 390×844. Pemeriksaan `scrollWidth` tidak menemukan overflow horizontal. Acknowledge dan CTA diuji memakai response mock. |

## Batas validasi dan deployment

Visual review memakai Chromium dengan shell admin serta response RPC fixture/mock, bukan runtime autentikasi atau RPC staging/production. Migration hanya disiapkan dan divalidasi lokal; tidak ada SQL diterapkan ke Supabase staging/production. Tidak ada callback, alert channel, secret, refund, transfer payout, cleanup object, pilot, load test, atau backup/restore yang dijalankan. Hasil test dan screenshot review bukan bukti bahwa migration terpasang atau dashboard berjalan terhadap akun admin production. Fase 4–6 tetap gate operasional tersendiri.
