# Sprint 2 service marketplace integration tests

Test `src/test/service-marketplace-sprint2.integration.test.ts` uses ordinary authenticated clients against an explicitly configured, isolated Supabase staging project. It is included in `pnpm test:integration` and skips by default.

## Safety requirements

- Run only against a dedicated staging project with synthetic users, requests, profiles and document objects. Never point fixtures at production.
- Confirm migrations through `175_20261124210000_service_sprint1_security_hardening.sql` have been applied before enabling the suite.
- The test suite does not seed or delete fixtures. Prepare fixtures separately and ensure provider B's document exists in the private `service-provider-documents` bucket.
- Enable live tests only by setting `RUN_SERVICE_MARKETPLACE_SPRINT2_INTEGRATION=true` and the fixture variables below. Keep passwords and keys in an untracked local environment/secret store.

## Required variables

- `SUPABASE_TEST_URL` (or `VITE_SUPABASE_URL`)
- `SUPABASE_TEST_ANON_KEY` (or `VITE_SUPABASE_PUBLISHABLE_KEY`)
- `SVC_S2_BUYER_A_EMAIL`, `SVC_S2_BUYER_A_PASSWORD`
- `SVC_S2_BUYER_B_EMAIL`, `SVC_S2_BUYER_B_PASSWORD`
- `SVC_S2_PROVIDER_A_EMAIL`, `SVC_S2_PROVIDER_A_PASSWORD`
- `SVC_S2_PROVIDER_B_EMAIL`, `SVC_S2_PROVIDER_B_PASSWORD`
- `SVC_S2_ADMIN_EMAIL`, `SVC_S2_ADMIN_PASSWORD`
- `SVC_S2_ORDINARY_EMAIL`, `SVC_S2_ORDINARY_PASSWORD`
- `SVC_S2_BUYER_B_REQUEST_ID`
- `SVC_S2_PROVIDER_B_PROFILE_ID`, `SVC_S2_PROVIDER_B_FILE_PATH`, `SVC_S2_PROVIDER_B_REQUIREMENT_ID`
- `SVC_S2_PROVIDER_A_PROFILE_ID`

Actor fixture requirements: Buyer B's request must be owned by Buyer B; Provider B's profile, requirement-file metadata and storage object must belong to Provider B; Provider A and Provider B must be different accounts; the ordinary actor must not be admin; and the admin fixture must be an active admin. The provider A profile must be visible to the admin fixture.

## Run

```sh
RUN_SERVICE_MARKETPLACE_SPRINT2_INTEGRATION=true pnpm test:integration
```

The suite currently probes buyer request isolation, provider profile/document isolation and signed URL denial, cross-provider value/file writes, requirement-management denial, ordinary-user `app_settings` access, and anon/authenticated denial of the settlement RPC. It does not yet constitute the entire Sprint 2 acceptance matrix: document-validation permutations, review state transitions/backfill, transactional settlement/race/idempotency, payout maker-checker and fee snapshot tests require dedicated disposable database fixtures or service-role fixture provisioning. Staging results must not be reported as passing until these are implemented and executed on staging.
