import { describe, expect, it, vi } from "vitest";
import {
  mapGdcTransferStatus,
  resolveGdcAccountType,
  submitGdcTransferOnce,
} from "./sandbox.ts";

describe("GDC payout contract helpers", () => {
  it("uses the configured account type when the sandbox inquiry omits it", () => {
    expect(resolveGdcAccountType("", "active_account")).toBe("active_account");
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
      responseCode: "2000000",
      partnerReferenceNo: "attempt-1",
      referenceNo: "provider-1",
    });
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-1", submit, record);

    expect(result).toEqual({ status: "SUBMITTED", referenceNo: "provider-1" });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("SUBMITTED", "provider-1", "2000000", null);
  });

  it("accepts documented B2B success without returned partner reference", async () => {
    const submit = vi.fn().mockResolvedValue({ responseCode: "2000000" });
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-optional-ref", submit, record);

    expect(result).toEqual({ status: "SUBMITTED", referenceNo: null });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("SUBMITTED", null, "2000000", null);
  });

  it("routes a supplied mismatching B2B partner reference to review", async () => {
    const submit = vi.fn().mockResolvedValue({ responseCode: "2000000", partnerReferenceNo: "other-attempt" });
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-1", submit, record);

    expect(result).toEqual({ status: "NEEDS_REVIEW", referenceNo: null });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("NEEDS_REVIEW", null, "2000000", "provider_response_unconfirmed");
  });

  it("moves an uncertain provider response to review without retrying", async () => {
    const submit = vi.fn().mockRejectedValue(new Error("timeout"));
    const record = vi.fn().mockResolvedValue(undefined);

    const result = await submitGdcTransferOnce("attempt-1", submit, record);

    expect(result).toEqual({ status: "NEEDS_REVIEW", referenceNo: null });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith("NEEDS_REVIEW", null, null, "transport_or_storage_outcome_unknown");
  });
});
