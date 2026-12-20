import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const adapter = readFileSync(resolve(root, "supabase/functions/gdc-payout/index.ts"), "utf8");
const safetyMigration = readFileSync(
  resolve(root, "supabase/bootstrap/155_20261123160000_payout_operations_safety_gates.sql"),
  "utf8",
);
const payoutMigration = readFileSync(
  resolve(root, "supabase/bootstrap/162_20261124080000_gdc_payout_transfer_adapter.sql"),
  "utf8",
);
const runbook = readFileSync(resolve(root, "docs/operations/gdc-payout-activation-runbook.md"), "utf8");

describe("GDC payout phase 8 activation and monitoring contract", () => {
  it("keeps all database gates disabled by default", () => {
    expect(safetyMigration).toContain("earning_credit_enabled boolean NOT NULL DEFAULT false");
    expect(safetyMigration).toContain("withdrawal_requests_enabled boolean NOT NULL DEFAULT false");
    expect(payoutMigration).toContain("gdc_payout_enabled boolean NOT NULL DEFAULT false");
    expect(payoutMigration).toContain("does not enable GDC payouts");
  });

  it("keeps the database gate and explicit live approval while staging is sandbox-only", () => {
    expect(adapter).toContain("hasPayoutGate(admin)");
    expect(adapter).toContain('Deno.env.get("GDC_PAYOUT_LIVE_APPROVED") !== "true"');
    expect(adapter).toContain('new URL(GDC_API_BASE).hostname !== GDC_SANDBOX_HOST');
    expect(adapter).not.toContain("GDC_PAYOUT_SUBMIT_ENABLED");
    expect(adapter).not.toContain("GDC_PAYOUT_FLOW");
    expect(runbook).toContain("GDC_PAYOUT_LIVE_APPROVED=true");
    expect(runbook).not.toContain("GDC_PAYOUT_SUBMIT_ENABLED=true");
  });

  it("documents a staged activation order instead of enabling every gate together", () => {
    expect(runbook).toContain("Read-only audit");
    expect(runbook).toContain("Earning pilot");
    expect(runbook).toContain("Withdrawal request pilot");
    expect(runbook).toContain("GDC payout sandbox");
    expect(runbook).toContain("Controlled production");
    expect(runbook).toContain("Jangan mengaktifkan seluruh gate dalam satu perubahan");
  });

  it("documents monitoring and safe NEEDS_REVIEW handling", () => {
    expect(runbook).toContain("provider_status_unresolved");
    expect(runbook).toContain("amount_or_reference_mismatch");
    expect(runbook).toContain("Reconciliation age");
    expect(runbook).toContain("Jangan menekan submit ulang");
    expect(runbook).toContain("Hanya reconciliation sukses yang boleh membuat status `PAID`");
    expect(runbook).toContain("scheduler monitoring, external alert channel, dan production approval belum dilakukan");
  });
});
