const DAY_MS = 86_400_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function dateText(date) {
  return date.toISOString().slice(0, 10);
}

function dateFromText(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function shiftDate(value, days) {
  return dateText(new Date(dateFromText(value).getTime() + days * DAY_MS));
}

function monthStart(value, delta = 0) {
  const date = dateFromText(value);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return dateText(date);
}

function localToday(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function isValidDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = dateFromText(value);
  return Number.isFinite(parsed.getTime()) && dateText(parsed) === value;
}

function firstWeekday(value) {
  const date = dateFromText(value);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return dateText(date);
}

export function completeAnalyticsTrend(rows, from, to, granularity) {
  const byDate = new Map(rows.map((row) => [row.date, String(row.value)]));
  const start = granularity === 'week' ? firstWeekday(from)
    : granularity === 'month' ? monthStart(from)
      : from;
  const points = [];
  let cursor = start;
  while (cursor <= to) {
    points.push({ date: cursor, value: byDate.get(cursor) ?? '0' });
    if (granularity === 'week') cursor = shiftDate(cursor, 7);
    else if (granularity === 'month') cursor = monthStart(shiftDate(cursor, 32));
    else cursor = shiftDate(cursor, 1);
  }
  return points;
}

export function parseAnalyticsFilters(params, { now = new Date(), timeZone = 'UTC' } = {}) {
  for (const key of ['range', 'from', 'to']) {
    if (params.getAll(key).length > 1) throw new Error(`Analytics filter ${key} may only be supplied once.`);
  }
  for (const key of params.keys()) {
    if (!['range', 'from', 'to'].includes(key)) throw new Error(`Unsupported analytics filter: ${key}`);
  }

  let range = params.get('range') || 'last30';
  if (!['today', 'last7', 'last30', 'thisMonth', 'previousMonth', 'custom'].includes(range)) {
    throw new Error('Choose a supported Analytics date range.');
  }

  const today = localToday(now, timeZone);
  let from;
  let to;
  if (range === 'custom') {
    from = params.get('from') || '';
    to = params.get('to') || '';
  } else {
    if (params.has('from') || params.has('to')) throw new Error('Use both dates with the custom date range.');
    to = today;
    if (range === 'today') from = today;
    else if (range === 'last7') from = shiftDate(today, -6);
    else if (range === 'last30') from = shiftDate(today, -29);
    else if (range === 'thisMonth') from = monthStart(today);
    else {
      to = shiftDate(monthStart(today), -1);
      from = monthStart(to);
    }
  }

  if (!isValidDate(from) || !isValidDate(to)) throw new Error('Analytics dates must be real calendar dates in YYYY-MM-DD format.');
  if (from > to) throw new Error('Analytics start date must not be after the end date.');
  const dayCount = Math.floor((dateFromText(to).getTime() - dateFromText(from).getTime()) / DAY_MS) + 1;
  if (dayCount > 366) throw new Error('Analytics date range cannot exceed 366 days.');

  const previousTo = shiftDate(from, -1);
  const previousFrom = shiftDate(previousTo, -(dayCount - 1));
  const granularity = dayCount <= 45 ? 'day' : dayCount <= 180 ? 'week' : 'month';
  return {
    range,
    from,
    to,
    previousFrom,
    previousTo,
    dayCount,
    granularity,
    timeZone,
  };
}

export function validAnalyticsSourceKey(key, sourceKeys) {
  return sourceKeys.includes(key);
}
