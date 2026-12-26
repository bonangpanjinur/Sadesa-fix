# Kontrak transfer B2B GDC untuk staging

Tanggal verifikasi: 23 Desember 2026. Ruang lingkupnya adalah transfer payout B2B pada project Supabase staging. Produksi dan pemindahan dana sungguhan di luar ruang lingkup.

Pemilik mengonfirmasi bahwa alur B2B di bawah sesuai dengan GDC Sandbox. Pemilik juga mengonfirmasi secara eksplisit bahwa transfer dilakukan server-ke-server, memakai Bearer B2B saja, tidak memakai URL/PIN konfirmasi, tidak mengirim `sessionId` dari inquiry, dan `customerNumber` adalah nomor rekening sumber/deposit.

| No. | Kontrak | Hasil | Dasar |
|---|---|---|---|
| 1 | Endpoint transfer bank B2B non-SNAP | `POST /v1.0/emoney/transfer-bank` | Dokumentasi Neo; dikonfirmasi pemilik untuk Sandbox. |
| 2 | Autentikasi transfer | `Authorization: Bearer {accessToken}` B2B; tanpa `Authorization-Customer` | Dokumentasi Neo dan konfirmasi eksplisit pemilik. |
| 3 | Header | `X-TIMESTAMP`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, `X-Signature`; `CHANNEL-ID` mengikuti konfigurasi integrasi | Dokumentasi Neo; struktur mengikuti `gdcSnap.ts`. |
| 4 | Finalitas | Server-to-server; tanpa URL konfirmasi pelanggan dan tanpa PIN | Konfirmasi eksplisit pemilik. Jangan memakai alur B2B2C yang juga tercantum di dokumentasi publik. |
| 5 | `customerNumber` | Nomor rekening sumber/deposit GDC, bukan nomor telepon | Konfirmasi eksplisit pemilik. Nilainya hanya boleh berasal dari secret staging. |
| 6 | `sessionId` | Respons inquiry boleh memuat field ini; transfer payout tidak mengirimkannya | Field transfer tercatat opsional pada dokumentasi; pemilik mengonfirmasi untuk mengabaikannya. |
| 7 | Balance inquiry | Membaca `accountInfos[].availableBalance`, `holdAmount`, dan `floatAmount`; `availableBalance` adalah saldo tersedia | Dokumentasi Neo; field response dipetakan dalam implementasi. |
| 8 | Histori transfer keluar | `additionalInfo.type = WITHDRAWAL`; histori mengembalikan status seperti `SUCCESS` | Dokumentasi Neo; kode rekonsiliasi hanya menerima jenis/status yang dikenal. Rentang maksimum list 7 hari, usia maksimum 30 hari, ukuran halaman maksimum 25. |
| 9 | Makna status | Callback withdraw mendokumentasikan `00 = SUCCESS` dan `06 = FAILED`; histori memakai label status provider seperti `SUCCESS`, `FAILED`, `PENDING` | Dokumentasi Neo dan pemetaan `gdc-withdraw-webhook`/`gdc-payout`. Status tidak dikenal harus menjadi `NEEDS_REVIEW`. |
| 10 | Callback transfer keluar | Dokumentasi mendefinisikan callback withdraw melalui `CALLBACK_URL`, ditandatangani dengan header GDC dan membawa status di `additionalInfo`. Belum ada bukti bahwa callback transfer keluar nyata dikonfigurasi/terkirim pada staging. | Dokumentasi Neo; keberadaan Edge Function tidak membuktikan konfigurasi callback di portal. Callback simulasi tetap hanya untuk origin staging dan host sandbox. |
| 11 | Batas provider dan jam layanan GDC | **Belum diketahui/terkonfirmasi.** Dokumentasi publik yang ditinjau tidak menetapkan nilai limit agregat harian atau jendela layanan; dokumentasi menyebut transaksi dapat gagal jika melampaui allowed transaction limit tanpa memberikan angka untuk integrasi ini. Otomatisasi server-ke-server tidak membuktikan layanan 24/7. | Peninjauan dokumentasi publik dan jawaban pemilik 23 Desember 2026: nilai provider belum diketahui. Perlu konfirmasi tertulis dari GDC untuk menetapkan fakta provider. |
| 12 | Kebijakan internal Sadesa untuk staging | Maksimum agregat **Rp50.000.000 per tanggal WIB**, percobaan payout hanya mulai **07.00 WIB inklusif** sampai **sebelum 21.00 WIB** | Kebijakan internal yang ditetapkan pemilik pada 23 Desember 2026; **bukan** limit, jam layanan, atau konfirmasi dari GDC. Migration `294_20261223143000_gdc_payout_daily_policy.sql` menegakkannya lintas merchant/courier, service-provider, dan BUMDes. |

## Gate submit staging

Kebijakan internal di atas adalah batas tambahan, bukan pengganti verifikasi kontrak provider. Submit tetap fail-closed apabila gate aplikasi/database yang ada tidak aktif. Jangan mengubah `gdc_payout_enabled`, secret, atau konfigurasi staging sebagai bagian dari implementasi. Jangan menetapkan `GDC_PAYOUT_LIMITS_CONFIRMED=true` berdasarkan kebijakan internal pemilik; nilai tersebut hanya boleh mencerminkan konfirmasi provider yang tertulis. `GDC_PAYOUT_LIVE_APPROVED` harus tetap `false` dan project Supabase produksi tidak boleh disentuh.

Migrasi baru memeriksa flag database `gdc_payout_enabled` pada setiap insert attempt, menolak attempt di luar jam internal, dan mereservasi nominal secara atomik dalam counter harian bersama. Reservation yang statusnya gagal atau ambigu tidak dilepas pada hari yang sama; ini sengaja konservatif untuk mencegah percobaan ulang melampaui batas agregat. Pencadangan dihitung saat attempt dibuat sebelum submit server-ke-server; tidak ada transfer yang dijalankan oleh test migrasi.

## Sumber

- [Dokumentasi Neo GDC — Terminologies dan API](https://neo-docs.gdc.co.id/documentation#terminologies)
- [Portal partner GDC Sandbox](https://neo-sandbox-partner.gdc.co.id/)
- Konfirmasi pemilik di percakapan pada 23 Desember 2026. Nilai provider tetap belum diketahui; cap nominal/jam di atas adalah kebijakan internal.
