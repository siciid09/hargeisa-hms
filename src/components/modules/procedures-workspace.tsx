'use client';
import { DateField, DateTimeField } from '@/components/ui/date-field';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import {
  PROCEDURE_ACTION_RULES,
  availableProcedureActions,
  type ProcedureAction,
} from '@/modules/procedures/procedure.workflow';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { useOpenFromUrl, RecordLink } from '@/components/ui/record-link';

type Procedure = {
  id: string; patientId: string; patientName: string | null; patientMrn: string | null; encounterId: string | null;
  codeSystem: string | null; code: string | null; name: string; status: string; performedStart: string | null; performedEnd: string | null;
  performerName: string | null; locationName: string | null; reason: string | null; outcome: string | null; complications: string | null; note: string | null;
};
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; totalPages: number }; error?: { message?: string } };

const TABS = [
  { label: 'Open', status: 'open' }, { label: 'In progress', status: 'in_progress' }, { label: 'Scheduled', status: 'scheduled' },
  { label: 'Completed', status: 'completed' }, { label: 'Cancelled', status: 'cancelled' }, { label: 'Entered in error', status: 'entered_in_error' }, { label: 'All', status: '' },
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
function dayStartIso(value: string, end = false) { return value ? new Date(`${value}T${end ? '23:59:59' : '00:00:00'}`).toISOString() : ''; }
function patientLabel(patient: Patient) { return patient.preferred_name?.trim() || [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' '); }
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>{children}</label>;
}
function StatusBadge({ status }: { status: string }) {
  const tone: Record<string, string> = {
    scheduled: 'border-amber-200 bg-amber-50 text-amber-900', in_progress: 'border-blue-200 bg-blue-50 text-blue-900',
    completed: 'border-emerald-200 bg-emerald-50 text-emerald-900', cancelled: 'border-slate-200 bg-slate-100 text-slate-700',
    entered_in_error: 'border-rose-200 bg-rose-50 text-rose-900',
  };
  return <span className={`inline-flex w-fit items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${tone[status] ?? tone.cancelled}`}>{human(status)}</span>;
}

export function ProceduresWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canRead = permissions.has('procedures.read');
  const canCreate = permissions.has('procedures.create') && permissions.has('patients.read');

  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [dates, setDates] = useState({ from: '', to: '' });
  const [applied, setApplied] = useState({ q: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Procedure[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0 });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Procedures could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return read<T>(await fetch(path, { ...init, headers, cache: 'no-store' }), fallback);
  }, [token]);

  const requestKey = `${tab}|${applied.q}|${applied.from}|${applied.to}|${page}|${reload}`;
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    if (!token || !canRead) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '20' });
    if (TABS[tab].status) params.set('status', TABS[tab].status);
    if (applied.q) params.set('q', applied.q);
    if (applied.from) params.set('from', dayStartIso(applied.from));
    if (applied.to) params.set('to', dayStartIso(applied.to, true));
    api<Procedure[]>(`/api/v1/procedures?${params}`, { signal: controller.signal })
      .then((result) => { setRows(result.data ?? []); setMeta({ total: result.meta?.total ?? 0, totalPages: result.meta?.totalPages ?? 0 }); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Procedures could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedKey(requestKey); });
    return () => controller.abort();
  }, [api, token, canRead, tab, applied, page, reload, requestKey]);

  // Deep link from another page (?open=<id>): open that record even if it is not on this page of the list.
  const [opened, setOpened] = useState<Procedure | null>(null);
  useOpenFromUrl((id) => {
    setSelectedId(id);
    api<Procedure[]>(`/api/v1/procedures?limit=1&id=${encodeURIComponent(id)}`).then((result) => setOpened(result.data?.[0] ?? null)).catch(() => setOpened(null));
  });
  const selected = rows.find((row) => row.id === selectedId) ?? (opened?.id === selectedId ? opened : null);
  const refresh = (message: string) => { setNotice(message); setReload((value) => value + 1); };

  if (!canRead) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view procedures.</p>;

  return <div className="space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Clinical work</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-950">Procedures</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">Scheduled and in-progress procedures across all patients, and the record of completed ones. Status changes are audited; records are never deleted.</p>
      </div>
      {canCreate && <button type="button" onClick={() => setCreateOpen(true)} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>Schedule or record</button>}
    </header>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}
    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Procedure status">
      {TABS.map((item, index) => <button key={item.label} type="button" role="tab" aria-selected={tab === index} onClick={() => { setTab(index); setPage(1); setSelectedId(null); }}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${tab === index ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{item.label}</button>)}
    </div>
    <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_160px_160px_auto]" onSubmit={(event) => { event.preventDefault(); setApplied({ q: q.trim(), ...dates }); setPage(1); }}>
      <Field label="Search"><input className={inputClass} value={q} onChange={(event) => setQ(event.target.value)} placeholder="Patient, MRN, procedure or code" /></Field>
      <Field label="From"><DateField value={dates.from} onChange={(nextDate) => setDates((current) => ({ ...current, from: nextDate }))} /></Field>
      <Field label="To"><DateField value={dates.to} onChange={(nextDate) => setDates((current) => ({ ...current, to: nextDate }))} /></Field>
      <div className="flex items-end"><button type="submit" className={`${buttonClass} w-full border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 btn-tone btn-view`}>Search</button></div>
    </form>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
      <section aria-label="Procedure list" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? <p className="p-6 text-sm text-slate-500">Loading procedures…</p>
          : error ? <div className="p-6"><p role="alert" className="text-sm text-rose-800">{error}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 text-sm font-semibold text-blue-700">Try again</button></div>
          : rows.length === 0 ? <p className="p-6 text-sm text-slate-500">No procedures match these filters.</p>
          : <ul className="divide-y divide-slate-100">{rows.map((row) => <li key={row.id}>
              <button type="button" onClick={() => setSelectedId(row.id)} className={`flex w-full flex-col gap-1.5 px-5 py-4 text-left transition hover:bg-slate-50 ${row.id === selectedId ? 'bg-blue-50/60' : ''}`}>
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-950">{row.name}</span>{row.code && <span className="text-xs text-slate-500">{row.code}</span>}<StatusBadge status={row.status} /></span>
                <span className="text-sm text-slate-700">{row.patientName || 'Patient name not recorded'} <span className="text-xs text-slate-500">MRN {row.patientMrn || '—'}</span></span>
                <span className="text-xs text-slate-500">{when(row.performedStart)}{row.performerName ? ` · ${row.performerName}` : ''}{row.locationName ? ` · ${row.locationName}` : ''}</span>
              </button>
            </li>)}</ul>}
        {meta.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
          <span className="text-slate-500">{meta.total} procedures · page {page} of {meta.totalPages}</span>
          <span className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Previous</button><button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((value) => value + 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Next</button></span>
        </div>}
      </section>
      <aside aria-label="Procedure details" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-4 lg:self-start"><RevealMarker openKey={selectedId}/>
        {selected ? <ProcedureDetail key={`${selected.id}:${selected.status}`} procedure={selected} api={api} permissions={permissions} onChanged={refresh} />
          : <p className="text-sm text-slate-500">Select a procedure to see details and actions.</p>}
      </aside>
    </div>
    {createOpen && <CreateProcedureDialog api={api} onClose={() => setCreateOpen(false)} onCreated={(row) => { setCreateOpen(false); setTab(row.status === 'completed' ? 3 : 0); setSelectedId(row.id); refresh('Procedure saved.'); }} />}
  </div>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<Envelope<T>>;

function ProcedureDetail({ procedure, api, permissions, onChanged }: { procedure: Procedure; api: Api; permissions: Set<string>; onChanged: (message: string) => void }) {
  const [pending, setPending] = useState<ProcedureAction | null>(null);
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState('');
  const [complications, setComplications] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const actions = availableProcedureActions(procedure.status);

  async function run(action: ProcedureAction) {
    const rule = PROCEDURE_ACTION_RULES[action];
    if (rule.reasonRequired && !reason.trim()) { setError('Enter a reason.'); return; }
    setBusy(true); setError('');
    const body = { ...(reason.trim() ? { reason: reason.trim() } : {}), ...(action === 'complete' && outcome.trim() ? { outcome: outcome.trim() } : {}), ...(action === 'complete' && complications.trim() ? { complications: complications.trim() } : {}) };
    try {
      await api(`/api/v1/procedures/${encodeURIComponent(procedure.id)}/actions/${action}`, { method: 'POST', body: JSON.stringify(body) }, 'The procedure could not be updated.');
      onChanged(`${procedure.name}: ${human(rule.to).toLowerCase()}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The procedure could not be updated.'); setBusy(false); }
  }

  return <div className="space-y-4">
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-950">{procedure.name}</h2><p className="text-sm text-slate-600"><RecordLink kind="patient" id={procedure.patientId}>{procedure.patientName}</RecordLink> · MRN <RecordLink kind="patient" id={procedure.patientId}>{procedure.patientMrn || '—'}</RecordLink></p></div><StatusBadge status={procedure.status} /></div>
    <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm">
      <dt className="text-slate-500">Code</dt><dd className="text-slate-900">{[procedure.codeSystem, procedure.code].filter(Boolean).join(' · ') || '—'}</dd>
      <dt className="text-slate-500">Started</dt><dd className="text-slate-900">{when(procedure.performedStart)}</dd>
      <dt className="text-slate-500">Ended</dt><dd className="text-slate-900">{when(procedure.performedEnd)}</dd>
      <dt className="text-slate-500">Performer</dt><dd className="text-slate-900">{procedure.performerName || '—'}</dd>
      <dt className="text-slate-500">Location</dt><dd className="text-slate-900">{procedure.locationName || '—'}</dd>
    </dl>
    {procedure.reason && <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reason</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{procedure.reason}</p></div>}
    {procedure.outcome && <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Outcome</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{procedure.outcome}</p></div>}
    {procedure.complications && <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Complications</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{procedure.complications}</p></div>}
    {procedure.note && <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Notes</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{procedure.note}</p></div>}
    <Link href={`/patients/${encodeURIComponent(procedure.patientId)}`} className="inline-block text-sm font-semibold text-blue-700 hover:text-blue-900">Open patient record →</Link>
    {actions.length > 0 && <div className="space-y-3 border-t border-slate-100 pt-4">
      {pending ? <>
        {pending === 'complete' && <><Field label="Outcome (optional)"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={2000} value={outcome} onChange={(event) => setOutcome(event.target.value)} /></Field>
          <Field label="Complications (optional)"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={2000} value={complications} onChange={(event) => setComplications(event.target.value)} /></Field></>}
        <Field label={PROCEDURE_ACTION_RULES[pending].reasonRequired ? 'Reason (required)' : 'Note (optional)'}><textarea className={`${inputClass} min-h-16 py-2`} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void run(pending)} className={`${buttonClass} ${pending === 'cancel' || pending === 'mark_error' ? 'bg-rose-700 hover:bg-rose-800' : 'bg-blue-700 hover:bg-blue-800'} text-white`}>{busy ? 'Saving…' : `Confirm ${PROCEDURE_ACTION_RULES[pending].label.toLowerCase()}`}</button>
          <button type="button" disabled={busy} onClick={() => { setPending(null); setError(''); }} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-secondary`}>Back</button>
        </div>
      </> : <div className="flex flex-wrap gap-2">{actions.map((action) => {
        const allowed = permissions.has(PROCEDURE_ACTION_RULES[action].permission);
        const danger = action === 'cancel' || action === 'mark_error';
        return <button key={action} type="button" disabled={!allowed} title={allowed ? undefined : `Requires the ${PROCEDURE_ACTION_RULES[action].permission} permission`} onClick={() => { setPending(action); setReason(''); setError(''); }}
          className={`${buttonClass} ${danger ? 'border border-rose-300 bg-white text-rose-800 hover:bg-rose-50' : 'bg-blue-700 text-white hover:bg-blue-800'}`}>{PROCEDURE_ACTION_RULES[action].label}</button>;
      })}</div>}
    </div>}
  </div>;
}

function CreateProcedureDialog({ api, onClose, onCreated }: { api: Api; onClose: () => void; onCreated: (row: { id: string; status: string }) => void }) {
  const [patientQuery, setPatientQuery] = useState('');
  const [matches, setMatches] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [form, setForm] = useState({ name: '', code: '', status: 'scheduled', performedStart: '', reason: '' });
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
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!patient) { setError('Select a patient.'); return; }
    if (!form.name.trim()) { setError('Enter the procedure name.'); return; }
    setSaving(true); setError('');
    try {
      const body = { patientId: patient.id, name: form.name.trim(), code: form.code.trim() || null, status: form.status, reason: form.reason.trim() || null,
        performedStart: form.performedStart ? new Date(form.performedStart).toISOString() : null };
      const result = await api<{ id: string; status: string }>(`/api/v1/patients/${encodeURIComponent(patient.id)}/procedures`, { method: 'POST', body: JSON.stringify(body) }, 'The procedure could not be saved.');
      onCreated(result.data as { id: string; status: string });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The procedure could not be saved.'); setSaving(false); }
  }

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="new-procedure-title" className="max-h-[94vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-7">
      <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Clinical work</p><h2 id="new-procedure-title" className="mt-1 text-xl font-semibold text-slate-950">Schedule or record a procedure</h2><p className="mt-1 text-sm text-slate-600">You are recorded as the performer. Use the patient record for encounter and location details.</p></div>
        <button type="button" disabled={saving} onClick={onClose} aria-label="Close procedure form" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><span aria-hidden="true">×</span></button></div>
      <form onSubmit={submit} className="mt-5 space-y-4">
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">{error}</p>}
        <Field label="Patient">
          {patient ? <div className="flex items-center justify-between rounded-xl border border-slate-300 px-3 py-2.5 text-sm"><span><span className="font-semibold">{patientLabel(patient)}</span> <span className="text-slate-500">MRN {patient.medical_record_number}</span></span><button type="button" onClick={() => { setPatient(null); setPatientQuery(''); }} className="text-sm font-semibold text-blue-700">Change</button></div>
            : <><input className={inputClass} value={patientQuery} onChange={(event) => setPatientQuery(event.target.value)} placeholder="Search by name, phone or MRN" autoFocus />
              {visibleMatches.length > 0 && <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">{visibleMatches.map((match) => <li key={match.id}><button type="button" onClick={() => setPatient(match)} className="w-full px-3 py-2.5 text-left text-sm hover:bg-slate-50"><span className="font-medium">{patientLabel(match)}</span> <span className="text-slate-500">MRN {match.medical_record_number}</span></button></li>)}</ul>}</>}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Procedure"><input className={inputClass} maxLength={255} value={form.name} onChange={set('name')} /></Field>
          <Field label="Code (optional)"><input className={inputClass} maxLength={255} value={form.code} onChange={set('code')} /></Field>
          <Field label="Status"><select className={inputClass} value={form.status} onChange={set('status')}><option value="scheduled">Scheduled</option><option value="in_progress">In progress now</option><option value="completed">Completed (recorded afterwards)</option></select></Field>
          <Field label={form.status === 'scheduled' ? 'Planned start' : 'Started at'}><DateTimeField value={form.performedStart} onChange={(nextDate) => setForm((current) => ({ ...current, performedStart: nextDate }))} /></Field>
        </div>
        <Field label="Reason"><textarea className={`${inputClass} min-h-20 py-2`} maxLength={2000} value={form.reason} onChange={set('reason')} /></Field>
        <div className="flex justify-end gap-2"><button type="button" disabled={saving} onClick={onClose} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-danger`}>Cancel</button><button type="submit" disabled={saving} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>{saving ? 'Saving…' : 'Save procedure'}</button></div>
      </form>
    </section>
  </div>;
}
