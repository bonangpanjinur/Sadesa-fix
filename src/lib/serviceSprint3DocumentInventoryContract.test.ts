import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const migration = readFileSync('supabase/bootstrap/177_20261124223000_service_document_integrity_inventory.sql', 'utf8');
const worker = readFileSync('supabase/functions/process-service-document-cleanup/index.ts', 'utf8');

describe('Sprint 3 document inventory contract', () => {
  it('tracks orphan storage and metadata without an object', () => {
    expect(migration).toContain('service_provider_document_inventory');
    expect(migration).toContain("'ORPHAN_STORAGE'");
    expect(migration).toContain("'MISSING_STORAGE'");
    expect(migration).toContain("storage.objects");
    expect(migration).toContain('service_scan_provider_document_integrity');
  });

  it('keeps retention inventory non-destructive and service-role-only', () => {
    expect(migration).toContain("'RETENTION_EXPIRED'");
    expect(migration).toContain('Service role is required for document integrity scan');
    expect(migration).toContain('never deletes storage objects');
    expect(worker).toContain('service_provider_mark_document_cleanup');
  });
});
