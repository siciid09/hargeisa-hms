'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { humanizeLabel } from '@/lib/labels';

type Ticket = {
  id: string; title: string; description: string; category: string; priority: string; status: string;
  version: number; facilityId: string | null; facilityName: string | null; departmentId: string | null;
  departmentName: string | null; requesterName: string; assigneeName: string | null;
  resolutionSummary: string | null; createdAt: string; updatedAt: string; capabilities?: Record<string, boolean>;
};
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Options = {
  facilities: Array<{ id: string; name: string }>;
  departments: Array<{ id: string; facilityId: string; name: string }>;
  categories: string[]; priorities: string[]; statuses: string[]; canCreateWithoutScope: boolean;
};
type TicketPage = { items: Ticket[]; total: number };
type HistoryEntry = {
  id: string; version: number; action: string; toStatus: string; actorName: string;
  previousAssigneeName: string | null; assigneeName: string | null; reason: string | null; occurredAt: string;
};
type Assignee = { id: string; displayName: string };

const primary = 'inline-flex min-h-9 items-center justify-center rounded-lg bg-blue-700 px-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50';
const secondary = 'inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const input = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';

function label(value: unknown) { return humanizeLabel(String(value ?? ''), ''); }
function when(value: unknown) {
  const date = value ? new Date(String(value)) : null;
  return date && !Number.isNaN(date.valueOf()) ? date.toLocaleString('en-GB') : '—';
}
async function request<T>(token: string, path: string, options: { method?: string; body?: unknown; key?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.key) headers['Idempotency-Key'] = options.key;
  const response = await fetch(path, {
    method: options.method ?? 'GET', headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body), cache: 'no-store',
  });
  const envelope = await response.json() as Envelope<T>;
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    throw new Error(envelope.error?.message ?? 'The Support request could not be completed.');
  }
  return envelope.data;
}

export function SupportHelpdeskWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const [options, setOptions] = useState<Options | null>(null);
  const [page, setPage] = useState<TicketPage | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [filterAssignees, setFilterAssignees] = useState<Assignee[]>([]);
  const [filters, setFilters] = useState({ search: '', status: '', priority: '', category: '', facilityId: '', departmentId: '', assignedStaffId: '' });
  const [form, setForm] = useState({ facilityId: '', departmentId: '', category: 'it_support', priority: 'normal', title: '', description: '' });
  const [showForm, setShowForm] = useState(false);
  const [assigneeId, setAssigneeId] = useState('');
  const [reason, setReason] = useState('');
  const [resolution, setResolution] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value); });
    params.set('limit', '50');
    return params.toString();
  }, [filters]);

  const reloadDetail = useCallback(async (id: string) => {
    if (!token || !id) return;
    try {
      const encoded = encodeURIComponent(id);
      const [current, events] = await Promise.all([
        request<Ticket>(token, '/api/v1/support/tickets/' + encoded),
        request<HistoryEntry[]>(token, '/api/v1/support/tickets/' + encoded + '/history'),
      ]);
      setTicket(current);
      setHistory(events);
      if (!current.capabilities?.assign && !current.capabilities?.reassign) {
        setAssignees([]);
        setAssigneeId('');
        return;
      }
      const params = new URLSearchParams();
      if (current.facilityId) params.set('facilityId', current.facilityId);
      if (current.departmentId) params.set('departmentId', current.departmentId);
      const people = await request<Assignee[]>(token, '/api/v1/support/assignees?' + params.toString()).catch((cause) => {
        setError(cause instanceof Error ? cause.message : 'Authorized Support assignees could not be loaded.');
        return [];
      });
      setAssignees(people);
      setAssigneeId((value) => value && people.some((person) => person.id === value) ? value : people[0]?.id ?? '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The Support ticket could not be loaded.');
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void request<Options>(token, '/api/v1/support/options').then((value) => { if (active) setOptions(value); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Support options could not be loaded.'); });
    return () => { active = false; };
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void request<TicketPage>(token, '/api/v1/support/tickets?' + query).then((value) => { if (active) setPage(value); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Support tickets could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, query, refresh]);

  useEffect(() => {
    if (!token) return;
    if (!filters.facilityId && !filters.departmentId) {
      return;
    }
    const params = new URLSearchParams();
    if (filters.facilityId) params.set('facilityId', filters.facilityId);
    if (filters.departmentId) params.set('departmentId', filters.departmentId);
    void request<Assignee[]>(token, '/api/v1/support/assignees?' + params.toString()).then(setFilterAssignees).catch((cause) => {
      setFilterAssignees([]);
      setError(cause instanceof Error ? cause.message : 'Authorized Support assignees could not be loaded.');
    });
  }, [token, filters.facilityId, filters.departmentId]);

  useEffect(() => {
    if (!selectedId) return;
    const id = selectedId;
    void Promise.resolve().then(() => reloadDetail(id));
  }, [selectedId, reloadDetail]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const created = await request<Ticket>(token, '/api/v1/support/tickets', {
        method: 'POST', key: crypto.randomUUID(),
        body: { ...form, facilityId: form.facilityId || null, departmentId: form.departmentId || null },
      });
      setShowForm(false);
      setForm((value) => ({ ...value, title: '', description: '' }));
      setSelectedId(created.id);
      setRefresh((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The Support request could not be created.'); }
    finally { setBusy(false); }
  }

  async function act(action: string, details: Record<string, unknown> = {}) {
    if (!ticket) return;
    setBusy(true); setError('');
    try {
      await request<Ticket>(token, '/api/v1/support/tickets/' + encodeURIComponent(ticket.id) + '/actions/' + action, {
        method: 'POST', key: crypto.randomUUID(), body: { expectedVersion: ticket.version, ...details },
      });
      setReason(''); setResolution('');
      await reloadDetail(ticket.id);
      setRefresh((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The Support action could not be completed.'); }
    finally { setBusy(false); }
  }

  const categories = options?.categories ?? ['it_support','application_problem','account_access','hardware_software','system_problem','general_support'];
  const priorities = options?.priorities ?? ['low','normal','high','urgent'];
  const statuses = options?.statuses ?? ['open','triaged','assigned','in_progress','waiting','resolved','closed','cancelled'];
  const createAllowed = Boolean(options?.canCreateWithoutScope || options?.facilities.length || options?.departments.length);
  const createDepartments = (options?.departments ?? []).filter((item) => !form.facilityId || item.facilityId === form.facilityId);
  const filterDepartments = (options?.departments ?? []).filter((item) => !filters.facilityId || item.facilityId === filters.facilityId);
  const visibleFilterAssignees = filters.facilityId || filters.departmentId ? filterAssignees : [];
  const can = (name: string) => ticket?.capabilities?.[name] === true;

  return <main className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
    <header className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div><p className="text-xs font-semibold uppercase tracking-[.13em] text-blue-700">System · Internal operations</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Support / Helpdesk</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Report application, account, and internal IT support needs for {shell?.context.organizationName || 'your hospital'}.</p>
      </div>
      {createAllowed && <button type="button" className={`${primary} btn-tone btn-confirm`} onClick={() => setShowForm((value) => !value)}>{showForm ? 'Hide request form' : 'Create support ticket'}</button>}
    </header>
    {error && <div role="alert" className="flex justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><span>{error}</span><button type="button" onClick={() => setError('')} className="font-semibold">Dismiss</button></div>}

    {showForm && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold text-slate-950">New support request</h2>
      <p className="mt-1 text-sm text-slate-600">Do not include patient details. Clinical incidents, equipment maintenance, and housekeeping tasks stay in their specialist workflows.</p>
      <form onSubmit={(event) => void submit(event)} className="mt-4 grid gap-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">Category<select className={input} value={form.category} onChange={(e) => setForm((v) => ({ ...v, category: e.target.value }))}>{categories.map((v) => <option key={v} value={v}>{label(v)}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Priority<select className={input} value={form.priority} onChange={(e) => setForm((v) => ({ ...v, priority: e.target.value }))}>{priorities.map((v) => <option key={v} value={v}>{label(v)}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Facility · optional<select className={input} value={form.facilityId} onChange={(e) => setForm((v) => ({ ...v, facilityId: e.target.value, departmentId: '' }))}><option value="">No facility scope</option>{(options?.facilities ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Department · optional<select className={input} disabled={!form.facilityId} value={form.departmentId} onChange={(e) => setForm((v) => ({ ...v, departmentId: e.target.value }))}><option value="">No department scope</option>{createDepartments.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium md:col-span-2">Title<input required minLength={3} maxLength={180} className={input} value={form.title} onChange={(e) => setForm((v) => ({ ...v, title: e.target.value }))} placeholder="Briefly describe the issue" /></label>
        <label className="grid gap-1 text-sm font-medium md:col-span-2">Description<textarea required minLength={3} maxLength={4000} rows={4} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.description} onChange={(e) => setForm((v) => ({ ...v, description: e.target.value }))} placeholder="Include the page or system, what happened, and steps to reproduce." /></label>
        <div className="flex justify-end gap-2 md:col-span-2"><button type="button" className={`${secondary} btn-tone btn-danger`} onClick={() => setShowForm(false)}>Cancel</button><button className={`${primary} btn-tone btn-confirm`} disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</button></div>
      </form>
    </section>}

    <section className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(360px,.8fr)]">
      <div className="space-y-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Support ticket filters">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <input className={input + ' sm:col-span-2'} value={filters.search} onChange={(e) => setFilters((v) => ({ ...v, search: e.target.value }))} placeholder="Search title or description" aria-label="Search tickets" />
            <select className={input} value={filters.status} onChange={(e) => setFilters((v) => ({ ...v, status: e.target.value }))} aria-label="Filter by status"><option value="">All statuses</option>{statuses.map((v) => <option key={v} value={v}>{label(v)}</option>)}</select>
            <select className={input} value={filters.priority} onChange={(e) => setFilters((v) => ({ ...v, priority: e.target.value }))} aria-label="Filter by priority"><option value="">All priorities</option>{priorities.map((v) => <option key={v} value={v}>{label(v)}</option>)}</select>
            <select className={input} value={filters.category} onChange={(e) => setFilters((v) => ({ ...v, category: e.target.value }))} aria-label="Filter by category"><option value="">All categories</option>{categories.map((v) => <option key={v} value={v}>{label(v)}</option>)}</select>
            <select className={input} value={filters.facilityId} onChange={(e) => setFilters((v) => ({ ...v, facilityId: e.target.value, departmentId: '', assignedStaffId: '' }))} aria-label="Filter by facility"><option value="">All facilities</option>{(options?.facilities ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
            <select className={input} value={filters.departmentId} onChange={(e) => setFilters((v) => ({ ...v, departmentId: e.target.value }))} aria-label="Filter by department"><option value="">All departments</option>{filterDepartments.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
            <select className={input} value={filters.assignedStaffId} onChange={(e) => setFilters((v) => ({ ...v, assignedStaffId: e.target.value }))} aria-label="Filter by assignee"><option value="">All assignees</option>{visibleFilterAssignees.map((v) => <option key={v.id} value={v.id}>{v.displayName}</option>)}</select>
          </div>
        </section>
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="Support ticket list">
          <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3"><div><h2 className="font-semibold">Tickets</h2><p className="text-xs text-slate-500">{page?.total ?? 0} matching requests</p></div><button className={`${secondary} btn-tone btn-secondary`} type="button" onClick={() => setRefresh((v) => v + 1)}>Refresh</button></header>
          {loading ? <p className="p-6 text-sm text-slate-500">Loading support tickets…</p> : !page?.items.length
            ? <div className="p-8 text-center"><p className="font-medium">No support tickets found</p><p className="mt-1 text-sm text-slate-500">Change the filters or create a new request.</p></div>
            : <ul className="divide-y divide-slate-100">{page.items.map((row) => <li key={row.id}><button type="button" onClick={() => setSelectedId(row.id)} className={'w-full px-4 py-4 text-left transition hover:bg-slate-50 ' + (selectedId === row.id ? 'bg-blue-50' : '')}>
              <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="truncate font-semibold text-slate-900">{row.title}</p><p className="mt-1 text-xs text-slate-500">{label(row.category)} · {row.facilityName || 'No facility'} · {when(row.createdAt)}</p></div><div className="flex gap-2"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">{label(row.status)}</span><span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs text-amber-800">{label(row.priority)}</span></div></div>
              <p className="mt-2 line-clamp-2 text-sm text-slate-600">{row.description}</p><p className="mt-2 text-xs text-slate-500">Requester: {row.requesterName || 'Staff'} · Assignee: {row.assigneeName || 'Unassigned'} · v{row.version}</p>
            </button></li>)}</ul>}
        </section>
      </div>

      <aside className="space-y-4">
        {!ticket ? <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center"><h2 className="font-semibold">Ticket detail</h2><p className="mt-2 text-sm text-slate-500">Select a ticket to review its status, actions, and history.</p></section> : <>
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <header className="flex items-start justify-between gap-3"><div><p className="text-xs uppercase tracking-wide text-slate-500">Ticket · v{ticket.version}</p><h2 className="mt-1 text-lg font-semibold">{ticket.title}</h2></div><span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800">{label(ticket.status)}</span></header>
            <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">{ticket.description}</p>
            <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-sm">
              <div><dt className="text-xs text-slate-500">Category</dt><dd>{label(ticket.category)}</dd></div><div><dt className="text-xs text-slate-500">Priority</dt><dd>{label(ticket.priority)}</dd></div>
              <div><dt className="text-xs text-slate-500">Facility</dt><dd>{ticket.facilityName || 'Not scoped'}</dd></div><div><dt className="text-xs text-slate-500">Department</dt><dd>{ticket.departmentName || 'Not scoped'}</dd></div>
              <div><dt className="text-xs text-slate-500">Requester</dt><dd>{ticket.requesterName || 'Staff'}</dd></div><div><dt className="text-xs text-slate-500">Assignee</dt><dd>{ticket.assigneeName || 'Unassigned'}</dd></div>
              <div><dt className="text-xs text-slate-500">Created</dt><dd>{when(ticket.createdAt)}</dd></div><div><dt className="text-xs text-slate-500">Updated</dt><dd>{when(ticket.updatedAt)}</dd></div>
            </dl>
            {ticket.resolutionSummary && <div className="rounded-lg bg-emerald-50 p-3"><p className="text-xs font-semibold uppercase text-emerald-800">Resolution</p><p className="mt-1 whitespace-pre-wrap text-sm">{ticket.resolutionSummary}</p></div>}
            <div className="space-y-3 border-t border-slate-100 pt-4">
              {(can('assign') || can('reassign')) && <div className="flex gap-2"><select className={input} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} aria-label="Choose Support assignee"><option value="">Choose authorized Support staff</option>{assignees.map((v) => <option key={v.id} value={v.id}>{v.displayName}</option>)}</select>{can('assign') && <button className={`${primary} btn-tone btn-confirm`} disabled={busy || !assigneeId} onClick={() => void act('assign', { staffId: assigneeId })}>Assign</button>}{can('reassign') && <button className={secondary} disabled={busy || !assigneeId} onClick={() => void act('reassign', { staffId: assigneeId })}>Reassign</button>}</div>}
              {(can('wait') || can('cancel') || can('resume')) && <label className="grid gap-1 text-xs font-medium text-slate-600">Action reason<input className={input} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} placeholder="Required for waiting or cancellation" /></label>}
              {can('resolve') && <label className="grid gap-1 text-xs font-medium text-slate-600">Resolution summary<textarea className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" rows={3} maxLength={2000} value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="Describe the resolution" /></label>}
              <div className="flex flex-wrap gap-2">
                {can('triage') && <button className={primary} disabled={busy} onClick={() => void act('triage')}>Triage</button>}
                {can('start') && <button className={`${primary} btn-tone btn-confirm`} disabled={busy} onClick={() => void act('start')}>Start work</button>}
                {can('wait') && <button className={secondary} disabled={busy || reason.trim().length < 2} onClick={() => void act('wait', { reason: reason.trim() })}>Move to waiting</button>}
                {can('resume') && <button className={primary} disabled={busy} onClick={() => void act('resume', reason.trim() ? { reason: reason.trim() } : {})}>Resume work</button>}
                {can('resolve') && <button className={`${primary} btn-tone btn-confirm`} disabled={busy || resolution.trim().length < 2} onClick={() => void act('resolve', { resolutionSummary: resolution.trim() })}>Resolve</button>}
                {can('close') && <button className={`${primary} btn-tone btn-secondary`} disabled={busy} onClick={() => void act('close')}>Close ticket</button>}
                {can('cancel') && <button className={secondary + ' text-rose-700'} disabled={busy || reason.trim().length < 2} onClick={() => void act('cancel', { reason: reason.trim() })}>Cancel ticket</button>}
              </div>
            </div>
          </section>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h3 className="font-semibold">Workflow history</h3>
            {!history.length ? <p className="mt-3 text-sm text-slate-500">No history is available.</p> : <ol className="mt-4 space-y-4">{history.map((entry) => <li key={entry.id} className="relative border-l-2 border-blue-100 pl-4">
              <span className="absolute -left-[5px] top-1 h-2 w-2 rounded-full bg-blue-600" /><p className="text-sm font-medium">{label(entry.action)} · {label(entry.toStatus)}</p>
              <p className="mt-1 text-xs text-slate-500">{entry.actorName || 'Staff'} · {when(entry.occurredAt)} · v{entry.version}</p>
              {(entry.action === 'assigned' || entry.action === 'reassigned') && <p className="mt-1 text-xs text-slate-600">{entry.previousAssigneeName ? entry.previousAssigneeName + ' → ' : ''}{entry.assigneeName || 'Unassigned'}</p>}
              {entry.reason && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{entry.reason}</p>}
            </li>)}</ol>}
          </section>
        </>}
      </aside>
    </section>
  </main>;
}
