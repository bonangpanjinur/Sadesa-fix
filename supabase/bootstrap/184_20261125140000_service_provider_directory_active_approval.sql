-- Public visibility follows admin approval/activation, not the separate verification badge.
-- New applications remain private because their service_profiles.is_active value is false.
CREATE OR REPLACE VIEW public.service_provider_directory AS
SELECT p.id, p.provider_id, p.provider_name, p.headline, p.bio, p.village,
  p.address, p.google_maps_url, p.location_lat, p.location_lng,
  p.min_price, p.rating, p.review_count, p.is_active, p.verification_status,
  p.created_at, p.updated_at
FROM public.service_profiles p
WHERE p.is_active = true;

REVOKE ALL ON public.service_provider_directory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_provider_directory TO anon, authenticated;
