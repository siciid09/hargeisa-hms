'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type Column = { key: string; label: string };
type Report = { type: string; title: string; filters: string[]; columns: Column[] };
type Category = { id: string; name: string; reports: Report[] };
type Row = Record<string, unknown>;
type Catalog = { organization: string; categories: Category[]; canExport: boolean };
type Result = {
  title: string;
  columns: Column[];
  items: Row[];
  total: number;
  limit: number;
  offset: number;
};
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } };

const pageSize = 25;
const today = () => new Date().toISOString().slice(0, 10);
const thirtyDaysAgo = () => new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
const dateDefaults = (category: string | undefined, type: string | undefined) => category === 'inventory' && type === 'expiring'
  ? { from: today(), to: new Date(Date.now() + 89 * 86_400_000).toISOString().slice(0, 10) }
  : { from: thirtyDaysAgo(), to: today() };
const reportUrl = (category: string, type: string) => `/api/v1/reports/${encodeURIComponent(category)}/${encodeURIComponent(type)}`;

async function readJson<T>(response: Response): Promise<T> {
  let body: Envelope<T>;
  try { body = await response.json() as Envelope<T>; }
  catch { throw new Error('Reports returned an unreadable response.'); }
  if (!response.ok || !body.success || body.data === undefined) {
    throw new Error(body.error?.message || (response.status === 403 ? 'Your role cannot access this report.' : 'Reports could not be loaded.'));
  }
  return body.data;
}

function labelForFilter(key: string) {
  return ({ from: 'From', to: 'Through', status: 'Status', facilityId: 'Facility ID', departmentId: 'Department ID', providerId: 'Provider ID', supplierId: 'Supplier ID', payerId: 'Payer ID', paymentMethod: 'Payment method', modality: 'Modality', search: 'Search' } as Record<string, string>)[key] || key;
}

function formatValue(value: unknown) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

export function ReportsWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token || '';
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [catalogError, setCatalogError] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [reportType, setReportType] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({ from: thirtyDaysAgo(), to: today() });
  const [result, setResult] = useState<Result | null>(null);
  const [resultState, setResultState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [resultError, setResultError] = useState('');
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const category = useMemo(() => catalog?.categories.find((item) => item.id === categoryId) ?? null, [catalog, categoryId]);
  const report = useMemo(() => category?.reports.find((item) => item.type === reportType) ?? null, [category, reportType]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    fetch('/api/v1/reports', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then(readJson<Catalog>)
      .then((value) => {
        if (!active) return;
        setCatalog(value);
        const firstCategory = value.categories[0];
        setCategoryId(firstCategory?.id || '');
        setReportType(firstCategory?.reports[0]?.type || '');
        setFilters(dateDefaults(firstCategory?.id, firstCategory?.reports[0]?.type));
        setCatalogState('ready');
      })
      .catch((error: unknown) => {
        if (!active) return;
        setCatalogError(error instanceof Error ? error.message : 'Reports access could not be loaded.');
        setCatalogState('error');
      });
    return () => { active = false; };
  }, [token]);

  const generate = useCallback(async (offset = 0) => {
    if (!token || !category || !report) return;
    setResultState('loading');
    setResultError('');
    setExportError('');
    const params = new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
    for (const key of report.filters) {
      const value = filters[key]?.trim();
      if (value) params.set(key, value);
    }
    try {
      const response = await fetch(`${reportUrl(category.id, report.type)}?${params}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
      });
      const data = await readJson<Result>(response);
      setResult(data);
      setPage(offset);
      setResultState('ready');
    } catch (error) {
      setResult(null);
      setResultError(error instanceof Error ? error.message : 'The selected report could not be generated.');
      setResultState('error');
    }
  }, [token, category, report, filters]);

  const onGenerate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void generate(0);
  };

  const exportCsv = async () => {
    if (!token || !category || !report || !catalog?.canExport) return;
    setExporting(true);
    setExportError('');
    const params = new URLSearchParams();
    for (const key of report.filters) {
      const value = filters[key]?.trim();
      if (value) params.set(key, value);
    }
    try {
      const response = await fetch(`${reportUrl(category.id, report.type)}/export?${params}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
      });
      if (!response.ok) {
        let message = 'The report export could not be completed.';
        try { const body = await response.json() as Envelope<never>; message = body.error?.message || message; } catch { /* retain safe fallback */ }
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || `hms-${category.id}-${report.type}.csv`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'The report export failed.');
    } finally {
      setExporting(false);
    }
  };

  const setFilter = (key: string, value: string) => setFilters((current) => ({ ...current, [key]: value }));
  const totalPages = result ? Math.max(1, Math.ceil(result.total / pageSize)) : 1;
  const visibleFilters = report?.filters.filter((key) => key !== 'limit' && key !== 'offset') ?? [];

  return <main className="mx-auto w-full max-w-screen-2xl space-y-5 px-4 py-5 sm:px-6 lg:px-8">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-4">
      <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">HMS workspace</p><h1 className="mt-1 text-2xl font-semibold text-slate-950">Reports</h1>
        <p className="mt-1 text-sm text-slate-600">Organization-scoped operational, clinical, finance, and inventory reports.</p>
      </div>
      <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"><span className="text-slate-500">Organization</span><span className="ml-2 font-semibold">{catalog?.organization || shell?.context.organizationName || 'Current organization'}</span></div>
    </header>

    {catalogState === 'loading' && <section className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600" role="status">Loading available reports…</section>}
    {catalogState === 'error' && <section className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" role="alert">{catalogError}</section>}
    {catalogState === 'ready' && catalog && catalog.categories.length === 0 && <section className="rounded-lg border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">Your role does not have access to report categories.</section>}

    {catalogState === 'ready' && catalog && catalog.categories.length > 0 && <>
      <form onSubmit={onGenerate} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Report category</span><select className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm" value={categoryId} onChange={(event) => { const next = catalog.categories.find((item) => item.id === event.target.value); setCategoryId(event.target.value); setReportType(next?.reports[0]?.type || ''); setFilters(dateDefaults(next?.id, next?.reports[0]?.type)); setResult(null); setResultState('idle'); }}>
            {catalog.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Report</span><select className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm" value={reportType} onChange={(event) => { setReportType(event.target.value); setFilters(dateDefaults(categoryId, event.target.value)); setResult(null); setResultState('idle'); }}>
            {category?.reports.map((item) => <option key={item.type} value={item.type}>{item.title}</option>)}
          </select></label>
          {visibleFilters.map((key) => <label key={key} className="grid gap-1 text-xs font-medium text-slate-700"><span>{labelForFilter(key)}</span><input
            className="min-h-10 rounded-md border border-slate-300 px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
            aria-label={labelForFilter(key)}
            type={key === 'from' || key === 'to' ? 'date' : 'text'}
            maxLength={key === 'search' ? 100 : 120}
            value={filters[key] || ''}
            onChange={(event) => setFilter(key, event.target.value)}
            placeholder={['facilityId', 'departmentId', 'providerId', 'supplierId', 'payerId'].includes(key) ? 'Enter authorized record ID' : key === 'search' ? 'Search' : key === 'status' ? 'Any status' : undefined}
          /></label>)}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2"><button type="submit" disabled={!report || resultState === 'loading'} className="min-h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 btn-tone btn-confirm">{resultState === 'loading' ? 'Generating…' : 'Generate report'}</button>
          {result && <button type="button" disabled={exporting} onClick={() => void exportCsv()} className="min-h-10 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 btn-tone btn-secondary">{exporting ? 'Preparing CSV…' : 'Export CSV'}</button>}
          <span className="text-xs text-slate-500">Date reports default to the last 30 days. Result pages contain up to {pageSize} rows.</span>
        </div>
      </form>

      {exportError && <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{exportError}</p>}
      {resultState === 'error' && <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{resultError}</p>}
      {resultState === 'loading' && <section className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600" role="status">Generating {report?.title || 'report'}…</section>}
      {resultState === 'ready' && result && <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3"><div><h2 className="text-base font-semibold text-slate-950">{result.title}</h2><p className="mt-1 text-xs text-slate-500">{result.total.toLocaleString()} matching {result.total === 1 ? 'row' : 'rows'} · {catalog.organization}</p></div><div className="text-xs text-slate-500">Page {Math.floor(page / pageSize) + 1} of {totalPages}</div></header>
        {result.items.length === 0 ? <div className="p-10 text-center text-sm text-slate-600">No rows match these filters.</div> : <div className="overflow-x-auto"><table className="min-w-full divide-y divide-slate-200 text-left text-sm"><thead className="bg-slate-50"><tr>{result.columns.map((column) => <th key={column.key} scope="col" className="whitespace-nowrap px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-600">{column.label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{result.items.map((row, index) => <tr key={`${page}-${index}`} className="hover:bg-slate-50">{result.columns.map((column) => <td key={column.key} className="max-w-[28rem] whitespace-nowrap px-4 py-3 text-slate-700">{formatValue(row[column.key])}</td>)}</tr>)}</tbody></table></div>}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3"><p className="text-xs text-slate-500">Showing {result.total ? page + 1 : 0}–{Math.min(page + pageSize, result.total)} of {result.total}</p><div className="flex gap-2"><button type="button" onClick={() => void generate(Math.max(0, page - pageSize))} disabled={page === 0} className="min-h-9 rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-700 disabled:opacity-50 btn-tone btn-secondary">Previous</button><button type="button" onClick={() => void generate(page + pageSize)} disabled={page + pageSize >= result.total} className="min-h-9 rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-700 disabled:opacity-50 btn-tone btn-secondary">Next</button></div></footer>
      </section>}
    </>}
  </main>;
}
