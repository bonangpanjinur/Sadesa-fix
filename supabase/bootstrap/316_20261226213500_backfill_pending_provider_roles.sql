-- Restore workspace access for provider applications submitted before role assignment
-- was moved into service_submit_provider_onboarding.
INSERT INTO public.user_roles (user_id, role)
SELECT provider_id, 'service_provider'
FROM public.service_profiles
WHERE verification_status = 'PENDING'
  AND onboarding_status IN ('SUBMITTED', 'PENDING_REVIEW')
  AND provider_id IS NOT NULL
LIMIT 10000
ON CONFLICT (user_id, role) DO NOTHING;
