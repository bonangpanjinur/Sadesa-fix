#!/usr/bin/env bash
set -Eeuo pipefail

# Production deployment is intentionally explicit and migration-scoped.
# This script never replays bootstrap bundles and never deploys Edge Functions.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATION="${ROOT_DIR}/supabase/bootstrap/180_20261125005500_service_operations_audit_actions.sql"
LOG_DIR="${PRODUCTION_DEPLOY_LOG_DIR:-${ROOT_DIR}/artifacts/production-deployments}"
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
LOG_FILE="${LOG_DIR}/${RUN_ID}.log"
LOCK_FILE="${PRODUCTION_DEPLOY_LOCK_FILE:-/tmp/sadesa-production-deploy.lock}"
EXPECTED_APPROVAL="I_HAVE_VERIFIED_PRODUCTION_TARGET"

usage() {
  cat <<'EOF'
Usage: scripts/deploy-supabase-production.sh

Required environment (values are never printed):
  SUPABASE_PRODUCTION_DB_URL       Production PostgreSQL connection string.
  SUPABASE_PRODUCTION_PROJECT_REF  Approved production project ref.
  SUPABASE_TARGET_LABEL             Must equal "production".
  PRODUCTION_DEPLOY_APPROVED       Must equal "true".
  PRODUCTION_BACKUP_VERIFIED       Must equal "true".
  PRODUCTION_TARGET_CONFIRMATION   Must equal I_HAVE_VERIFIED_PRODUCTION_TARGET.
  PRODUCTION_RECOVERY_PLAN         Existing, reviewed recovery-plan file.
  PRODUCTION_RELEASE_SHA           Must equal the current git HEAD SHA.
  PRODUCTION_MIGRATION_SHA256      SHA-256 of migration 180 approved for this change.
  PRODUCTION_CHANGE_ID             Non-empty change/ticket identifier.

Optional:
  PRODUCTION_DEPLOY_LOG_DIR        Directory for redacted deployment evidence.
  PRODUCTION_DEPLOY_LOCK_FILE      Lock path preventing concurrent deploys.
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then usage; exit 0; fi

: "${SUPABASE_PRODUCTION_DB_URL:?Set SUPABASE_PRODUCTION_DB_URL (secret value is not printed)}"
: "${SUPABASE_PRODUCTION_PROJECT_REF:?Set SUPABASE_PRODUCTION_PROJECT_REF}"
: "${SUPABASE_TARGET_LABEL:?Set SUPABASE_TARGET_LABEL=production}"
: "${PRODUCTION_DEPLOY_APPROVED:?Explicit production deployment approval is required}"
: "${PRODUCTION_BACKUP_VERIFIED:?Verified backup/recovery evidence is required}"
: "${PRODUCTION_TARGET_CONFIRMATION:?Explicit target confirmation is required}"
: "${PRODUCTION_RECOVERY_PLAN:?Path to the reviewed recovery plan is required}"
: "${PRODUCTION_RELEASE_SHA:?Release commit SHA is required}"
: "${PRODUCTION_MIGRATION_SHA256:?Approved migration checksum is required}"
: "${PRODUCTION_CHANGE_ID:?Change/ticket ID is required}"

[[ "$SUPABASE_TARGET_LABEL" == "production" ]] || { echo "Refusing deployment: SUPABASE_TARGET_LABEL must be production." >&2; exit 2; }
[[ "$PRODUCTION_DEPLOY_APPROVED" == "true" ]] || { echo "Refusing deployment: PRODUCTION_DEPLOY_APPROVED must be true." >&2; exit 2; }
[[ "$PRODUCTION_BACKUP_VERIFIED" == "true" ]] || { echo "Refusing deployment: backup/recovery verification is required." >&2; exit 2; }
[[ "$PRODUCTION_TARGET_CONFIRMATION" == "$EXPECTED_APPROVAL" ]] || { echo "Refusing deployment: production target confirmation does not match." >&2; exit 2; }
[[ -s "$PRODUCTION_RECOVERY_PLAN" ]] || { echo "Refusing deployment: recovery plan is missing or empty." >&2; exit 2; }

python3 - "$SUPABASE_PRODUCTION_DB_URL" "$SUPABASE_PRODUCTION_PROJECT_REF" <<'PY'
import sys
from urllib.parse import unquote, urlparse

parsed = urlparse(sys.argv[1])
project_ref = sys.argv[2]
host = (parsed.hostname or '').lower()
username = unquote(parsed.username or '')
direct_host = host == f'db.{project_ref}.supabase.co'
pooler_host = host.endswith('.pooler.supabase.com') and username.endswith(f'.{project_ref}')
if not (direct_host or pooler_host):
    print('Refusing deployment: database URL does not identify the approved Supabase project ref.', file=sys.stderr)
    raise SystemExit(2)
PY

for command in git sha256sum python3 flock; do
  command -v "$command" >/dev/null 2>&1 || { echo "Missing required command: $command" >&2; exit 127; }
done
command -v psql >/dev/null 2>&1 || { echo "PostgreSQL client (psql) is required." >&2; exit 127; }
[[ -f "$MIGRATION" ]] || { echo "Migration 180 not found: $MIGRATION" >&2; exit 1; }

cd "$ROOT_DIR"
current_sha="$(git rev-parse HEAD)"
[[ "$PRODUCTION_RELEASE_SHA" == "$current_sha" ]] || {
  echo "Refusing deployment: release SHA does not match current HEAD." >&2
  exit 2
}
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Refusing deployment: working tree is not clean." >&2
  exit 2
fi
actual_checksum="$(sha256sum "$MIGRATION" | awk '{print $1}')"
[[ "$PRODUCTION_MIGRATION_SHA256" == "$actual_checksum" ]] || {
  echo "Refusing deployment: migration checksum does not match approved artifact." >&2
  exit 2
}

mkdir -p "$LOG_DIR"
chmod 700 "$LOG_DIR"
exec 9>"$LOCK_FILE"
flock -n 9 || { echo "Another production deployment is running." >&2; exit 2; }
exec > >(tee -a "$LOG_FILE") 2>&1

echo "[preflight] Validating migration and bootstrap integrity"
bash scripts/validate-migrations.sh
python3 scripts/validate-bootstrap-bundles.py

echo "[preflight] Production target verified for project ref ${SUPABASE_PRODUCTION_PROJECT_REF}"
echo "[preflight] Release ${PRODUCTION_RELEASE_SHA}; migration checksum ${actual_checksum}; change ${PRODUCTION_CHANGE_ID}"

echo "[preflight] Checking database identity (connection value hidden)"
psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=terse "$SUPABASE_PRODUCTION_DB_URL" <<'SQL'
SELECT current_database() AS database_name,
       current_user AS database_user,
       current_setting('server_version') AS postgres_version;
SQL

echo "[apply] Applying only approved migration 180 in one transaction"
psql -X --single-transaction -v ON_ERROR_STOP=1 -v VERBOSITY=terse "$SUPABASE_PRODUCTION_DB_URL" -f "$MIGRATION"

echo "[verify] Running read-only service operations verification"
psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=terse "$SUPABASE_PRODUCTION_DB_URL" -f "$ROOT_DIR/scripts/verify-service-operations-runtime.sql"

echo "PRODUCTION_DEPLOYMENT=PASS"
echo "Change ID: ${PRODUCTION_CHANGE_ID}"
echo "Release SHA: ${PRODUCTION_RELEASE_SHA}"
echo "Evidence log: ${LOG_FILE}"
