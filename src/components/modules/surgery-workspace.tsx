'use client';
import { formatMrn } from '@/lib/mrn';
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { DateTimeField } from '@/components/ui/date-field';
import { hospitalToday } from '@/lib/dates';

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
import { StaffPicker, type PickedStaff } from '@/components/ui/staff-picker';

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
const RANGES = [{ value: 'today', label: 'Today' }, { value: 'week', label: 'Next 7 days' }, { value: 'all', label: 'All' }] as const;
/** Note 83: emergency first, then urgent, then elective; the oldest first within each. */
const URGENCY: Record<string, { label: string; badge: string; bar: string; rank: number }> = {
  emergency: { label: 'Emergency', badge: 'bg-rose-700 text-white', bar: 'bg-rose-700', rank: 0 },
  urgent: { label: 'Urgent', badge: 'bg-amber-200 text-amber-950', bar: 'bg-amber-500', rank: 1 },
  elective: { label: 'Elective', badge: 'bg-slate-200 text-slate-900', bar: 'bg-slate-400', rank: 2 },
};
const byUrgency = (a: SurgeryRequest, b: SurgeryRequest) => ((URGENCY[a.urgency ?? 'elective'] ?? URGENCY.elective).rank - (URGENCY[b.urgency ?? 'elective'] ?? URGENCY.elective).rank) || String(a.requestedAt ?? '').localeCompare(String(b.requestedAt ?? ''));
const SESSION_LOOK: Record<string, { bar: string }> = { scheduled: { bar: 'bg-slate-400' }, signed_in: { bar: 'bg-sky-700' }, in_surgery: { bar: 'bg-rose-700' }, signed_out: { bar: 'bg-violet-700' }, in_recovery: { bar: 'bg-amber-500' }, recovered: { bar: 'bg-emerald-700' }, cancelled: { bar: 'bg-slate-300' } };
const inputClass = 'min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-950 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100';
const buttonClass = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : '—'; }
function when(value: string | null | undefined, timeOnly = false) {
  if (!value) return '—'; const d = new Date(value);
  return Number.isNaN(d.valueOf()) ? '—' : new Intl.DateTimeFormat('en-GB', timeOnly ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}
function patientLabel(p: Patient) { return p.preferred_name?.trim() || [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' '); }
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0 text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">{label}</span>{children}</label>;
}

export function SurgeryWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const can = (code: string) => permissions.has(code);
  const [view, setView] = useState('active');
  const [nowMs, setNowMs] = useState(() => Date.now());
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
      .then((data) => { setBoard(data); setError(''); setNowMs(Date.now()); })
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

  // Note 85: the board shows today, the next 7 days or everything; operations whose date has passed but
  // which are not finished are flagged and grouped at the top.
  const [range, setRange] = useState<'today' | 'week' | 'all'>('today');
  const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(nowMs));
  const dayKey = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(iso)) : '');
  const passed = (s: Session) => view === 'active' && !['recovered', 'cancelled'].includes(s.status) && Boolean(s.scheduledEndAt) && new Date(s.scheduledEndAt as string).valueOf() < nowMs && dayKey(s.scheduledStartAt) < todayKey;
  const sessions = board?.sessions ?? [];
  const overdue = sessions.filter(passed);
  const shown = sessions.filter((s) => !passed(s) && (view !== 'active' || range === 'all' || (range === 'today' ? dayKey(s.scheduledStartAt) === todayKey : dayKey(s.scheduledStartAt) <= dayKey(new Date(nowMs + 7 * 86_400_000).toISOString()))));
  const sessionCard = (s: Session, late: boolean) => { const look = SESSION_LOOK[s.status] ?? SESSION_LOOK.scheduled; return <article key={s.id} data-record-id={s.id} data-request-id={s.requestId ?? undefined} className={`relative overflow-hidden rounded-2xl border bg-white p-4 pl-6 shadow-sm sm:p-5 sm:pl-7 ${late ? 'border-amber-300' : 'border-slate-200'}${focusRing([s.id, s.requestId])}`}>
    <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${look.bar}`} />
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><p className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-3 py-0.5 text-sm font-bold ${STATUS_STYLE[s.status] ?? ''}`}>{STATUS_LABEL[s.status] ?? s.status}</span>
        {s.urgency && s.urgency !== 'elective' && <span className={`rounded-full px-3 py-0.5 text-sm font-bold ${(URGENCY[s.urgency] ?? URGENCY.urgent).badge}`}>{(URGENCY[s.urgency] ?? URGENCY.urgent).label}</span>}
        {late && <span className="rounded-full bg-amber-200 px-3 py-0.5 text-sm font-bold text-amber-950">Not finished: date passed</span>}<span className="text-sm text-slate-600">{s.sessionNumber}</span></p>
        <p className="mt-1 text-xl font-bold leading-snug text-slate-950">{s.procedureName}</p>
        <p className="mt-0.5 text-base text-slate-800"><RecordLink kind="patient" id={s.patientId}>{s.patientName}</RecordLink> · {s.patientMrn}</p>
        <p className="text-sm text-slate-700"><strong>{when(s.scheduledStartAt)}</strong> to {when(s.scheduledEndAt, true)} · {s.theatreName ?? 'Theatre'}</p>
        <p className="mt-1 text-sm text-slate-700">Surgeon {s.surgeonName ?? '—'} · Anaesthetist {s.anaesthetistName ?? '—'}{s.scrubNurseName ? ` · Scrub ${s.scrubNurseName}` : ''}{s.circulatingNurseName ? ` · Circulating ${s.circulatingNurseName}` : ''}</p>
        {!s.hasSurgicalConsent && ['scheduled'].includes(s.status) && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-900">No valid surgical consent yet. Record it in the patient’s Consents before sign in.</p>}
        {s.cancellationReason && <p className="mt-1 text-sm text-slate-700">Cancelled: {s.cancellationReason}</p>}
      </div>
      <ol className="flex flex-wrap gap-1.5 text-sm" aria-label="WHO checklist progress">{([['Sign in', s.checklist.signIn], ['Time out', s.checklist.timeOut], ['Sign out', s.checklist.signOut]] as const).map(([label, at]) =>
        <li key={label} className={`rounded-xl border px-3 py-1.5 font-semibold ${at ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : 'border-slate-200 text-slate-600'}`}>{at ? '✓' : '○'} {label}{at ? ` ${when(at, true)}` : ''}</li>)}</ol>
    </div>
    {s.availableActions.length > 0 && <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">{s.availableActions.filter((a) => can(SESSION_RULES[a].permission)).map((a) =>
      <button key={a} type="button" onClick={() => setActing({ session: s, action: a })} className={`min-h-11 rounded-xl px-4 text-sm font-bold ${a === 'cancel' ? 'border border-rose-300 bg-white text-rose-800 hover:bg-rose-50' : 'bg-emerald-800 text-white hover:bg-emerald-900'}`}>{SESSION_RULES[a].label}</button>)}</div>}
  </article>; };
  const done = (message: string) => { setNotice(message); setActing(null); setScheduling(null); setRequesting(false); setReload((v) => v + 1); };
  if (!can('surgery.read')) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view surgery.</p>;

  return <DsPage area="clinical" className="space-y-5">
    <DsPageHeader title="Surgery" description="Request → schedule → WHO Surgical Safety Checklist (sign in, time out, sign out) → operation → recovery. Every step is recorded and audited." icon="scalpel" actions={<>{can('surgery_cases.create') && <button type="button" onClick={() => setRequesting(true)} className={`${buttonClass} bg-blue-700 px-4 text-white hover:bg-blue-800 btn-tone btn-confirm`}>Request surgery</button>}</>} />
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}
    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Surgery view">
      {VIEWS.map((item) => <button key={item.value} type="button" role="tab" aria-selected={view === item.value} onClick={() => setView(item.value)}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${view === item.value ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{item.label}</button>)}
    </div>
    {view === 'active' && <div role="group" aria-label="Which operations" className="flex flex-wrap gap-2">{RANGES.map((x) => <button key={x.value} type="button" aria-pressed={range === x.value} onClick={() => setRange(x.value)}
      className={`min-h-10 rounded-xl px-4 text-sm font-bold ${range === x.value ? 'bg-emerald-800 text-white' : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}>{x.label}</button>)}</div>}
    {loading ? <p className="text-sm text-slate-600">Loading…</p> : error ? <p role="alert" className="text-sm text-rose-800">{error}</p> : board && <>
      {(view === 'active' || view === 'requests') && board.requests.length > 0 && <section aria-label="Awaiting scheduling" className="space-y-3">
        <h2 className="text-lg font-bold text-slate-950">Awaiting scheduling <span className="font-normal text-slate-600">({board.requests.length})</span></h2>
        <ul className="grid gap-3 lg:grid-cols-2">{[...board.requests].sort(byUrgency).map((r) => { const u = URGENCY[r.urgency ?? 'elective'] ?? URGENCY.elective; return <li key={r.id} data-record-id={r.id} className={`relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 pl-6 sm:flex-row sm:items-center sm:justify-between${focusRing([r.id])}`}>
          <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${u.bar}`} />
          <div className="min-w-0"><p className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-3 py-0.5 text-sm font-bold ${u.badge}`}>{u.label}</span><span className="text-sm text-slate-600">{r.requestNumber}</span></p>
            <p className="mt-1 text-lg font-bold leading-snug text-slate-950">{r.procedureName}</p>
            <p className="text-sm text-slate-700"><RecordLink kind="patient" id={r.patientId}>{r.patientName}</RecordLink> · {r.patientMrn} · asked {when(r.requestedAt)}{r.requestedByName ? ` by ${r.requestedByName}` : ''}</p></div>
          {can('surgery.schedule') && <button type="button" onClick={() => setScheduling(r)} className="min-h-11 shrink-0 rounded-xl bg-emerald-800 px-5 text-sm font-bold text-white hover:bg-emerald-900">Schedule</button>}
        </li>; })}</ul>
      </section>}
      {view === 'active' && overdue.length > 0 && <details className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4">
        <summary className="cursor-pointer text-base font-bold text-amber-950">Not finished: date passed ({overdue.length}). Finish or cancel these.</summary>
        <div className="mt-3 space-y-3">{overdue.map((s) => sessionCard(s, true))}</div>
      </details>}
      {view !== 'requests' && <section aria-label="Theatre sessions" className="space-y-3">
        {view === 'active' && <h2 className="text-lg font-bold text-slate-950">{RANGES.find((x) => x.value === range)?.label} <span className="font-normal text-slate-600">({shown.length})</span></h2>}
        {shown.length === 0 ? <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-base text-slate-700">{view === 'active' ? 'No operations in this period.' : 'No operations in this view.'}</p>
          : shown.map((s) => sessionCard(s, false))}
      </section>}
    </>}
    {requesting && <RequestDialog api={api} onClose={() => setRequesting(false)} onDone={(n) => done(`Surgery requested (${n}).`)} />}
    {scheduling && <ScheduleDialog token={token ?? ''} api={api} team={board?.team ?? { surgeons: [], anaesthetists: [], nurses: [] }} request={scheduling} theatres={(board?.theatres ?? []).filter((t) => t.facilityId === scheduling.facilityId)} onClose={() => setScheduling(null)} onDone={(n) => done(`Scheduled ${n}.`)} />}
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
    <Field label="Patient">{patient ? <p>{patientLabel(patient)} <span className="text-slate-500">{formatMrn(patient.medical_record_number)}</span> <button type="button" className="ml-2 font-semibold text-blue-700" onClick={() => { setPatient(null); setTerm(''); setEncounters([]); }}>Change</button></p>
      : <><input className={inputClass} value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by name, phone or MRN" autoFocus />
        {visible.length > 0 && <ul className="mt-1 max-h-44 divide-y overflow-y-auto rounded-lg border">{visible.map((m) => <li key={m.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => setPatient(m)}>{patientLabel(m)} <span className="text-slate-500">{formatMrn(m.medical_record_number)}</span></button></li>)}</ul>}</>}</Field>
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

function ScheduleDialog({ token, api, team, request, theatres, onClose, onDone }: { token: string; api: Api; team: Team; request: SurgeryRequest; theatres: Theatre[]; onClose: () => void; onDone: (number: string) => void }) {
  const [form, setForm] = useState({ theatreLocationId: theatres.length === 1 ? theatres[0].id : '', start: '', durationMinutes: '60', leadSurgeonStaffId: '', anesthetistStaffId: '', scrubNurseStaffId: '', circulatingNurseStaffId: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof form | 'form', string>>>({});
  const [busy, setBusy] = useState(false);
  const put = (k: keyof typeof form, value: string) => { setForm((f) => ({ ...f, [k]: value })); setErrors((c) => ({ ...c, [k]: '', form: '' })); };
  const [picked, setPicked] = useState<Record<string, PickedStaff | null>>({});
  // Each problem is shown under its own box (note 64).
  const spot = (k: keyof typeof form, node: React.ReactNode) => <div className={`min-w-0 rounded-xl ${errors[k] ? 'bg-rose-50 p-2 ring-2 ring-rose-600' : ''}`}>{node}{errors[k] && <p role="alert" className="mt-1 text-sm font-semibold text-rose-800">{errors[k]}</p>}</div>;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const found: typeof errors = {};
    if (!form.theatreLocationId) found.theatreLocationId = 'Choose the theatre.';
    if (!form.start) found.start = 'Choose the start time.';
    else if (new Date(form.start).valueOf() < Date.now() - 5 * 60000) found.start = 'This time has passed. Choose a start time later than now.'; // note 109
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
  // Note 84: the HMS staff picker, limited to the roles allowed for each place in the team (the server checks too).
  const ROLES = { leadSurgeonStaffId: ['surgeon', 'obstetrician'], anesthetistStaffId: ['anaesthetist'], scrubNurseStaffId: ['theatre-nurse', 'nurse'], circulatingNurseStaffId: ['theatre-nurse', 'nurse'] } as const;
  const pick = (k: 'leadSurgeonStaffId' | 'anesthetistStaffId' | 'scrubNurseStaffId' | 'circulatingNurseStaffId', label: string, list: Member[], optional: boolean, none: string) => spot(k, <><StaffPicker token={token} label={label} required={!optional} roles={[...ROLES[k]]} recent={k} value={picked[k] ?? null} onChange={(person) => { setPicked((c) => ({ ...c, [k]: person })); put(k, person?.id ?? ''); }} emptyLabel={optional ? 'Not assigned yet' : 'Type a name'} />{list.length === 0 && <p className="mt-1 text-sm text-amber-900">{none}</p>}</>);
  return <Modal title={`Schedule: ${request.procedureName}`} onClose={onClose} busy={busy}><form onSubmit={submit} noValidate className="space-y-4">
    <p className="rounded-xl bg-emerald-50 px-4 py-3 text-base font-semibold text-emerald-950">Choose the theatre, time and team. The surgery then appears on the theatre board.</p>
    <p className="text-sm text-slate-700"><RecordLink kind="patient" id={request.patientId}>{request.patientName}</RecordLink> · <RecordLink kind="patient" id={request.patientId}>{formatMrn(request.patientMrn)}</RecordLink> · {request.requestNumber}</p>
    {!request.hasEncounter && <p className="text-sm text-rose-800">This request has no visit and cannot be scheduled.</p>}
    {errors.form && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-900">{errors.form}</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      {spot('theatreLocationId', <Field label="Theatre"><select className={inputClass} aria-invalid={Boolean(errors.theatreLocationId)} value={form.theatreLocationId} onChange={(e) => put('theatreLocationId', e.target.value)}><option value="">Choose theatre</option>{theatres.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>)}
      {spot('start', <Field label="Start"><DateTimeField value={form.start} min={hospitalToday()} onChange={(v) => put('start', v)} /></Field>)}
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
    {phase && <ol className="mb-1 flex gap-2 text-sm font-semibold" aria-label="Checklist steps">{(['sign_in', 'time_out', 'sign_out'] as const).map((p, i) => <li key={p} className={`flex-1 rounded-xl px-3 py-2 text-center ${p === phase ? 'bg-emerald-800 text-white' : session.checklist[p === 'sign_in' ? 'signIn' : p === 'time_out' ? 'timeOut' : 'signOut'] ? 'bg-emerald-50 text-emerald-950' : 'bg-slate-100 text-slate-700'}`}>{i + 1}. {WHO_CHECKLIST[p].title}</li>)}</ol>}
    {phase && <ul className="space-y-3">{WHO_CHECKLIST[phase].items.map((item) => <li key={item.key} className={`rounded-2xl border p-4 ${answers[item.key] !== undefined && answers[item.key] !== '' && answers[item.key] !== false ? 'border-emerald-300 bg-emerald-50/50' : 'border-slate-200'}`}>
      <p className="text-base font-semibold text-slate-950">{item.label}</p>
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
