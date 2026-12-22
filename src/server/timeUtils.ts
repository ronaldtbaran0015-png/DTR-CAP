import { db } from '../db/database.ts';

export const DEFAULT_COMPANY_TIMEZONE = 'Asia/Manila';

export function getCompanyTimezone(companyId: string | null | undefined): string {
  if (!companyId) return DEFAULT_COMPANY_TIMEZONE;
  try {
    const row = db.prepare('SELECT timezone FROM companies WHERE id = ?').get(companyId) as { timezone?: string } | undefined;
    const tz = row?.timezone?.trim();
    if (tz) {
      // Verify timezone is valid for Intl
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz;
    }
  } catch {
    // ignore invalid timezone and fall back
  }
  return DEFAULT_COMPANY_TIMEZONE;
}

export function getCompanyDateParts(
  input: string | number | Date,
  timeZone = DEFAULT_COMPANY_TIMEZONE
): { year: number; month: number; day: number; hour: number; minute: number; second: number; dow: number } {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    return getCompanyDateParts(Date.now(), timeZone);
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  const parts = formatter.formatToParts(d);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hourRaw = Number(map.hour);
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: Number(map.minute),
    second: Number(map.second),
    dow: dowMap[map.weekday] ?? d.getUTCDay(),
  };
}

export function getCompanyDateString(input: string | number | Date, timeZone = DEFAULT_COMPANY_TIMEZONE): string {
  const p = getCompanyDateParts(input, timeZone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function getCompanyMinutesOfDay(input: string | number | Date, timeZone = DEFAULT_COMPANY_TIMEZONE): number {
  const p = getCompanyDateParts(input, timeZone);
  return p.hour * 60 + p.minute;
}

export function formatCompanyTime24(isoString: string | null | undefined, timeZone = DEFAULT_COMPANY_TIMEZONE): string | null {
  if (!isoString) return null;
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return null;
  const p = getCompanyDateParts(d, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function formatCompanyTimeShort(isoString: string, timeZone = DEFAULT_COMPANY_TIMEZONE): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone,
  });
}
