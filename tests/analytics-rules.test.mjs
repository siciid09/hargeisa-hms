import assert from 'node:assert/strict';
import test from 'node:test';
import { completeAnalyticsTrend, parseAnalyticsFilters } from '../src/modules/analytics/analytics-rules.mjs';
import { ANALYTICS_SOURCES, buildAnalyticsSourceQuery, getAnalyticsSources } from '../src/modules/analytics/analytics-query.mjs';

const orgA = '10000000-0000-4000-8000-000000000001';
const orgB = '20000000-0000-4000-8000-000000000002';
const now = new Date('2026-09-29T18:00:00.000Z');

test('date presets use organization-local calendar days and adjacent comparable periods', () => {
  const today = parseAnalyticsFilters(new URLSearchParams('range=today'), { now, timeZone: 'Africa/Nairobi' });
  assert.equal(today.from, '2026-09-29');
  assert.equal(today.to, '2026-09-29');
  assert.equal(today.previousFrom, '2026-09-28');
  assert.equal(today.previousTo, '2026-09-28');
  assert.equal(today.granularity, 'day');

  const lastSeven = parseAnalyticsFilters(new URLSearchParams('range=last7'), { now, timeZone: 'Africa/Nairobi' });
  assert.deepEqual([lastSeven.from, lastSeven.to, lastSeven.previousFrom, lastSeven.previousTo], ['2026-09-23', '2026-09-29', '2026-09-16', '2026-09-22']);
  assert.equal(lastSeven.dayCount, 7);

  const previousMonth = parseAnalyticsFilters(new URLSearchParams('range=previousMonth'), { now: new Date('2028-03-01T12:00:00Z'), timeZone: 'UTC' });
  assert.deepEqual([previousMonth.from, previousMonth.to, previousMonth.dayCount], ['2028-02-01', '2028-02-29', 29]);
});

test('custom dates validate calendar values, duplicates, range bounds and reject organization filters', () => {
  const parsed = parseAnalyticsFilters(new URLSearchParams('range=custom&from=2026-02-27&to=2026-03-02'), { now, timeZone: 'UTC' });
  assert.deepEqual([parsed.from, parsed.to, parsed.previousFrom, parsed.previousTo], ['2026-02-27', '2026-03-02', '2026-02-23', '2026-02-26']);
  assert.throws(() => parseAnalyticsFilters(new URLSearchParams('range=custom&from=2026-02-30&to=2026-03-02'), { now }), /real calendar dates/);
  assert.throws(() => parseAnalyticsFilters(new URLSearchParams('range=custom&from=2026-09-30&to=2026-09-29'), { now }), /must not be after/);
  assert.throws(() => parseAnalyticsFilters(new URLSearchParams('range=custom&from=2025-09-28&to=2026-09-29'), { now }), /cannot exceed 366 days/);
  assert.throws(() => parseAnalyticsFilters(new URLSearchParams('range=today&range=last7'), { now }), /only be supplied once/);
  assert.throws(() => parseAnalyticsFilters(new URLSearchParams('range=custom&from=2026-09-01&to=2026-09-02&organizationId=' + orgB), { now }), /Unsupported analytics filter/);
  assert.throws(() => parseAnalyticsFilters(new URLSearchParams('range=last7&from=2026-09-01'), { now }), /custom date range/);
});

test('missing trend dates become explicit zeroes at day, week and month granularity', () => {
  const daily = completeAnalyticsTrend([{ date: '2026-09-02', value: '3' }], '2026-09-01', '2026-09-03', 'day');
  assert.deepEqual(daily, [{ date: '2026-09-01', value: '0' }, { date: '2026-09-02', value: '3' }, { date: '2026-09-03', value: '0' }]);
  const weekly = completeAnalyticsTrend([{ date: '2026-08-31', value: '5' }], '2026-09-02', '2026-09-12', 'week');
  assert.deepEqual(weekly.map((point) => point.date), ['2026-08-31', '2026-09-07']);
  const monthly = completeAnalyticsTrend([{ date: '2026-08-01', value: '8' }], '2026-08-18', '2026-10-03', 'month');
  assert.deepEqual(monthly, [{ date: '2026-08-01', value: '8' }, { date: '2026-09-01', value: '0' }, { date: '2026-10-01', value: '0' }]);
});

test('analytics source permissions are independent and protect financial and clinical categories', () => {
  assert.deepEqual(getAnalyticsSources(['patients.read']).map((source) => source.key), ['patients']);
  assert.ok(getAnalyticsSources(['billing.reports.read']).some((source) => source.key === 'payments'));
  assert.ok(!getAnalyticsSources(['payments.read']).some((source) => source.key === 'payments'));
  assert.ok(!getAnalyticsSources(['patients.read']).some((source) => source.category === 'finance'));
  assert.ok(!getAnalyticsSources(['lab_orders.read']).some((source) => source.key === 'labResults'));
  assert.ok(!getAnalyticsSources(['inventory_items.read']).some((source) => source.key === 'stockTransactions'));
});

test('every analytics query binds the authenticated organization, dates and timezone', () => {
  const period = parseAnalyticsFilters(new URLSearchParams('range=custom&from=2026-09-01&to=2026-09-29'), { now, timeZone: 'Africa/Nairobi' });
  assert.ok(ANALYTICS_SOURCES.length >= 20);
  for (const source of ANALYTICS_SOURCES) {
    const built = buildAnalyticsSourceQuery(source.key, orgA, period);
    assert.equal(built.values[0], orgA, `${source.key} binds the authenticated tenant first`);
    assert.ok(!built.values.includes(orgB), `${source.key} has no cross-tenant value supplied by the browser`);
    assert.match(built.sql, new RegExp(`${source.organization.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*\\$1::uuid`));
    assert.match(built.sql, /event_day BETWEEN \$2::date AND \$3::date/);
    assert.match(built.sql, /AT TIME ZONE \$6|invoice_date::date|expense_date::date|claim_date::date/);
    assert.doesNotMatch(built.sql, /SELECT\s+\*/i);
  }
});

test('money aggregates stay in PostgreSQL numeric and are grouped by recorded currency', () => {
  for (const key of ['invoices', 'payments', 'expenses', 'claims', 'purchaseOrders']) {
    const built = buildAnalyticsSourceQuery(key, orgA, parseAnalyticsFilters(new URLSearchParams('range=last7'), { now, timeZone: 'UTC' }));
    assert.match(built.sql, /sum\(amount\).*numeric\(18,2\)::text/i);
    assert.match(built.sql, /GROUP BY currency,coalesce\(status,'Unknown'\)/i);
    assert.doesNotMatch(built.sql, /::float|::double precision/);
  }
  const claim = buildAnalyticsSourceQuery('claims', orgA, parseAnalyticsFilters(new URLSearchParams('range=last7'), { now, timeZone: 'UTC' }));
  assert.match(claim.sql, /LEFT JOIN hms\.invoices inv ON inv\.id=c\.invoice_id AND inv\.organization_id=c\.organization_id/);
  assert.match(claim.sql, /\(inv\.currency IS NOT NULL\) AS money_eligible/);
  const invoice = buildAnalyticsSourceQuery('invoices', orgA, parseAnalyticsFilters(new URLSearchParams('range=last7'), { now, timeZone: 'UTC' }));
  assert.match(invoice.sql, /\(i\.status IN \('issued','partially_paid','paid'\)\) AS money_eligible/);
  const payment = buildAnalyticsSourceQuery('payments', orgA, parseAnalyticsFilters(new URLSearchParams('range=last7'), { now, timeZone: 'UTC' }));
  assert.match(payment.sql, /\(p\.status='completed'\) AS money_eligible/);
});
