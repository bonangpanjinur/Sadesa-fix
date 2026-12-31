import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isAllowedGdcPayoutBaseUrl } from "../../supabase/functions/gdc-payout/sandbox.ts";

const payoutHandler = readFileSync(resolve(process.cwd(), "supabase/functions/gdc-payout/index.ts"), "utf8");

describe("GDC payout endpoint allowlist", () => {
  const sandboxBase = "https://neo-sandbox-api.gdc.co.id/snap";

  it("allows only the exact HTTPS GDC Sandbox SNAP endpoint without live approval", () => {
    expect(isAllowedGdcPayoutBaseUrl(sandboxBase, undefined, undefined)).toBe(true);
    expect(isAllowedGdcPayoutBaseUrl("https://neo-sandbox-api.gdc.co.id/snap/", "false", "")).toBe(true);
  });

  it("rejects lookalike hosts and non-SNAP or non-HTTPS endpoints", () => {
    expect(isAllowedGdcPayoutBaseUrl("https://neo-sandbox-api.gdc.co.id.attacker.example/snap", "true", "attacker.example")).toBe(false);
    expect(isAllowedGdcPayoutBaseUrl("http://neo-sandbox-api.gdc.co.id/snap", "false", "")).toBe(false);
    expect(isAllowedGdcPayoutBaseUrl("https://neo-sandbox-api.gdc.co.id/v1.0", "false", "")).toBe(false);
    expect(isAllowedGdcPayoutBaseUrl("https://neo-sandbox-api.gdc.co.id/snap?target=live", "false", "")).toBe(false);
  });

  it("requires both explicit live approval and an exact live hostname allowlist", () => {
    const liveBase = "https://gdc-live.example/snap";
    expect(isAllowedGdcPayoutBaseUrl(liveBase, "true", "")).toBe(false);
    expect(isAllowedGdcPayoutBaseUrl(liveBase, "false", "gdc-live.example")).toBe(false);
    expect(isAllowedGdcPayoutBaseUrl(liveBase, "true", "gdc-live.example")).toBe(true);
    expect(isAllowedGdcPayoutBaseUrl(liveBase, "true", "other-live.example")).toBe(false);
    expect(isAllowedGdcPayoutBaseUrl("https://sub.gdc-live.example/snap", "true", "gdc-live.example")).toBe(false);
  });

  it("forces staging-origin requests to the exact Sandbox host before parsing payout actions", () => {
    expect(payoutHandler).toContain('const SADESA_STAGING_ORIGIN = "https://staging.sadesa.id";');
    expect(payoutHandler).toContain('req.headers.get("origin") === SADESA_STAGING_ORIGIN');
    expect(payoutHandler).toContain('new URL(GDC_API_BASE).hostname !== GDC_SANDBOX_HOST');
    expect(payoutHandler.indexOf("new URL(GDC_API_BASE).hostname !== GDC_SANDBOX_HOST"))
      .toBeLessThan(payoutHandler.indexOf("const input = await req.json()"));
    expect(payoutHandler).toContain("isAllowedGdcPayoutBaseUrl(");
  });
});
