'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { ClinicalFormDialog, type ClinicalField } from '@/components/modules/clinical-form-dialog';
import { RevealMarker } from '@/components/ui/use-reveal';

type Row = Record<string, unknown>;
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type ListData = { items: Row[]; total: number; limit: number; offset: number };
type DetailData = { supplier: Row; references: Row; history: Row[] };
type Summary = { total: number; active: number; inactive: number; with_expenses: number; referenced_by_inventory: number; referenced_by_purchase_orders: number; referenced_by_goods_receipts: number };
type FormMode = 'create' | 'edit' | null;

function value(row: Row | undefined, key: string, fallback = '—') {
  const candidate = row?.[key];
  return typeof candidate === 'string' || typeof candidate === 'number' ? String(candidate) : fallback;
}

function date(valueToFormat: unknown) {
  if (typeof valueToFormat !== 'string' && !(valueToFormat instanceof Date)) return '—';
  const parsed = new Date(valueToFormat);
  return Number.isNaN(parsed.valueOf()) ? String(valueToFormat) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
}

async function api<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  let payload: Envelope<T>;
  try { payload = await response.json() as Envelope<T>; }
  catch { throw new Error('Suppliers returned an unreadable response.'); }
  if (!response.ok || !payload.success || payload.data === undefined) {
    throw new Error(payload.error?.message || (response.status === 403 ? 'Your role cannot perform this Supplier action.' : 'The Supplier request could not be completed.'));
  }
  return payload.data;
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-900">{title}</h2>{action}</header>
    <div className="p-4">{children}</div>
  </section>;
}

function Status({ status }: { status: string }) {
  const active = status === 'active';
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{status}</span>;
}

const supplierFields: ClinicalField[] = [
  { name: 'code', label: 'Supplier code', help: 'Optional; unique within this organization.' },
  { name: 'name', label: 'Supplier name', required: true },
  { name: 'contactPerson', label: 'Contact person' },
  { name: 'phone', label: 'Phone' },
  { name: 'email', label: 'Email' },
  { name: 'address', label: 'Address', type: 'textarea' },
  { name: 'taxNumber', label: 'Tax number' },
  { name: 'notes', label: 'Internal notes', type: 'textarea' },
];

export function SuppliersWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const permissions = useMemo(() => new Set(shell?.context?.permissions ?? []), [shell?.context?.permissions]);
  const canRead = permissions.has('suppliers.read');
  const canCreate = permissions.has('suppliers.create');
  const canUpdate = permissions.has('suppliers.update');
  const canActivate = permissions.has('suppliers.activate');
  const canDeactivate = permissions.has('suppliers.deactivate');
  const [list, setList] = useState<ListData>({ items: [], total: 0, limit: 25, offset: 0 });
  const [summary, setSummary] = useState<Summary | null>(null);
  const [detail, setDetail] = useState<DetailData | null>(null);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [formMode, setFormMode] = useState<FormMode>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = useCallback(() => setRefresh((current) => current + 1), []);

  useEffect(() => {
    if (!token || !canRead) return;
    let live = true;
    const load = async () => {
      setState('loading');
      setError('');
      const params = new URLSearchParams({ limit: '25', offset: String(offset) });
      if (appliedSearch) params.set('search', appliedSearch);
      if (status) params.set('status', status);
      try {
        const [page, metrics] = await Promise.all([
          api<ListData>(token, `/api/v1/suppliers?${params}`),
          api<Summary>(token, '/api/v1/suppliers/summary'),
        ]);
        if (!live) return;
        setList(page);
        setSummary(metrics);
        setState('ready');
      } catch (cause) {
        if (!live) return;
        setError(cause instanceof Error ? cause.message : 'Suppliers could not be loaded.');
        setState('error');
      }
    };
    void load();
    return () => { live = false; };
  }, [token, canRead, appliedSearch, status, offset, refresh]);

  const openDetail = async (row: Row) => {
    setActionError('');
    try {
      setDetail(await api<DetailData>(token, `/api/v1/suppliers/${encodeURIComponent(value(row, 'id', ''))}`));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Supplier details could not be loaded.');
    }
  };

  const saveSupplier = async (values: Record<string, string | boolean | number>) => {
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const isEditing = formMode === 'edit' && detail?.supplier;
      const url = isEditing ? `/api/v1/suppliers/${encodeURIComponent(value(detail.supplier, 'id', ''))}` : '/api/v1/suppliers';
      const saved = await api<Row>(token, url, { method: isEditing ? 'PATCH' : 'POST', body: JSON.stringify(values) });
      const supplierId = value(saved, 'id', '');
      setDetail(await api<DetailData>(token, `/api/v1/suppliers/${encodeURIComponent(supplierId)}`));
      setFormMode(null);
      setNotice(isEditing ? 'Supplier information updated.' : 'Supplier created.');
      reload();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Supplier could not be saved.';
      setActionError(message);
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (next: 'activate' | 'deactivate') => {
    if (!detail) return;
    const name = value(detail.supplier, 'name', 'this supplier');
    const prompt = next === 'deactivate'
      ? `Deactivate ${name}? Historical Expense and Inventory references will remain intact.`
      : `Activate ${name} so it can be selected for new transactions?`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await api<Row>(token, `/api/v1/suppliers/${encodeURIComponent(value(detail.supplier, 'id', ''))}/actions/${next}`, { method: 'POST', body: '{}' });
      await openDetail(detail.supplier);
      setNotice(next === 'activate' ? 'Supplier activated.' : 'Supplier deactivated. Historical references were preserved.');
      reload();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Supplier status could not be changed.');
    } finally {
      setBusy(false);
    }
  };

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setOffset(0);
    setAppliedSearch(search.trim());
  };

  const editValues = detail ? {
    code: detail.supplier.code,
    name: detail.supplier.name,
    contactPerson: detail.supplier.contact_person,
    phone: detail.supplier.phone,
    email: detail.supplier.email,
    address: detail.supplier.address,
    taxNumber: detail.supplier.tax_number,
    notes: detail.supplier.notes,
  } : {};

  if (!canRead) return <main className="mx-auto max-w-4xl p-6"><div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your role does not have permission to read Suppliers.</div></main>;

  return <main className="mx-auto max-w-[1500px] space-y-5 p-4 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">Operations / Directory</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">Suppliers</h1><p className="mt-1 max-w-2xl text-sm text-slate-600">Manage organization-scoped supplier details while retaining references in financial and inventory history.</p></div>
      {canCreate && <button type="button" onClick={() => { setActionError(''); setFormMode('create'); }} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">Add supplier</button>}
    </header>

    {summary && <section aria-label="Supplier summary" className="grid gap-3 sm:grid-cols-3">
      {([['Total suppliers', summary.total], ['Active', summary.active], ['Inactive', summary.inactive]] as const).map(([label, count]) => <article key={label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"><p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{count}</p></article>)}
    </section>}

    {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{notice}</p>}
    {actionError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">{actionError}</p>}

    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Panel title="Supplier directory" action={<span className="text-xs text-slate-500">{list.total} records</span>}>
        <form onSubmit={submitSearch} className="mb-4 flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor="supplier-search">Search suppliers</label>
          <input id="supplier-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search code, name, contact, phone, email or tax number" className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" />
          <label className="sr-only" htmlFor="supplier-status">Filter by status</label>
          <select id="supplier-status" value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0); }} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700"><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select>
          <button type="submit" className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-view">Search</button>
        </form>
        {error && <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        {state === 'loading' ? <div className="py-12 text-center text-sm text-slate-500">Loading suppliers…</div> : list.items.length === 0 ? <div className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center"><p className="text-sm font-semibold text-slate-800">No suppliers found</p><p className="mt-1 text-sm text-slate-500">Create a supplier or adjust the search and status filters.</p></div> : <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b text-xs uppercase tracking-wide text-slate-500">{['Code', 'Supplier', 'Contact person', 'Phone', 'Email', 'Tax number', 'Status', 'Updated'].map((heading) => <th key={heading} className="px-3 py-2 font-semibold">{heading}</th>)}</tr></thead>
            <tbody>{list.items.map((row) => <tr key={value(row, 'id')} className="border-b border-slate-100 hover:bg-slate-50">
              <td className="px-3 py-3 text-slate-600">{value(row, 'code')}</td>
              <td className="px-3 py-3"><button type="button" onClick={() => void openDetail(row)} className="font-semibold text-blue-800 hover:underline">{value(row, 'name')}</button></td>
              <td className="px-3 py-3 text-slate-700">{value(row, 'contact_person')}</td><td className="px-3 py-3 text-slate-700">{value(row, 'phone')}</td><td className="px-3 py-3 text-slate-700">{value(row, 'email')}</td><td className="px-3 py-3 text-slate-700">{value(row, 'tax_number')}</td>
              <td className="px-3 py-3"><Status status={value(row, 'status', 'unknown')} /></td><td className="px-3 py-3 text-slate-600">{date(row.updated_at)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        <footer className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
          <span>{list.total === 0 ? '0 results' : `Showing ${offset + 1}–${Math.min(offset + list.items.length, list.total)} of ${list.total}`}</span>
          <div className="flex gap-2"><button type="button" disabled={offset === 0 || state === 'loading'} onClick={() => setOffset((current) => Math.max(0, current - 25))} className="min-h-8 rounded-md border border-slate-300 px-3 font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Previous</button><button type="button" disabled={offset + list.items.length >= list.total || state === 'loading'} onClick={() => setOffset((current) => current + 25)} className="min-h-8 rounded-md border border-slate-300 px-3 font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Next</button></div>
        </footer>
      </Panel>

      <Panel title="Supplier details" action={detail && <Status status={value(detail.supplier, 'status', 'unknown')} />}>
        <RevealMarker openKey={detail ? value(detail.supplier, 'id', '') : null}/>{!detail ? <p className="text-sm text-slate-500">Select a supplier to view contact, transaction references and audit history.</p> : <div className="space-y-4">
          <div><h3 className="text-lg font-semibold text-slate-950">{value(detail.supplier, 'name')}</h3><p className="mt-1 text-sm text-slate-500">{value(detail.supplier, 'code', 'No supplier code')}</p></div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
            <div><dt className="text-xs text-slate-500">Contact person</dt><dd className="mt-0.5 text-slate-800">{value(detail.supplier, 'contact_person')}</dd></div>
            <div><dt className="text-xs text-slate-500">Phone</dt><dd className="mt-0.5 break-words text-slate-800">{value(detail.supplier, 'phone')}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-slate-500">Email</dt><dd className="mt-0.5 break-words text-slate-800">{value(detail.supplier, 'email')}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-slate-500">Address</dt><dd className="mt-0.5 whitespace-pre-wrap text-slate-800">{value(detail.supplier, 'address')}</dd></div>
            <div><dt className="text-xs text-slate-500">Tax number</dt><dd className="mt-0.5 text-slate-800">{value(detail.supplier, 'tax_number')}</dd></div>
            <div><dt className="text-xs text-slate-500">Notes</dt><dd className="mt-0.5 whitespace-pre-wrap text-slate-800">{value(detail.supplier, 'notes')}</dd></div>
            <div><dt className="text-xs text-slate-500">Created</dt><dd className="mt-0.5 text-slate-800">{date(detail.supplier.created_at)}</dd></div>
            <div><dt className="text-xs text-slate-500">Created by</dt><dd className="mt-0.5 text-slate-800">{value(detail.supplier, 'created_by_name')}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-slate-500">Last updated</dt><dd className="mt-0.5 text-slate-800">{date(detail.supplier.updated_at)}{detail.supplier.updated_by_name ? ` · ${String(detail.supplier.updated_by_name)}` : ''}</dd></div>
          </dl>
          <div className="rounded-lg bg-slate-50 p-3"><h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Historical references</h4><dl className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-700">
            {([['Expenses', 'expenses'], ['Inventory batches', 'inventory_batches'], ['Purchase orders', 'purchase_orders'], ['Goods receipts', 'goods_receipts']] as const).map(([label, key]) => <div key={key} className="flex justify-between gap-2"><dt>{label}</dt><dd className="font-semibold tabular-nums">{value(detail.references, key, '0')}</dd></div>)}
          </dl></div>
          {(canUpdate || (value(detail.supplier, 'status') === 'active' ? canDeactivate : canActivate)) && <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {canUpdate && <button type="button" onClick={() => { setActionError(''); setFormMode('edit'); }} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-view">Edit details</button>}
            {value(detail.supplier, 'status') === 'active' && canDeactivate && <button type="button" disabled={busy} onClick={() => void changeStatus('deactivate')} className="min-h-9 rounded-lg border border-amber-200 bg-amber-50 px-3 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 btn-tone btn-danger">Deactivate</button>}
            {value(detail.supplier, 'status') === 'inactive' && canActivate && <button type="button" disabled={busy} onClick={() => void changeStatus('activate')} className="min-h-9 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-sm font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 btn-tone btn-confirm">Activate</button>}
          </div>}
          <div><h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Recent activity</h4>{detail.history.length === 0 ? <p className="mt-2 text-xs text-slate-500">No activity has been recorded.</p> : <ol className="mt-2 space-y-2">{detail.history.map((entry, index) => <li key={`${value(entry, 'action')}-${index}`} className="border-l-2 border-slate-200 pl-3 text-xs"><p className="font-semibold text-slate-800">{value(entry, 'action').replaceAll('.', ' ')}</p><p className="mt-0.5 text-slate-500">{date(entry.occurred_at)}{entry.actor_name ? ` · ${String(entry.actor_name)}` : ''}</p></li>)}</ol>}</div>
        </div>}
      </Panel>
    </div>

    {formMode && <ClinicalFormDialog title={formMode === 'create' ? 'Add supplier' : 'Edit supplier'} description="Supplier records belong to your active organization. Status changes use explicit actions." fields={supplierFields} initialValues={formMode === 'edit' ? editValues : {}} submitLabel={formMode === 'create' ? 'Create supplier' : 'Save changes'} busy={busy} error={actionError} onClose={() => setFormMode(null)} onSubmit={saveSupplier} />}
  </main>;
}
