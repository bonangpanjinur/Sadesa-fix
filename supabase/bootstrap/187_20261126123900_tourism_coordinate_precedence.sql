-- Prefer the destination pin explicitly submitted by the tourism form.
-- Google Maps URL parsing remains a fallback for older/direct inserts without a full coordinate pair.
-- Forward-only and rerunnable. This file is not applied to any database by this task.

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

  IF NEW.location_lat IS NOT NULL AND NEW.location_lng IS NOT NULL THEN
    IF NEW.location_lat < -90 OR NEW.location_lat > 90
       OR NEW.location_lng < -180 OR NEW.location_lng > 180 THEN
      RAISE EXCEPTION 'Tourism coordinates are outside the valid range';
    END IF;
    -- Keep the selected map pin or coordinates submitted by the form as the source of truth.
  ELSE
    v_match := regexp_match(NEW.google_maps_url, '(?:[?&](?:q|query)=|/@@?)(-?[0-9]+(?:\.[0-9]+)?),(-?[0-9]+(?:\.[0-9]+)?)');
    IF v_match IS NULL THEN
      NEW.location_lat := NULL;
      NEW.location_lng := NULL;
    ELSE
      NEW.location_lat := v_match[1]::numeric;
      NEW.location_lng := v_match[2]::numeric;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
