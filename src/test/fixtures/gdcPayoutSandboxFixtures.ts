export const gdcPayoutSandboxFixtures = {
  success: { status: "SUCCESS", responseCode: "2001300", amount: { value: "1250.00", currency: "IDR" } },
  pending: { status: "PROCESSING", responseCode: "2001300", amount: { value: "1250.00", currency: "IDR" } },
  failed: { status: "FAILED", responseCode: "2001300", amount: { value: "1250.00", currency: "IDR" } },
  unknown: { status: "SETTLED_MAYBE", responseCode: "2001300", amount: { value: "1250.00", currency: "IDR" } },
} as const;
