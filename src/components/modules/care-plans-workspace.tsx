'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { useOpenFromUrl, RecordLink } from '@/components/ui/record-link';

type CarePlan = {
  id: string; patientId: string; patientName: string | null; patientMrn: string | null; encounterId: string | null;
  title: string; description: string | null; status: string; intent: string | null; startsAt: string | null;
  reviewDueAt: string | null; reviewState: 'overdue' | 'due_week' | 'scheduled' | 'none';
  ownerName: string | null; authorName: string | null; goalCount: number; openGoalCount: number; updatedAt: string;
};
type Goal = { id: string; description: string; targetValue: string | null; targetDate: string | null; status: string; outcome: string | null };
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; totalPages: number }; error?: { message?: string } };
type PlanAction = 'activate' | 'complete' | 'discontinue' | 'review';

const TABS: Array<{ label: string; status?: string; review?: string }> = [
  { label: 'Open', status: 'open' }, { label: 'Review overdue', review: 'overdue' }, { label: 'Due this week', review: 'due_week' },
  { label: 'Draft', status: 'draft' }, { label: 'Active', status: 'active' }, { label: 'Completed', status: 'completed' },
  { label: 'Discontinued', status: 'discontinued' }, { label: 'All' },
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
function when(value: string | null | undefined, withTime = false) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? '—' : new Intl.DateTimeFormat(undefined, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(parsed);
}
function patientLabel(patient: Patient) { return patient.preferred_name?.trim() || [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' '); }
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>{children}</label>;
}
function StatusBadge({ status }: { status: string }) {
  const tone: Record<string, string> = {
    draft: 'border-slate-200 bg-slate-100 text-slate-700', active: 'border-blue-200 bg-blue-50 text-blue-900',
    completed: 'border-emerald-200 bg-emerald-50 text-emerald-900', discontinued: 'border-rose-200 bg-rose-50 text-rose-900',
  };
  return <span className={`inline-flex w-fit items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${tone[status] ?? tone.draft}`}>{human(status)}</span>;
}
function ReviewBadge({ plan }: { plan: CarePlan }) {
  if (plan.reviewState === 'overdue') return <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">Review overdue · {when(plan.reviewDueAt)}</span>;
  if (plan.reviewState === 'due_week') return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">Review {when(plan.reviewDueAt)}</span>;
  if (plan.reviewState === 'scheduled') return <span className="text-xs text-slate-500">Review {when(plan.reviewDueAt)}</span>;
  if (plan.status === 'draft' || plan.status === 'active') return <span className="text-xs text-slate-500">No review date</span>;
  return null;
}

export function CarePlansWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canRead = permissions.has('care_plans.read');
  const canCreate = permissions.has('care_plans.create') && permissions.has('patients.read');
  const canUpdate = permissions.has('care_plans.update');
  const canRevise = permissions.has('care_plans.correct');
  const canReadGoals = permissions.has('care_plan_goals.read');
  const canAddGoal = permissions.has('care_plan_goals.create');

  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<CarePlan[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0 });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Care plans could not be loaded.') => {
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
    const current = TABS[tab];
    if (current.status) params.set('status', current.status);
    if (current.review) params.set('review', current.review);
    if (appliedQ) params.set('q', appliedQ);
    api<CarePlan[]>(`/api/v1/care-plans?${params}`, { signal: controller.signal })
      .then((result) => { setRows(result.data ?? []); setMeta({ total: result.meta?.total ?? 0, totalPages: result.meta?.totalPages ?? 0 }); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Care plans could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedKey(requestKey); });
    return () => controller.abort();
  }, [api, token, canRead, tab, appliedQ, page, reload, requestKey]);

  // Deep link from another page (?open=<id>): open that record even if it is not on this page of the list.
  const [opened, setOpened] = useState<CarePlan | null>(null);
  useOpenFromUrl((id) => {
    setSelectedId(id);
    api<CarePlan[]>(`/api/v1/care-plans?limit=1&id=${encodeURIComponent(id)}`).then((result) => setOpened(result.data?.[0] ?? null)).catch(() => setOpened(null));
  });
  const selected = rows.find((row) => row.id === selectedId) ?? (opened?.id === selectedId ? opened : null);
  const refresh = (message: string) => { setNotice(message); setReload((value) => value + 1); };

  if (!canRead) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view care plans.</p>;

  return <div className="space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Patient care</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-950">Care Plans</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">All care plans across patients. Overdue reviews are listed first. Changes are versioned and audited.</p>
      </div>
      {canCreate && <button type="button" onClick={() => setCreateOpen(true)} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>New care plan</button>}
    </header>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}

    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Care plan filter">
      {TABS.map((item, index) => <button key={item.label} type="button" role="tab" aria-selected={tab === index}
        onClick={() => { setTab(index); setPage(1); setSelectedId(null); }}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${tab === index ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{item.label}</button>)}
    </div>
    <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_auto]" onSubmit={(event) => { event.preventDefault(); setAppliedQ(q.trim()); setPage(1); }}>
      <Field label="Search"><input className={inputClass} value={q} onChange={(event) => setQ(event.target.value)} placeholder="Patient, MRN or plan title" /></Field>
      <div className="flex items-end"><button type="submit" className={`${buttonClass} w-full border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 btn-tone btn-view`}>Search</button></div>
    </form>

    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
      <section aria-label="Care plan list" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? <p className="p-6 text-sm text-slate-500">Loading care plans…</p>
          : error ? <div className="p-6"><p role="alert" className="text-sm text-rose-800">{error}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 text-sm font-semibold text-blue-700">Try again</button></div>
          : rows.length === 0 ? <p className="p-6 text-sm text-slate-500">No care plans match these filters.</p>
          : <ul className="divide-y divide-slate-100">{rows.map((row) => <li key={row.id}>
              <button type="button" onClick={() => setSelectedId(row.id)} className={`flex w-full flex-col gap-1.5 px-5 py-4 text-left transition hover:bg-slate-50 ${row.id === selectedId ? 'bg-blue-50/60' : ''}`}>
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-950">{row.title}</span><StatusBadge status={row.status} /></span>
                <span className="text-sm text-slate-700">{row.patientName || 'Patient name not recorded'} <span className="text-xs text-slate-500">MRN {row.patientMrn || '—'}</span></span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><ReviewBadge plan={row} /><span>· Goals {row.openGoalCount}/{row.goalCount} open</span>{row.ownerName && <span>· Owner {row.ownerName}</span>}</span>
              </button>
            </li>)}</ul>}
        {meta.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
          <span className="text-slate-500">{meta.total} plans · page {page} of {meta.totalPages}</span>
          <span className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Previous</button><button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((value) => value + 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Next</button></span>
        </div>}
      </section>
      <aside aria-label="Care plan details" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-4 lg:self-start"><RevealMarker openKey={selectedId}/>
        {selected
          ? <PlanDetail key={`${selected.id}:${selected.updatedAt}`} plan={selected} api={api} canUpdate={canUpdate} canRevise={canRevise} canReadGoals={canReadGoals} canAddGoal={canAddGoal} onChanged={refresh} />
          : <p className="text-sm text-slate-500">Select a care plan to see goals and actions.</p>}
      </aside>
    </div>
    {createOpen && <CreatePlanDialog api={api} onClose={() => setCreateOpen(false)} onCreated={(plan) => { setCreateOpen(false); setTab(0); setSelectedId(plan.id); refresh('Care plan created.'); }} />}
  </div>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<Envelope<T>>;

function PlanDetail({ plan, api, canUpdate, canRevise, canReadGoals, canAddGoal, onChanged }: {
  plan: CarePlan; api: Api; canUpdate: boolean; canRevise: boolean; canReadGoals: boolean; canAddGoal: boolean; onChanged: (message: string) => void;
}) {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [goalError, setGoalError] = useState('');
  const [pending, setPending] = useState<PlanAction | null>(null);
  const [reason, setReason] = useState('');
  const [reviewDate, setReviewDate] = useState(plan.reviewDueAt ? plan.reviewDueAt.slice(0, 10) : '');
  const [goalText, setGoalText] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const open = plan.status === 'draft' || plan.status === 'active';

  useEffect(() => {
    if (!canReadGoals) return;
    const controller = new AbortController();
    api<Goal[]>(`/api/v1/care-plans/${encodeURIComponent(plan.id)}/goals?limit=100`, { signal: controller.signal }, 'Goals could not be loaded.')
      .then((result) => setGoals(result.data ?? []))
      .catch((cause) => { if (!controller.signal.aborted) setGoalError(cause instanceof Error ? cause.message : 'Goals could not be loaded.'); });
    return () => controller.abort();
  }, [api, plan.id, canReadGoals]);

  async function act(action: PlanAction) {
    setActionError('');
    let body: Record<string, unknown>;
    if (action === 'review') {
      if (!reviewDate) { setActionError('Choose a review date.'); return; }
      if (!reason.trim()) { setActionError('Enter a reason for changing the review date.'); return; }
      body = { action: 'revise', reason: reason.trim(), reviewDueAt: new Date(`${reviewDate}T09:00:00`).toISOString() };
    } else {
      if (action !== 'activate' && !reason.trim()) { setActionError(`Enter a reason to ${action} this plan.`); return; }
      body = { action, ...(reason.trim() ? { reason: reason.trim() } : {}) };
    }
    setBusy(true);
    try {
      await api(`/api/v1/nursing/care-plans/${encodeURIComponent(plan.id)}/actions`, { method: 'POST', body: JSON.stringify(body) }, 'The care plan could not be updated.');
      onChanged(action === 'review' ? 'Review date updated.' : `Care plan ${action === 'activate' ? 'activated' : action === 'complete' ? 'completed' : 'discontinued'}.`);
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'The care plan could not be updated.'); setBusy(false); }
  }

  async function addGoal(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!goalText.trim()) return;
    setBusy(true); setActionError('');
    try {
      await api('/api/v1/nursing/care-plans/goals', { method: 'POST', body: JSON.stringify({ carePlanId: plan.id, description: goalText.trim(), targetDate: goalTarget || null }) }, 'The goal could not be added.');
      onChanged('Goal added.');
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'The goal could not be added.'); setBusy(false); }
  }

  const actions: Array<{ action: PlanAction; label: string; allowed: boolean; danger?: boolean }> = [
    { action: 'activate', label: 'Activate', allowed: plan.status === 'draft' && canUpdate },
    { action: 'complete', label: 'Complete', allowed: open && canUpdate },
    { action: 'discontinue', label: 'Discontinue', allowed: open && canUpdate, danger: true },
    { action: 'review', label: 'Set review date', allowed: open && canRevise },
  ];

  return <div className="space-y-4">
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-950">{plan.title}</h2><p className="text-sm text-slate-600"><RecordLink kind="patient" id={plan.patientId}>{plan.patientName}</RecordLink> · MRN <RecordLink kind="patient" id={plan.patientId}>{plan.patientMrn || '—'}</RecordLink></p></div><StatusBadge status={plan.status} /></div>
    <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm">
      <dt className="text-slate-500">Review due</dt><dd><ReviewBadge plan={plan} />{plan.reviewState === 'none' && !open ? '—' : null}</dd>
      <dt className="text-slate-500">Owner</dt><dd className="text-slate-900">{plan.ownerName || '—'}</dd>
      <dt className="text-slate-500">Author</dt><dd className="text-slate-900">{plan.authorName || '—'}</dd>
      <dt className="text-slate-500">Starts</dt><dd className="text-slate-900">{when(plan.startsAt)}</dd>
      <dt className="text-slate-500">Updated</dt><dd className="text-slate-900">{when(plan.updatedAt, true)}</dd>
    </dl>
    {plan.description && <p className="whitespace-pre-wrap text-sm text-slate-700">{plan.description}</p>}
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Goals</h3>
      {!canReadGoals ? <p className="mt-1 text-sm text-slate-500">You do not have permission to view goals.</p>
        : goalError ? <p className="mt-1 text-sm text-rose-800">{goalError}</p>
        : goals === null ? <p className="mt-1 text-sm text-slate-500">Loading goals…</p>
        : goals.length === 0 ? <p className="mt-1 text-sm text-slate-500">No goals recorded.</p>
        : <ul className="mt-2 space-y-2">{goals.map((goal) => <li key={goal.id} className="rounded-xl border border-slate-200 px-3 py-2 text-sm"><p className="text-slate-900">{goal.description}</p><p className="mt-0.5 text-xs text-slate-500">{human(goal.status)}{goal.targetDate ? ` · target ${when(goal.targetDate)}` : ''}{goal.outcome ? ` · ${goal.outcome}` : ''}</p></li>)}</ul>}
      {open && canAddGoal && <form onSubmit={addGoal} className="mt-3 grid gap-2 sm:grid-cols-[1fr_140px_auto]">
        <input className={inputClass} maxLength={2000} value={goalText} onChange={(event) => setGoalText(event.target.value)} placeholder="New goal" aria-label="New goal" />
        <input className={inputClass} type="date" value={goalTarget} onChange={(event) => setGoalTarget(event.target.value)} aria-label="Goal target date" />
        <button type="submit" disabled={busy || !goalText.trim()} className={`${buttonClass} border border-slate-300 bg-white text-slate-800 btn-tone btn-confirm`}>Add</button>
      </form>}
    </div>
    <Link href={`/patients/${encodeURIComponent(plan.patientId)}`} className="inline-block text-sm font-semibold text-blue-700 hover:text-blue-900">Open patient record →</Link>
    {actions.some((item) => item.allowed) && <div className="space-y-3 border-t border-slate-100 pt-4">
      {pending ? <>
        {pending === 'review' && <Field label="Next review date"><input type="date" className={inputClass} value={reviewDate} onChange={(event) => setReviewDate(event.target.value)} /></Field>}
        <Field label={pending === 'activate' ? 'Note (optional)' : 'Reason (required)'}><textarea className={`${inputClass} min-h-20 py-2`} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        {actionError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{actionError}</p>}
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void act(pending)} className={`${buttonClass} ${pending === 'discontinue' ? 'bg-rose-700 hover:bg-rose-800' : 'bg-blue-700 hover:bg-blue-800'} text-white btn-tone btn-confirm`}>{busy ? 'Saving…' : 'Confirm'}</button>
          <button type="button" disabled={busy} onClick={() => { setPending(null); setReason(''); setActionError(''); }} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-secondary`}>Back</button>
        </div>
      </> : <>
        {actionError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{actionError}</p>}
        <div className="flex flex-wrap gap-2">{actions.filter((item) => item.allowed).map((item) => <button key={item.action} type="button" onClick={() => { setPending(item.action); setReason(''); setActionError(''); }}
          className={`${buttonClass} ${item.danger ? 'border border-rose-300 bg-white text-rose-800 hover:bg-rose-50' : item.action === 'review' ? 'border border-slate-300 bg-white text-slate-800' : 'bg-blue-700 text-white hover:bg-blue-800'}`}>{item.label}</button>)}</div>
      </>}
    </div>}
  </div>;
}

function CreatePlanDialog({ api, onClose, onCreated }: { api: Api; onClose: () => void; onCreated: (plan: { id: string }) => void }) {
  const [patientQuery, setPatientQuery] = useState('');
  const [matches, setMatches] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [form, setForm] = useState({ title: '', description: '', status: 'draft' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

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

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!patient) { setError('Select a patient.'); return; }
    if (!form.title.trim()) { setError('Enter a plan title.'); return; }
    setSaving(true); setError('');
    try {
      const result = await api<{ id: string }>('/api/v1/nursing/care-plans', { method: 'POST', body: JSON.stringify({ patientId: patient.id, title: form.title.trim(), description: form.description.trim() || null, status: form.status }) }, 'The care plan could not be created.');
      onCreated(result.data as { id: string });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The care plan could not be created.'); setSaving(false); }
  }

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="new-plan-title" className="max-h-[94vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-7">
      <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Patient care</p><h2 id="new-plan-title" className="mt-1 text-xl font-semibold text-slate-950">New care plan</h2><p className="mt-1 text-sm text-slate-600">You become the author and owner. Add goals after creating the plan.</p></div>
        <button type="button" disabled={saving} onClick={onClose} aria-label="Close care plan form" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><span aria-hidden="true">×</span></button></div>
      <form onSubmit={submit} className="mt-5 space-y-4">
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">{error}</p>}
        <Field label="Patient">
          {patient ? <div className="flex items-center justify-between rounded-xl border border-slate-300 px-3 py-2.5 text-sm"><span><span className="font-semibold">{patientLabel(patient)}</span> <span className="text-slate-500">MRN {patient.medical_record_number}</span></span><button type="button" onClick={() => { setPatient(null); setPatientQuery(''); }} className="text-sm font-semibold text-blue-700">Change</button></div>
            : <><input className={inputClass} value={patientQuery} onChange={(event) => setPatientQuery(event.target.value)} placeholder="Search by name or MRN" autoFocus />
              {visibleMatches.length > 0 && <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">{visibleMatches.map((match) => <li key={match.id}><button type="button" onClick={() => setPatient(match)} className="w-full px-3 py-2.5 text-left text-sm hover:bg-slate-50"><span className="font-medium">{patientLabel(match)}</span> <span className="text-slate-500">MRN {match.medical_record_number}</span></button></li>)}</ul>}</>}
        </Field>
        <Field label="Title"><input className={inputClass} maxLength={255} value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} /></Field>
        <Field label="Description"><textarea className={`${inputClass} min-h-24 py-2`} maxLength={2000} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></Field>
        <Field label="Start as"><select className={inputClass} value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}><option value="draft">Draft</option><option value="active">Active</option></select></Field>
        <div className="flex justify-end gap-2"><button type="button" disabled={saving} onClick={onClose} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-danger`}>Cancel</button><button type="submit" disabled={saving} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>{saving ? 'Creating…' : 'Create care plan'}</button></div>
      </form>
    </section>
  </div>;
}
