import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const deployScript = readFileSync('scripts/deploy-supabase-production.sh', 'utf8');
const runtimeCheck = readFileSync('scripts/verify-service-operations-runtime.sql', 'utf8');

describe('Sprint 4 production deployment safety contract', () => {
  it('requires explicit approval, target confirmation, backup evidence, release SHA, and artifact checksum', () => {
    expect(deployScript).toContain('PRODUCTION_DEPLOY_APPROVED');
    expect(deployScript).toContain('PRODUCTION_BACKUP_VERIFIED');
    expect(deployScript).toContain('PRODUCTION_TARGET_CONFIRMATION');
    expect(deployScript).toContain('PRODUCTION_RELEASE_SHA');
    expect(deployScript).toContain('PRODUCTION_MIGRATION_SHA256');
    expect(deployScript).toContain('PRODUCTION_RECOVERY_PLAN');
    expect(deployScript).toContain('SUPABASE_TARGET_LABEL must be production');
  });

  it('applies only migration 180 atomically and never replays bootstrap or deploys a worker', () => {
    expect(deployScript).toContain('180_20261125005500_service_operations_audit_actions.sql');
    expect(deployScript).toContain('psql -X --single-transaction');
    expect(deployScript).not.toContain('find supabase/bootstrap');
    expect(deployScript).not.toContain('functions deploy');
    expect(deployScript).not.toContain('DEPLOY_NOTIFICATION_WORKER');
  });

  it('performs read-only verification of required objects, RLS, and privileges', () => {
    expect(deployScript).toContain('verify-service-operations-runtime.sql');
    expect(runtimeCheck).toContain('service_admin_get_operations_snapshot');
    expect(runtimeCheck).toContain('RLS is not enabled on acknowledgements table');
    expect(runtimeCheck).toContain("has_function_privilege('anon'");
    expect(runtimeCheck).toContain("has_table_privilege('anon'");
    expect(runtimeCheck).not.toMatch(/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/);
  });

  it('does not expose database connection values in evidence output', () => {
    expect(deployScript).toContain('connection value hidden');
    expect(deployScript).not.toContain('echo "$SUPABASE_PRODUCTION_DB_URL"');
  });
});
