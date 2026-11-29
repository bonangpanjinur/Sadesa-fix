import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const audit = readFileSync(resolve(process.cwd(), 'scripts/audit-service-marketplace-readiness.py'), 'utf8');
const checklist = readFileSync(resolve(process.cwd(), 'docs/database/migrations/service-marketplace-deployment-checklist.md'), 'utf8');
const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/migrations-ci.yml'), 'utf8');

describe('service marketplace phase 3 readiness contract', () => {
  it('has an automated repository-only release gate', () => {
    expect(audit).toContain('SERVICE_MARKETPLACE_READINESS=PASS');
    expect(audit).toContain('service_provider_directory');
    expect(audit).toContain('database connectivity/apply intentionally not performed');
  });
  it('documents staging safety, runtime RLS smoke tests, and forward-only recovery', () => {
    expect(checklist).toContain('SUPABASE_TARGET_LABEL=staging');
    expect(checklist).toContain('Anonymous tidak dapat membaca');
    expect(checklist).toContain('Migration forward-only tidak boleh dihapus atau diedit');
    expect(checklist).toContain('production');
  });
  it('keeps bootstrap and migration validation in CI', () => {
    expect(workflow).toContain('validate-bootstrap-bundles.py');
    expect(workflow).toContain('Apply migrations sequentially');
    expect(workflow).toContain('Replay migrations (idempotency gate)');
  });
});
