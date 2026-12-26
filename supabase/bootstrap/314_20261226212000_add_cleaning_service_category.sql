-- Add a dedicated cleaning category while keeping existing garden services intact.
-- Idempotent so staging and future bootstrap runs do not create duplicates.

INSERT INTO public.service_categories (name, slug, description, icon, sort_order)
VALUES (
  'Jasa Kebersihan',
  'kebersihan',
  'Pembersihan rumah, halaman, area usaha, dan kebutuhan kebersihan lainnya',
  'Sparkles',
  10
)
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    description = EXCLUDED.description,
    icon = EXCLUDED.icon,
    sort_order = EXCLUDED.sort_order,
    is_active = true,
    updated_at = now();

INSERT INTO public.service_subcategories (category_id, name, slug, sort_order)
SELECT category.id, skill.name, skill.slug, skill.sort_order
FROM public.service_categories AS category
JOIN (VALUES
  ('Pembersihan rumah', 'pembersihan-rumah', 1),
  ('Pembersihan halaman', 'pembersihan-halaman', 2),
  ('Pembersihan kantor dan toko', 'pembersihan-kantor-toko', 3),
  ('Cuci sofa dan kasur', 'cuci-sofa-kasur', 4),
  ('Pembersihan setelah acara', 'pembersihan-setelah-acara', 5)
) AS skill(name, slug, sort_order) ON true
WHERE category.slug = 'kebersihan'
ON CONFLICT (category_id, slug) DO UPDATE
SET name = EXCLUDED.name,
    sort_order = EXCLUDED.sort_order,
    is_active = true;
