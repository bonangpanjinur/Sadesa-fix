import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const panel = readFileSync(resolve(process.cwd(), 'src/components/admin/ProviderRequirementReviewPanel.tsx'), 'utf8');

describe('provider requirement document access audit contract', () => {
  it('logs admin preview only after a signed URL exists and preserves non-blocking audit behavior', () => {
    const signedUrlSuccess = panel.indexOf('if (!signedUrl)');
    const previewAudit = panel.indexOf("'PROVIDER_REQUIREMENT_DOCUMENT_PREVIEW'");
    const setPreview = panel.indexOf('setPreview({ url: signedUrl, file });');

    expect(panel).toContain("import { logAdminAction } from '@/lib/auditLog'");
    expect(signedUrlSuccess).toBeGreaterThanOrEqual(0);
    expect(previewAudit).toBeGreaterThan(signedUrlSuccess);
    expect(setPreview).toBeGreaterThan(previewAudit);
    expect(panel).toContain('void logAdminAction(');
    expect(panel).toContain("if (reviewerMode === 'admin')");
  });

  it('routes verifier preview, download, and new-tab actions through audited Edge Function calls', () => {
    expect(panel).toContain("'DOWNLOAD' | 'OPEN_NEW_TAB'");
    expect(panel).toContain("getVerifierDocumentUrl(file, 'PREVIEW')");
    expect(panel).toContain("logDocumentAction(preview.file, 'DOWNLOAD')");
    expect(panel).toContain("logDocumentAction(preview.file, 'OPEN_NEW_TAB')");
    expect(panel).toContain("functions.invoke('service-provider-document-access'");
    expect(panel).toContain('event.preventDefault()');
    expect(panel).not.toContain("rpc('service_verifikator_log_provider_document_access'");

    const actionLoggerStart = panel.indexOf('function logDocumentAction');
    const actionLoggerEnd = panel.indexOf('\n  }', actionLoggerStart);
    const actionLogger = panel.slice(actionLoggerStart, actionLoggerEnd);
    expect(actionLogger).not.toContain('storage_path');
    expect(actionLogger).not.toContain('original_name');
    expect(actionLogger).not.toContain('NIK');
    const adminAuditPayload = actionLogger.slice(actionLogger.indexOf('void logAdminAction('));
    expect(adminAuditPayload).not.toContain('signedUrl');
  });
});
