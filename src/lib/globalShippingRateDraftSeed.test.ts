import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/220_20261202053000_seed_global_shipping_rate_draft.sql'),
  'utf8',
);
const resolver = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/215_20261201210000_shipping_region_rate_resolver.sql'),
  'utf8',
);

describe('Global shipping baseline draft seed', () => {
  it('creates a Global INTERNAL distance-band card with the approved draft thresholds', () => {
    expect(migration).toContain("'GLOBAL', NULL, NULL, 'INTERNAL'");
    expect(migration).toContain("'DISTANCE_BAND', 1, 'DRAFT', 0, now(), 100000");
    expect(migration).toContain('exactly 50 km and any greater distance remain uncovered');
    expect(migration).toContain('(v_rate_card_id, 0, 5, 5000, 2000, 5000, 5000, 50000)');
    expect(migration).toContain('(v_rate_card_id, 5, 15, 5000, 2000, 10000, 5000, 50000)');
    expect(migration).toContain('(v_rate_card_id, 15, 30, 5000, 2000, 20000, 5000, 50000)');
    expect(migration).toContain('(v_rate_card_id, 30, 50, 5000, 2000, 20000, 5000, 50000)');
    expect(resolver).toMatch(/v_distance\s*<\s*b\.max_distance_km/);
  });

  it('does not publish or overwrite existing Global INTERNAL rate cards', () => {
    expect(migration).toContain('IF NOT EXISTS (');
    expect(migration).toContain('Global INTERNAL rate card already exists; preserving it');
    expect(migration).not.toContain("'PUBLISHED'");
    expect(migration).not.toContain('publish_shipping_rate(');
    expect(migration).not.toMatch(/UPDATE\s+public\.shipping_rate_cards/i);
    expect(migration).not.toMatch(/DELETE\s+FROM\s+public\.shipping_rate_cards/i);
  });

  it('records the draft seed in the rate-card audit log', () => {
    expect(migration).toContain('INSERT INTO public.shipping_rate_card_audit_logs');
    expect(migration).toContain("'CREATED'");
    expect(migration).toContain("'SYSTEM_MIGRATION'");
    expect(migration).toContain("'Seeded from the user-approved legacy baseline for review only; intentionally not published.'");
  });
});
