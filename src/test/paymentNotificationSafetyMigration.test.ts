import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  "supabase/bootstrap/198_20261127193000_payment_notification_safety.sql",
  "utf8",
);

describe("payment notification safety migration", () => {
  it("uses deterministic buyer and merchant dedupe keys", () => {
    expect(migration).toContain("payment_received:buyer:");
    expect(migration).toContain("payment_received:merchant:");
    expect(migration).toContain("notification_jobs_payment_received_dedupe_uidx");
    expect(migration).toContain("ON CONFLICT (dedupe_key)");
  });

  it("deduplicates in-app payment notifications", () => {
    expect(migration).toContain("idempotency_key");
    expect(migration).toContain("ON CONFLICT (user_id, idempotency_key)");
    expect(migration).toContain("payment_notification_failures");
  });

  it("keeps payment settlement independent from notification errors", () => {
    expect(migration).toContain("EXCEPTION WHEN OTHERS THEN");
    expect(migration).toContain("record_payment_notification_failure");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.notify_payment_received()");
  });

  it("suppresses the generic status event during the PAID transition", () => {
    expect(migration).toContain("OLD.payment_status IS DISTINCT FROM 'PAID'");
    expect(migration).toContain("NEW.payment_status = 'PAID'");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.notify_order_change()");
  });
});
