'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { useOpenFromUrl, RecordLink } from '@/components/ui/record-link';

type Handover = {
  id: string; patientId: string; patientName: string | null; patientMrn: string | null; departmentName: string | null;
  fromStaffName: string | null; toStaffName: string | null; handoverType: string; handedOverAt: string | null;
  situation: string | null; background: string | null; assessment: string | null; recommendation: string | null;
  pendingItems: string | null; acknowledgedAt: string | null; isForMe: boolean; isFromMe: boolean;
};
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Staff = { id: string; displayName?: string | null; firstName?: string | null; lastName?: string | null; professionalTitle?: string | null };
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; totalPages: number; staffLinked?: boolean }; error?: { message?: string } };

const TABS: Array<{ label: string; box: string; pending?: string }> = [
  { label: 'For me · to acknowledge', box: 'to_me', pending: 'true' }, { label: 'For me · all', box: 'to_me' },
  { label: 'Sent by me', box: 'from_me' }, { label: 'All unacknowledged', box: 'unacknowledged' }, { label: 'All', box: 'all' },
];
const TYPES = ['shift', 'transfer', 'escalation', 'discharge', 'procedure'];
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
  return Number.isNaN(parsed.valueOf()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
}
function patientLabel(patient: Patient) { return patient.preferred_name?.trim() || [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' '); }
function staffLabel(staff: Staff) { return staff.displayName?.trim() || [staff.firstName, staff.lastName].filter(Boolean).join(' ') || 'Staff member'; }
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>{children}</label>;
}
function AckBadge({ handover }: { handover: Handover }) {
  return handover.acknowledgedAt
    ? <span className="inline-flex w-fit rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900">Acknowledged</span>
    : <span className="inline-flex w-fit rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">Awaiting acknowledgement</span>;
}

export function ClinicalHandoversWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canRead = permissions.has('clinical_handovers.read');
  const canCreate = permissions.has('clinical_handovers.create') && permissions.has('patients.read') && permissions.has('staff.read');
  const canAcknowledge = permissions.has('clinical_handovers.acknowledge');

  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Handover[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0, staffLinked: true });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Handovers could not be loaded.') => {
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
    const params = new URLSearchParams({ page: String(page), limit: '20', box: TABS[tab].box });
    if (TABS[tab].pending) params.set('pending', TABS[tab].pending as string);
    if (appliedQ) params.set('q', appliedQ);
    api<Handover[]>(`/api/v1/clinical-handovers/inbox?${params}`, { signal: controller.signal })
      .then((result) => { setRows(result.data ?? []); setMeta({ total: result.meta?.total ?? 0, totalPages: result.meta?.totalPages ?? 0, staffLinked: result.meta?.staffLinked ?? true }); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Handovers could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedKey(requestKey); });
    return () => controller.abort();
  }, [api, token, canRead, tab, appliedQ, page, reload, requestKey]);

  // Deep link from another page (?open=<id>): open that record even if it is not on this page of the list.
  const [opened, setOpened] = useState<Handover | null>(null);
  useOpenFromUrl((id) => {
    setSelectedId(id);
    api<Handover[]>(`/api/v1/clinical-handovers/inbox?box=all&limit=1&id=${encodeURIComponent(id)}`).then((result) => setOpened(result.data?.[0] ?? null)).catch(() => setOpened(null));
  });
  const selected = rows.find((row) => row.id === selectedId) ?? (opened?.id === selectedId ? opened : null);

  async function acknowledge(handover: Handover) {
    setBusy(true); setActionError('');
    try {
      await api(`/api/v1/nursing/handovers/${encodeURIComponent(handover.id)}/acknowledgement`, { method: 'POST', body: '{}' }, 'The handover could not be acknowledged.');
      setNotice(`Handover for ${handover.patientName || 'patient'} acknowledged.`); setReload((value) => value + 1);
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'The handover could not be acknowledged.'); }
    finally { setBusy(false); }
  }

  if (!canRead) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view clinical handovers.</p>;

  return <div className="space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Care coordination</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-950">Clinical Handovers</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">Handovers addressed to you that still need acknowledging come first. Only the named recipient can acknowledge, and every acknowledgement is audited.</p>
      </div>
      {canCreate && <button type="button" onClick={() => setCreateOpen(true)} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>Send handover</button>}
    </header>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}
    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Handover box">
      {TABS.map((item, index) => <button key={item.label} type="button" role="tab" aria-selected={tab === index} onClick={() => { setTab(index); setPage(1); setSelectedId(null); }}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${tab === index ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{item.label}</button>)}
    </div>
    <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_auto]" onSubmit={(event) => { event.preventDefault(); setAppliedQ(q.trim()); setPage(1); }}>
      <Field label="Search"><input className={inputClass} value={q} onChange={(event) => setQ(event.target.value)} placeholder="Patient, MRN, type or situation" /></Field>
      <div className="flex items-end"><button type="submit" className={`${buttonClass} w-full border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 btn-tone btn-view`}>Search</button></div>
    </form>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_420px]">
      <section aria-label="Handover list" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? <p className="p-6 text-sm text-slate-500">Loading handovers…</p>
          : error ? <div className="p-6"><p role="alert" className="text-sm text-rose-800">{error}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 text-sm font-semibold text-blue-700">Try again</button></div>
          : rows.length === 0 ? <p className="p-6 text-sm text-slate-500">{TABS[tab].pending ? 'Nothing waiting for your acknowledgement.' : 'No handovers match these filters.'}</p>
          : <ul className="divide-y divide-slate-100">{rows.map((row) => <li key={row.id}>
              <button type="button" onClick={() => { setSelectedId(row.id); setActionError(''); }} className={`flex w-full flex-col gap-1.5 px-5 py-4 text-left transition hover:bg-slate-50 ${row.id === selectedId ? 'bg-blue-50/60' : ''}`}>
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-950">{row.patientName || 'Patient name not recorded'}</span><span className="text-xs text-slate-500">MRN {row.patientMrn || '—'}</span><AckBadge handover={row} /></span>
                <span className="line-clamp-2 text-sm text-slate-700">{human(row.handoverType)}{row.situation ? ` — ${row.situation}` : ''}</span>
                <span className="text-xs text-slate-500">{row.fromStaffName || 'Unknown'} → {row.toStaffName || 'Unknown'} · {when(row.handedOverAt)}</span>
              </button>
            </li>)}</ul>}
        {meta.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
          <span className="text-slate-500">{meta.total} handovers · page {page} of {meta.totalPages}</span>
          <span className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Previous</button><button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((value) => value + 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Next</button></span>
        </div>}
      </section>
      <aside aria-label="Handover details" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-4 lg:self-start"><RevealMarker openKey={selectedId}/>
        {!selected ? <p className="text-sm text-slate-500">Select a handover to read it in SBAR form.</p> : <div className="space-y-4">
          <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-950"><RecordLink kind="patient" id={selected.patientId}>{selected.patientName}</RecordLink></h2><p className="text-sm text-slate-600">MRN <RecordLink kind="patient" id={selected.patientId}>{selected.patientMrn || '—'}</RecordLink> · {human(selected.handoverType)}</p></div><AckBadge handover={selected} /></div>
          <dl className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="text-slate-500">From</dt><dd className="text-slate-900">{selected.fromStaffName || '—'}</dd>
            <dt className="text-slate-500">To</dt><dd className="text-slate-900">{selected.toStaffName || '—'}</dd>
            <dt className="text-slate-500">Department</dt><dd className="text-slate-900">{selected.departmentName || '—'}</dd>
            <dt className="text-slate-500">Handed over</dt><dd className="text-slate-900">{when(selected.handedOverAt)}</dd>
            <dt className="text-slate-500">Acknowledged</dt><dd className="text-slate-900">{when(selected.acknowledgedAt)}</dd>
          </dl>
          {([['Situation', selected.situation], ['Background', selected.background], ['Assessment', selected.assessment], ['Recommendation', selected.recommendation], ['Pending items', selected.pendingItems]] as const)
            .map(([label, value]) => <div key={label}><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{value || '—'}</p></div>)}
          <Link href={`/patients/${encodeURIComponent(selected.patientId)}`} className="inline-block text-sm font-semibold text-blue-700 hover:text-blue-900">Open patient record →</Link>
          {actionError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{actionError}</p>}
          {!selected.acknowledgedAt && selected.isForMe && canAcknowledge && <button type="button" disabled={busy} onClick={() => void acknowledge(selected)} className={`${buttonClass} w-full bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>{busy ? 'Saving…' : 'Acknowledge — I have received this handover'}</button>}
          {!selected.acknowledgedAt && !selected.isForMe && <p className="text-xs text-slate-500">Only {selected.toStaffName || 'the named recipient'} can acknowledge this handover.</p>}
        </div>}
      </aside>
    </div>
    {!meta.staffLinked && <p className="text-xs text-slate-500">Your account is not linked to a staff record, so “For me” and “Sent by me” are unavailable.</p>}
    {createOpen && <SendHandoverDialog api={api} onClose={() => setCreateOpen(false)} onSent={() => { setCreateOpen(false); setTab(2); setPage(1); setNotice('Handover sent.'); setReload((value) => value + 1); }} />}
  </div>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<Envelope<T>>;

function SendHandoverDialog({ api, onClose, onSent }: { api: Api; onClose: () => void; onSent: () => void }) {
  const [patientQuery, setPatientQuery] = useState('');
  const [matches, setMatches] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [form, setForm] = useState({ toStaffId: '', handoverType: 'shift', situation: '', background: '', assessment: '', recommendation: '', pendingItems: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Staff[]>('/api/v1/staff?page=1&limit=100&employmentStatus=active').then((result) => setStaff(result.data ?? [])).catch(() => setStaff([]));
  }, [api]);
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
    if (!form.toStaffId) { setError('Choose who receives the handover.'); return; }
    if (!form.situation.trim()) { setError('Describe the situation.'); return; }
    setSaving(true); setError('');
    const trim = (value: string) => value.trim() || null;
    try {
      await api('/api/v1/clinical-handovers', { method: 'POST', body: JSON.stringify({
        patientId: patient.id, toStaffId: form.toStaffId, handoverType: form.handoverType,
        situation: trim(form.situation), background: trim(form.background), assessment: trim(form.assessment),
        recommendation: trim(form.recommendation), pendingItems: trim(form.pendingItems),
      }) }, 'The handover could not be sent.');
      onSent();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The handover could not be sent.'); setSaving(false); }
  }

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="send-handover-title" className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-7">
      <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Care coordination</p><h2 id="send-handover-title" className="mt-1 text-xl font-semibold text-slate-950">Send a clinical handover</h2><p className="mt-1 text-sm text-slate-600">You are recorded as the sender. Nursing shift handovers are sent from the Nursing workspace.</p></div>
        <button type="button" disabled={saving} onClick={onClose} aria-label="Close handover form" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><span aria-hidden="true">×</span></button></div>
      <form onSubmit={submit} className="mt-5 space-y-4">
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">{error}</p>}
        <Field label="Patient">
          {patient ? <div className="flex items-center justify-between rounded-xl border border-slate-300 px-3 py-2.5 text-sm"><span><span className="font-semibold">{patientLabel(patient)}</span> <span className="text-slate-500">MRN {patient.medical_record_number}</span></span><button type="button" onClick={() => { setPatient(null); setPatientQuery(''); }} className="text-sm font-semibold text-blue-700">Change</button></div>
            : <><input className={inputClass} value={patientQuery} onChange={(event) => setPatientQuery(event.target.value)} placeholder="Search by name, phone or MRN" autoFocus />
              {visibleMatches.length > 0 && <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">{visibleMatches.map((match) => <li key={match.id}><button type="button" onClick={() => setPatient(match)} className="w-full px-3 py-2.5 text-left text-sm hover:bg-slate-50"><span className="font-medium">{patientLabel(match)}</span> <span className="text-slate-500">MRN {match.medical_record_number}</span></button></li>)}</ul>}</>}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Receiving staff"><select className={inputClass} value={form.toStaffId} onChange={set('toStaffId')}><option value="">Choose recipient</option>{staff.map((member) => <option key={member.id} value={member.id}>{staffLabel(member)}{member.professionalTitle ? ` · ${member.professionalTitle}` : ''}</option>)}</select></Field>
          <Field label="Handover type"><select className={inputClass} value={form.handoverType} onChange={set('handoverType')}>{TYPES.map((type) => <option key={type} value={type}>{human(type)}</option>)}</select></Field>
        </div>
        <Field label="Situation"><textarea className={`${inputClass} min-h-20 py-2`} maxLength={4000} value={form.situation} onChange={set('situation')} /></Field>
        <Field label="Background"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={4000} value={form.background} onChange={set('background')} /></Field>
        <Field label="Assessment"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={4000} value={form.assessment} onChange={set('assessment')} /></Field>
        <Field label="Recommendation"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={4000} value={form.recommendation} onChange={set('recommendation')} /></Field>
        <Field label="Pending items"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={4000} value={form.pendingItems} onChange={set('pendingItems')} /></Field>
        <div className="flex justify-end gap-2"><button type="button" disabled={saving} onClick={onClose} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-danger`}>Cancel</button><button type="submit" disabled={saving} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>{saving ? 'Sending…' : 'Send handover'}</button></div>
      </form>
    </section>
  </div>;
}
