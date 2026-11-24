export type TourismReportPeriodDays = 7 | 30 | 90;

export interface TourismReportWindow {
  from: string;
  to: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Creates a half-open reporting interval ([from, to)) for complete Jakarta
 * calendar days, including the current day. The report RPC uses the same
 * inclusive-start/exclusive-end convention for event, booking, and payment time.
 */
export function getTourismReportWindow(
  periodDays: TourismReportPeriodDays,
  now: Date = new Date(),
): TourismReportWindow {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: 'year' | 'month' | 'day') => parts.find((item) => item.type === type)?.value;
  const year = Number(part('year'));
  const month = Number(part('month'));
  const day = Number(part('day'));
  if (!year || !month || !day) throw new Error('Tidak dapat menentukan tanggal laporan');

  const todayUtc = Date.UTC(year, month - 1, day);
  const firstDayUtc = todayUtc - (periodDays - 1) * DAY_MS;
  const tomorrowUtc = todayUtc + DAY_MS;

  return {
    from: `${formatUtcDate(new Date(firstDayUtc))}T00:00:00+07:00`,
    to: `${formatUtcDate(new Date(tomorrowUtc))}T00:00:00+07:00`,
  };
}
