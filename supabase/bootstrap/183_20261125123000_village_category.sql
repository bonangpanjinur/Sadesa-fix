-- Store the dashboard/admin classification for each tourism village.
-- Existing villages remain valid and can be categorized later through admin UI.
ALTER TABLE public.villages
  ADD COLUMN IF NOT EXISTS village_category TEXT;

CREATE INDEX IF NOT EXISTS idx_villages_village_category
  ON public.villages (village_category)
  WHERE village_category IS NOT NULL;

COMMENT ON COLUMN public.villages.village_category IS
  'Admin-managed free-form classification used to group villages in dashboard filters.';
