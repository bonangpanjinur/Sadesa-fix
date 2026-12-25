-- Correct the staging-only MomToast pickup point from the old Taraju dummy
-- coordinate to the Cilangla/Raksasari locality matching the merchant address.
-- The guard prevents this fixture migration from overwriting a later operator
-- correction of the merchant's actual pickup point.
UPDATE public.merchants
SET location_lat = -7.4618,
    location_lng = 107.9862,
    updated_at = now()
WHERE id = 'b8146d86-fad3-4186-8e80-0fc72729c3a7'
  AND name = 'MomToast'
  AND address ILIKE '%cilangla%'
  AND location_lat = -7.32605000
  AND location_lng = 108.12268100;
