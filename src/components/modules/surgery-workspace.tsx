'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { DateTimeField } from '@/components/ui/date-field';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import {
  SESSION_RULES,
  URGENCIES,
  WHO_CHECKLIST,
  type ChecklistPhase,
  type SessionAction,
} from '@/modules/surgery/surgery.workflow';
import { humanizeLabel } from '@/lib/labels';
import { RecordLink, useOpenFromUrl } from '@/components/ui/record-link';
import { SearchSelect, type SearchOption } from '@/components/ui/search-select';

type SurgeryRequest = { id: string; requestNumber: string; procedureName: string; urgency: string | null; requestedAt: string | null; reason: string | null;
  patientId: string; patientName: string | null; patientMrn: string | null; facilityId: string; requestedByName: string | null; hasEncounter: boolean };
type Session = { id: string; requestId?: string | null; sessionNumber: string; status: string; procedureName: string | null; urgency: string | null; scheduledStartAt: string | null; scheduledEndAt: string | null;
  actualStartAt: string | null; actualEndAt: string | null; cancellationReason: string | null; patientId: string; patientName: string | null; patientMrn: string | null;
  theatreName: string | null; surgeonName: string | null; anaesthetistName: string | null; scrubNurseName: string | null; circulatingNurseName: string | null;
  hasSurgicalConsent: boolean; checklist: { signIn: string | null; timeOut: string | null; signOut: string | null }; availableActions: SessionAction[] };
type Member = { id: string; name: string | null; title: string | null };
type Team = { surgeons: Member[]; anaesthetists: Member[]; nurses: Member[] };
type Board = { team?: Team; theatres: Theatre[]; requests: SurgeryRequest[]; sessions: Session[] };
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Encounter = { id: string; encounterNumber?: string; encounterType?: string; status?: string; facilityId?: string };
type Theatre = { id: string; name: string; facilityId: string };
type Facility = { id: string; name: string };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string; details?: unknown } };

const VIEWS = [{ value: 'active', label: 'Theatre board' }, { value: 'requests', label: 'Awaiting scheduling' }, { value: 'done', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' }];
const STATUS_LABEL: Record<string, string> = { scheduled: 'Scheduled', signed_in: 'Signed in', in_surgery: 'In surgery', signed_out: 'Signed out', in_recovery: 'In recovery', recovered: 'Recovered', cancelled: 'Cancelled' };
const STATUS_STYLE: Record<string, string> = { scheduled: 'bg-slate-100 text-slate-800', signed_in: 'bg-sky-100 text-sky-900', in_surgery: 'bg-rose-600 text-white', signed_out: 'bg-violet-100 text-violet-900',
  in_recovery: 'bg-amber-100 text-amber-900', recovered: 'bg-emerald-100 text-emerald-900', cancelled: 'bg-slate-200 text-slate-600' };
const inputClass = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const buttonClass = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : '—'; }
function when(value: string | null | undefined, timeOnly = false) {
  if (!value) return '—'; const d = new Date(value);
  return Number.isNaN(d.valueOf()) ? '—' : new Intl.DateTimeFormat('en-GB', timeOnly ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}
function patientLabel(p: Patient) { return p.preferred_name?.trim() || [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' '); }
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0 text-sm"><span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>{children}</label>;
}

export function SurgeryWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const can = (code: string) => permissions.has(code);
  const [view, setView] = useState('active');
  const [board, setBoard] = useState<Board | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [requesting, setRequesting] = useState(false);
  const [scheduling, setScheduling] = useState<SurgeryRequest | null>(null);
  const [acting, setActing] = useState<{ session: Session; action: SessionAction } | null>(null);
  // Opened from a link (?open=<request or session id>): find the view that holds it, then scroll to it.
  const [focusId, setFocusId] = useState<string | null>(null);
  useOpenFromUrl((id) => { setFocusId(id); });

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Surgery could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    let body: Envelope<T>;
    try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
    if (!response.ok || !body.success || body.data === undefined) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again.' : body.error?.message || fallback);
    return body.data;
  }, [token]);

  const requestKey = `${view}|${reload}`;
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    if (!token || !can('surgery.read')) return;
    const controller = new AbortController();
    api<Board>(`/api/v1/surgery/board?view=${view}`, { signal: controller.signal })
      .then((data) => { setBoard(data); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Surgery could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedKey(requestKey); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, token, view, reload, requestKey, permissions]);

  useEffect(() => {
    if (!focusId || !token) return;
    let cancelled = false;
    void (async () => {
      for (const v of VIEWS.map((x) => x.value)) {
        const b = await api<Board>(`/api/v1/surgery/board?view=${v}`).catch(() => null);
        if (cancelled || !b) continue;
        if (b.requests.some((r) => r.id === focusId) || b.sessions.some((x) => x.id === focusId || x.requestId === focusId)) { setView(v); return; }
      }
      if (!cancelled) setNotice('That surgery record is not on the board (it may belong to another facility).');
    })();
    return () => { cancelled = true; };
  }, [focusId, token, api]);
  useEffect(() => {
    if (!focusId || loading) return;
    document.querySelector(`[data-record-id="${focusId}"], [data-request-id="${focusId}"]`)?.scrollIntoView({ block: 'center' });
  }, [focusId, loading, board]);
  const focusRing = (ids: (string | null | undefined)[]) => (focusId && ids.includes(focusId) ? ' ring-4 ring-emerald-400' : '');

  const done = (message: string) => { setNotice(message); setActing(null); setScheduling(null); setRequesting(false); setReload((v) => v + 1); };
  if (!can('surgery.read')) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view surgery.</p>;

  return <DsPage area="clinical" className="space-y-5">
    <DsPageHeader title="Surgery" description="Request → schedule → WHO Surgical Safety Checklist (sign in, time out, sign out) → operation → recovery. Every step is recorded and audited." icon="scalpel" actions={<>{can('surgery_cases.create') && <button type="button" onClick={() => setRequesting(true)} className={`${buttonClass} bg-blue-700 px-4 text-white hover:bg-blue-800 btn-tone btn-confirm`}>Request surgery</button>}</>} />
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}
    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Surgery view">
      {VIEWS.map((item) => <button key={item.value} type="button" role="tab" aria-selected={view === item.value} onClick={() => setView(item.value)}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${view === item.value ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{item.label}</button>)}
    </div>
    {loading ? <p className="text-sm text-slate-500">Loading…</p> : error ? <p role="alert" className="text-sm text-rose-800">{error}</p> : board && <>
      {(view === 'active' || view === 'requests') && board.requests.length > 0 && <section aria-label="Awaiting scheduling" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Awaiting scheduling ({board.requests.length})</h2>
        <ul className="mt-2 divide-y divide-slate-100">{board.requests.map((r) => <li key={r.id} data-record-id={r.id} className={`flex flex-col gap-2 rounded-lg py-3 sm:flex-row sm:items-center sm:justify-between${focusRing([r.id])}`}>
          <div><p className="font-medium text-slate-900">{r.procedureName} <span className="ml-1 rounded bg-slate-100 px-1.5 text-xs font-bold uppercase text-slate-600">{r.urgency ?? 'elective'}</span></p>
            <p className="text-xs text-slate-500">{r.requestNumber} · <Link className="text-blue-700" href={`/patients/${encodeURIComponent(r.patientId)}`}>{r.patientName}</Link> (MRN {r.patientMrn}) · requested {when(r.requestedAt)}{r.requestedByName ? ` by ${r.requestedByName}` : ''}</p></div>
          {can('surgery.schedule') && <button type="button" onClick={() => setScheduling(r)} className={`${buttonClass} bg-blue-700 text-white btn-tone btn-confirm`}>Schedule</button>}
        </li>)}</ul>
      </section>}
      {view !== 'requests' && <section aria-label="Theatre sessions" className="space-y-3">
        {board.sessions.length === 0 ? <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500">No theatre sessions in this view.</p>
          : board.sessions.map((s) => <article key={s.id} data-record-id={s.id} data-request-id={s.requestId ?? undefined} className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm${focusRing([s.id, s.requestId])}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm font-semibold">{s.sessionNumber}</span><span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_STYLE[s.status] ?? ''}`}>{STATUS_LABEL[s.status] ?? s.status}</span>
                {s.urgency && s.urgency !== 'elective' && <span className="rounded bg-rose-100 px-1.5 text-xs font-bold uppercase text-rose-800">{s.urgency}</span>}</p>
                <p className="mt-1 text-lg font-semibold text-slate-950">{s.procedureName}</p>
                <p className="text-sm text-slate-700"><Link className="text-blue-700" href={`/patients/${encodeURIComponent(s.patientId)}`}>{s.patientName}</Link> · MRN {s.patientMrn} · {s.theatreName ?? 'Theatre'} · {when(s.scheduledStartAt)}–{when(s.scheduledEndAt, true)}</p>
                <p className="text-xs text-slate-500">Surgeon {s.surgeonName ?? '—'} · Anaesthetist {s.anaesthetistName ?? '—'}{s.scrubNurseName ? ` · Scrub ${s.scrubNurseName}` : ''}{s.circulatingNurseName ? ` · Circulating ${s.circulatingNurseName}` : ''}</p>
                {!s.hasSurgicalConsent && ['scheduled'].includes(s.status) && <p className="mt-1 text-xs font-semibold text-rose-700">No valid surgical consent on file — record it in the patient’s Consents before sign in.</p>}
                {s.cancellationReason && <p className="mt-1 text-xs text-slate-600">Cancelled: {s.cancellationReason}</p>}
              </div>
              <ol className="flex gap-2 text-xs" aria-label="WHO checklist progress">{([['Sign in', s.checklist.signIn], ['Time out', s.checklist.timeOut], ['Sign out', s.checklist.signOut]] as const).map(([label, at]) =>
                <li key={label} className={`rounded-lg border px-2 py-1 ${at ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-slate-200 text-slate-500'}`}>{at ? '✓' : '○'} {label}{at ? ` ${when(at, true)}` : ''}</li>)}</ol>
            </div>
            {s.availableActions.length > 0 && <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">{s.availableActions.filter((a) => can(SESSION_RULES[a].permission)).map((a) =>
              <button key={a} type="button" onClick={() => setActing({ session: s, action: a })} className={`${buttonClass} ${a === 'cancel' ? 'border border-rose-300 bg-white text-rose-800' : 'bg-blue-700 text-white hover:bg-blue-800'}`}>{SESSION_RULES[a].label}</button>)}</div>}
          </article>)}
      </section>}
    </>}
    {requesting && <RequestDialog api={api} onClose={() => setRequesting(false)} onDone={(n) => done(`Surgery requested (${n}).`)} />}
    {scheduling && <ScheduleDialog api={api} team={board?.team ?? { surgeons: [], anaesthetists: [], nurses: [] }} request={scheduling} theatres={(board?.theatres ?? []).filter((t) => t.facilityId === scheduling.facilityId)} onClose={() => setScheduling(null)} onDone={(n) => done(`Scheduled ${n}.`)} />}
    {acting && <ActionDialog api={api} session={acting.session} action={acting.action} onClose={() => setActing(null)} onDone={(label) => done(`${acting.session.sessionNumber}: ${label}.`)} />}
  </DsPage>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<T>;

function Modal({ title, onClose, busy, children }: { title: string; onClose: () => void; busy: boolean; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-label={title} className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-7">
      <div className="flex items-start justify-between gap-4"><h2 className="text-xl font-semibold text-slate-950">{title}</h2><button type="button" disabled={busy} onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">×</button></div>
      <div className="mt-4">{children}</div>
    </section>
  </div>;
}

function RequestDialog({ api, onClose, onDone }: { api: Api; onClose: () => void; onDone: (number: string) => void }) {
  const [term, setTerm] = useState('');
  const [matches, setMatches] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [encounters, setEncounters] = useState<Encounter[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [form, setForm] = useState({ encounterId: '', facilityId: '', procedureName: '', urgency: 'elective', reason: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api<Facility[]>('/api/v1/facilities?page=1&limit=100').then(setFacilities).catch(() => setFacilities([])); }, [api]);
  useEffect(() => {
    const q = term.trim(); if (q.length < 2 || patient) return;
    const c = new AbortController();
    const t = setTimeout(() => { api<Patient[]>(`/api/v1/patients/search?q=${encodeURIComponent(q)}&page=1&limit=8`, { signal: c.signal }).then(setMatches).catch(() => undefined); }, 250);
    return () => { clearTimeout(t); c.abort(); };
  }, [api, term, patient]);
  useEffect(() => {
    if (!patient) return;
    api<Encounter[]>(`/api/v1/encounters?patientId=${encodeURIComponent(patient.id)}&page=1&limit=50`).then(setEncounters).catch(() => setEncounters([]));
  }, [api, patient]);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const facilityId = form.facilityId || encounters.find((e) => e.id === form.encounterId)?.facilityId || facilities[0]?.id || '';
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!patient) { setError('Select a patient.'); return; }
    setBusy(true); setError('');
    try {
      const r = await api<{ requestNumber: string }>('/api/v1/surgery/requests', { method: 'POST', body: JSON.stringify({ patientId: patient.id, encounterId: form.encounterId, facilityId,
        procedureName: form.procedureName.trim(), urgency: form.urgency, reason: form.reason.trim() }) }, 'The request could not be saved.');
      onDone(r.requestNumber);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The request could not be saved.'); setBusy(false); }
  }
  const visible = patient || term.trim().length < 2 ? [] : matches;
  return <Modal title="Request surgery" onClose={onClose} busy={busy}><form onSubmit={submit} className="space-y-3">
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    <Field label="Patient">{patient ? <p>{patientLabel(patient)} <span className="text-slate-500">MRN {patient.medical_record_number}</span> <button type="button" className="ml-2 font-semibold text-blue-700" onClick={() => { setPatient(null); setTerm(''); setEncounters([]); }}>Change</button></p>
      : <><input className={inputClass} value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by name, phone or MRN" autoFocus />
        {visible.length > 0 && <ul className="mt-1 max-h-44 divide-y overflow-y-auto rounded-lg border">{visible.map((m) => <li key={m.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => setPatient(m)}>{patientLabel(m)} <span className="text-slate-500">MRN {m.medical_record_number}</span></button></li>)}</ul>}</>}</Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Visit"><select className={inputClass} value={form.encounterId} onChange={set('encounterId')} disabled={!patient}><option value="">Choose the visit</option>{encounters.map((e) => <option key={e.id} value={e.id}>{e.encounterNumber ?? 'Visit'} · {human(e.encounterType)} · {human(e.status)}</option>)}</select></Field>
      <Field label="Urgency"><select className={inputClass} value={form.urgency} onChange={set('urgency')}>{URGENCIES.map((u) => <option key={u} value={u}>{human(u)}</option>)}</select></Field>
      <Field label="Planned procedure"><input className={inputClass} maxLength={255} value={form.procedureName} onChange={set('procedureName')} /></Field>
      <Field label="Facility"><select className={inputClass} value={facilityId} onChange={set('facilityId')}>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
    </div>
    <Field label="Indication"><textarea className={`${inputClass} min-h-20 py-2`} maxLength={2000} value={form.reason} onChange={set('reason')} /></Field>
    <button type="submit" disabled={busy} className={`${buttonClass} bg-blue-700 text-white btn-tone btn-confirm`}>{busy ? 'Saving…' : 'Submit request'}</button>
  </form></Modal>;
}

function ScheduleDialog({ api, team, request, theatres, onClose, onDone }: { api: Api; team: Team; request: SurgeryRequest; theatres: Theatre[]; onClose: () => void; onDone: (number: string) => void }) {
  const [form, setForm] = useState({ theatreLocationId: theatres.length === 1 ? theatres[0].id : '', start: '', durationMinutes: '60', leadSurgeonStaffId: '', anesthetistStaffId: '', scrubNurseStaffId: '', circulatingNurseStaffId: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof form | 'form', string>>>({});
  const [busy, setBusy] = useState(false);
  const put = (k: keyof typeof form, value: string) => { setForm((f) => ({ ...f, [k]: value })); setErrors((c) => ({ ...c, [k]: '', form: '' })); };
  const people = (list: Member[]): SearchOption[] => list.map((m) => ({ value: m.id, label: m.name || 'Staff member', hint: m.title ?? '' }));
  // Each problem is shown under its own box (note 64).
  const spot = (k: keyof typeof form, node: React.ReactNode) => <div className={`min-w-0 rounded-xl ${errors[k] ? 'bg-rose-50 p-2 ring-2 ring-rose-600' : ''}`}>{node}{errors[k] && <p role="alert" className="mt-1 text-sm font-semibold text-rose-800">{errors[k]}</p>}</div>;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const found: typeof errors = {};
    if (!form.theatreLocationId) found.theatreLocationId = 'Choose the theatre.';
    if (!form.start) found.start = 'Choose the start time.';
    if (!form.leadSurgeonStaffId) found.leadSurgeonStaffId = 'Choose the lead surgeon.';
    if (!form.anesthetistStaffId) found.anesthetistStaffId = 'Choose the anaesthetist.';
    if (form.scrubNurseStaffId && form.scrubNurseStaffId === form.circulatingNurseStaffId) found.circulatingNurseStaffId = 'Choose a different nurse from the scrub nurse.';
    setErrors(found);
    if (Object.keys(found).length) return;
    const start = new Date(form.start); const end = new Date(start.valueOf() + Number(form.durationMinutes) * 60000);
    setBusy(true);
    try {
      const r = await api<{ sessionNumber: string }>(`/api/v1/surgery/requests/${encodeURIComponent(request.id)}/schedule`, { method: 'POST', body: JSON.stringify({
        theatreLocationId: form.theatreLocationId, scheduledStartAt: start.toISOString(), scheduledEndAt: end.toISOString(), leadSurgeonStaffId: form.leadSurgeonStaffId,
        anesthetistStaffId: form.anesthetistStaffId, scrubNurseStaffId: form.scrubNurseStaffId || null, circulatingNurseStaffId: form.circulatingNurseStaffId || null }) }, 'The operation could not be scheduled.');
      onDone(r.sessionNumber);
    } catch (cause) { const text = cause instanceof Error ? cause.message : 'The operation could not be scheduled.'; setErrors(/theatre/i.test(text) && /book|choose/i.test(text) ? { theatreLocationId: text } : { form: text }); setBusy(false); }
  }
  const pick = (k: 'leadSurgeonStaffId' | 'anesthetistStaffId' | 'scrubNurseStaffId' | 'circulatingNurseStaffId', label: string, list: Member[], optional: boolean, none: string) => spot(k, <><SearchSelect label={label} options={people(list)} value={form[k]} onChange={(v) => put(k, v)} emptyLabel={optional ? 'Not assigned' : 'Choose'} />{list.length === 0 && <p className="mt-1 text-sm text-amber-900">{none}</p>}</>);
  return <Modal title={`Schedule: ${request.procedureName}`} onClose={onClose} busy={busy}><form onSubmit={submit} noValidate className="space-y-4">
    <p className="rounded-xl bg-emerald-50 px-4 py-3 text-base font-semibold text-emerald-950">Choose the theatre, time and team. The surgery then appears on the theatre board.</p>
    <p className="text-sm text-slate-700"><RecordLink kind="patient" id={request.patientId}>{request.patientName}</RecordLink> · MRN <RecordLink kind="patient" id={request.patientId}>{request.patientMrn}</RecordLink> · {request.requestNumber}</p>
    {!request.hasEncounter && <p className="text-sm text-rose-800">This request has no visit and cannot be scheduled.</p>}
    {errors.form && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-900">{errors.form}</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      {spot('theatreLocationId', <Field label="Theatre"><select className={inputClass} aria-invalid={Boolean(errors.theatreLocationId)} value={form.theatreLocationId} onChange={(e) => put('theatreLocationId', e.target.value)}><option value="">Choose theatre</option>{theatres.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>)}
      {spot('start', <Field label="Start"><DateTimeField value={form.start} onChange={(v) => put('start', v)} /></Field>)}
      <Field label="Expected duration"><select className={inputClass} value={form.durationMinutes} onChange={(e) => put('durationMinutes', e.target.value)}>{[30, 60, 90, 120, 180, 240, 360].map((m) => <option key={m} value={m}>{m} min</option>)}</select></Field>
      <span className="hidden sm:block" />
      {pick('leadSurgeonStaffId', 'Lead surgeon', team.surgeons, false, 'Nobody has the Surgeon or Obstetrician role.')}
      {pick('anesthetistStaffId', 'Anaesthetist', team.anaesthetists, false, 'Nobody has the Anaesthetist role.')}
      {pick('scrubNurseStaffId', 'Scrub nurse', team.nurses, true, 'Nobody has the Theatre Nurse or Nurse role.')}
      {pick('circulatingNurseStaffId', 'Circulating nurse', team.nurses, true, 'Nobody has the Theatre Nurse or Nurse role.')}
    </div>
    {theatres.length === 0 && <p className="text-sm text-amber-900">No operating theatre is set up for this facility. Add one in Wards, Rooms &amp; Beds.</p>}
    <button type="submit" disabled={busy || !request.hasEncounter} className={`${buttonClass} min-h-12 bg-emerald-800 px-6 text-base text-white`}>{busy ? 'Booking…' : 'Book theatre'}</button>
  </form></Modal>;
}

function ActionDialog({ api, session, action, onClose, onDone }: { api: Api; session: Session; action: SessionAction; onClose: () => void; onDone: (label: string) => void }) {
  const phase: ChecklistPhase | null = action === 'sign_in' || action === 'time_out' || action === 'sign_out' ? action : null;
  const [answers, setAnswers] = useState<Record<string, unknown>>(phase === 'sign_out' ? { procedureRecorded: session.procedureName ?? '' } : {});
  const [form, setForm] = useState({ reason: '', airwayStatus: '', consciousnessLevel: '', painScore: '', vitalSummary: '', dischargeCriteria: '', transferNotes: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const answer = (key: string, value: unknown) => setAnswers((a) => ({ ...a, [key]: value }));
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const body = phase ? { answers }
      : action === 'cancel' ? { reason: form.reason.trim() }
      : action === 'start_recovery' ? { airwayStatus: form.airwayStatus.trim(), consciousnessLevel: form.consciousnessLevel.trim(), painScore: form.painScore === '' ? null : Number(form.painScore), vitalSummary: form.vitalSummary.trim() || null }
      : { dischargeCriteria: form.dischargeCriteria.trim(), transferNotes: form.transferNotes.trim() || null };
    try { await api(`/api/v1/surgery/sessions/${encodeURIComponent(session.id)}/actions/${action}`, { method: 'POST', body: JSON.stringify(body) }, 'The step could not be recorded.'); onDone(SESSION_RULES[action].label.toLowerCase()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The step could not be recorded.'); setBusy(false); }
  }
  const choice = (key: string, options: Array<[string, string]>) => <div className="flex flex-wrap gap-3">{options.map(([value, label]) =>
    <label key={value} className="flex items-center gap-1.5 text-sm"><input type="radio" name={key} checked={answers[key] === value} onChange={() => answer(key, value)} />{label}</label>)}</div>;
  return <Modal title={`${SESSION_RULES[action].label} — ${session.sessionNumber}`} onClose={onClose} busy={busy}><form onSubmit={submit} className="space-y-3">
    <p className="text-sm text-slate-600"><RecordLink kind="patient" id={session.patientId}>{session.patientName}</RecordLink> · {session.procedureName}{phase ? ` · ${WHO_CHECKLIST[phase].when}` : ''}</p>
    {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {phase && <ul className="space-y-3">{WHO_CHECKLIST[phase].items.map((item) => <li key={item.key} className="rounded-lg border border-slate-200 p-3">
      <p className="text-sm font-medium text-slate-900">{item.label}</p>
      <div className="mt-2">{item.kind === 'confirm' ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={answers[item.key] === true} onChange={(e) => answer(item.key, e.target.checked)} />Confirmed</label>
        : item.kind === 'yes_no' ? choice(item.key, [['yes', 'Yes'], ['no', 'No']])
        : item.kind === 'yes_na' ? choice(item.key, [['yes', 'Yes'], ['not_applicable', 'Not applicable']])
        : item.kind === 'risk' ? <>{choice(item.key, [['no', 'No'], ['yes', 'Yes']])}{answers[item.key] === 'yes' && <input className={`${inputClass} mt-2`} placeholder="Plan / equipment / assistance available" value={String(answers[`${item.key}Plan`] ?? '')} onChange={(e) => answer(`${item.key}Plan`, e.target.value)} />}</>
        : <input className={inputClass} value={String(answers[item.key] ?? '')} onChange={(e) => answer(item.key, e.target.value)} />}</div>
    </li>)}</ul>}
    {action === 'cancel' && <Field label="Reason for cancelling"><textarea className={`${inputClass} min-h-20 py-2`} value={form.reason} onChange={set('reason')} /></Field>}
    {action === 'start_recovery' && <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Airway"><input className={inputClass} value={form.airwayStatus} onChange={set('airwayStatus')} placeholder="e.g. patent, self-maintaining" /></Field>
      <Field label="Consciousness"><input className={inputClass} value={form.consciousnessLevel} onChange={set('consciousnessLevel')} placeholder="e.g. rousable to voice" /></Field>
      <Field label="Pain score (0–10)"><input type="number" min={0} max={10} className={inputClass} value={form.painScore} onChange={set('painScore')} /></Field>
      <Field label="Vital signs"><input className={inputClass} value={form.vitalSummary} onChange={set('vitalSummary')} /></Field>
    </div>}
    {action === 'discharge_recovery' && <><Field label="Discharge criteria met"><textarea className={`${inputClass} min-h-20 py-2`} value={form.dischargeCriteria} onChange={set('dischargeCriteria')} placeholder="e.g. Aldrete 9/10, pain 2/10, vital signs stable" /></Field>
      <Field label="Handover / transfer notes"><textarea className={`${inputClass} min-h-16 py-2`} value={form.transferNotes} onChange={set('transferNotes')} /></Field></>}
    <button type="submit" disabled={busy} className={`${buttonClass} ${action === 'cancel' ? 'bg-rose-700' : 'bg-blue-700'} text-white`}>{busy ? 'Saving…' : `Record ${SESSION_RULES[action].label.toLowerCase()}`}</button>
  </form></Modal>;
}
