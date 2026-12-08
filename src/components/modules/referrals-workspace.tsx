'use client';
import { formatMrn } from '@/lib/mrn';
import { DsPage, DsPageHeader, DsFlow } from '@/components/ui/ds';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import {
  REFERRAL_ACTION_RULES,
  availableReferralActions,
  type ReferralAction,
} from '@/modules/referrals/referral.workflow';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { useOpenFromUrl, RecordLink } from '@/components/ui/record-link';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { REFERRAL_TYPES } from '@/lib/form-options';
import { realTextProblem } from '@/lib/real-text';

type Referral = {
  id: string; patientId: string; patientName?: string | null; patientMrn?: string | null;
  encounterId: string | null; referralType: string | null; fromDepartmentId: string | null; toDepartmentId: string | null;
  fromDepartmentName?: string | null; toDepartmentName?: string | null; toOrganizationName: string | null;
  reason: string; priority: string | null; status: string; referredAt: string; acceptedAt: string | null;
  completedAt: string | null; notes: string | null;
};
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Department = { id: string; name: string; facilityName?: string | null };
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; page: number; limit: number; totalPages: number }; error?: { message?: string } };

const STATUS_TABS: Array<{ value: string; label: string }> = [
  { value: 'open', label: 'Open' }, { value: 'requested', label: 'Requested' }, { value: 'accepted', label: 'Accepted' },
  { value: 'completed', label: 'Completed' }, { value: 'declined', label: 'Declined' }, { value: 'cancelled', label: 'Cancelled' }, { value: '', label: 'All' },
];
const PRIORITIES = ['routine', 'urgent', 'emergency'];
const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const buttonClass = 'inline-flex min-h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

async function read<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let result: Envelope<T>;
  try { result = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !result.success || result.data === undefined) {
    if (response.status === 401) throw new Error('Your session has expired. Sign in again to continue.');
    if (response.status === 403) throw new Error(result.error?.message || 'Your account does not have permission for this action.');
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
function patientLabel(patient: Patient) { return patient.preferred_name?.trim() || [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' '); }
function destination(row: Referral) { return row.toDepartmentName || row.toOrganizationName || 'Destination not recorded'; }

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>{children}</label>;
}
function StatusBadge({ status }: { status: string }) {
  const tone: Record<string, string> = {
    requested: 'border-amber-200 bg-amber-50 text-amber-900', accepted: 'border-blue-200 bg-blue-50 text-blue-900',
    completed: 'border-emerald-200 bg-emerald-50 text-emerald-900', declined: 'border-rose-200 bg-rose-50 text-rose-900',
    cancelled: 'border-slate-200 bg-slate-100 text-slate-700',
  };
  return <span className={`inline-flex w-fit items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${tone[status] ?? tone.cancelled}`}>{human(status)}</span>;
}
function PriorityBadge({ priority }: { priority: string | null }) {
  if (!priority) return null;
  const urgent = priority === 'urgent' || priority === 'emergency';
  return <span className={`inline-flex w-fit items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${urgent ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-600'}`}>{human(priority)}</span>;
}

export function ReferralsWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canRead = permissions.has('referrals.read');
  const canCreate = permissions.has('referrals.create') && permissions.has('patients.read');
  const canDo = useCallback((action: ReferralAction) => permissions.has(REFERRAL_ACTION_RULES[action].permission), [permissions]);

  const [status, setStatus] = useState('open');
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [priority, setPriority] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Referral[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0 });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<ReferralAction | null>(null);
  const [reason, setReason] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Referrals could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return read<T>(await fetch(path, { ...init, headers, cache: 'no-store' }), fallback);
  }, [token]);

  // Loading is derived: the list is "loading" until the response for the current
  // filter combination (requestKey) has arrived.
  const requestKey = `${status}|${priority}|${appliedQ}|${page}|${reload}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    if (!token || !canRead) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '20' });
    if (status) params.set('status', status);
    if (priority) params.set('priority', priority);
    if (appliedQ) params.set('q', appliedQ);
    api<Referral[]>(`/api/v1/referrals?${params}`, { signal: controller.signal })
      .then((result) => { setRows(result.data ?? []); setMeta({ total: result.meta?.total ?? 0, totalPages: result.meta?.totalPages ?? 0 }); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Referrals could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedKey(requestKey); });
    return () => controller.abort();
  }, [api, token, canRead, status, priority, appliedQ, page, reload, requestKey]);

  // Deep link from another page (?open=<id>): open that record even if it is not on this page of the list.
  const [opened, setOpened] = useState<Referral | null>(null);
  useOpenFromUrl((id) => {
    setSelectedId(id);
    api<Referral[]>(`/api/v1/referrals?limit=1&id=${encodeURIComponent(id)}`).then((result) => setOpened(result.data?.[0] ?? null)).catch(() => setOpened(null));
  });
  const selected = rows.find((row) => row.id === selectedId) ?? (opened?.id === selectedId ? opened : null);

  async function runAction(row: Referral, action: ReferralAction) {
    const rule = REFERRAL_ACTION_RULES[action];
    if (rule.reasonRequired && !reason.trim()) { setActionError(`Enter a reason to ${action} this referral.`); return; }
    setBusy(true); setActionError('');
    try {
      await api<Referral>(`/api/v1/referrals/${encodeURIComponent(row.id)}/actions/${action}`, {
        method: 'POST', body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}),
      }, 'The referral could not be updated.');
      setNotice(`Referral for ${row.patientName || 'patient'} ${rule.to}.`);
      setPending(null); setReason(''); setReload((value) => value + 1);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'The referral could not be updated.');
      if (cause instanceof Error && /changed by someone else|cannot be/.test(cause.message)) setReload((value) => value + 1);
    } finally { setBusy(false); }
  }

  if (!canRead) {
    return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view referrals.</p>;
  }

  return <DsPage area="clinical" className="space-y-5">
    <DsPageHeader title="Referrals" description="Track referrals from request to completion. Accept or decline incoming requests, then complete them once the patient has been seen." icon="share" actions={<>{canCreate && <button type="button" onClick={() => setCreateOpen(true)} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>New referral</button>}</>} />

    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}

    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Referral status">
      {STATUS_TABS.map((tab) => <button key={tab.label} type="button" role="tab" aria-selected={status === tab.value}
        onClick={() => { setStatus(tab.value); setPage(1); setSelectedId(null); }}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${status === tab.value ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{tab.label}</button>)}
    </div>

    <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_200px_auto]" onSubmit={(event) => { event.preventDefault(); setAppliedQ(q.trim()); setPage(1); }}>
      <Field label="Search"><input className={inputClass} value={q} onChange={(event) => setQ(event.target.value)} placeholder="Patient, MRN, reason or destination" /></Field>
      <Field label="Priority"><select className={inputClass} value={priority} onChange={(event) => { setPriority(event.target.value); setPage(1); }}><option value="">Any priority</option>{PRIORITIES.map((value) => <option key={value} value={value}>{human(value)}</option>)}</select></Field>
      <div className="flex items-end"><button type="submit" className={`${buttonClass} w-full border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 btn-tone btn-view`}>Search</button></div>
    </form>

    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section aria-label="Referral list" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? <p className="p-6 text-sm text-slate-500">Loading referrals…</p>
          : error ? <div className="p-6"><p role="alert" className="text-sm text-rose-800">{error}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 text-sm font-semibold text-blue-700">Try again</button></div>
          : rows.length === 0 ? <p className="p-6 text-sm text-slate-500">No referrals match these filters.</p>
          : <ul className="divide-y divide-slate-100">{rows.map((row) => <li key={row.id}>
              <button type="button" onClick={() => { setSelectedId(row.id); setPending(null); setReason(''); setActionError(''); }}
                data-status={row.status} data-urgent={row.priority === 'urgent' || row.priority === 'emergency' ? '' : undefined} aria-current={row.id === selectedId ? 'true' : undefined}
                className="referral-row flex w-full flex-col gap-1.5 px-5 py-4 text-left hover:bg-slate-50">
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-950">{row.patientName || 'Patient name not recorded'}</span><span className="text-xs text-slate-500">{formatMrn(row.patientMrn)}</span><PriorityBadge priority={row.priority} /></span>
                <span className="line-clamp-2 text-sm text-slate-700">{row.reason}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><StatusBadge status={row.status} /><span>To {destination(row)}</span><span>· {when(row.referredAt)}</span></span>
              </button>
            </li>)}</ul>}
        {meta.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
          <span className="text-slate-500">{meta.total} referrals · page {page} of {meta.totalPages}</span>
          <span className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Previous</button><button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((value) => value + 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Next</button></span>
        </div>}
      </section>

      <aside aria-label="Referral details" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-4 lg:self-start"><RevealMarker openKey={selectedId}/>
        {!selected ? <p className="text-sm text-slate-500">Select a referral to see details and actions.</p> : <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div><h2 className="text-lg font-semibold text-slate-950"><RecordLink kind="patient" id={selected.patientId}>{selected.patientName || 'Patient'}</RecordLink></h2><p className="text-xs text-slate-500"><RecordLink kind="patient" id={selected.patientId}>{formatMrn(selected.patientMrn)}</RecordLink></p></div>
            <StatusBadge status={selected.status} />
          </div>
          <DsFlow label="Referral progress" steps={selected.status === 'declined' || selected.status === 'cancelled'
            ? [{ title: 'Referred', when: when(selected.referredAt), done: true }, { title: human(selected.status), done: true, current: true }]
            : [{ title: 'Referred', when: when(selected.referredAt), done: true }, { title: 'Accepted', when: selected.acceptedAt ? when(selected.acceptedAt) : null, done: Boolean(selected.acceptedAt), current: !selected.acceptedAt }, { title: 'Completed', when: selected.completedAt ? when(selected.completedAt) : null, done: Boolean(selected.completedAt), current: Boolean(selected.acceptedAt) && !selected.completedAt }]} />
          <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="text-slate-500">From</dt><dd className="text-slate-900">{selected.fromDepartmentName || '—'}</dd>
            <dt className="text-slate-500">To</dt><dd className="text-slate-900">{destination(selected)}</dd>
            <dt className="text-slate-500">Type</dt><dd className="text-slate-900">{human(selected.referralType)}</dd>
            <dt className="text-slate-500">Priority</dt><dd className="text-slate-900">{human(selected.priority)}</dd>
            <dt className="text-slate-500">Referred</dt><dd className="text-slate-900">{when(selected.referredAt)}</dd>
            <dt className="text-slate-500">Accepted</dt><dd className="text-slate-900">{when(selected.acceptedAt)}</dd>
            <dt className="text-slate-500">Completed</dt><dd className="text-slate-900">{when(selected.completedAt)}</dd>
          </dl>
          <div><h3 className="text-sm font-semibold text-slate-700">Reason</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{selected.reason}</p></div>
          {selected.notes && <div><h3 className="text-sm font-semibold text-slate-700">Notes and decisions</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{selected.notes}</p></div>}
          <Link href={`/patients/${encodeURIComponent(selected.patientId)}`} className="inline-block text-sm font-semibold text-blue-700 hover:text-blue-900">Open patient record →</Link>

          {availableReferralActions(selected.status).length > 0 && <div className="space-y-3 border-t border-slate-100 pt-4">
            {pending ? <>
              <Field label={REFERRAL_ACTION_RULES[pending].reasonRequired ? `Reason to ${pending} (required)` : 'Note (optional)'}>
                <textarea className={`${inputClass} min-h-24 py-2`} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
              </Field>
              {actionError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{actionError}</p>}
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => void runAction(selected, pending)} className={`${buttonClass} ${pending === 'decline' || pending === 'cancel' ? 'bg-rose-700 hover:bg-rose-800' : 'bg-blue-700 hover:bg-blue-800'} text-white`}>{busy ? 'Saving…' : `Confirm ${REFERRAL_ACTION_RULES[pending].label.toLowerCase()}`}</button>
                <button type="button" disabled={busy} onClick={() => { setPending(null); setReason(''); setActionError(''); }} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-secondary`}>Back</button>
              </div>
            </> : <div className="flex flex-wrap gap-2">
              {availableReferralActions(selected.status).map((action) => <button key={action} type="button" disabled={!canDo(action)}
                title={canDo(action) ? undefined : `Requires the ${REFERRAL_ACTION_RULES[action].permission} permission`}
                onClick={() => { setPending(action); setReason(''); setActionError(''); }}
                className={`${buttonClass} ${action === 'decline' || action === 'cancel' ? 'border border-rose-300 bg-white text-rose-800 hover:bg-rose-50' : 'bg-blue-700 text-white hover:bg-blue-800'}`}>{REFERRAL_ACTION_RULES[action].label}</button>)}
            </div>}
          </div>}
        </div>}
      </aside>
    </div>

    {createOpen && <CreateReferralDialog api={api} canReadDepartments={permissions.has('departments.read')}
      onClose={() => setCreateOpen(false)}
      onCreated={(row) => { setCreateOpen(false); setNotice('Referral created.'); setStatus('open'); setPage(1); setSelectedId(row.id); setReload((value) => value + 1); }} />}
  </DsPage>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<Envelope<T>>;

function CreateReferralDialog({ api, canReadDepartments, onClose, onCreated }: { api: Api; canReadDepartments: boolean; onClose: () => void; onCreated: (row: Referral) => void }) {
  const [patientQuery, setPatientQuery] = useState('');
  const [matches, setMatches] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  // Note 121: the type starts as Internal for a department here and follows "Refer to".
  const [form, setForm] = useState({ destinationKind: 'department', toDepartmentId: '', toOrganizationName: '', fromDepartmentId: '', referralType: 'internal', priority: 'routine', reason: '', notes: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!canReadDepartments) return;
    api<Department[]>('/api/v1/departments?page=1&limit=100&active=true').then((result) => setDepartments(result.data ?? [])).catch(() => setDepartments([]));
  }, [api, canReadDepartments]);

  useEffect(() => {
    const term = patientQuery.trim();
    if (term.length < 2 || patient) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<Patient[]>(`/api/v1/patients/search?q=${encodeURIComponent(term)}&page=1&limit=8`, { signal: controller.signal }, 'Patient search failed.')
        .then((result) => setMatches(result.data ?? []))
        .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Patient search failed.'); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, patientQuery, patient]);

  const visibleMatches = patient || patientQuery.trim().length < 2 ? [] : matches;
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!patient) { setError('Select a patient.'); return; }
    if (!form.reason.trim()) { setError('Enter the reason for referral.'); return; }
    const reasonProblem = realTextProblem(form.reason, 'Reason for referral', 5); // note 120
    if (reasonProblem) { setError(reasonProblem); return; }
    const toDepartment = form.destinationKind === 'department';
    if (toDepartment ? !form.toDepartmentId : !form.toOrganizationName.trim()) { setError(toDepartment ? 'Choose the receiving department.' : 'Enter the receiving facility.'); return; }
    setSaving(true); setError('');
    try {
      const body = {
        patientId: patient.id, reason: form.reason.trim(), priority: form.priority || null,
        referralType: form.referralType.trim() || null, notes: form.notes.trim() || null,
        fromDepartmentId: form.fromDepartmentId || null,
        ...(toDepartment ? { toDepartmentId: form.toDepartmentId } : { toOrganizationName: form.toOrganizationName.trim() }),
      };
      const result = await api<Referral>('/api/v1/referrals', { method: 'POST', body: JSON.stringify(body) }, 'The referral could not be created.');
      onCreated(result.data as Referral);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The referral could not be created.'); setSaving(false); }
  }

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="new-referral-title" className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-7">
      <div className="flex items-start justify-between gap-4">
        <div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Care coordination</p><h2 id="new-referral-title" className="mt-1 text-xl font-semibold text-slate-950">New referral</h2><p className="mt-1 text-sm text-slate-600">The referral starts as requested; the receiving team accepts or declines it.</p></div>
        <button type="button" disabled={saving} onClick={onClose} aria-label="Close referral form" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><span aria-hidden="true">×</span></button>
      </div>
      <form onSubmit={submit} className="mt-5 space-y-4">
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">{error}</p>}
        <Field label="Patient">
          {patient ? <div className="flex items-center justify-between rounded-xl border border-slate-300 px-3 py-2.5 text-sm"><span><span className="font-semibold">{patientLabel(patient)}</span> <span className="text-slate-500">{formatMrn(patient.medical_record_number)}</span></span><button type="button" onClick={() => { setPatient(null); setPatientQuery(''); }} className="text-sm font-semibold text-blue-700">Change</button></div>
            : <><input className={inputClass} value={patientQuery} onChange={(event) => setPatientQuery(event.target.value)} placeholder="Search by name, phone or MRN" autoFocus />
              {visibleMatches.length > 0 && <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">{visibleMatches.map((match) => <li key={match.id}><button type="button" onClick={() => { setPatient(match); setMatches([]); }} className="w-full px-3 py-2.5 text-left text-sm hover:bg-slate-50"><span className="font-medium">{patientLabel(match)}</span> <span className="text-slate-500">{formatMrn(match.medical_record_number)}</span></button></li>)}</ul>}</>}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Refer to"><select className={inputClass} value={form.destinationKind} onChange={(event) => { const kind = event.target.value; setForm((c) => ({ ...c, destinationKind: kind, referralType: !c.referralType || c.referralType === 'internal' || c.referralType === 'external' ? (kind === 'department' ? 'internal' : 'external') : c.referralType })); }}><option value="department">A department in this hospital</option><option value="external">An external facility</option></select></Field>
          {form.destinationKind === 'department'
            ? <Field label="Receiving department"><select className={inputClass} value={form.toDepartmentId} onChange={set('toDepartmentId')}><option value="">Choose department</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}{department.facilityName ? ` · ${department.facilityName}` : ''}</option>)}</select></Field>
            : <Field label="Receiving facility"><input className={inputClass} maxLength={255} value={form.toOrganizationName} onChange={set('toOrganizationName')} placeholder="Facility name" /></Field>}
          <Field label="Referring department"><select className={inputClass} value={form.fromDepartmentId} onChange={set('fromDepartmentId')}><option value="">Not specified</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></Field>
          <Field label="Priority"><select className={inputClass} value={form.priority} onChange={set('priority')}>{PRIORITIES.map((value) => <option key={value} value={value}>{human(value)}</option>)}</select></Field>
          <Field label="Referral type"><ChoiceSelect allowOther aria-label="Referral type" className={inputClass} options={REFERRAL_TYPES} value={form.referralType} onChange={(value) => setForm((current) => ({ ...current, referralType: value }))} /></Field>
        </div>
        <Field label="Reason for referral"><textarea required className={`${inputClass} min-h-28 py-2`} maxLength={5000} value={form.reason} onChange={set('reason')} /></Field>
        <Field label="Notes (optional)"><textarea className={`${inputClass} min-h-20 py-2`} maxLength={5000} value={form.notes} onChange={set('notes')} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-danger`}>Cancel</button>
          <button type="submit" disabled={saving} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>{saving ? 'Creating…' : 'Create referral'}</button>
        </div>
      </form>
    </section>
  </div>;
}
