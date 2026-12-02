-- Global product taxonomy: Oleh-oleh Desa is available to regular merchants and BUMDes alike.
-- Forward-only and rerunnable; category ownership remains admin-managed.
INSERT INTO public.categories (name, slug, description, icon, is_active, sort_order)
VALUES (
  'Oleh-oleh Desa',
  'oleh-oleh',
  'Oleh-oleh khas desa, kerajinan, dan produk lokal pilihan.',
  '🎁',
  true,
  90
)
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    description = EXCLUDED.description,
    icon = EXCLUDED.icon,
    is_active = true,
    sort_order = EXCLUDED.sort_order;
