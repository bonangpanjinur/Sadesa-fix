-- Canonical public location data for verified service providers and tourism spots.
-- Provider locations inherit from the authenticated account profile; tourism
-- addresses inherit from the owning village while each spot keeps its own map pin.

ALTER TABLE public.service_profiles
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS google_maps_url text,
  ADD COLUMN IF NOT EXISTS location_lat numeric(10, 8),
  ADD COLUMN IF NOT EXISTS location_lng numeric(11, 8);

ALTER TABLE public.tourism
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS google_maps_url text;

CREATE OR REPLACE FUNCTION public.sync_service_profile_account_location()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles;
  v_maps text;
  v_match text[];
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE user_id = NEW.provider_id LIMIT 1;
  IF v_profile.province_name IS NULL OR v_profile.city_name IS NULL
     OR v_profile.district_name IS NULL OR v_profile.village_name IS NULL THEN
    RAISE EXCEPTION 'Complete account profile address is required for service providers';
  END IF;

  NEW.address := concat_ws(', ', NULLIF(trim(v_profile.address_detail), ''),
    NULLIF(trim(v_profile.village_name), ''), NULLIF(trim(v_profile.district_name), ''),
    NULLIF(trim(v_profile.city_name), ''), NULLIF(trim(v_profile.province_name), ''));
  v_maps := substring(coalesce(v_profile.address, '') from '(https?://[^[:space:]]*(?:google\.[^[:space:]]*|maps\.app\.goo\.gl[^[:space:]]*))');
  NEW.google_maps_url := NULLIF(v_maps, '');
  v_match := regexp_match(coalesce(v_profile.address, ''), '[?&]q=(-?[0-9]+(?:\.[0-9]+)?),(-?[0-9]+(?:\.[0-9]+)?)');
  IF v_match IS NOT NULL THEN
    NEW.location_lat := v_match[1]::numeric;
    NEW.location_lng := v_match[2]::numeric;
  ELSE
    NEW.location_lat := NULL;
    NEW.location_lng := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_service_profile_account_location ON public.service_profiles;
CREATE TRIGGER trg_sync_service_profile_account_location
  BEFORE INSERT OR UPDATE OF provider_id, provider_name, headline, bio, village, phone, min_price ON public.service_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_service_profile_account_location();

UPDATE public.service_profiles sp
SET provider_name = sp.provider_name,
    updated_at = now()
FROM public.profiles account_profile
WHERE account_profile.user_id = sp.provider_id
  AND account_profile.province_name IS NOT NULL
  AND account_profile.city_name IS NOT NULL
  AND account_profile.district_name IS NOT NULL
  AND account_profile.village_name IS NOT NULL;

CREATE OR REPLACE FUNCTION public.sync_tourism_village_location()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_village public.villages;
  v_match text[];
BEGIN
  SELECT * INTO v_village FROM public.villages WHERE id = NEW.village_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tourism village is required'; END IF;
  IF NULLIF(trim(coalesce(NEW.google_maps_url, '')), '') IS NULL
     OR NEW.google_maps_url !~* '^https?://(www\.)?(google\.[^/]+/maps|maps\.google\.[^/]+|maps\.app\.goo\.gl/)' THEN
    RAISE EXCEPTION 'A valid Google Maps location is required for every tourism destination';
  END IF;
  NEW.address := concat_ws(', ', NULLIF(trim(v_village.name), ''),
    NULLIF(trim(v_village.subdistrict), ''), NULLIF(trim(v_village.district), ''),
    NULLIF(trim(v_village.regency), ''));
  v_match := regexp_match(NEW.google_maps_url, '(?:[?&](?:q|query)=|/@@?)(-?[0-9]+(?:\.[0-9]+)?),(-?[0-9]+(?:\.[0-9]+)?)');
  IF v_match IS NULL THEN
    NEW.location_lat := NULL;
    NEW.location_lng := NULL;
  ELSE
    NEW.location_lat := v_match[1]::numeric;
    NEW.location_lng := v_match[2]::numeric;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_tourism_village_location ON public.tourism;
CREATE TRIGGER trg_sync_tourism_village_location
  BEFORE INSERT OR UPDATE OF village_id, google_maps_url ON public.tourism
  FOR EACH ROW EXECUTE FUNCTION public.sync_tourism_village_location();

UPDATE public.tourism destination
SET address = concat_ws(', ', NULLIF(trim(village.name), ''),
  NULLIF(trim(village.subdistrict), ''), NULLIF(trim(village.district), ''),
  NULLIF(trim(village.regency), ''))
FROM public.villages village
WHERE village.id = destination.village_id;

DROP VIEW IF EXISTS public.service_provider_directory;
CREATE VIEW public.service_provider_directory AS
SELECT p.id, p.provider_id, p.provider_name, p.headline, p.bio, p.village,
  p.address, p.google_maps_url, p.location_lat, p.location_lng,
  p.min_price, p.rating, p.review_count, p.is_active, p.verification_status,
  p.created_at, p.updated_at
FROM public.service_profiles p
WHERE p.is_active = true AND p.verification_status = 'VERIFIED' AND p.is_verified = true;
REVOKE ALL ON public.service_provider_directory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_provider_directory TO anon, authenticated;

REVOKE ALL ON FUNCTION public.sync_service_profile_account_location() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_tourism_village_location() FROM PUBLIC, anon, authenticated;
