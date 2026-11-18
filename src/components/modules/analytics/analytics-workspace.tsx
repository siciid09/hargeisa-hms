'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type Point = { date: string; value: string };
type RecordSeries = {
  key: string;
  category: string;
  label: string;
  current: string;
  previous: string;
  trend: Point[];
  statusBreakdown: Array<{ label: string; value: string }>;
  categoryBreakdown: Array<{ label: string; value: string }>;
  byCurrency: Array<{ currency: string; status: string; count: string; currentAmount: string; previousAmount: string }>;
};
type AnalyticsData = {
  organization: { name: string; timeZone: string };
  period: { range: string; from: string; to: string; previousFrom: string; previousTo: string; dayCount: number; granularity: 'day' | 'week' | 'month' };
  metrics: Array<{ key: string; label: string; current: string; previous: string }>;
  snapshots: Array<{ key: string; label: string; value: string }>;
  categories: Record<string, RecordSeries[]>;
  finance: {
    invoiceTotals: RecordSeries['byCurrency'];
    paymentsReceived: RecordSeries['byCurrency'];
    outstandingByCurrency: Array<{ currency: string; invoice_count: string; balance: string }>;
    expenses: RecordSeries['byCurrency'];
    claims: RecordSeries['byCurrency'];
  };
  asOf: string;
};
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type RangeChoice = 'today' | 'last7' | 'last30' | 'thisMonth' | 'previousMonth' | 'custom';

const palette = ['#2563eb', '#0f9d79', '#8b5cf6', '#d97706', '#db4860', '#0891b2', '#64748b'];

function todayText() { return new Date().toISOString().slice(0, 10); }
function thirtyDaysAgo() { return new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10); }
function formatCount(value: string) {
  try { return BigInt(value).toLocaleString(); } catch { return value; }
}
function formatDate(value: string, granularity: AnalyticsData['period']['granularity']) {
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, granularity === 'month' ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
}
function money(value: string, currency: string) { return `${currency} ${value}`; }

async function readJson<T>(response: Response): Promise<T> {
  let envelope: Envelope<T>;
  try { envelope = await response.json() as Envelope<T>; }
  catch { throw new Error('Analytics returned an unreadable response.'); }
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    throw new Error(envelope.error?.message || (response.status === 403 ? 'Your role cannot access Analytics.' : 'Analytics could not be loaded.'));
  }
  return envelope.data;
}

function TrendChart({ title, unit, series, granularity }: { title: string; unit: string; series: RecordSeries[]; granularity: AnalyticsData['period']['granularity'] }) {
  const points = series.flatMap((item) => item.trend);
  const max = Math.max(0, ...points.map((point) => Number(point.value) || 0));
  const width = 680;
  const height = 230;
  const chartLeft = 40;
  const chartRight = 662;
  const chartTop = 20;
  const chartBottom = 178;
  const maxPoints = Math.max(0, ...series.map((item) => item.trend.length));
  const tickValues = [0, 0.5, 1];
  const labels = maxPoints > 0 ? [series.find((item) => item.trend.length === maxPoints)?.trend[0]?.date, series.find((item) => item.trend.length === maxPoints)?.trend[Math.floor((maxPoints - 1) / 2)]?.date, series.find((item) => item.trend.length === maxPoints)?.trend[maxPoints - 1]?.date] : [];

  return <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-label={title}>
    <header className="mb-3 flex flex-wrap items-end justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">{title}</h3><p className="mt-1 text-xs text-slate-500">{unit} · {granularity === 'day' ? 'Daily' : granularity === 'week' ? 'Weekly' : 'Monthly'}</p></div></header>
    {max === 0 ? <div className="grid h-48 place-items-center rounded-lg bg-slate-50 text-sm text-slate-500">No activity recorded in this period.</div> : <>
      <svg className="h-52 w-full overflow-visible" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title}, ${unit}`}>
        <title>{title}</title><desc>{series.map((item) => `${item.label}: ${item.trend.map((point) => `${point.date} ${point.value}`).join(', ')}`).join('. ')}</desc>
        {tickValues.map((fraction) => { const y = chartBottom - fraction * (chartBottom - chartTop); return <g key={fraction}><line x1={chartLeft} x2={chartRight} y1={y} y2={y} stroke="#e8edf4" strokeDasharray="4 5"/><text x={chartLeft - 8} y={y + 4} textAnchor="end" fill="#7b8798" fontSize="11">{Math.round(max * fraction)}</text></g>; })}
        {series.map((item, seriesIndex) => {
          if (!item.trend.length) return null;
          const coords = item.trend.map((point, index) => {
            const x = item.trend.length === 1 ? (chartLeft + chartRight) / 2 : chartLeft + index / (item.trend.length - 1) * (chartRight - chartLeft);
            const value = Number(point.value) || 0;
            const y = chartBottom - (value / (max || 1)) * (chartBottom - chartTop);
            return `${x},${y}`;
          }).join(' ');
          return <g key={item.key}><polyline fill="none" stroke={palette[seriesIndex % palette.length]} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" points={coords}/>{item.trend.map((point, index) => {
            const x = item.trend.length === 1 ? (chartLeft + chartRight) / 2 : chartLeft + index / (item.trend.length - 1) * (chartRight - chartLeft);
            const y = chartBottom - ((Number(point.value) || 0) / (max || 1)) * (chartBottom - chartTop);
            return <circle key={point.date} cx={x} cy={y} r="3.3" fill={palette[seriesIndex % palette.length]}><title>{`${item.label}, ${point.date}: ${formatCount(point.value)} ${unit}`}</title></circle>;
          })}</g>;
        })}
        {[0, 1, 2].map((position) => <text key={position} x={chartLeft + (chartRight - chartLeft) * position / 2} y="207" textAnchor={position === 0 ? 'start' : position === 2 ? 'end' : 'middle'} fill="#7b8798" fontSize="11">{labels[position] ? formatDate(labels[position]!, granularity) : ''}</text>)}
      </svg>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-2" aria-label="Chart series">{series.map((item, index) => <li key={item.key} className="flex items-center gap-2 text-xs text-slate-600"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: palette[index % palette.length] }} aria-hidden="true"/>{item.label}</li>)}</ul>
    </>}
  </section>;
}

function MetricCard({ label, current, previous }: { label: string; current: string; previous: string }) {
  return <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-3 text-2xl font-semibold tracking-tight text-slate-950">{formatCount(current)}</p><p className="mt-2 text-xs text-slate-500">Previous comparable period: {formatCount(previous)}</p></article>;
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ label: string; value: string }> }) {
  const max = Math.max(0, ...rows.map((row) => Number(row.value) || 0));
  return <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><h3 className="text-sm font-semibold text-slate-900">{title}</h3>{rows.length === 0 ? <p className="mt-4 text-sm text-slate-500">No breakdown data for this period.</p> : <ul className="mt-3 space-y-3">{rows.slice(0, 12).map((row) => <li key={row.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm"><span className="truncate text-slate-600">{row.label}</span><span className="font-medium tabular-nums text-slate-800">{formatCount(row.value)}</span><span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-blue-600" style={{ width: `${max ? Math.max(2, Number(row.value) / max * 100) : 0}%` }}/></span></li>)}</ul>}</section>;
}

function SeriesPanel({ item, period }: { item: RecordSeries; period: AnalyticsData['period'] }) {
  const rows = item.statusBreakdown.length ? item.statusBreakdown : item.categoryBreakdown;
  return <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(260px,1fr)]"><TrendChart title={item.label} unit="records" series={[item]} granularity={period.granularity}/><Breakdown title={item.statusBreakdown.length ? 'By status' : 'Category breakdown'} rows={rows}/></div>;
}

function CurrencyTable({ title, rows }: { title: string; rows: Array<{ currency: string; status: string; count: string; currentAmount: string; previousAmount: string }> }) {
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="border-b border-slate-200 px-4 py-3"><h3 className="text-sm font-semibold text-slate-900">{title}</h3></div>{rows.length === 0 ? <p className="p-4 text-sm text-slate-500">No amounts recorded for this period.</p> : <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th scope="col" className="px-4 py-3 font-medium">Currency</th><th scope="col" className="px-4 py-3 font-medium">Status</th><th scope="col" className="px-4 py-3 text-right font-medium">Current period</th><th scope="col" className="px-4 py-3 text-right font-medium">Previous period</th><th scope="col" className="px-4 py-3 text-right font-medium">Records</th></tr></thead><tbody className="divide-y divide-slate-100">{rows.map((row) => <tr key={`${row.currency}-${row.status}`}><td className="px-4 py-3 font-medium text-slate-700">{row.currency}</td><td className="px-4 py-3 text-slate-600">{row.status.replaceAll('_', ' ')}</td><td className="px-4 py-3 text-right tabular-nums text-slate-700">{money(row.currentAmount, row.currency)}</td><td className="px-4 py-3 text-right tabular-nums text-slate-500">{money(row.previousAmount, row.currency)}</td><td className="px-4 py-3 text-right tabular-nums text-slate-600">{formatCount(row.count)}</td></tr>)}</tbody></table></div>}</section>;
}

function tabsFor(data: AnalyticsData): Array<{ id: string; label: string }> {
  const categories = data.categories;
  const tabs: Array<{ id: string; label: string }> = [];
  if ((categories.overview?.length ?? 0) || data.snapshots.length) tabs.push({ id: 'overview', label: 'Overview' });
  if (categories.clinical?.length) tabs.push({ id: 'clinical', label: 'Clinical' });
  if (['pharmacy', 'laboratory', 'radiology'].some((key) => categories[key]?.length)) tabs.push({ id: 'services', label: 'Services' });
  if (categories.nursing?.length) tabs.push({ id: 'nursing', label: 'Nursing' });
  if (categories.finance?.length) tabs.push({ id: 'finance', label: 'Finance' });
  if (categories.supply?.length) tabs.push({ id: 'supply', label: 'Supply & inventory' });
  return tabs;
}

export function AnalyticsWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token || '';
  const [range, setRange] = useState<RangeChoice>('last30');
  const [from, setFrom] = useState(thirtyDaysAgo());
  const [to, setTo] = useState(todayText());
  const [applied, setApplied] = useState<{ range: RangeChoice; from: string; to: string }>({ range: 'last30', from: '', to: '' });
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('overview');
  const tabs = useMemo(() => data ? tabsFor(data) : [], [data]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ range: applied.range });
    if (applied.range === 'custom') { params.set('from', applied.from); params.set('to', applied.to); }
    fetch(`/api/v1/analytics/overview?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
      .then(readJson<AnalyticsData>)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setState('ready');
        const nextTabs = tabsFor(result);
        setActiveTab((current) => nextTabs.some((tab) => tab.id === current) ? current : nextTabs[0]?.id || 'overview');
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(cause instanceof Error ? cause.message : 'Analytics could not be loaded.');
        setState('error');
      });
    return () => controller.abort();
  }, [token, applied, reload]);

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setState('loading');
    setError('');
    setApplied({ range, from, to });
    if (range === applied.range && (range !== 'custom' || (from === applied.from && to === applied.to))) setReload((value) => value + 1);
  };

  const metricsByKey = useMemo(() => new Map((data?.metrics ?? []).map((item) => [item.key, item])), [data]);
  const tabsHas = (id: string) => activeTab === id;
  const serviceSeries = ['pharmacy', 'laboratory', 'radiology'].flatMap((key) => data?.categories[key] ?? []);
  const nursingSeries = data?.categories.nursing ?? [];
  const supplySeries = data?.categories.supply ?? [];
  const financeSeries = data?.categories.finance ?? [];

  return <main className="mx-auto w-full max-w-screen-2xl space-y-5 px-4 py-5 sm:px-6 lg:px-8">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-4"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">HMS workspace</p><h1 className="mt-1 text-2xl font-semibold text-slate-950">Analytics</h1><p className="mt-1 text-sm text-slate-600">Aggregated operational measures for {data?.organization.name || shell?.context.organizationName || 'your organization'}.</p></div><button type="button" onClick={() => { setState('loading'); setError(''); setReload((value) => value + 1); }} disabled={state === 'loading'} className="min-h-10 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 btn-tone btn-secondary">{state === 'loading' ? 'Refreshing…' : 'Refresh'}</button></header>

    <form onSubmit={applyFilters} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 xl:grid-cols-[minmax(190px,1fr)_minmax(180px,1fr)_minmax(180px,1fr)_auto] xl:items-end">
      <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Date range</span><select value={range} onChange={(event) => setRange(event.target.value as RangeChoice)} className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="today">Today</option><option value="last7">Last 7 days</option><option value="last30">Last 30 days</option><option value="thisMonth">This month</option><option value="previousMonth">Previous month</option><option value="custom">Custom range</option></select></label>
      {range === 'custom' && <><label className="grid gap-1 text-xs font-medium text-slate-700"><span>From</span><input required type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm"/></label><label className="grid gap-1 text-xs font-medium text-slate-700"><span>Through</span><input required type="date" value={to} onChange={(event) => setTo(event.target.value)} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm"/></label></>}
      <div className="flex items-end"><button type="submit" className="min-h-10 w-full rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 sm:w-auto btn-tone btn-confirm">Apply dates</button></div>
    </form>

    {state === 'loading' && <div role="status" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">Loading Analytics…</div><div className="hidden rounded-xl border border-slate-200 bg-white p-5 xl:block"/><div className="hidden rounded-xl border border-slate-200 bg-white p-5 xl:block"/><div className="hidden rounded-xl border border-slate-200 bg-white p-5 xl:block"/></div>}
    {state === 'error' && <section role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><p>{error}</p><button type="button" onClick={() => { setState('loading'); setError(''); setReload((value) => value + 1); }} className="mt-3 font-semibold underline">Retry</button></section>}
    {state === 'ready' && data && tabs.length === 0 && <section className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">No Analytics sections are available for this role.</section>}

    {state === 'ready' && data && tabs.length > 0 && <>
      <div className="flex flex-wrap items-center justify-between gap-3"><nav role="tablist" aria-label="Analytics sections" className="flex flex-wrap gap-2">{tabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={tabsHas(tab.id)} onClick={() => setActiveTab(tab.id)} className={`min-h-9 rounded-full px-4 text-sm font-medium ${tabsHas(tab.id) ? 'bg-blue-700 text-white' : 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>{tab.label}</button>)}</nav><p className="text-xs text-slate-500">{data.period.from} – {data.period.to} · compared with {data.period.previousFrom} – {data.period.previousTo} · {data.period.granularity === 'day' ? 'daily' : data.period.granularity === 'week' ? 'weekly' : 'monthly'}</p></div>

      {tabsHas('overview') && <section role="tabpanel" aria-label="Overview" className="space-y-5">
        {data.metrics.length > 0 && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{data.metrics.map((metric) => <MetricCard key={metric.key} label={metric.label} current={metric.current} previous={metric.previous}/>)}</div>}
        {data.snapshots.length > 0 && <section><div className="mb-3"><h2 className="text-base font-semibold text-slate-900">Current snapshot</h2><p className="mt-1 text-xs text-slate-500">Live status totals; these are not limited to the selected date range.</p></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{data.snapshots.map((item) => <article key={item.key} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{item.label}</p><p className="mt-3 text-2xl font-semibold text-slate-950">{formatCount(item.value)}</p><p className="mt-2 text-xs text-slate-500">As of {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(data.asOf))}</p></article>)}</div></section>}
        {(data.categories.overview?.length ?? 0) > 0 && <section className="space-y-4"><div><h2 className="text-base font-semibold text-slate-900">Activity trends</h2><p className="mt-1 text-xs text-slate-500">Daily, weekly or monthly record counts for the selected period.</p></div><div className="grid gap-4 xl:grid-cols-2">{metricsByKey.has('patients') && <TrendChart title="Patient registrations" unit="registrations" series={[data.categories.overview.find((item) => item.key === 'patients')!]} granularity={data.period.granularity} />}{metricsByKey.has('appointments') && <TrendChart title="Appointment activity" unit="appointments" series={[data.categories.overview.find((item) => item.key === 'appointments')!]} granularity={data.period.granularity} />}{(metricsByKey.has('admissions') || metricsByKey.has('discharges')) && <TrendChart title="Inpatient flow" unit="admissions and discharges" series={data.categories.overview.filter((item) => ['admissions', 'discharges'].includes(item.key))} granularity={data.period.granularity} />}</div></section>}
      </section>}

      {tabsHas('clinical') && <section role="tabpanel" aria-label="Clinical" className="space-y-4">{(data.categories.clinical ?? []).map((item) => <SeriesPanel key={item.key} item={item} period={data.period}/>)}</section>}

      {tabsHas('services') && <section role="tabpanel" aria-label="Services" className="space-y-5"><div><h2 className="text-base font-semibold text-slate-900">Clinical and pharmacy operations</h2><p className="mt-1 text-xs text-slate-500">Counts and status breakdowns appear only when your role has the corresponding read permission.</p></div>{serviceSeries.length > 0 && <TrendChart title="Service activity" unit="orders, specimens, reports and dispenses" series={serviceSeries} granularity={data.period.granularity}/>}<div className="space-y-4">{serviceSeries.map((item) => <Breakdown key={item.key} title={`${item.label} · by status`} rows={item.statusBreakdown}/>)}</div></section>}

      {tabsHas('nursing') && <section role="tabpanel" aria-label="Nursing" className="space-y-5"><div><h2 className="text-base font-semibold text-slate-900">Nursing activity</h2><p className="mt-1 text-xs text-slate-500">Aggregated chart counts; no patient-level clinical values are included.</p></div><TrendChart title="Nursing workflow activity" unit="tasks, assessments, handovers and administrations" series={nursingSeries} granularity={data.period.granularity}/><div className="grid gap-4 xl:grid-cols-2">{nursingSeries.map((item) => <Breakdown key={item.key} title={`${item.label} · by status`} rows={item.statusBreakdown}/>)}</div></section>}

      {tabsHas('finance') && <section role="tabpanel" aria-label="Finance" className="space-y-5"><div><h2 className="text-base font-semibold text-slate-900">Financial activity</h2><p className="mt-1 text-xs text-slate-500">Values stay grouped by recorded currency. Totals are decimal aggregates returned from PostgreSQL.</p></div><div className="grid gap-4 xl:grid-cols-2">{financeSeries.filter((item) => item.byCurrency.length > 0).map((item) => <CurrencyTable key={item.key} title={item.label} rows={item.byCurrency}/>)}{financeSeries.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">No financial activity permissions are available.</p>}</div>{data.finance.outstandingByCurrency.length > 0 && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="border-b border-slate-200 px-4 py-3"><h3 className="text-sm font-semibold text-slate-900">Current outstanding invoice balance</h3><p className="mt-1 text-xs text-slate-500">Open balances grouped by recorded currency, using Billing status and balance rules.</p></div><div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th scope="col" className="px-4 py-3 font-medium">Currency</th><th scope="col" className="px-4 py-3 text-right font-medium">Open invoices</th><th scope="col" className="px-4 py-3 text-right font-medium">Balance</th></tr></thead><tbody className="divide-y divide-slate-100">{data.finance.outstandingByCurrency.map((row) => <tr key={row.currency}><td className="px-4 py-3 font-medium text-slate-700">{row.currency}</td><td className="px-4 py-3 text-right tabular-nums text-slate-600">{formatCount(row.invoice_count)}</td><td className="px-4 py-3 text-right font-medium tabular-nums text-slate-800">{money(row.balance, row.currency)}</td></tr>)}</tbody></table></div></section>}{financeSeries.map((item) => <Breakdown key={item.key} title={`${item.label} · by status`} rows={item.statusBreakdown}/>)}</section>}

      {tabsHas('supply') && <section role="tabpanel" aria-label="Supply and inventory" className="space-y-5"><div><h2 className="text-base font-semibold text-slate-900">Supply and inventory activity</h2><p className="mt-1 text-xs text-slate-500">Procurement values are shown by their recorded currency. Inventory quantity is not treated as monetary stock value.</p></div><TrendChart title="Supply activity" unit="purchase orders and stock movements" series={supplySeries} granularity={data.period.granularity}/><div className="grid gap-4 xl:grid-cols-2">{supplySeries.map((item) => <SupplySeriesPanel key={item.key} item={item}/>)}</div></section>}
      <footer className="border-t border-slate-200 pt-3 text-xs text-slate-500">Date boundaries use the organization timezone ({data.organization.timeZone}). Data shown is aggregated from existing HMS records; refresh time {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(data.asOf))}.</footer>
    </>}
  </main>;
}

function SupplySeriesPanel({ item }: { item: RecordSeries }) {
  return <div className="space-y-4">{item.byCurrency.length > 0 && <CurrencyTable title={item.label} rows={item.byCurrency}/>}<Breakdown title={`${item.label} · by status`} rows={item.statusBreakdown}/>{item.categoryBreakdown.length > 0 && <Breakdown title={`${item.label} · categories`} rows={item.categoryBreakdown}/>}</div>;
}
