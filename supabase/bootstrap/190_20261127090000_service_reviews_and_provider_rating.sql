-- Service reviews are private until admin approval; provider summaries include approved reviews only.
CREATE TABLE IF NOT EXISTS public.service_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE REFERENCES public.service_requests(id) ON DELETE RESTRICT,
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  provider_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE RESTRICT,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR length(comment) <= 1000),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  moderation_note text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_reviews_moderation_state_check CHECK (
    (status = 'PENDING' AND moderation_note IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status = 'APPROVED' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    OR (status = 'REJECTED' AND length(trim(coalesce(moderation_note, ''))) BETWEEN 3 AND 1000
        AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_service_reviews_status_created
  ON public.service_reviews(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_reviews_requester_created
  ON public.service_reviews(requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_reviews_profile_status
  ON public.service_reviews(profile_id, status);

ALTER TABLE public.service_reviews ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "requesters and admins read service reviews" ON public.service_reviews;
CREATE POLICY "requesters and admins read service reviews" ON public.service_reviews
  FOR SELECT TO authenticated
  USING (requester_id = auth.uid() OR public.is_admin());

-- Review text is not a public directory surface; only the requester and admins can read it.
REVOKE ALL ON public.service_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_reviews TO authenticated;

CREATE OR REPLACE FUNCTION public.service_guard_provider_review_totals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT'
     AND (NEW.rating IS DISTINCT FROM 0 OR NEW.review_count IS DISTINCT FROM 0)
     AND auth.role() IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'Provider review totals are managed by approved service reviews'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE'
     AND (NEW.rating IS DISTINCT FROM OLD.rating OR NEW.review_count IS DISTINCT FROM OLD.review_count)
     AND pg_trigger_depth() = 1
     AND auth.role() IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'Provider review totals are managed by approved service reviews'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.service_guard_provider_review_totals() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_service_profiles_review_totals_insert_guard ON public.service_profiles;
CREATE TRIGGER trg_service_profiles_review_totals_insert_guard
  BEFORE INSERT ON public.service_profiles
  FOR EACH ROW EXECUTE FUNCTION public.service_guard_provider_review_totals();
DROP TRIGGER IF EXISTS trg_service_profiles_review_totals_update_guard ON public.service_profiles;
CREATE TRIGGER trg_service_profiles_review_totals_update_guard
  BEFORE UPDATE OF rating, review_count ON public.service_profiles
  FOR EACH ROW EXECUTE FUNCTION public.service_guard_provider_review_totals();

CREATE OR REPLACE FUNCTION public.service_refresh_provider_review_rating(p_profile_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Serialize recomputes for one provider; the aggregate query below then sees
  -- any earlier transaction that held this profile lock and committed first.
  PERFORM 1
  FROM public.service_profiles AS profile
  WHERE profile.id = p_profile_id
  FOR UPDATE;

  UPDATE public.service_profiles AS profile
  SET rating = COALESCE(approved.average_rating, 0)::numeric(3,2),
      review_count = COALESCE(approved.review_count, 0),
      updated_at = now()
  FROM (
    SELECT round(avg(review.rating)::numeric, 2) AS average_rating,
           count(*)::integer AS review_count
    FROM public.service_reviews AS review
    WHERE review.profile_id = p_profile_id
      AND review.status = 'APPROVED'
  ) AS approved
  WHERE profile.id = p_profile_id;
END;
$$;
REVOKE ALL ON FUNCTION public.service_refresh_provider_review_rating(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.service_reviews_sync_provider_rating()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.service_refresh_provider_review_rating(OLD.profile_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.profile_id IS DISTINCT FROM NEW.profile_id THEN
    PERFORM public.service_refresh_provider_review_rating(OLD.profile_id);
  END IF;
  PERFORM public.service_refresh_provider_review_rating(NEW.profile_id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.service_reviews_sync_provider_rating() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_service_reviews_sync_provider_rating_insert_delete ON public.service_reviews;
CREATE TRIGGER trg_service_reviews_sync_provider_rating_insert_delete
  AFTER INSERT OR DELETE ON public.service_reviews
  FOR EACH ROW EXECUTE FUNCTION public.service_reviews_sync_provider_rating();
DROP TRIGGER IF EXISTS trg_service_reviews_sync_provider_rating_update ON public.service_reviews;
CREATE TRIGGER trg_service_reviews_sync_provider_rating_update
  AFTER UPDATE ON public.service_reviews
  FOR EACH ROW EXECUTE FUNCTION public.service_reviews_sync_provider_rating();

-- Rebuild the denormalized summaries from the approved source of truth on replay.
UPDATE public.service_profiles AS profile
SET rating = COALESCE(approved.average_rating, 0)::numeric(3,2),
    review_count = COALESCE(approved.review_count, 0),
    updated_at = now()
FROM (
  SELECT review.profile_id,
         round(avg(review.rating)::numeric, 2) AS average_rating,
         count(*)::integer AS review_count
  FROM public.service_reviews AS review
  WHERE review.status = 'APPROVED'
  GROUP BY review.profile_id
) AS approved
WHERE profile.id = approved.profile_id
  AND (profile.rating IS DISTINCT FROM COALESCE(approved.average_rating, 0)::numeric(3,2)
       OR profile.review_count IS DISTINCT FROM COALESCE(approved.review_count, 0));
UPDATE public.service_profiles AS profile
SET rating = 0, review_count = 0, updated_at = now()
WHERE NOT EXISTS (
  SELECT 1 FROM public.service_reviews AS review
  WHERE review.profile_id = profile.id AND review.status = 'APPROVED'
)
AND (profile.rating IS DISTINCT FROM 0 OR profile.review_count IS DISTINCT FROM 0);

CREATE OR REPLACE FUNCTION public.service_submit_review(
  p_request_id uuid,
  p_rating smallint,
  p_comment text DEFAULT NULL
)
RETURNS public.service_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.service_requests%ROWTYPE;
  v_review public.service_reviews%ROWTYPE;
  v_comment text := NULLIF(trim(p_comment), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5
     OR length(coalesce(v_comment, '')) > 1000 THEN
    RAISE EXCEPTION 'Review rating or comment is invalid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_request
  FROM public.service_requests
  WHERE id = p_request_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found' USING ERRCODE = 'P0002'; END IF;
  IF v_request.requester_id <> auth.uid() THEN
    RAISE EXCEPTION 'Only the requester may review this service request' USING ERRCODE = '42501';
  END IF;
  IF v_request.status <> 'COMPLETED'
     OR NOT v_request.requester_completed
     OR NOT v_request.provider_completed THEN
    RAISE EXCEPTION 'A completed request confirmed by both parties is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.service_reviews(
    request_id, requester_id, provider_id, profile_id, rating, comment
  ) VALUES (
    v_request.id, v_request.requester_id, v_request.provider_id, v_request.profile_id, p_rating, v_comment
  )
  ON CONFLICT (request_id) DO UPDATE SET
    rating = EXCLUDED.rating,
    comment = EXCLUDED.comment,
    status = 'PENDING',
    moderation_note = NULL,
    reviewed_by = NULL,
    reviewed_at = NULL,
    created_at = now(),
    updated_at = now()
  WHERE public.service_reviews.status = 'REJECTED'
    AND public.service_reviews.requester_id = auth.uid()
  RETURNING * INTO v_review;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'A review already exists for this request; only rejected reviews can be resubmitted'
      USING ERRCODE = '23505';
  END IF;
  RETURN v_review;
END;
$$;
REVOKE ALL ON FUNCTION public.service_submit_review(uuid, smallint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_submit_review(uuid, smallint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_admin_moderate_review(
  p_review_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS public.service_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_review public.service_reviews%ROWTYPE;
  v_note text := NULLIF(trim(p_note), '');
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Review decision is invalid' USING ERRCODE = '22023';
  END IF;
  IF (p_decision = 'REJECTED' AND length(coalesce(v_note, '')) NOT BETWEEN 3 AND 1000)
     OR (p_decision = 'APPROVED' AND length(coalesce(v_note, '')) > 1000) THEN
    RAISE EXCEPTION 'Moderation note is invalid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_review
  FROM public.service_reviews
  WHERE id = p_review_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service review not found' USING ERRCODE = 'P0002'; END IF;
  IF v_review.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Only pending service reviews can be moderated' USING ERRCODE = '22023';
  END IF;

  UPDATE public.service_reviews
  SET status = p_decision,
      moderation_note = v_note,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE id = p_review_id
  RETURNING * INTO v_review;
  RETURN v_review;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_moderate_review(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_moderate_review(uuid, text, text) TO authenticated;

COMMENT ON TABLE public.service_reviews IS 'Private service reviews; only admin-approved rows contribute to provider rating summaries.';
COMMENT ON COLUMN public.service_profiles.rating IS 'Average rating from APPROVED rows in service_reviews; updated by a protected trigger.';
COMMENT ON COLUMN public.service_profiles.review_count IS 'Count of APPROVED rows in service_reviews; updated by a protected trigger.';
