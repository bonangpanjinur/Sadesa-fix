#!/usr/bin/env bash
set -Eeuo pipefail

# Safe staging test for merchant-requested, system-processed payout.
# No transfer is submitted and no payout gate is enabled by this script.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_LABEL="${SUPABASE_TARGET_LABEL:-staging}"
DB_SMOKE=false
BUILD=false

usage() {
  cat <<'EOF'
Usage: scripts/test-payout-staging.sh [--dry-run] [--db-smoke] [--build]

Default checks:
  - branch is staging
  - payout/GDC contract tests
  - migration ordering and whitespace
  - static SQL/Edge Function safety markers

Optional:
  --dry-run   Explicitly select the safe no-provider-transfer mode (default).
  --db-smoke  Run read-only checks against SUPABASE_DB_URL.
  --build      Run the production frontend build.

Required for --db-smoke:
  SUPABASE_DB_URL             Isolated Supabase staging database URL.
  SUPABASE_PROJECT_REF        Staging project reference.

Safety:
  SUPABASE_TARGET_LABEL must be staging. The script never enables payout gates,
  creates a withdrawal, calls transfer-bank, or changes provider configuration.
EOF
}

while (($#)); do
  case "$1" in
    --dry-run) : ;;
    --db-smoke) DB_SMOKE=true ;;
    --build) BUILD=true ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

cd "$ROOT_DIR"
[[ "$TARGET_LABEL" == "staging" ]] || { echo "Refusing non-staging target: SUPABASE_TARGET_LABEL must be staging" >&2; exit 1; }
branch="$(git branch --show-current)"
[[ "$branch" == "staging" ]] || { echo "Refusing branch '$branch': checkout staging first" >&2; exit 1; }

for command in git pnpm; do
  command -v "$command" >/dev/null 2>&1 || { echo "Missing required command: $command" >&2; exit 1; }
done

pass() { printf '[payout-staging] PASS: %s\n' "$*"; }
step() { printf '[payout-staging] %s\n' "$*"; }

step "Running payout and GDC contract tests"
pnpm exec vitest run \
  src/test/payoutOperationsSafetyMigration.contract.test.ts \
  src/test/payoutPhase8Activation.contract.test.ts \
  src/test/payoutUiMigration.contract.test.ts \
  src/test/payoutWithdrawalOverload.contract.test.ts \
  src/test/gdcPayoutAdapter.contract.test.ts \
  src/test/merchantGdcPayoutSafety.contract.test.ts \
  src/test/gdcPayoutPhase6_8Evidence.contract.test.ts \
  src/test/gdcBalanceInquiry.contract.test.ts \
  src/test/gdcPayoutHistory.contract.test.ts \
  src/test/gdcBankCatalog.contract.test.ts \
  src/test/gdcTransactionHistoryAdmin.contract.test.ts \
  src/test/gdcPayoutAuthorization.contract.test.ts \
  src/test/serviceProviderPayoutControls.contract.test.ts \
  src/test/adminPayoutPinSecurity.contract.test.ts \
  src/test/gdcPayoutSandbox.test.ts
pass "payout/GDC contract and safety tests"

step "Validating migration order and whitespace"
pnpm validate:migrations
git diff --check
pass "migration validation"

if [[ "$BUILD" == true ]]; then
  step "Building frontend"
  pnpm build
  pass "frontend build"
fi

if [[ "$DB_SMOKE" == true ]]; then
  : "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL for --db-smoke}"
  : "${SUPABASE_PROJECT_REF:?Set SUPABASE_PROJECT_REF for --db-smoke}"
  command -v psql >/dev/null 2>&1 || { echo "Missing required command: psql" >&2; exit 1; }
  export PGPASSWORD="${PGPASSWORD:-}"
  step "Running read-only payout schema smoke test against project ${SUPABASE_PROJECT_REF}"
  psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=terse "$SUPABASE_DB_URL" <<'SQL'
DO $$
DECLARE
  required_table text;
  required_tables text[] := ARRAY[
    'payout_ledger', 'payout_withdrawals', 'payout_withdrawal_events',
    'payout_withdrawal_fee_settings', 'payout_operations_settings',
    'gdc_payout_transfer_attempts'
  ];
BEGIN
  FOREACH required_table IN ARRAY required_tables LOOP
    IF to_regclass('public.' || required_table) IS NULL THEN
      RAISE EXCEPTION 'Missing required payout table: public.%', required_table;
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payout_ledger'
      AND column_name = 'available_at'
  ) THEN RAISE EXCEPTION 'Missing payout_ledger.available_at'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname = 'claim_next_payout_withdrawal'
  ) THEN RAISE EXCEPTION 'Missing claim_next_payout_withdrawal'; END IF;
END $$;

SELECT id, earning_credit_enabled, withdrawal_requests_enabled, gdc_payout_enabled
FROM public.payout_operations_settings
WHERE id = true;

SELECT minimum_amount, fee_type, fee_value, charged_to, is_enabled
FROM public.payout_withdrawal_fee_settings
WHERE id = true;

SELECT count(*) AS payout_ledger_rows,
       count(*) FILTER (WHERE available_at IS NOT NULL) AS maturity_rows
FROM public.payout_ledger;
SQL
  pass "read-only payout schema smoke test"
fi

pass "staging payout test completed without provider transfer"
