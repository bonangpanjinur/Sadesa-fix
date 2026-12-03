import { describe, expect, it } from 'vitest';
import { calculateProviderRequirementReadiness } from './providerRequirementReadiness';

const requiredText = { id: 'ktp-number', field_type: 'text', is_required: true };
const requiredFile = {
  id: 'ktp-file',
  field_type: 'file',
  is_required: true,
  accepted_mime_types: ['application/pdf'],
  max_file_size_mb: 10,
};

describe('provider requirement verification readiness', () => {
  it('blocks until every required value and file is present and explicitly approved', () => {
    const result = calculateProviderRequirementReadiness({
      requirements: [requiredText, requiredFile],
      values: [{ requirement_id: requiredText.id, text_value: '1234567890123456', json_value: null }],
      files: [{ requirement_id: requiredFile.id, mime_type: 'application/pdf', size_bytes: 1000 }],
      reviews: [{ requirement_id: requiredText.id, status: 'APPROVED' }],
    });

    expect(result).toEqual({ totalRequired: 2, approvedRequired: 1, blockers: 1, canVerify: false });
  });

  it('allows verification once all required evidence is valid and approved', () => {
    const result = calculateProviderRequirementReadiness({
      requirements: [requiredText, requiredFile],
      values: [{ requirement_id: requiredText.id, text_value: '1234567890123456', json_value: null }],
      files: [{ requirement_id: requiredFile.id, mime_type: 'application/pdf', size_bytes: 1000 }],
      reviews: [
        { requirement_id: requiredText.id, status: 'APPROVED' },
        { requirement_id: requiredFile.id, status: 'APPROVED' },
      ],
    });

    expect(result.canVerify).toBe(true);
    expect(result.blockers).toBe(0);
    expect(result.approvedRequired).toBe(2);
  });

  it('uses a non-empty JSON value when the text column is empty, matching the SQL fallback', () => {
    const result = calculateProviderRequirementReadiness({
      requirements: [requiredText],
      values: [{ requirement_id: requiredText.id, text_value: '  ', json_value: 'registered value' }],
      files: [],
      reviews: [{ requirement_id: requiredText.id, status: 'APPROVED' }],
    });

    expect(result.canVerify).toBe(true);
  });

  it('does not gate verification on missing optional evidence', () => {
    const result = calculateProviderRequirementReadiness({
      requirements: [requiredText, { id: 'certificate', field_type: 'file', is_required: false }],
      values: [{ requirement_id: requiredText.id, text_value: '1234567890123456', json_value: null }],
      files: [],
      reviews: [{ requirement_id: requiredText.id, status: 'APPROVED' }],
    });

    expect(result).toEqual({ totalRequired: 1, approvedRequired: 1, blockers: 0, canVerify: true });
  });

  it('blocks required evidence that is missing or invalid even if an approval row exists', () => {
    const result = calculateProviderRequirementReadiness({
      requirements: [requiredFile],
      values: [],
      files: [{ requirement_id: requiredFile.id, mime_type: 'image/jpeg', size_bytes: 11 * 1024 * 1024 }],
      reviews: [{ requirement_id: requiredFile.id, status: 'APPROVED' }],
    });

    expect(result.canVerify).toBe(false);
    expect(result.blockers).toBe(1);
  });
});
