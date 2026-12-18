# GDC payout readiness remediation — 18 December 2026

This remediation keeps provider payout closed in staging. The database migration `236_20261218100000_disable_staging_live_withdrawal_requests.sql` sets both `withdrawal_requests_enabled` and `gdc_payout_enabled` to `false`, so authenticated clients cannot create live payout holds through `create_payout_withdrawal` while the staging simulation queue remains available.

Bootstrap deployment is now driven exclusively by `supabase/bootstrap/manifest.json`; raw numbered SQL files are migration inputs and are not deployment bundles. The validator and staging deploy script use the same manifest list.

The `gdc-payout` Edge Function must be deployed from the repository commit recorded with this change, including `index.ts`, `sandbox.ts`, and `_shared/gdcSnap.ts`. It must not import source from a mutable GitHub branch URL.

Provider contract confirmation, sandbox credentials, callback evidence, full-suite test triage, and cross-project Supabase Advisor findings remain open audit items. No provider transfer or production activation is authorized by this change.
