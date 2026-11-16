import type { AuthContext } from '@/lib/auth';
import { ForbiddenError, ValidationError } from '@/lib/errors';
import { query } from '@/lib/database';
import { getUnscopedPermissionCodes } from '@/modules/rbac/authorization.service';
import { findOrganizationTimeZone } from '@/modules/dashboard/dashboard.repository';
import { billingOutstandingAnalytics } from '@/modules/billing/billing.service';
import { completeAnalyticsTrend, parseAnalyticsFilters } from './analytics-rules.mjs';
import { buildAnalyticsSourceQuery, getAnalyticsSources, type AnalyticsQueryRow } from './analytics-query.mjs';

type AnalyticsRecord = {
  key: string;
  category: string;
  label: string;
  current: string;
  previous: string;
  trend: Array<{ date: string; value: string }>;
  statusBreakdown: Array<{ label: string; value: string }>;
  categoryBreakdown: Array<{ label: string; value: string }>;
  byCurrency: Array<{ currency: string; status: string; count: string; currentAmount: string; previousAmount: string }>;
};

function recordSource(source: ReturnType<typeof getAnalyticsSources>[number], rows: AnalyticsQueryRow[], period: ReturnType<typeof parseAnalyticsFilters>): AnalyticsRecord {
  const summary = rows.find((row) => row.kind === 'summary');
  const trendRows = rows.filter((row) => row.kind === 'trend' && row.label).map((row) => ({ date: row.label!, value: row.value }));
  return {
    key: source.key,
    category: source.category,
    label: source.label,
    current: summary?.value ?? '0',
    previous: summary?.previous_value ?? '0',
    trend: completeAnalyticsTrend(trendRows, period.from, period.to, period.granularity),
    statusBreakdown: rows.filter((row) => row.kind === 'status' && row.label).map((row) => ({ label: row.label!, value: row.value })),
    categoryBreakdown: rows.filter((row) => row.kind === 'breakdown' && row.label).map((row) => ({ label: row.label!, value: row.value })),
    byCurrency: rows.filter((row) => row.kind === 'money' && row.currency).map((row) => ({
      currency: row.currency!,
      status: row.money_status ?? 'Unknown',
      count: row.value,
      currentAmount: row.current_amount ?? '0.00',
      previousAmount: row.previous_amount ?? '0.00',
    })),
  };
}

function sourceLabel(source: AnalyticsRecord) {
  return source.label;
}

export async function getAnalyticsOverview(auth: AuthContext, params: URLSearchParams) {
  const grants = new Set(await getUnscopedPermissionCodes(auth));
  const sources = getAnalyticsSources(grants);
  if (sources.length === 0) throw new ForbiddenError('Your role does not have access to Analytics.');

  const timeZone = await findOrganizationTimeZone(auth.organizationId);
  let period;
  try {
    period = parseAnalyticsFilters(params, { timeZone });
  } catch (error) {
    throw new ValidationError(error instanceof Error ? error.message : 'Analytics filters are invalid.');
  }

  const results = await Promise.all(sources.map(async (source) => {
    const built = buildAnalyticsSourceQuery(source.key, auth.organizationId, period);
    const result = await query<AnalyticsQueryRow>(built.sql, built.values);
    return recordSource(source, result.rows, period);
  }));
  const byKey = new Map(results.map((item) => [item.key, item]));

  const snapshots: Array<{ key: string; label: string; value: string }> = [];
  const snapshotQueries: Promise<void>[] = [];
  if (grants.has('patients.read')) {
    snapshotQueries.push(query<{ value: string }>(
      `SELECT count(*)::text AS value FROM hms.patients WHERE organization_id=$1::uuid AND status='active'`,
      [auth.organizationId],
    ).then((result) => { snapshots.push({ key: 'activePatients', label: 'Active patients', value: result.rows[0]?.value ?? '0' }); }));
  }
  if (grants.has('admissions.read')) {
    snapshotQueries.push(query<{ value: string }>(
      `SELECT count(*)::text AS value FROM hms.admissions a JOIN hms.patients p ON p.id=a.patient_id WHERE p.organization_id=$1::uuid AND a.status='admitted' AND a.discharged_at IS NULL`,
      [auth.organizationId],
    ).then((result) => { snapshots.push({ key: 'activeAdmissions', label: 'Active admissions', value: result.rows[0]?.value ?? '0' }); }));
  }
  await Promise.all(snapshotQueries);

  let outstandingByCurrency: Array<{ currency: string; invoice_count: string; balance: string }> = [];
  if (grants.has('billing.reports.read')) {
    // Reuse Billing's organization-scoped open-balance definition and decimal aggregation.
    outstandingByCurrency = await billingOutstandingAnalytics(auth);
  }

  const metrics = results
    .filter((item) => ['overview', 'clinical'].includes(item.category))
    .map((item) => ({ key: item.key, label: sourceLabel(item), current: item.current, previous: item.previous }));

  const categories = results.reduce<Record<string, AnalyticsRecord[]>>((accumulator, item) => {
    (accumulator[item.category] ??= []).push(item);
    return accumulator;
  }, {});

  return {
    organization: { name: auth.organizationName, timeZone },
    period: {
      range: period.range,
      from: period.from,
      to: period.to,
      previousFrom: period.previousFrom,
      previousTo: period.previousTo,
      dayCount: period.dayCount,
      granularity: period.granularity,
    },
    metrics,
    snapshots,
    categories,
    finance: grants.has('billing.reports.read') ? {
      invoiceTotals: byKey.get('invoices')?.byCurrency ?? [],
      paymentsReceived: byKey.get('payments')?.byCurrency ?? [],
      outstandingByCurrency,
      expenses: byKey.get('expenses')?.byCurrency ?? [],
      claims: byKey.get('claims')?.byCurrency ?? [],
    } : {
      invoiceTotals: byKey.get('invoices')?.byCurrency ?? [],
      paymentsReceived: byKey.get('payments')?.byCurrency ?? [],
      outstandingByCurrency: [],
      expenses: byKey.get('expenses')?.byCurrency ?? [],
      claims: byKey.get('claims')?.byCurrency ?? [],
    },
    asOf: new Date().toISOString(),
  };
}
