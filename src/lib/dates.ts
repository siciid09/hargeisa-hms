// One date style for the whole app (design 4a fix 5): numbers as dd/mm/yyyy, words as "22 Nov 2026".
// Date-only values (yyyy-mm-dd) are calendar days and are read as UTC so they never shift a day;
// timestamps are shown in the hospital's time zone.
export const HOSPITAL_TZ = 'Africa/Mogadishu';
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function toDate(value: string | Date | null | undefined): { date: Date; dateOnly: boolean } | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : { date: value, dateOnly: false };
  const dateOnly = DATE_ONLY.test(value);
  const date = new Date(dateOnly ? `${value}T00:00:00Z` : value);
  return Number.isNaN(date.valueOf()) ? null : { date, dateOnly };
}

/** "22 Nov 2026" */
export function formatDate(value: string | Date | null | undefined, fallback = '—') {
  const parsed = toDate(value);
  if (!parsed) return fallback;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: parsed.dateOnly ? 'UTC' : HOSPITAL_TZ }).format(parsed.date);
}

/** "22/11/2026" */
export function formatDateNumeric(value: string | Date | null | undefined, fallback = '') {
  const parsed = toDate(value);
  if (!parsed) return fallback;
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: parsed.dateOnly ? 'UTC' : HOSPITAL_TZ }).format(parsed.date);
}

/** "22 Nov 2026, 14:05" */
export function formatDateTime(value: string | Date | null | undefined, fallback = '—') {
  const parsed = toDate(value);
  if (!parsed) return fallback;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: HOSPITAL_TZ }).format(parsed.date);
}

/** Today in the hospital, yyyy-mm-dd (toISOString() gives the UTC day, wrong between 00:00 and 03:00). */
export function hospitalToday(offsetDays = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: HOSPITAL_TZ }).format(new Date(Date.now() + offsetDays * 86_400_000));
}

/** Now as a local date-time box value (yyyy-mm-ddThh:mm). toISOString() gives UTC, which put the time
 *  3 hours early in the admission, discharge, delivery and nursing forms (found 2026-11-30). */
export function nowLocalInput(offsetMs = 0): string {
  const d = new Date(Date.now() + offsetMs);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** dd/mm/yyyy (also d/m/yyyy, dd-mm-yyyy, dd.mm.yyyy) → yyyy-mm-dd, or null when not a real date. */
export function parseDayMonthYear(text: string): string | null {
  const match = text.trim().match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  if (!match) return null;
  const [, d, m, y] = match;
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const check = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(check.valueOf()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}
