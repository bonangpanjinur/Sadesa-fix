export type ProviderRequirementInput = {
  id: string;
  field_type: string;
  is_required: boolean;
  accepted_mime_types?: string[] | null;
  max_file_size_mb?: number | null;
};

export type ProviderRequirementValueInput = {
  requirement_id: string;
  text_value: string | null;
  json_value: unknown;
};

export type ProviderRequirementFileInput = {
  requirement_id: string;
  mime_type: string;
  size_bytes: number;
};

export type ProviderRequirementReviewInput = {
  requirement_id: string;
  status: 'PENDING' | 'APPROVED' | 'NEEDS_REVISION';
};

export type ProviderRequirementReadiness = {
  totalRequired: number;
  approvedRequired: number;
  blockers: number;
  canVerify: boolean;
};

function hasValue(value: ProviderRequirementValueInput | undefined) {
  if (!value) return false;
  if (value.text_value?.trim()) return true;
  return value.json_value !== null
    && value.json_value !== undefined
    && String(value.json_value).trim().length > 0;
}

function isInvalidFile(
  requirement: ProviderRequirementInput,
  file: ProviderRequirementFileInput | undefined,
) {
  if (!file || requirement.field_type !== 'file') return false;
  const acceptedTypes = requirement.accepted_mime_types || [];
  const mimeInvalid = !file.mime_type || (acceptedTypes.length > 0 && !acceptedTypes.includes(file.mime_type));
  const sizeInvalid = file.size_bytes <= 0 || (
    requirement.max_file_size_mb !== null
    && requirement.max_file_size_mb !== undefined
    && file.size_bytes > requirement.max_file_size_mb * 1024 * 1024
  );
  return mimeInvalid || sizeInvalid;
}

export function calculateProviderRequirementReadiness({
  requirements,
  values,
  files,
  reviews,
}: {
  requirements: ProviderRequirementInput[];
  values: ProviderRequirementValueInput[];
  files: ProviderRequirementFileInput[];
  reviews: ProviderRequirementReviewInput[];
}): ProviderRequirementReadiness {
  const required = requirements.filter((requirement) => requirement.is_required);
  const valueByRequirement = new Map(values.map((value) => [value.requirement_id, value]));
  const fileByRequirement = new Map(files.map((file) => [file.requirement_id, file]));
  const reviewByRequirement = new Map(reviews.map((review) => [review.requirement_id, review]));
  const blockers = required.filter((requirement) => {
    const file = fileByRequirement.get(requirement.id);
    const submitted = requirement.field_type === 'file'
      ? Boolean(file)
      : hasValue(valueByRequirement.get(requirement.id));
    return !submitted
      || isInvalidFile(requirement, file)
      || reviewByRequirement.get(requirement.id)?.status !== 'APPROVED';
  }).length;
  return {
    totalRequired: required.length,
    approvedRequired: required.length - blockers,
    blockers,
    canVerify: blockers === 0,
  };
}
