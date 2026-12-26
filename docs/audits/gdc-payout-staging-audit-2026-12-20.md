
### Audit langsung UI staging

Pada `https://staging.sadesa.id/admin/withdrawals`, UI berhasil memuat antrean payout dengan banner staging yang benar-benar menunjuk ke GDC Sandbox. Withdrawal yang tampil adalah merchant `MomToast`, transfer `Rp1.000`, bank code `002`, penerima `PT RAKA SISTEM NUSANTARA`, dengan nomor rekening dimasking.

Rekonsiliasi read-only dijalankan dari tombol UI. Hasilnya tetap `NEEDS_REVIEW`, provider status `PENDING`, tanpa provider reference, sehingga withdrawal tetap `PROCESSING`. Ini sesuai fail-closed settlement dan tidak boleh dianggap `PAID`.

Percobaan submit satu kali dilakukan setelah konfirmasi eksplisit pengguna. Backend mengembalikan non-2xx karena withdrawal tersebut sudah memiliki attempt provider; one-attempt guard memblokir submit ulang. Dengan demikian tidak ada transfer kedua yang dikirim. Temuan UI: tombol `Kirim ke GDC` tetap tampil walaupun attempt sudah ada, sehingga pengguna mendapat error yang membingungkan.

Perbaikan UI telah dibuat: daftar withdrawal sekarang memuat status attempt GDC. Tombol `Kirim ke GDC` hanya tampil jika belum ada attempt; jika attempt sudah ada dan belum sukses, hanya tombol `Rekonsiliasi` yang tampil. Focused UI/payout tests lulus 48 test dan frontend build berhasil.

Pada deployment berikutnya, commit UI `b2f02924` perlu dipublish oleh pipeline staging agar perbaikan tombol terlihat di browser. Edge Function saat audit berada pada version 50.
