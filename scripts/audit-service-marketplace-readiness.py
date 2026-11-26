#!/usr/bin/env python3
"""Static release-readiness gate for the service marketplace.

This deliberately does not connect to Supabase or apply SQL. It catches the
most likely repository regressions before a staging deployment is authorized.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BOOTSTRAP = ROOT / 'supabase/bootstrap'
MANIFEST_PATH = BOOTSTRAP / 'manifest.json'

REQUIRED_FILES = [
    '163_20261124090000_service_marketplace_phase1_hardening.sql',
    '164_20261124093000_service_marketplace_phase2_transitions.sql',
]


def require_contains(path: Path, needles: list[str]) -> list[str]:
    text = path.read_text(encoding='utf-8')
    return [needle for needle in needles if needle not in text]


def main() -> int:
    errors: list[str] = []
    manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))
    entries = {entry['file']: entry for entry in manifest['bundles']}

    previous_number = -1
    for filename in REQUIRED_FILES:
        path = BOOTSTRAP / filename
        if not path.exists():
            errors.append(f'missing required migration: {filename}')
            continue
        entry = entries.get(filename)
        if not entry:
            errors.append(f'migration is not registered in manifest: {filename}')
        else:
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            if entry.get('sha256') != digest:
                errors.append(f'manifest checksum mismatch: {filename}')
            if entry.get('bytes') != path.stat().st_size:
                errors.append(f'manifest byte count mismatch: {filename}')
        migration_number = int(filename.split('_', 1)[0])
        if migration_number <= previous_number:
            errors.append(f'migration order is not increasing at {filename}')
        previous_number = migration_number

    phase1 = BOOTSTRAP / REQUIRED_FILES[0]
    phase2 = BOOTSTRAP / REQUIRED_FILES[1]
    for needle in ['service_provider_directory', 'get_public_service_payment_info', 'service_create_request_v2']:
        if phase1.exists() and needle not in phase1.read_text(encoding='utf-8'):
            errors.append(f'phase 1 migration missing contract: {needle}')
    for needle in ['service_cancel_request', 'service_provider_reject_request']:
        if phase2.exists() and needle not in phase2.read_text(encoding='utf-8'):
            errors.append(f'phase 2 migration missing contract: {needle}')

    services_page = (ROOT / 'src/pages/ServicesPage.tsx').read_text(encoding='utf-8')
    requester_page = (ROOT / 'src/pages/ServiceRequestsPage.tsx').read_text(encoding='utf-8')
    provider_page = (ROOT / 'src/pages/ServiceProviderHistoryPage.tsx').read_text(encoding='utf-8')
    if "from('service_provider_directory')" not in services_page:
        errors.append('public catalog does not use service_provider_directory')
    if "from('service_profiles')" in services_page:
        errors.append('public catalog still reads service_profiles directly')
    if "from('app_settings').select('value').eq('key', 'admin_payment_info')" in requester_page:
        errors.append('requester payment flow still reads raw admin_payment_info')
    for required, path in [
        ('service_cancel_request', requester_page),
        ('service_provider_reject_request', provider_page),
        ('ServiceRequestTimeline', requester_page),
        ('ServiceRequestTimeline', provider_page),
    ]:
        if required not in path:
            errors.append(f'frontend release contract missing: {required}')

    if errors:
        print('SERVICE_MARKETPLACE_READINESS=FAIL')
        for error in errors:
            print(f'- {error}')
        return 1
    print('SERVICE_MARKETPLACE_READINESS=PASS')
    print(f'- checked migrations: {", ".join(REQUIRED_FILES)}')
    print('- checked public catalog privacy boundary')
    print('- checked payment-info RPC boundary')
    print('- checked participant transition and timeline callers')
    print('- database connectivity/apply intentionally not performed')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
