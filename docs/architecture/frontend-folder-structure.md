# Struktur Folder Frontend

Struktur frontend SaDesa menggunakan pembagian berdasarkan tanggung jawab. Alias `@/*` tetap menunjuk ke `src/*`, sehingga import antar-domain tidak bergantung pada kedalaman relatif file.

```text
src/
├── components/
│   ├── ui/          # Primitive presentasi dan komponen Radix/shadcn
│   ├── common/      # Komponen lintas fitur dan presentasi bersama
│   ├── commerce/    # Komponen inti katalog/keranjang marketplace
│   ├── courier/     # Komponen ojek/kurir dan pelacakan
│   ├── admin/       # Komponen panel admin
│   ├── buyer/       # Komponen pengalaman pembeli
│   ├── merchant/    # Komponen merchant/penjual
│   └── <domain>/    # Komponen domain lain: checkout, chat, POS, desa, dll.
├── pages/
│   ├── <domain>/    # Halaman domain yang sudah memiliki grouping
│   └── *.tsx        # Halaman route tingkat aplikasi yang belum cukup besar untuk domain baru
├── hooks/           # Hook reusable, dikelompokkan berdasarkan fitur bila kompleks
├── lib/             # API wrapper, business logic, validator, dan contract tests
├── contexts/        # React context tingkat aplikasi
├── types/           # TypeScript types lintas fitur
├── integrations/    # Client dan adapter layanan eksternal
└── data/            # Data statis atau fixture aplikasi
```

## Aturan penempatan

- Komponen baru tidak diletakkan langsung di `src/components/`; pilih `common/`, `commerce/`, atau domain yang sesuai.
- `components/ui/` hanya berisi primitive UI generik, bukan business logic.
- Business logic dan akses Supabase tetap berada di `src/lib/` atau hook domain, bukan di primitive presentasi.
- Halaman yang memiliki lebih dari satu route terkait dikelompokkan ke `src/pages/<domain>/`.
- Gunakan import alias `@/…`; hindari import relatif lintas domain.
- Test komponen diletakkan sedekat mungkin dengan source yang diuji.

Refaktor tahap ini memindahkan komponen root yang lintas fitur ke `components/common/`, komponen katalog ke `components/commerce/`, dan komponen lokasi/peta ke `components/courier/` tanpa mengubah public API maupun route aplikasi.
