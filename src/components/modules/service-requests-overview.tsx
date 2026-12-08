'use client';
import { formatMrn } from '@/lib/mrn';
import { RecordLink } from '@/components/ui/record-link';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { humanizeLabel } from '@/lib/labels';

type Workspace = { label: string; href: string } | null;
type Summary = { requestType: string; open: number; overdue: number; closedToday: number; owningWorkspace: Workspace };
type Request = {
  id: string; requestNumber: string; requestType: string; serviceName: string; serviceCode: string | null; status: string; priority: string | null;
  patientId: string; patientName: string | null; patientMrn: string | null; requestedDepartmentName: string | null; performerDepartmentName: string | null;
  requestedByName: string | null; requestedAt: string | null; ageHours: number | null; overdue: boolean; isClosed: boolean; owningWorkspace: Workspace;
};
type Envelope = { success: boolean; data?: { summary: Summary[]; requests: Request[] }; meta?: { total: number; totalPages: number }; error?: { message?: string } };

const STATES = [{ value: 'open', label: 'Open' }, { value: 'overdue', label: 'Overdue (24 h+)' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }];
const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const buttonClass = 'inline-flex min-h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : '—'; }
function age(hours: number | null) { if (hours === null) return '—'; if (hours < 1) return '< 1 h'; if (hours < 48) return `${hours} h`; return `${Math.floor(hours / 24)} d`; }

export function ServiceRequestsOverview() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canRead = permissions.has('service_requests.read');
  const [state, setState] = useState('open');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [page, setPage] = useState(1);
  const [summary, setSummary] = useState<Summary[]>([]);
  const [rows, setRows] = useState<Request[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0 });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const load = useCallback(async (params: URLSearchParams, signal: AbortSignal) => {
    const response = await fetch(`/api/v1/service-requests/overview?${params}`, { headers: { Authorization: `Bearer ${token || ''}` }, cache: 'no-store', signal });
    let body: Envelope;
    try { body = await response.json() as Envelope; } catch { throw new Error('Service requests could not be loaded.'); }
    if (!response.ok || !body.success || !body.data) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again.' : body.error?.message || 'Service requests could not be loaded.');
    return body;
  }, [token]);

  const requestKey = `${state}|${type}|${appliedQ}|${page}|${reload}`;
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    if (!token || !canRead) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ state, page: String(page), limit: '25' });
    if (type) params.set('requestType', type);
    if (appliedQ) params.set('q', appliedQ);
    load(params, controller.signal)
      .then((body) => { setSummary(body.data?.summary ?? []); setRows(body.data?.requests ?? []); setMeta({ total: body.meta?.total ?? 0, totalPages: body.meta?.totalPages ?? 0 }); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Service requests could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedKey(requestKey); });
    return () => controller.abort();
  }, [load, token, canRead, state, type, appliedQ, page, requestKey]);

  if (!canRead) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view service requests.</p>;

  return <DsPage area="clinical" className="space-y-5">
    <DsPageHeader title="Service Requests" description="A read-only view of every order across the hospital. Each department works its requests in its own queue — use the links to go there." icon="clipboard" />

    <section aria-label="Summary by request type" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {summary.length === 0 && !loading ? <p className="text-sm text-slate-500">No service requests recorded.</p> : summary.map((item) => <button key={item.requestType} type="button"
        onClick={() => { setType(type === item.requestType ? '' : item.requestType); setPage(1); }}
        className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-blue-300 ${type === item.requestType ? 'border-blue-600 ring-2 ring-blue-100' : 'border-slate-200'}`}>
        <p className="text-sm font-semibold text-slate-900">{human(item.requestType)}</p>
        <p className="mt-1 text-2xl font-semibold text-slate-950">{item.open} <span className="text-sm font-normal text-slate-500">open</span></p>
        <p className="text-xs text-slate-500">{item.overdue > 0 ? <span className="font-semibold text-rose-700">{item.overdue} overdue</span> : 'None overdue'} · {item.closedToday} closed today</p>
      </button>)}
    </section>

    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Request state">
      {STATES.map((item) => <button key={item.value} type="button" role="tab" aria-selected={state === item.value} onClick={() => { setState(item.value); setPage(1); }}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${state === item.value ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{item.label}</button>)}
    </div>
    <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_auto]" onSubmit={(event) => { event.preventDefault(); setAppliedQ(q.trim()); setPage(1); }}>
      <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">Search</span><input className={inputClass} value={q} onChange={(event) => setQ(event.target.value)} placeholder="Patient, MRN, request number or service" /></label>
      <div className="flex items-end"><button type="submit" className={`${buttonClass} w-full border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 btn-tone btn-view`}>Search</button></div>
    </form>

    <section aria-label="Service request list" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {loading ? <p className="p-6 text-sm text-slate-500">Loading service requests…</p>
        : error ? <div className="p-6"><p role="alert" className="text-sm text-rose-800">{error}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 text-sm font-semibold text-blue-700">Try again</button></div>
        : rows.length === 0 ? <p className="p-6 text-sm text-slate-500">No service requests match these filters.</p>
        : <div className="overflow-x-auto"><table className="w-full min-w-[920px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500"><tr>{['Request', 'Patient', 'From → to', 'Status', 'Age', 'Worked in'].map((heading) => <th key={heading} className="px-4 py-3">{heading}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{rows.map((row) => <tr key={row.id} className="align-top">
              <td className="px-4 py-3"><p className="font-semibold text-slate-900">{row.serviceName}</p><p className="text-xs text-slate-500">{row.requestType === 'surgery' ? <RecordLink kind="surgery" id={row.id}>{row.requestNumber}</RecordLink> : row.requestNumber} · {human(row.requestType)}{row.priority ? ` · ${row.priority}` : ''}</p></td>
              <td className="px-4 py-3"><Link href={`/patients/${encodeURIComponent(row.patientId)}`} className="font-medium text-blue-800 hover:text-blue-950">{row.patientName || 'Patient'}</Link><p className="text-xs text-slate-500">{formatMrn(row.patientMrn)}</p></td>
              <td className="px-4 py-3 text-slate-700">{row.requestedDepartmentName || '—'} → {row.performerDepartmentName || '—'}{row.requestedByName && <p className="text-xs text-slate-500">by {row.requestedByName}</p>}</td>
              <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${row.isClosed ? 'bg-slate-100 text-slate-700' : 'bg-blue-50 text-blue-900'}`}>{human(row.status)}</span></td>
              <td className={`px-4 py-3 ${row.overdue ? 'font-semibold text-rose-700' : 'text-slate-700'}`}>{age(row.ageHours)}{row.overdue ? ' · overdue' : ''}</td>
              <td className="px-4 py-3">{row.owningWorkspace ? <Link href={row.owningWorkspace.href} className="font-semibold text-blue-700 hover:text-blue-900">{row.owningWorkspace.label} →</Link> : <span className="text-xs text-slate-500">No department queue</span>}</td>
            </tr>)}</tbody>
          </table></div>}
      {meta.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
        <span className="text-slate-500">{meta.total} requests · page {page} of {meta.totalPages}</span>
        <span className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Previous</button><button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((value) => value + 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Next</button></span>
      </div>}
    </section>
  </DsPage>;
}
