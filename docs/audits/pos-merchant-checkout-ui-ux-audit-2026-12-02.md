# Audit POS Kasir, Merchant, dan Checkout — 2 Desember 2026

## Temuan prioritas

1. **Katalog POS gagal secara senyap.** Jika query produk gagal dan cache lokal kosong, kasir hanya melihat keadaan katalog kosong yang sama seperti belum ada produk. Ini menyulitkan membedakan “belum dikonfigurasi” dari gangguan koneksi atau outlet.
2. **Hubungan merchant–checkout perlu status yang tegas.** Checkout memakai merchant ID produk untuk grouping, quote ongkir, metode pembayaran, dan jam operasional. Tombol submit sudah disabled saat loading, tetapi submit via keyboard/form tetap perlu guard agar tidak membuat order sebelum status merchant selesai diverifikasi.
3. **Kontrol kasir membutuhkan affordance aksesibel.** Tombol scan barcode berbasis ikon dan thumbnail katalog belum memberikan label yang cukup bagi teknologi bantu.

## Perbaikan yang diterapkan

- Menambahkan error state katalog POS dengan pesan penyebab umum dan tombol **Coba lagi**.
- Tetap membedakan fallback cache lokal dari error katalog; status offline/cache yang sudah ada tetap dipertahankan.
- Menambahkan guard submit checkout ketika verifikasi jam operasional merchant masih berjalan atau gagal.
- Menambahkan `aria-label` pada tombol scan barcode dan `alt` kosong pada gambar produk dekoratif di kartu POS.

## Alur hubungan yang diverifikasi

- Produk POS ditarik berdasarkan `tenant_id`, sedangkan stok disaring berdasarkan `activeOutlet.id`.
- Keranjang marketplace mengelompokkan item berdasarkan `merchantId` stabil, bukan nama toko.
- Checkout menolak multi-merchant karena saat ini satu order/payment flow hanya mendukung satu toko.
- Quote subtotal, ongkir, voucher, dan total tetap berasal dari RPC server sebelum order dibuat.

## Batasan yang dijaga

Route, RPC checkout, struktur data merchant/produk, mekanisme sinkronisasi offline POS, dan kebijakan satu merchant per checkout tidak diubah.

## Audit lanjutan — tombol Pesan terkunci setelah tarif berhasil dihitung

Screenshot dan console menunjukkan quote ongkir sudah berhasil dibuat (`Rp13.138`), sehingga 503 pada Edge Function `google-maps` bukan penyebab tombol checkout terkunci; sistem sudah memiliki fallback rute. Penyebabnya adalah `CheckoutPage` sebelumnya membaca `gdc_payment_profiles` langsung dari browser. Tabel tersebut sengaja hanya dapat diakses service role, sehingga query selalu gagal melalui RLS/permission dan `gdcAvailable` tetap `false`, walaupun admin sudah mengaktifkan QRIS merchant.

Perbaikan mengganti query tabel internal tersebut dengan RPC `merchant_has_active_gdc_qris(uuid)`, yang merupakan jalur `SECURITY DEFINER` resmi dan sudah diberikan kepada role `authenticated`. Regression scenario checkout dan kontrak QRIS tetap lulus setelah perubahan. Pesan UI yang terlihat sekarang benar-benar mencerminkan status readiness QRIS, bukan kegagalan tarif ongkir.

## Audit lanjutan — marketplace tidak boleh mensyaratkan POS aktif

Error `POS is not active for this merchant` berasal dari trigger mutation POS ketika reservation checkout memakai implementasi reservation lama. Ini merupakan regresi kontrak: POS adalah fitur opsional, sedangkan order marketplace harus tetap bisa dibuat saat merchant hanya memakai katalog online.

Migration repair `195_20261202111500_marketplace_checkout_optional_pos_reservation.sql` mengarahkan entry point `reserve_marketplace_stock` ke `reserve_marketplace_stock_unaggregated`. Jalur tersebut hanya memakai stok outlet POS jika `is_pos_tenant_active` bernilai true; jika tidak, ia menggunakan `products` atau `product_variants` marketplace. Guard POS untuk operasi POS tetap dipertahankan.
