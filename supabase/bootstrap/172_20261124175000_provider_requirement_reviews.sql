-- Per-requirement review state for provider resubmission.
-- Prerequisite: run 171_20261124173000_dynamic_service_provider_requirements.sql first.
DO $$
BEGIN
  IF to_regclass('public.service_provider_requirements') IS NULL
     OR to_regclass('public.service_provider_requirement_values') IS NULL
     OR to_regclass('public.service_provider_requirement_files') IS NULL THEN
    RAISE EXCEPTION 'Migration prerequisite missing: run 171_20261124173000_dynamic_service_provider_requirements.sql before 172_20261124175000_provider_requirement_reviews.sql';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.service_provider_requirement_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES public.service_provider_requirements(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'NEEDS_REVISION')),
  note text,
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, requirement_id)
);

CREATE INDEX IF NOT EXISTS idx_provider_requirement_reviews_profile
  ON public.service_provider_requirement_reviews(profile_id, status);

ALTER TABLE public.service_provider_requirement_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "providers read own requirement reviews" ON public.service_provider_requirement_reviews;
CREATE POLICY "providers read own requirement reviews"
  ON public.service_provider_requirement_reviews FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.service_profiles p
    WHERE p.id = profile_id AND (p.provider_id = auth.uid() OR public.is_admin())
  ));

DROP POLICY IF EXISTS "admins manage requirement reviews" ON public.service_provider_requirement_reviews;
CREATE POLICY "admins manage requirement reviews"
  ON public.service_provider_requirement_reviews FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE OR REPLACE FUNCTION public.reset_provider_requirement_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.service_provider_requirement_reviews (profile_id, requirement_id, status, note, reviewed_by, reviewed_at, updated_at)
  VALUES (NEW.profile_id, NEW.requirement_id, 'PENDING', NULL, NULL, NULL, now())
  ON CONFLICT (profile_id, requirement_id) DO UPDATE
    SET status = 'PENDING', note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reset_provider_requirement_value_review ON public.service_provider_requirement_values;
CREATE TRIGGER trg_reset_provider_requirement_value_review
AFTER INSERT OR UPDATE ON public.service_provider_requirement_values
FOR EACH ROW EXECUTE FUNCTION public.reset_provider_requirement_review();

DROP TRIGGER IF EXISTS trg_reset_provider_requirement_file_review ON public.service_provider_requirement_files;
CREATE TRIGGER trg_reset_provider_requirement_file_review
AFTER INSERT OR UPDATE ON public.service_provider_requirement_files
FOR EACH ROW EXECUTE FUNCTION public.reset_provider_requirement_review();

REVOKE ALL ON FUNCTION public.reset_provider_requirement_review() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_provider_requirement_review() TO authenticated;

CREATE OR REPLACE FUNCTION public.prevent_provider_approval_with_unreviewed_requirements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.verification_status = 'VERIFIED' AND OLD.verification_status IS DISTINCT FROM 'VERIFIED' THEN
    IF EXISTS (
      SELECT 1
      FROM public.service_provider_requirements r
      JOIN public.service_provider_requirement_reviews rr
        ON rr.requirement_id = r.id AND rr.profile_id = NEW.id
      WHERE r.is_active AND r.is_required AND rr.status <> 'APPROVED'
    ) THEN
      RAISE EXCEPTION 'Required provider requirements must be approved individually before verification';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_provider_approval_with_unreviewed_requirements ON public.service_profiles;
CREATE TRIGGER trg_prevent_provider_approval_with_unreviewed_requirements
BEFORE UPDATE OF verification_status ON public.service_profiles
FOR EACH ROW EXECUTE FUNCTION public.prevent_provider_approval_with_unreviewed_requirements();

REVOKE ALL ON FUNCTION public.prevent_provider_approval_with_unreviewed_requirements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prevent_provider_approval_with_unreviewed_requirements() TO authenticated;
