#!/usr/bin/env python3
"""Static, read-only checks for financial pilot fail-closed gate contracts.

This intentionally does not read .env, contact Supabase/providers, or inspect any
runtime configuration. A successful result is not evidence of deployed state.
"""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
BOOTSTRAP = ROOT / "supabase/bootstrap/155_20261123160000_payout_operations_safety_gates.sql"
PAYOUT_MIGRATION = ROOT / "supabase/bootstrap/162_20261124080000_gdc_payout_transfer_adapter.sql"
PAYOUT_FUNCTION = ROOT / "supabase/functions/gdc-payout/index.ts"
ENV_TEMPLATE = ROOT / ".env.example"


def fail(message: str) -> None:
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def read(path: Path) -> str:
    if not path.is_file():
        fail(f"required local file missing: {path.relative_to(ROOT)}")
    return path.read_text(encoding="utf-8")


base_sql = read(BOOTSTRAP)
payout_sql = read(PAYOUT_MIGRATION)
function = read(PAYOUT_FUNCTION)
env = read(ENV_TEMPLATE)

for gate in ("earning_credit_enabled", "withdrawal_requests_enabled"):
    if not re.search(rf"\b{gate}\s+boolean\s+NOT NULL\s+DEFAULT\s+false\b", base_sql, re.I):
        fail(f"{gate} does not have a NOT NULL DEFAULT false declaration")
if not re.search(r"\bgdc_payout_enabled\s+boolean\s+NOT NULL\s+DEFAULT\s+false\b", payout_sql, re.I):
    fail("gdc_payout_enabled does not have a NOT NULL DEFAULT false declaration")

# Detect obvious affirmative writes to these gate columns in the source migrations.
for sql_path in (BOOTSTRAP, PAYOUT_MIGRATION):
    sql = read(sql_path)
    # Match assignments in UPDATE ... SET clauses only; WHERE predicates such
    # as `gate = true` are checks, not activation writes.
    if re.search(r"\bUPDATE\b[\s\S]*?\bSET\b[^;]*?\b(?:earning_credit_enabled|withdrawal_requests_enabled|gdc_payout_enabled)\s*=\s*true\b", sql, re.I):
        fail(f"affirmative financial gate assignment found in {sql_path.relative_to(ROOT)}")

for required in ("hasPayoutGate(admin)", 'Deno.env.get("GDC_PAYOUT_LIVE_APPROVED") !== "true"', 'new URL(GDC_API_BASE).hostname !== GDC_SANDBOX_HOST'):
    if required not in function:
        fail(f"server-side payout guard missing expected contract: {required}")

if "GDC_PAYOUT_LIVE_APPROVED" not in env or not re.search(r"GDC_PAYOUT_LIVE_APPROVED.*unset/false|GDC_PAYOUT_LIVE_APPROVED=false", env, re.I):
    fail(".env.example does not document GDC_PAYOUT_LIVE_APPROVED as unset/false")
for obsolete_gate in ("GDC_PAYOUT_SUBMIT_ENABLED", "GDC_PAYOUT_FLOW"):
    if obsolete_gate in function or obsolete_gate in env:
        fail(f"provider-irrelevant internal configuration remains active: {obsolete_gate}")
    # Refuse a concrete active assignment in the public example template.
if re.search(r"(?m)^\s*GDC_PAYOUT_LIVE_APPROVED\s*=\s*true\s*$", env, re.I):
    fail(".env.example contains an active GDC_PAYOUT_LIVE_APPROVED assignment")

print("PASS: local static contracts retain database and live-host safety controls without provider-irrelevant submit flags.")
print("NOTE: no .env/runtime/deployment state was read; this is not staging or production evidence.")
