#!/usr/bin/env bash
set -euo pipefail

: "${SUPABASE_PROJECT_REF:?Set SUPABASE_PROJECT_REF to the staging project ref}"
: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL to the staging database connection string}"
TARGET_LABEL="${SUPABASE_TARGET_LABEL:-staging}"
if [[ "${ALLOW_NON_STAGING_DEPLOY:-false}" != "true" && "$TARGET_LABEL" != "staging" ]]; then
  echo "Refusing deployment: SUPABASE_TARGET_LABEL must be staging" >&2
  exit 1
fi

if ! command -v supabase >/dev/null 2>&1; then
  echo "Supabase CLI is required. Install it in the deployment environment, then rerun this script." >&2
  exit 1
fi

./scripts/validate-migrations.sh
python3 scripts/validate-bootstrap-bundles.py

if ! command -v psql >/dev/null 2>&1; then
  echo "PostgreSQL client (psql) is required to apply bootstrap bundles." >&2
  exit 1
fi

echo "Linking Supabase project $SUPABASE_PROJECT_REF ($TARGET_LABEL)"
supabase link --project-ref "$SUPABASE_PROJECT_REF"
echo "Applying canonical bootstrap bundles"
mapfile -t bundles < <(python3 - <<'PY'
import json
from pathlib import Path

manifest = json.loads(Path('supabase/bootstrap/manifest.json').read_text(encoding='utf-8'))
for bundle in manifest['bundles']:
    print(bundle['file'])
PY
)
if (( ${#bundles[@]} == 0 )); then
  echo "Refusing deployment: manifest contains no bootstrap bundles" >&2
  exit 1
fi
for bundle in "${bundles[@]}"; do
  [[ -f "supabase/bootstrap/$bundle" ]] || { echo "Missing manifest bundle: $bundle" >&2; exit 1; }
  echo "Applying supabase/bootstrap/$bundle"
  psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f "supabase/bootstrap/$bundle"
done

if [[ "$TARGET_LABEL" == "staging" ]]; then
  echo "Enabling non-transfer payout simulation requests on staging"
  psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -c \
    "UPDATE public.payout_operations_settings SET staging_simulation_requests_enabled = true WHERE id = true"
fi

if [[ "${DEPLOY_NOTIFICATION_WORKER:-true}" == "true" ]]; then
  echo "Deploying staging Edge Functions"
  for function_name in \
    process-notification-queue \
    gdc-payout \
    gdc-callback-access-token \
    gdc-webhook \
    gdc-withdraw-webhook; do
    echo "Deploying $function_name"
    supabase functions deploy "$function_name"
  done
fi

echo "Staging database and selected Edge Functions deployed successfully."
