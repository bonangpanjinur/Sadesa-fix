import { describe, expect, it, vi } from "vitest";
import {
  buildB2bTransferPayload,
  extractGdcHistoryReferences,
  gdcHistoryDateWindow,
  isGdcPayoutSubmissionReady,
  isSandboxManualInquiryBypassEnabled,
  mapGdcTransferStatus,
  persistGdcEvidenceSafely,
  resolveGdcAccountType,
  submitGdcTransferOnce,
} from "./sandbox.ts";

describe("GDC payout contract helpers", () => {
  it("extracts withdrawal references from the documented top-level history shape", () => {
    expect(extractGdcHistoryReferences({
      type: "WITHDRAWAL",
      partnerReferenceNo: "partner-1",
      referenceNo: "gdc-1",
    })).toEqual({ partnerReferenceNo: "partner-1", referenceNo: "gdc-1" });
  });

  it("continues to support references nested under additionalInfo", () => {
    expect(extractGdcHistoryReferences({
      type: "WITHDRAWAL",
      additionalInfo: { partnerReferenceNo: "partner-2", referenceNo: "gdc-2" },
    })).toEqual({ partnerReferenceNo: "partner-2", referenceNo: "gdc-2" });
  });

  it("fails closed when root and nested history references conflict", () => {
    expect(extractGdcHistoryReferences({
      partnerReferenceNo: "partner-1",
      referenceNo: "gdc-1",
      additionalInfo: { partnerReferenceNo: "partner-other", referenceNo: "gdc-other" },
    })).toEqual({ partnerReferenceNo: null, referenceNo: null });
  });

  it("queries the attempt's WIB calendar day, including dates near UTC midnight", () => {
    expect(gdcHistoryDateWindow("2026-12-22T18:20:00.000Z", Date.parse("2026-12-23T04:00:00.000Z"))).toEqual({
      fromDateTime: "2026-12-23T00:00:00+07:00",
      toDateTime: "2026-12-23T23:59:59+07:00",
    });
    expect(gdcHistoryDateWindow("2026-12-22T16:59:00.000Z", Date.parse("2026-12-23T04:00:00.000Z"))).toEqual({
      fromDateTime: "2026-12-22T00:00:00+07:00",
      toDateTime: "2026-12-22T23:59:59+07:00",
    });
  });

  it("allows manual inquiry bypass only with the explicit flag on the exact Sandbox host", () => {
    expect(isSandboxManualInquiryBypassEnabled("true", "neo-sandbox-api.gdc.co.id")).toBe(true);
    expect(isSandboxManualInquiryBypassEnabled("false", "neo-sandbox-api.gdc.co.id")).toBe(false);
    expect(isSandboxManualInquiryBypassEnabled("true", "api.gdc.co.id")).toBe(false);
    expect(isSandboxManualInquiryBypassEnabled("true", "neo-sandbox-api.gdc.co.id.attacker.test")).toBe(false);
  });

  it("keeps submission closed unless edge, limits, database, and host gates pass", () => {
    const sandboxHost = "neo-sandbox-api.gdc.co.id";
    expect(isGdcPayoutSubmissionReady("true", "true", true, sandboxHost, "false")).toBe(true);
    expect(isGdcPayoutSubmissionReady("false", "true", true, sandboxHost, "false")).toBe(false);
    expect(isGdcPayoutSubmissionReady("true", undefined, true, sandboxHost, "false")).toBe(false);
    expect(isGdcPayoutSubmissionReady("true", "true", false, sandboxHost, "false")).toBe(false);
    expect(isGdcPayoutSubmissionReady("true", "true", true, "api.gdc.co.id", "false")).toBe(false);
  });

  it("returns a safe failure when post-submit evidence persistence rejects", async () => {
    const persist = vi.fn().mockRejectedValue(new Error("database unavailable"));
    await expect(persistGdcEvidenceSafely({ token: "test-only" }, persist)).resolves.toBe(false);
    expect(persist).toHaveBeenCalledOnce();
    expect(persist).toHaveBeenCalledWith({ token: "[REDACTED]" });
  });

  it("builds the B2B transfer contract without sessionId", () => {
    const payload = buildB2bTransferPayload({
      partnerReferenceNo: "partner-1",
      customerNumber: "customer-1",
      accountType: "active_account",
      beneficiaryAccountNumber: "1234567890",
      beneficiaryBankCode: "002",
      amountValue: "1000.00",
      remarks: "Payout test",
    });

    expect(payload).toEqual({
      partnerReferenceNo: "partner-1",
      customerNumber: "customer-1",
      accountType: "active_account",
      beneficiaryAccountNumber: "1234567890",
      beneficiaryBankCode: "002",
      amount: { value: "1000.00", currency: "IDR" },
      additionalInfo: { remarks: "Payout test" },
    });
    expect(payload).not.toHaveProperty("sessionId");
  });

  it("preserves the documented empty B2B accountType string", () => {
    const payload = buildB2bTransferPayload({
      partnerReferenceNo: "partner-empty-account-type",
      customerNumber: "000212582920",
      accountType: "",
      beneficiaryAccountNumber: "123123123",
      beneficiaryBankCode: "014",
      amountValue: "10000.00",
      remarks: "GDC sample contract",
    });

    expect(payload.accountType).toBe("");
    expect(payload).toHaveProperty("accountType");
  });

  it("uses the configured account type when the sandbox inquiry omits it", () => {
    expect(resolveGdcAccountType("", "active_account")).toBe("active_account");
  });

  it("preserves an explicitly configured empty account type", () => {
    expect(resolveGdcAccountType("", "")).toBe("");
  });

  it("rejects an inquiry account type that conflicts with configuration", () => {
    expect(resolveGdcAccountType("account", "active_account")).toBeNull();
  });

  it("maps only documented transfer lifecycle statuses", () => {
    expect(mapGdcTransferStatus("SUCCESS")).toBe("SUCCESS");
    expect(mapGdcTransferStatus("FAILED")).toBe("FAILED");
    expect(mapGdcTransferStatus("PROCESSING")).toBe("PENDING");
    expect(mapGdcTransferStatus("unexpected-provider-status")).toBe("AMBIGUOUS");
  });

  it("records a confirmed submission once and never retries the provider call", async () => {
    const submit = vi.fn().mockResolvedValue({
      responseCode: "2004300",
      partnerReferenceNo: "attempt-1",
      referenceNo: "provider-1",
    });
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-1", submit, record);

    expect(result).toEqual({ status: "SUBMITTED", referenceNo: "provider-1" });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("SUBMITTED", "provider-1", "2004300", null);
  });

  it("accepts documented B2B success without returned partner reference", async () => {
    const submit = vi.fn().mockResolvedValue({ responseCode: "2004300" });
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-optional-ref", submit, record);

    expect(result).toEqual({ status: "SUBMITTED", referenceNo: null });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("SUBMITTED", null, "2004300", null);
  });

  it("routes a supplied mismatching B2B partner reference to review", async () => {
    const submit = vi.fn().mockResolvedValue({ responseCode: "2004300", partnerReferenceNo: "other-attempt" });
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-1", submit, record);

    expect(result).toEqual({ status: "NEEDS_REVIEW", referenceNo: null });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("NEEDS_REVIEW", null, "2004300", "provider_response_unconfirmed");
  });

  it("moves an uncertain provider response to review without retrying", async () => {
    const submit = vi.fn().mockRejectedValue(new Error("timeout"));
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-1", submit, record);

    expect(result).toEqual({ status: "NEEDS_REVIEW", referenceNo: null });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("NEEDS_REVIEW", null, null, "transport_or_storage_outcome_unknown");
  });

  it("records a deterministic provider rejection as FAILED when enabled", async () => {
    const submit = vi.fn().mockRejectedValue({ httpStatus: 404, responseCode: "4044311" });
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-rejected", submit, record, true);

    expect(result).toEqual({ status: "FAILED", referenceNo: null });
    expect(submit).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith("FAILED", null, "4044311", "provider_rejected");
  });

  it("keeps an accepted transfer in review when both result-persistence attempts fail", async () => {
    const submit = vi.fn().mockResolvedValue({
      responseCode: "2004300",
      partnerReferenceNo: "attempt-accepted",
      referenceNo: "provider-accepted",
    });
    const record = vi.fn().mockRejectedValue(new Error("database unavailable"));

    const result = await submitGdcTransferOnce("attempt-accepted", submit, record);

    expect(result).toEqual({ status: "NEEDS_REVIEW", referenceNo: null });
    expect(submit).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenNthCalledWith(1, "SUBMITTED", "provider-accepted", "2004300", null);
    expect(record).toHaveBeenNthCalledWith(2, "NEEDS_REVIEW", null, null, "transport_or_storage_outcome_unknown");
  });
});
