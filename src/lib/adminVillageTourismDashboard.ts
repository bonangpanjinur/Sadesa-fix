export interface TourismTrafficEvent {
  occurred_at: string;
  path: string;
  visitor_key: string;
}

export interface TourismTrafficPoint {
  key: string;
  date: string;
  views: number;
  uniqueVisitors: number;
}

export interface TourismVillageRow {
  id: string;
  name: string;
  district: string | null;
  regency: string | null;
  is_active: boolean;
  registration_status: string;
  destinationCount: number;
  activeDestinationCount: number;
  lifetimeViews: number;
  packageCount: number;
  availableGuideCount: number;
  bookingCount: number;
  pendingBookingCount: number;
}

export function isTourismAnalyticsPath(path: string): boolean {
  return path === '/tourism' || path.startsWith('/tourism/');
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function buildTourismTrafficSeries(
  events: TourismTrafficEvent[],
  periodDays: number,
  now = new Date(),
): TourismTrafficPoint[] {
  const dayCount = Math.max(1, Math.floor(periodDays));
  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  const buckets = new Map<string, { date: Date; views: number; visitors: Set<string> }>();

  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const date = new Date(end);
    date.setDate(end.getDate() - offset);
    buckets.set(localDateKey(date), { date, views: 0, visitors: new Set() });
  }

  for (const event of events) {
    if (!isTourismAnalyticsPath(event.path)) continue;
    const occurredAt = new Date(event.occurred_at);
    if (!Number.isFinite(occurredAt.getTime())) continue;
    const bucket = buckets.get(localDateKey(occurredAt));
    if (bucket) {
      bucket.views += 1;
      bucket.visitors.add(event.visitor_key);
    }
  }

  return [...buckets.entries()].map(([key, bucket]) => ({
    key,
    date: bucket.date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }),
    views: bucket.views,
    uniqueVisitors: bucket.visitors.size,
  }));
}

export function buildTourismVillageRows(
  villages: Array<{ id: string; name: string; district: string | null; regency: string | null; is_active: boolean; registration_status: string }>,
  destinations: Array<{ village_id: string; is_active: boolean; view_count: number | null }>,
  packages: Array<{ village_id: string; is_active: boolean }>,
  guides: Array<{ village_id: string; is_available: boolean }>,
  bookings: Array<{ village_id: string; status: string }>,
): TourismVillageRow[] {
  const rows = new Map(villages.map((village) => [village.id, {
    ...village,
    destinationCount: 0,
    activeDestinationCount: 0,
    lifetimeViews: 0,
    packageCount: 0,
    availableGuideCount: 0,
    bookingCount: 0,
    pendingBookingCount: 0,
  }]));

  for (const destination of destinations) {
    const row = rows.get(destination.village_id);
    if (!row) continue;
    row.destinationCount += 1;
    if (destination.is_active) row.activeDestinationCount += 1;
    row.lifetimeViews += Math.max(0, Number(destination.view_count) || 0);
  }
  for (const item of packages) {
    if (item.is_active) {
      const row = rows.get(item.village_id);
      if (row) row.packageCount += 1;
    }
  }
  for (const guide of guides) {
    if (guide.is_available) {
      const row = rows.get(guide.village_id);
      if (row) row.availableGuideCount += 1;
    }
  }
  for (const booking of bookings) {
    const row = rows.get(booking.village_id);
    if (!row) continue;
    row.bookingCount += 1;
    if (booking.status === 'PENDING') row.pendingBookingCount += 1;
  }

  return [...rows.values()].sort((a, b) => b.lifetimeViews - a.lifetimeViews || b.bookingCount - a.bookingCount || a.name.localeCompare(b.name));
}
