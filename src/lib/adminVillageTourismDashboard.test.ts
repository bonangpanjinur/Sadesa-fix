import { describe, expect, it } from 'vitest';
import {
  buildTourismTrafficSeries,
  buildTourismVillageRows,
  isTourismAnalyticsPath,
} from './adminVillageTourismDashboard';

describe('admin village tourism dashboard calculations', () => {
  it('includes the tourism index and detail routes but excludes similarly prefixed paths', () => {
    expect(isTourismAnalyticsPath('/tourism')).toBe(true);
    expect(isTourismAnalyticsPath('/tourism/pantai-abc')).toBe(true);
    expect(isTourismAnalyticsPath('/tourism-report')).toBe(false);
    expect(isTourismAnalyticsPath('/admin/tourism')).toBe(false);
  });

  it('builds daily tourism traffic with distinct visitors instead of treating views as visitors', () => {
    const now = new Date(2026, 0, 2, 12);
    const series = buildTourismTrafficSeries([
      { occurred_at: new Date(2026, 0, 1, 9).toISOString(), path: '/tourism', visitor_key: 'visitor-a' },
      { occurred_at: new Date(2026, 0, 1, 10).toISOString(), path: '/tourism/pantai', visitor_key: 'visitor-a' },
      { occurred_at: new Date(2026, 0, 1, 11).toISOString(), path: '/tourism-report', visitor_key: 'visitor-b' },
      { occurred_at: new Date(2026, 0, 2, 8).toISOString(), path: '/tourism/desa', visitor_key: 'visitor-c' },
    ], 2, now);

    expect(series.map(({ views, uniqueVisitors }) => ({ views, uniqueVisitors }))).toEqual([
      { views: 2, uniqueVisitors: 1 },
      { views: 1, uniqueVisitors: 1 },
    ]);
  });

  it('aggregates destination, guide, package and booking indicators under the owning village', () => {
    const rows = buildTourismVillageRows(
      [
        { id: 'v1', name: 'Desa A', district: 'Kecamatan A', regency: 'Kabupaten A', is_active: true, registration_status: 'APPROVED' },
        { id: 'v2', name: 'Desa B', district: 'Kecamatan B', regency: 'Kabupaten B', is_active: false, registration_status: 'PENDING' },
      ],
      [
        { village_id: 'v1', is_active: true, view_count: 23 },
        { village_id: 'v1', is_active: false, view_count: 5 },
      ],
      [{ village_id: 'v1', is_active: true }],
      [{ village_id: 'v1', is_available: true }, { village_id: 'v1', is_available: false }],
      [{ village_id: 'v1', status: 'PENDING' }, { village_id: 'v1', status: 'COMPLETED' }],
    );

    expect(rows[0]).toMatchObject({
      id: 'v1',
      destinationCount: 2,
      activeDestinationCount: 1,
      lifetimeViews: 28,
      packageCount: 1,
      availableGuideCount: 1,
      bookingCount: 2,
      pendingBookingCount: 1,
    });
    expect(rows[1]).toMatchObject({ id: 'v2', destinationCount: 0, bookingCount: 0 });
  });
});
