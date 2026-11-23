import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(process.cwd(), 'supabase/bootstrap/157_20261123210000_tourism_dated_inventory.sql'),
  'utf8',
);
const buyerPage = readFileSync(join(process.cwd(), 'src/pages/buyer/TourismBookingPage.tsx'), 'utf8');
const villagePage = readFileSync(join(process.cwd(), 'src/pages/desa/DesaPaketWisataPage.tsx'), 'utf8');
const manager = readFileSync(join(process.cwd(), 'src/components/desa/TourismInventoryManager.tsx'), 'utf8');

describe('dated tourism inventory contract', () => {
  it('uses one package/date slot with bounded capacity and row locking', () => {
    expect(migration).toContain('UNIQUE (package_id, service_date)');
    expect(migration).toContain('capacity BETWEEN 1 AND 10000');
    expect(migration).toContain('FOR UPDATE');
    expect(migration).toContain("v_reserved + p_persons > v_slot.capacity");
  });

  it('exposes only remaining availability and prevents reducing capacity below reservations', () => {
    expect(migration).toContain('get_tourism_package_availability');
    expect(migration).toContain('GREATEST(s.capacity - COALESCE');
    expect(migration).toContain('Capacity cannot be lower than existing reservations');
  });

  it('links booking requests to a slot with a bounded pending hold', () => {
    expect(migration).toContain('inventory_slot_id, hold_expires_at');
    expect(migration).toContain("now() + interval '24 hours'");
    expect(migration).toContain("SET status = 'EXPIRED'");
    expect(migration).toContain('A booking cannot be completed before its service date');
  });

  it('routes the buyer date check and booking through server RPCs', () => {
    expect(buyerPage).toContain("get_tourism_package_availability");
    expect(buyerPage).toContain("create_tourism_booking");
    expect(buyerPage).toContain('availability.available < personCount');
  });

  it('lets village managers set inventory through the authorized RPC and transitions bookings through a guarded RPC', () => {
    expect(manager).toContain("set_tourism_package_inventory");
    expect(villagePage).toContain("transition_tourism_booking");
    expect(villagePage).not.toContain("from('tourism_bookings').update({ status })");
    expect(migration).toContain('Capacity cannot be lower than existing reservations');
    expect(migration).toContain("REVOKE UPDATE ON public.tourism_bookings FROM authenticated");
  });
});
