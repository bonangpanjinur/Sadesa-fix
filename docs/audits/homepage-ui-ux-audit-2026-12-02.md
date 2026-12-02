# Audit UI/UX Homepage SaDesa

**Tanggal:** 2 Desember 2026  
**Scope:** halaman depan `/`, khususnya first viewport, menu layanan, dan carousel promosi.

## Temuan dan perbaikan

### P1 — Carousel belum cukup terkontrol

Carousel dapat berpindah otomatis, tetapi pengguna belum memiliki kontrol jeda/lanjut yang terlihat dan belum ada navigasi keyboard dengan tombol panah. Ini dapat mengganggu pengguna yang membaca konten lebih lama, terutama pada perangkat sentuh atau pengguna keyboard.

**Implementasi:**

- Tambahkan tombol jeda/putar dengan label aksesibel dan `aria-pressed`.
- Tambahkan navigasi `ArrowLeft` dan `ArrowRight` saat carousel fokus.
- Tandai slide aktif dengan `aria-current`.
- Tambahkan metadata `role="group"`, `aria-roledescription="slide"`, dan pengumuman slide saat carousel dijeda.
- Pertahankan penghormatan terhadap `prefers-reduced-motion`.

### P1 — Jalur eksplorasi katalog tidak terlihat dari menu layanan

Menu lima layanan sudah menjadi entry point utama, tetapi pengguna yang ingin melihat katalog lengkap tidak memiliki CTA langsung pada heading section.

**Implementasi:**

- Tambahkan CTA **Lihat semua** menuju `/products`.
- CTA memiliki target sentuh minimum, state hover, dan focus ring yang terlihat.
- Route dan kontrak layanan yang sudah ada tidak diubah.

## Validasi

- `pnpm exec eslint src/components/home/HeroCarousel.tsx src/components/home/HomeServiceCards.tsx src/pages/Index.tsx` — lulus.
- `pnpm exec vitest run src/components/home/HeroCarousel.test.tsx` — 3 test lulus.
- `pnpm build` — berhasil.
- `git diff --check` — bersih.
