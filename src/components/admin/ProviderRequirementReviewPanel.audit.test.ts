import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const panel = readFileSync(resolve(process.cwd(), 'src/components/admin/ProviderRequirementReviewPanel.tsx'), 'utf8');

describe('provider requirement document access audit contract', () => {
  it('logs preview only after signed URL creation succeeds, without blocking preview', () => {
    const signedUrlSuccess = panel.indexOf("if (error || !signed?.signedUrl)");
    const previewAudit = panel.indexOf("'PROVIDER_REQUIREMENT_DOCUMENT_PREVIEW'");
    const setPreview = panel.indexOf('setPreview({ url: signed.signedUrl, file });');

    expect(panel).toContain("import { logAdminAction } from '@/lib/auditLog'");
    expect(signedUrlSuccess).toBeGreaterThanOrEqual(0);
    expect(previewAudit).toBeGreaterThan(signedUrlSuccess);
    expect(setPreview).toBeGreaterThan(previewAudit);
    expect(panel).toContain('void logAdminAction(');
  });

  it('audits explicit download and new-tab actions using only safe identifiers and file type', () => {
    expect(panel).toContain("'DOWNLOAD' | 'OPEN_NEW_TAB'");
    expect(panel).toContain("'DOWNLOAD')}");
    expect(panel).toContain("'OPEN_NEW_TAB')}");
    expect(panel).toContain('provider_profile_id: profile.id');
    expect(panel).toContain('requirement_id: file.requirement_id');
    expect(panel).toContain('file_type: file.mime_type');

    const actionLoggerStart = panel.indexOf('function logDocumentAction');
    const actionLoggerEnd = panel.indexOf('\n  }', actionLoggerStart);
    const auditMetadata = panel.slice(actionLoggerStart, actionLoggerEnd);
    expect(auditMetadata).not.toContain('storage_path');
    expect(auditMetadata).not.toContain('signedUrl');
    expect(auditMetadata).not.toContain('original_name');
    expect(auditMetadata).not.toContain('NIK');
  });
});
