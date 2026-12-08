'use client';
import { shortNumber } from '@/lib/short-number';
import { formatMrn } from '@/lib/mrn';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { canPerformPatientTransferTransition } from '@/modules/patient-transfers/patient-transfer-action-permission';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { useOpenFromUrl, RecordLink } from '@/components/ui/record-link';

type Transfer = {
  id: string; transferNumber: string; transferType: string; priority: string | null; status: string; reason: string;
  clinicalSummary: string | null; transportRequirements: string | null; patientId: string; patientName: string | null; patientMrn: string | null;
  admissionId: string | null; fromFacilityName: string | null; toFacilityName: string | null; fromDepartmentName: string | null; toDepartmentName: string | null;
  fromBedLabel: string | null; toBedLabel: string | null; externalDestinationName: string | null; requestedByName: string | null;
  requestedAt: string | null; acceptedAt: string | null; departedAt: string | null; arrivedAt: string | null; completedAt: string | null;
  cancelledAt: string | null; cancellationReason: string | null;
};
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; totalPages: number }; error?: { message?: string } };

// Mirrors the server state machine in patient-transfer.service.ts.
const NEXT: Record<string, Array<{ status: string; label: string }>> = {
  requested: [{ status: 'accepted', label: 'Accept' }, { status: 'cancelled', label: 'Cancel' }],
  accepted: [{ status: 'departed', label: 'Mark departed' }, { status: 'cancelled', label: 'Cancel' }],
  departed: [{ status: 'arrived', label: 'Mark arrived' }, { status: 'cancelled', label: 'Cancel' }],
  arrived: [{ status: 'completed', label: 'Complete' }, { status: 'cancelled', label: 'Cancel' }],
};
const TABS = [
  { label: 'Open', status: 'open' }, { label: 'Requested', status: 'requested' }, { label: 'Accepted', status: 'accepted' },
  { label: 'In transit', status: 'departed' }, { label: 'Arrived', status: 'arrived' }, { label: 'Completed', status: 'completed' },
  { label: 'Cancelled', status: 'cancelled' }, { label: 'All', status: '' },
];
const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const buttonClass = 'inline-flex min-h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

async function read<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let result: Envelope<T>;
  try { result = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !result.success || result.data === undefined) {
    if (response.status === 401) throw new Error('Your session has expired. Sign in again to continue.');
    throw new Error(result.error?.message || fallback);
  }
  return result;
}
function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : 'Not recorded'; }
function when(value: string | null | undefined) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? '—' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
}
function from(t: Transfer) { return [t.fromDepartmentName, t.fromBedLabel].filter(Boolean).join(' · ') || t.fromFacilityName || 'Source not recorded'; }
function to(t: Transfer) { return t.externalDestinationName || [t.toDepartmentName, t.toBedLabel].filter(Boolean).join(' · ') || t.toFacilityName || 'Destination not recorded'; }
function StatusBadge({ status }: { status: string }) {
  const tone: Record<string, string> = {
    requested: 'border-amber-200 bg-amber-50 text-amber-900', accepted: 'border-blue-200 bg-blue-50 text-blue-900',
    departed: 'border-violet-200 bg-violet-50 text-violet-900', arrived: 'border-cyan-200 bg-cyan-50 text-cyan-900',
    completed: 'border-emerald-200 bg-emerald-50 text-emerald-900', cancelled: 'border-slate-200 bg-slate-100 text-slate-700',
  };
  return <span className={`inline-flex w-fit items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${tone[status] ?? tone.cancelled}`}>{status === 'departed' ? 'In transit' : human(status)}</span>;
}

export function PatientTransfersWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canRead = permissions.has('patient_transfers.read');

  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Transfer[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0 });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Transfers could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return read<T>(await fetch(path, { ...init, headers, cache: 'no-store' }), fallback);
  }, [token]);

  const requestKey = `${tab}|${appliedQ}|${page}|${reload}`;
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    if (!token || !canRead) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '20' });
    if (TABS[tab].status) params.set('status', TABS[tab].status);
    if (appliedQ) params.set('q', appliedQ);
    api<Transfer[]>(`/api/v1/patient-transfers?${params}`, { signal: controller.signal })
      .then((result) => { setRows(result.data ?? []); setMeta({ total: result.meta?.total ?? 0, totalPages: result.meta?.totalPages ?? 0 }); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Transfers could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedKey(requestKey); });
    return () => controller.abort();
  }, [api, token, canRead, tab, appliedQ, page, reload, requestKey]);

  // Deep link from another page (?open=<id>): open that record even if it is not on this page of the list.
  const [opened, setOpened] = useState<Transfer | null>(null);
  useOpenFromUrl((id) => {
    setSelectedId(id);
    api<Transfer[]>(`/api/v1/patient-transfers?limit=1&id=${encodeURIComponent(id)}`).then((result) => setOpened(result.data?.[0] ?? null)).catch(() => setOpened(null));
  });
  const selected = rows.find((row) => row.id === selectedId) ?? (opened?.id === selectedId ? opened : null);

  if (!canRead) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view patient transfers.</p>;

  return <DsPage area="clinical" className="space-y-5">
    <DsPageHeader title="Patient Transfers" description="Every transfer across the hospital, with patients in transit shown first. Request a new transfer from the patient’s admission." icon="transfer" />
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}
    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Transfer status">
      {TABS.map((item, index) => <button key={item.label} type="button" role="tab" aria-selected={tab === index} onClick={() => { setTab(index); setPage(1); setSelectedId(null); }}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${tab === index ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{item.label}</button>)}
    </div>
    <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_auto]" onSubmit={(event) => { event.preventDefault(); setAppliedQ(q.trim()); setPage(1); }}>
      <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">Search</span><input className={inputClass} value={q} onChange={(event) => setQ(event.target.value)} placeholder="Patient, MRN, transfer number or reason" /></label>
      <div className="flex items-end"><button type="submit" className={`${buttonClass} w-full border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 btn-tone btn-view`}>Search</button></div>
    </form>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
      <section aria-label="Transfer list" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? <p className="p-6 text-sm text-slate-500">Loading transfers…</p>
          : error ? <div className="p-6"><p role="alert" className="text-sm text-rose-800">{error}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 text-sm font-semibold text-blue-700">Try again</button></div>
          : rows.length === 0 ? <p className="p-6 text-sm text-slate-500">No transfers match these filters.</p>
          : <ul className="divide-y divide-slate-100">{rows.map((row) => <li key={row.id}>
              <button type="button" onClick={() => setSelectedId(row.id)} className={`flex w-full flex-col gap-1.5 px-5 py-4 text-left transition hover:bg-slate-50 ${row.id === selectedId ? 'bg-blue-50/60' : ''}`}>
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-950">{row.patientName || 'Patient name not recorded'}</span><span className="text-xs text-slate-500">{formatMrn(row.patientMrn)} · {shortNumber(row.transferNumber)}</span><StatusBadge status={row.status} />{row.priority && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold uppercase text-slate-600">{row.priority}</span>}</span>
                <span className="text-sm text-slate-700">{from(row)} → {to(row)}</span>
                <span className="text-xs text-slate-500">Requested {when(row.requestedAt)}{row.requestedByName ? ` by ${row.requestedByName}` : ''}</span>
              </button>
            </li>)}</ul>}
        {meta.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
          <span className="text-slate-500">{meta.total} transfers · page {page} of {meta.totalPages}</span>
          <span className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Previous</button><button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((value) => value + 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Next</button></span>
        </div>}
      </section>
      <aside aria-label="Transfer details" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-4 lg:self-start"><RevealMarker openKey={selectedId}/>
        {selected ? <TransferDetail key={`${selected.id}:${selected.status}`} transfer={selected} api={api} permissions={permissions}
          onChanged={(message) => { setNotice(message); setReload((value) => value + 1); }} />
          : <p className="text-sm text-slate-500">Select a transfer to see details and the next step.</p>}
      </aside>
    </div>
  </DsPage>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<Envelope<T>>;

function TransferDetail({ transfer, api, permissions, onChanged }: { transfer: Transfer; api: Api; permissions: Set<string>; onChanged: (message: string) => void }) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const steps = NEXT[transfer.status] ?? [];

  async function advance(status: string) {
    if (status === 'cancelled' && !reason.trim()) { setError('Enter the reason for cancellation.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/api/v1/patient-transfers/${encodeURIComponent(transfer.id)}`, {
        method: 'PATCH', body: JSON.stringify(status === 'cancelled' ? { status, cancellationReason: reason.trim() } : { status }),
      }, 'The transfer could not be updated.');
      onChanged(`${shortNumber(transfer.transferNumber)}: ${status === 'departed' ? 'in transit' : human(status).toLowerCase()}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The transfer could not be updated.'); setBusy(false); }
  }

  const timeline: Array<[string, string | null]> = [['Requested', transfer.requestedAt], ['Accepted', transfer.acceptedAt], ['Departed', transfer.departedAt], ['Arrived', transfer.arrivedAt], ['Completed', transfer.completedAt], ['Cancelled', transfer.cancelledAt]];

  return <div className="space-y-4">
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-950"><RecordLink kind="patient" id={transfer.patientId}>{transfer.patientName}</RecordLink></h2><p className="text-sm text-slate-600"><RecordLink kind="patient" id={transfer.patientId}>{formatMrn(transfer.patientMrn)}</RecordLink> · {shortNumber(transfer.transferNumber)}</p></div><StatusBadge status={transfer.status} /></div>
    <dl className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 text-sm">
      <dt className="text-slate-500">From</dt><dd className="text-slate-900">{from(transfer)}</dd>
      <dt className="text-slate-500">To</dt><dd className="text-slate-900">{to(transfer)}</dd>
      <dt className="text-slate-500">Type</dt><dd className="text-slate-900">{human(transfer.transferType)}</dd>
      <dt className="text-slate-500">Transport</dt><dd className="text-slate-900">{transfer.transportRequirements || '—'}</dd>
    </dl>
    <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reason</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{transfer.reason}</p></div>
    {transfer.clinicalSummary && <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Clinical summary</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{transfer.clinicalSummary}</p></div>}
    <ol className="space-y-1 text-sm">{timeline.filter(([, at]) => at).map(([label, at]) => <li key={label} className="flex justify-between gap-3"><span className="text-slate-500">{label}</span><span className="text-slate-900">{when(at)}</span></li>)}</ol>
    {transfer.cancellationReason && <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">Cancelled: {transfer.cancellationReason}</p>}
    {transfer.admissionId && <Link href={`/admissions/${encodeURIComponent(transfer.admissionId)}`} className="inline-block text-sm font-semibold text-blue-700 hover:text-blue-900">Open admission →</Link>}
    {steps.length > 0 && <div className="space-y-3 border-t border-slate-100 pt-4">
      {cancelling ? <>
        <label className="block"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">Reason for cancellation (required)</span><textarea className={`${inputClass} min-h-20 py-2`} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => void advance('cancelled')} className={`${buttonClass} bg-rose-700 text-white hover:bg-rose-800 btn-tone btn-confirm`}>{busy ? 'Saving…' : 'Confirm cancel'}</button><button type="button" disabled={busy} onClick={() => { setCancelling(false); setError(''); }} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-secondary`}>Back</button></div>
      </> : <>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        <div className="flex flex-wrap gap-2">{steps.map((step) => {
          const allowed = canPerformPatientTransferTransition(step.status, permissions);
          const danger = step.status === 'cancelled';
          return <button key={step.status} type="button" disabled={busy || !allowed} title={allowed ? undefined : 'Your role cannot perform this step'}
            onClick={() => { if (danger) { setCancelling(true); setReason(''); setError(''); } else void advance(step.status); }}
            className={`${buttonClass} ${danger ? 'border border-rose-300 bg-white text-rose-800 hover:bg-rose-50' : 'bg-blue-700 text-white hover:bg-blue-800'}`}>{busy && !danger ? 'Saving…' : step.label}</button>;
        })}</div>
      </>}
    </div>}
  </div>;
}
