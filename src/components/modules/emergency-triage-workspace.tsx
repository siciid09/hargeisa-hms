'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { LeadClinicianField, OwnerRecordSelect } from './emergency-pickers';
import { ArrivalFields, NewArrivalDialog, UnknownPatientDialog, emptyArrival, relationshipLabel, type ArrivalDetails } from './emergency-arrival-dialogs';
import { PatientIdentityPanel } from './patient-identity-panel';
import { triageHistoryActionLabel, type EmergencyTriageHistoryEntry } from './emergency-triage-history';
import { RecordLink } from '@/components/ui/record-link';

type Row = Record<string, unknown>;
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string }; meta?: { total?: number } };
const panel = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const input = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const primary = 'min-h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50';
const secondary = 'min-h-9 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';

function str(row: Row | null | undefined, key: string, fallback = '—') {
  const value = row?.[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}
function idempotencyKey() { return crypto.randomUUID(); }
function displayDate(value: unknown) {
  if (typeof value !== 'string' && !(value instanceof Date)) return 'Time not recorded';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Time not recorded' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

async function api<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  const result = await response.json() as Envelope<T>;
  if (!response.ok || !result.success || result.data === undefined) throw new Error(result.error?.message || 'This could not be saved. Try again.');
  return result.data;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="grid gap-1.5 text-xs font-semibold text-slate-700"><span>{label}</span>{children}</label>;
}

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'blue' | 'amber' | 'green' | 'red' }) {
  const colors = { slate: 'bg-slate-100 text-slate-700', blue: 'bg-blue-50 text-blue-800', amber: 'bg-amber-50 text-amber-800', green: 'bg-emerald-50 text-emerald-800', red: 'bg-red-50 text-red-800' };
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${colors[tone]}`}>{children}</span>;
}

function Section({ title, eyebrow, children, action }: { title: string; eyebrow?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return <section className={panel}><header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3.5"><div>{eyebrow && <p className="text-xs font-bold uppercase tracking-[0.15em] text-blue-700">{eyebrow}</p>}<h2 className="mt-0.5 text-sm font-semibold text-slate-900">{title}</h2></div>{action}</header><div className="p-4">{children}</div></section>;
}

export function EmergencyTriageWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canReadEvents = permissions.has('emergency_events.read');
  const canCreateEvents = permissions.has('emergency_events.create');
  const canUpdateEvents = permissions.has('emergency_events.update');
  const canReadAdmissions = permissions.has('admissions.read');
  const canCreateAdmissions = permissions.has('admissions.create');
  const canUpdateAdmissions = permissions.has('admissions.update');
  const canReadTriage = permissions.has('triage_assessments.read');
  const canCreateTriage = permissions.has('triage_assessments.create');
  const canUpdateTriage = permissions.has('triage_assessments.update');
  const [events, setEvents] = useState<Row[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [triage, setTriage] = useState<Row[]>([]);
  const [triageEventId, setTriageEventId] = useState('');
  const [episodeHistory, setEpisodeHistory] = useState<Row[]>([]);
  const [episodeHistoryEventId, setEpisodeHistoryEventId] = useState('');
  const [assessmentHistory, setAssessmentHistory] = useState<EmergencyTriageHistoryEntry[]>([]);
  const [assessmentHistoryId, setAssessmentHistoryId] = useState('');
  const [range, setRange] = useState<'day' | 'all'>('day');
  const [queueState, setQueueState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<'arrival' | 'unknown' | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState('');
  const [matchingAdmissions, setMatchingAdmissions] = useState<Row[]>([]);
  const [admissionLookupState, setAdmissionLookupState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [handoffAdmissionId, setHandoffAdmissionId] = useState('');
  const [handoffAdmissionVerified, setHandoffAdmissionVerified] = useState(false);
  const [creationNeedsLookup, setCreationNeedsLookup] = useState(false);
  const [handoffMessage, setHandoffMessage] = useState('');
  const [handoffEventId, setHandoffEventId] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const admissionCreateAttemptRef = useRef<{ eventId: string; encounterId: string; patientId: string; body: Row; key: string } | null>(null);
  const admissionCreationInFlightRef = useRef(false);
  const acknowledgementKeyRef = useRef<{ eventId: string; resourceId: string; key: string } | null>(null);
  const acknowledgementInFlightRef = useRef(false);
  const selectedIdRef = useRef(selectedId);
  const selected = events.find((item) => str(item, 'id', '') === selectedId) ?? null;
  const visibleTriage = triageEventId === selectedId ? triage : [];
  const visibleEpisodeHistory = episodeHistoryEventId === selectedId ? episodeHistory : [];
  const selectedAdmissions = handoffEventId === selectedId ? matchingAdmissions : [];
  const selectedLookupState = handoffEventId === selectedId ? admissionLookupState : 'idle';
  const selectedHandoffAdmissionId = handoffEventId === selectedId ? handoffAdmissionId : '';
  const selectedHandoffAdmissionVerified = handoffEventId === selectedId && handoffAdmissionVerified;
  const selectedCreationNeedsLookup = handoffEventId === selectedId && creationNeedsLookup;
  const selectedHandoffMessage = handoffEventId === selectedId ? handoffMessage : '';
  const currentAssessment = visibleTriage[0] ?? null;
  const visibleAssessmentHistory = currentAssessment && assessmentHistoryId === str(currentAssessment, 'id', '') ? assessmentHistory : [];

  const refresh = useCallback(() => setRefreshKey((value) => value + 1), []);
  // Waiting times tick every minute; the queue refreshes every 30 seconds.
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t); }, []);
  useEffect(() => { const t = window.setInterval(() => setRefreshKey((value) => value + 1), 30_000); return () => window.clearInterval(t); }, []);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    if (acknowledgementKeyRef.current && acknowledgementKeyRef.current.eventId !== selectedId) {
      acknowledgementKeyRef.current = null;
    }
    if (admissionCreateAttemptRef.current && admissionCreateAttemptRef.current.eventId !== selectedId) {
      admissionCreateAttemptRef.current = null;
    }
  }, [selectedId]);

  const loadQueue = useCallback(async () => {
    if (!token || !canReadEvents) { setQueueState('ready'); return; }
    setQueueState((current) => (current === 'ready' ? 'ready' : 'loading'));
    try {
      const result = await api<Row[]>(token, '/api/v1/emergency-events?page=1&limit=50');
      setEvents(result ?? []);
      setSelectedId((current) => current && result.some((row) => str(row, 'id', '') === current) ? current : str(result[0] ?? {}, 'id', ''));
      setQueueState('ready');
    } catch (caught) {
      setQueueState('error');
      setError(caught instanceof Error ? caught.message : 'The Emergency queue could not be loaded.');
    }
  }, [canReadEvents, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadQueue(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadQueue, refreshKey]);

  useEffect(() => {
    if (!token || !selectedId) return;
    let active = true;
    const jobs: Promise<void>[] = [];
    if (canReadTriage) jobs.push(api<{ items: Row[] }>(token, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/triage-assessments`).then((value) => { if (active) { setTriage(value.items ?? []); setTriageEventId(selectedId); } }).catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : 'Triage history could not be loaded.'); }));
    if (canReadEvents) jobs.push(api<{ items: Row[] }>(token, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/history`).then((value) => { if (active) { setEpisodeHistory(value.items ?? []); setEpisodeHistoryEventId(selectedId); } }).catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : 'Episode activity could not be loaded.'); }));
    void Promise.all(jobs);
    return () => { active = false; };
  }, [canReadEvents, canReadTriage, selectedId, token, refreshKey]);

  useEffect(() => {
    if (!token || !currentAssessment || !canReadTriage) return;
    let active = true;
    const assessmentId = str(currentAssessment, 'id', '');
    void api<{ items: EmergencyTriageHistoryEntry[] }>(token, `/api/v1/triage-assessments/${encodeURIComponent(assessmentId)}/history`)
      .then((value) => { if (active) { setAssessmentHistory(value.items ?? []); setAssessmentHistoryId(assessmentId); } })
      .catch(() => { if (active) { setAssessmentHistory([]); setAssessmentHistoryId(assessmentId); } });
    return () => { active = false; };
  }, [canReadTriage, currentAssessment, refreshKey, token]);

  async function submit(event: FormEvent<HTMLFormElement>, path: string, method = 'POST', expectedVersion?: number, omit: string[] = [], success = 'Saved.') {
    event.preventDefault();
    if (!token) return;
    setBusy(true); setNotice(''); setError('');
    try {
      const formData = new FormData(event.currentTarget);
      for (const field of omit) formData.delete(field);
      const fields = Object.fromEntries(formData.entries());
      const payload: Row = { ...fields };
      if (payload.acuityLevel !== undefined) payload.acuityLevel = payload.acuityLevel === '' ? null : Number(payload.acuityLevel);
      if (payload.painScore !== undefined) payload.painScore = payload.painScore === '' ? null : Number(payload.painScore);
      if (expectedVersion !== undefined) payload.expectedVersion = expectedVersion;
      await api(token, path, { method, headers: { 'Idempotency-Key': idempotencyKey(), 'X-Request-Id': idempotencyKey() }, body: JSON.stringify(payload) });
      setNotice(success);
      refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The action could not be completed.'); }
    finally { setBusy(false); }
  }

  async function command(path: string, payload: Row = {}, success = 'Saved.') {
    if (!token) return;
    setBusy(true); setNotice(''); setError('');
    try {
      await api(token, path, { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey(), 'X-Request-Id': idempotencyKey() }, body: JSON.stringify(payload) });
      setNotice(success); refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The action could not be completed.'); }
    finally { setBusy(false); }
  }

  async function findMatchingAdmissions() {
    if (!token || !selected || !canReadAdmissions) return;
    setHandoffEventId(selectedId);
    setAdmissionLookupState('loading'); setError(''); setHandoffMessage('');
    try {
      const encounterId = str(selected, 'encounterId', '');
      const patientId = str(selected, 'patientId', '');
      const result = await api<Row[]>(token, `/api/v1/encounters/${encodeURIComponent(encounterId)}/admissions?patientId=${encodeURIComponent(patientId)}&status=admitted&page=1&limit=50`);
      const matching = (result ?? []).filter((row) => str(row, 'encounterId', '') === encounterId && str(row, 'patientId', '') === patientId && str(row, 'status', '') === 'admitted');
      setMatchingAdmissions(matching);
      setAdmissionLookupState('ready');
      setCreationNeedsLookup(false);
      if (matching.length === 0) setHandoffMessage('No admission yet for this visit. Press Admit now.');
    } catch (caught) {
      setAdmissionLookupState('error');
      setError(caught instanceof Error ? caught.message : 'Matching admissions could not be loaded.');
    }
  }

  async function acknowledgeAdmission(admissionId: string) {
    if (!token || !selected || !canUpdateEvents || !canUpdateAdmissions || !admissionId || acknowledgementInFlightRef.current) return;
    const pending = acknowledgementKeyRef.current;
    const idempotencyKeyForAttempt = pending?.eventId === selectedId && pending.resourceId === admissionId
      ? pending.key
      : idempotencyKey();
    acknowledgementKeyRef.current = { eventId: selectedId, resourceId: admissionId, key: idempotencyKeyForAttempt };
    acknowledgementInFlightRef.current = true;
    setHandoffEventId(selectedId);
    setBusy(true); setNotice(''); setError(''); setHandoffMessage('Linking the admission to this visit…');
    try {
      const result = await api<Row>(token, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/disposition-acknowledgement`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKeyForAttempt, 'X-Request-Id': idempotencyKey() }, body: JSON.stringify({ resourceId: admissionId }),
      });
      if (str(result, 'workflowStatus', '') !== 'closed' || str(result, 'disposition', '') !== 'admitted') {
        throw new Error('The admission was not linked. Press "Try linking again".');
      }
      setHandoffAdmissionId('');
      setHandoffAdmissionVerified(false);
      setHandoffMessage('');
      if (acknowledgementKeyRef.current?.eventId === selectedId && acknowledgementKeyRef.current.resourceId === admissionId) {
        acknowledgementKeyRef.current = null;
      }
      setNotice('Admitted. The emergency visit is closed.');
      refresh();
    } catch (caught) {
      setHandoffAdmissionId(admissionId);
      setHandoffAdmissionVerified(true);
      setHandoffMessage('The admission is saved but not linked yet. Press "Try linking again"; do not admit again.');
      setError(caught instanceof Error ? caught.message : 'Admission acknowledgement failed.');
    } finally { acknowledgementInFlightRef.current = false; setBusy(false); }
  }

  async function createAdmissionAndAcknowledge() {
    if (!token || !selected || !canCreateAdmissions || !canUpdateAdmissions || !canUpdateEvents || admissionCreationInFlightRef.current) return;
    admissionCreationInFlightRef.current = true;
    setHandoffEventId(selectedId);
    setBusy(true); setNotice(''); setError(''); setHandoffMessage('Admitting…');
    try {
      const encounterId = str(selected, 'encounterId', '');
      const patientId = str(selected, 'patientId', '');
      const priorAttempt = admissionCreateAttemptRef.current;
      const attempt = priorAttempt?.eventId === selectedId && priorAttempt.encounterId === encounterId && priorAttempt.patientId === patientId
        ? priorAttempt
        : {
          eventId: selectedId,
          encounterId,
          patientId,
          body: { encounterId, patientId, admittedAt: new Date().toISOString() },
          key: idempotencyKey(),
        };
      admissionCreateAttemptRef.current = attempt;
      const created = await api<Row>(token, '/api/v1/admissions', {
        method: 'POST', headers: { 'Idempotency-Key': attempt.key, 'X-Request-Id': idempotencyKey() },
        body: JSON.stringify(attempt.body),
      });
      const admissionId = str(created, 'id', '');
      if (!admissionId) throw new Error('The admission could not be confirmed. Press "Check for an existing admission" before trying again.');
      if (str(created, 'encounterId', '') !== encounterId || str(created, 'patientId', '') !== patientId || str(created, 'status', '') !== 'admitted') {
        throw new Error('The admission does not match this visit, so it was not linked. Ask an administrator.');
      }
      if (admissionCreateAttemptRef.current === attempt) admissionCreateAttemptRef.current = null;
      if (selectedIdRef.current !== attempt.eventId) return;
      setCreationNeedsLookup(false);
      setHandoffAdmissionId(admissionId);
      setHandoffMessage('Admission created. Linking it to this visit…');
      setHandoffAdmissionVerified(true);
      await acknowledgeAdmission(admissionId);
    } catch (caught) {
      setCreationNeedsLookup(true);
      setHandoffMessage('Not admitted yet. Press "Try admitting again" or "Check for an existing admission".');
      setError(caught instanceof Error ? caught.message : 'Admission creation failed.');
    } finally { admissionCreationInFlightRef.current = false; setBusy(false); }
  }

  if (!shell) return <DsPage area="auto" aria-busy="true" className="mx-auto max-w-7xl px-4 py-8"><div className={`${panel} p-6`} role="status"><h1 className="text-lg font-semibold text-slate-900">Loading Emergency…</h1></div></DsPage>;

  // Note 19: the list opens on the last 24 hours; anyone waiting longer is counted above it, never just hidden.
  const DAY = 24 * 60;
  const older = events.filter((row) => (waitingMinutes(row, now) ?? 0) >= DAY);
  const shownEvents = range === 'all' ? events : events.filter((row) => (waitingMinutes(row, now) ?? 0) < DAY || str(row, 'id', '') === selectedId);
  const cardStatus = (row: Row) => str(row, 'workflowStatus', '') === 'awaiting_triage' && acuityOf(row) ? 'Triage not finished' : STATUS_LABEL[str(row, 'workflowStatus', '')] ?? humanize(str(row, 'workflowStatus', ''));
  const openTriage = (id: string) => { setSelectedId(id); window.setTimeout(() => { const form = document.getElementById('triage-panel'); form?.scrollIntoView({ block: 'start', behavior: 'smooth' }); form?.querySelector<HTMLElement>('select, input, textarea')?.focus({ preventScroll: true }); }, 250); };
  const status = str(selected, 'workflowStatus', '');
  const selectedAcuity = selected ? acuityOf(selected) : null;
  const arrival = (selected?.arrival ?? null) as ArrivalDetails | null;
  return <DsPage area="clinical" className="mx-auto max-w-[1500px] space-y-5 px-4 py-6 lg:px-7">
    <DsPageHeader title="Emergency & Triage" description="Every emergency patient, sickest first. Start a visit, triage, treat and record the outcome." icon="siren"
      meta={<span>{events.length} in the department</span>}
      actions={canCreateEvents ? <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setDialog('unknown')} className="min-h-12 rounded-xl bg-white px-5 text-base font-bold text-rose-800 shadow-sm hover:bg-rose-50">Unknown patient</button>
        <button type="button" onClick={() => setDialog('arrival')} className="min-h-12 rounded-xl border-2 border-white px-5 text-base font-bold text-white hover:bg-white/10">New arrival</button>
      </div> : undefined} />

    {(notice || error) && <div role={error ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm ${error ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{error || notice}<button type="button" className="ml-3 font-semibold underline" onClick={() => { setError(''); setNotice(''); }}>Dismiss</button></div>}
    {!canReadEvents && <div className={`${panel} p-5`}><h2 className="font-semibold text-slate-900">You cannot see the emergency queue</h2><p className="mt-1 text-sm text-slate-600">Ask an administrator if you work in Emergency.</p></div>}
    {canReadEvents && !canCreateEvents && <p className="text-sm text-slate-600">Doctors, nurses and reception register new arrivals and unknown patients. You can follow each patient here.</p>}
    {dialog === 'arrival' && <NewArrivalDialog token={token} onClose={() => setDialog(null)} onOpened={(id, message) => { setDialog(null); setSelectedId(id); setNotice(message); setError(''); refresh(); }} />}
    {dialog === 'unknown' && <UnknownPatientDialog token={token} onClose={() => setDialog(null)} onOpened={(id, message) => { setDialog(null); setSelectedId(id); setNotice(message); setError(''); refresh(); }} />}

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(320px,.8fr)_minmax(0,1.7fr)]">
      <section aria-label="Emergency queue" className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-lg font-bold text-slate-900">Queue</h2><button className={`${secondary} btn-tone btn-secondary`} type="button" onClick={refresh}>Refresh</button></div>
        <ul className="flex flex-wrap gap-2 text-xs" aria-label="Acuity colours">{[1, 2, 3, 4, 5].map((level) => <li key={level} className={`rounded-full px-2 py-0.5 font-bold ${ACUITY[level].chip}`}>{level} {ACUITY[level].label}</li>)}</ul>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">{([['day', `Last 24 hours (${events.length - older.length})`], ['all', `Everyone (${events.length})`]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={range === value} onClick={() => setRange(value)} className={`min-h-10 rounded-full border px-4 text-sm font-semibold ${range === value ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-800'}`}>{label}</button>)}</div>
        {range === 'day' && older.length > 0 && <p role="note" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"><strong>{older.length} {older.length === 1 ? 'patient has' : 'patients have'} waited more than 24 hours.</strong> <button type="button" className="font-semibold underline" onClick={() => setRange('all')}>Show them</button></p>}
        {queueState === 'loading' && events.length === 0 ? <p className={`${panel} p-6 text-center text-sm text-slate-500`} role="status">Loading the queue…</p>
          : queueState === 'error' ? <p className={`${panel} p-6 text-sm text-rose-700`}>The queue could not be loaded. Press Refresh.</p>
          : events.length === 0 ? <div className={`${panel} px-4 py-10 text-center`}><p className="text-base font-semibold text-slate-700">Nobody is waiting in Emergency</p>{canCreateEvents && <p className="mt-1 text-sm text-slate-500">Press New arrival or Unknown patient when someone comes in.</p>}</div>
          : shownEvents.length === 0 ? <p className={`${panel} p-6 text-center text-sm text-slate-700`}>Nobody new in the last 24 hours.</p>
          : <ul className="space-y-2">{shownEvents.map((row) => {
            const rowId = str(row, 'id', ''); const active = rowId === selectedId; const level = acuityOf(row);
            const long = (waitingMinutes(row, now) ?? 0) >= DAY; const needsTriage = str(row, 'workflowStatus', '') === 'awaiting_triage' && (canCreateTriage || canUpdateTriage);
            return <li key={rowId} className={`overflow-hidden rounded-xl border bg-white shadow-sm transition ${active ? 'border-blue-600 ring-2 ring-blue-200' : long ? 'border-rose-400' : 'border-slate-300 hover:border-blue-400'}`}><button type="button" onClick={() => setSelectedId(rowId)} aria-current={active ? 'true' : undefined} title="Open this patient"
              className="flex w-full cursor-pointer text-left hover:bg-slate-50">
              <span className={`flex w-14 shrink-0 flex-col items-center justify-center text-center ${level ? ACUITY[level].bar : 'bg-slate-200 text-slate-700'}`}><span className="text-2xl font-black leading-none">{level ?? '–'}</span><span className="mt-1 px-1 text-[10px] font-bold leading-tight">{level ? ACUITY[level].label : 'Not triaged'}</span></span>
              <span className="min-w-0 flex-1 p-3">
                <span className="block truncate text-base font-bold text-slate-900">{patientLabel(row)}</span>
                <span className="block truncate text-xs text-slate-600">{patientFacts(row)}</span>
                {str(row, 'chiefComplaint', '') && <span className="mt-1 block truncate text-sm text-slate-700">{str(row, 'chiefComplaint')}</span>}
                <span className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs"><span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">{cardStatus(row)}</span><span className={long ? 'rounded-full bg-rose-700 px-2 py-0.5 font-bold text-white' : waitTone(waitingMinutes(row, now))}>waiting {formatWait(waitingMinutes(row, now))}</span></span>
              </span>
            </button>
            {needsTriage && <div className="border-t border-slate-200 p-2"><button type="button" onClick={() => openTriage(rowId)} aria-label={`${acuityOf(row) ? 'Finish triage' : 'Triage'} ${patientLabel(row)}`} className="min-h-11 w-full rounded-lg text-sm font-bold btn-tone btn-confirm">{acuityOf(row) ? 'Finish triage' : 'Triage'}</button></div>}
            </li>;
          })}</ul>}
      </section>

      <div className="space-y-5">
        {!selected ? <div className={`${panel} p-8 text-center text-sm text-slate-600`}>Choose a patient from the queue.</div> : <>
          <section aria-label="Selected patient" className={`${panel} overflow-hidden`}>
            <div className={`h-2 ${selectedAcuity ? ACUITY[selectedAcuity].bar : 'bg-slate-200'}`} />
            <div className="flex flex-wrap items-start justify-between gap-4 p-5">
              <div className="min-w-0">
                <h2 className="text-2xl font-bold text-slate-900">{patientLabel(selected)}</h2>
                <p className="mt-1 text-sm text-slate-600">{patientFacts(selected)}{str(selected, 'encounterNumber', '') ? ` · Visit ${str(selected, 'encounterNumber')}` : ''}</p>
                <p className="mt-2 flex flex-wrap gap-2 text-sm"><Badge tone={selectedAcuity && selectedAcuity <= 2 ? 'red' : 'blue'}>{selectedAcuity ? `Acuity ${selectedAcuity} · ${ACUITY[selectedAcuity].label}` : 'Not triaged yet'}</Badge><Badge tone={status === 'awaiting_triage' && selectedAcuity ? 'amber' : 'slate'}>{cardStatus(selected)}</Badge><span className={`self-center ${waitTone(waitingMinutes(selected, now))}`}>In Emergency {formatWait(waitingMinutes(selected, now))}</span></p>
                {str(selected, 'leadStaffName', '') && <p className="mt-2 text-sm text-slate-700">Lead clinician: <strong>{str(selected, 'leadStaffName')}</strong></p>}
              </div>
              <div className="flex flex-wrap gap-2"><Link className={`${secondary} inline-flex items-center`} href={`/clinical/${encodeURIComponent(str(selected, 'patientId', ''))}`}>Patient record</Link><Link className={`${secondary} inline-flex items-center`} href={`/patients/${encodeURIComponent(str(selected, 'patientId', ''))}`}>Patient profile</Link></div>
            </div>
            {str(selected, 'identityStatus', '') === 'provisional' && <div className="px-5 pb-5"><PatientIdentityPanel token={token} patient={{ id: str(selected, 'patientId', ''), identity_status: 'provisional', provisional_code: str(selected, 'provisionalCode', '') || null }} canLink={permissions.has('patients.update')} onLinked={() => { setNotice('Linked to the real patient record. Care continues on this visit.'); refresh(); }} /></div>}
            <ArrivalSummary token={token} selected={selected} arrival={arrival} canEdit={canUpdateEvents && !['closed', 'cancelled'].includes(status)} onSaved={() => { setNotice('Arrival details saved.'); refresh(); }} />
          </section>

          <div className="grid gap-5 2xl:grid-cols-2">
            <div id="triage-panel" className="scroll-mt-24"><Section title="Triage" eyebrow="Acuity 1 (most urgent) to 5" action={currentAssessment ? <Badge tone={str(currentAssessment, 'assessmentStatus') === 'finalized' ? 'green' : 'amber'}>{TRIAGE_STATUS[str(currentAssessment, 'assessmentStatus', '')] ?? humanize(str(currentAssessment, 'assessmentStatus', ''))}</Badge> : undefined}>
              {canReadTriage && visibleTriage.length > 0 ? <div className="mb-4 space-y-2">{visibleTriage.map((item) => <div key={str(item, 'id')} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2"><span><strong className="text-sm text-slate-900">{TRIAGE_TYPE[str(item, 'assessmentType', '')] ?? 'Triage'}</strong><span className="ml-2 text-xs text-slate-500">{displayDate(item.assessedAt)}</span></span><span className="flex items-center gap-2"><Badge tone={str(item, 'assessmentStatus') === 'finalized' ? 'green' : 'slate'}>{TRIAGE_STATUS[str(item, 'assessmentStatus', '')] ?? humanize(str(item, 'assessmentStatus', ''))}</Badge>{item.acuityLevel ? <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${ACUITY[Number(item.acuityLevel)]?.chip ?? ''}`}>Acuity {str(item, 'acuityLevel')}</span> : <span className="text-xs text-slate-500">No acuity yet</span>}</span></div>)}</div> : <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Not triaged yet.</p>}
              {(canCreateTriage || (isDraftAssessment(currentAssessment) && canUpdateTriage)) && !['closed','cancelled','legacy_unclassified'].includes(status) && <form key={`${selectedId}-${str(currentAssessment ?? {}, 'id', 'new')}-${str(currentAssessment ?? {}, 'version', '0')}`} className="grid gap-3" onSubmit={(event) => {
                const isDraft = currentAssessment && str(currentAssessment, 'assessmentStatus') === 'draft';
                const route = isDraft ? `/api/v1/triage-assessments/${encodeURIComponent(str(currentAssessment, 'id', ''))}` : `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/triage-assessments`;
                void submit(event, route, isDraft ? 'PATCH' : 'POST', isDraft ? Number(currentAssessment?.version) : undefined, [], 'Triage saved, but not finished yet. Press Finish triage.');
              }}>
                <div className="grid gap-3 sm:grid-cols-2"><Field label="Acuity"><select className={input} name="acuityLevel" defaultValue={str(currentAssessment ?? {}, 'acuityLevel', '')}><option value="">Choose…</option>{[1, 2, 3, 4, 5].map((level) => <option key={level} value={level}>{level} · {ACUITY[level].label} ({ACUITY[level].colour})</option>)}</select></Field><Field label="How they arrived"><select className={input} name="arrivalModeCode" defaultValue={str(currentAssessment ?? {}, 'arrivalModeCode', 'unknown')}><option value="unknown">Not known</option><option value="walk_in">Walked in</option><option value="ambulance">Ambulance</option><option value="private_vehicle">Private car</option><option value="interfacility_transfer">Transfer from another hospital</option><option value="referral">Referral</option><option value="police">Police</option><option value="other">Other</option></select></Field></div>
                <div className="grid gap-3 sm:grid-cols-2"><Field label="Pain score (0–10)"><input className={input} name="painScore" type="number" min="0" max="10" step="1" defaultValue={currentAssessment?.painScore == null ? '' : String(currentAssessment.painScore)} /></Field><Field label="Consciousness"><select className={input} name="consciousnessCode" defaultValue={str(currentAssessment ?? {}, 'consciousnessCode', 'unable_to_assess')}><option value="unable_to_assess">Cannot assess</option><option value="alert">Alert</option><option value="responds_to_voice">Responds to voice</option><option value="responds_to_pain">Responds to pain</option><option value="unresponsive">Unresponsive</option></select></Field></div>
                <Field label="Main complaint"><textarea className={`${input} min-h-20 py-2`} name="chiefComplaint" maxLength={5000} defaultValue={str(currentAssessment ?? {}, 'chiefComplaint', '')} /></Field>
                <Field label="Triage note"><textarea className={`${input} min-h-16 py-2`} name="notes" maxLength={5000} defaultValue={str(currentAssessment ?? {}, 'notes', '')} /></Field>
                {currentAssessment && isDraftAssessment(currentAssessment) && <p role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-950">{currentAssessment.acuityLevel ? 'Triage is saved but not finished. Check it, then press Finish triage.' : 'Triage is not finished. Choose the acuity, press Save triage, then Finish triage.'}</p>}
                <div className="flex flex-wrap gap-2"><button className={`${primary} btn-tone btn-confirm`} disabled={busy || (!isDraftAssessment(currentAssessment) && !canCreateTriage) || (isDraftAssessment(currentAssessment) && !canUpdateTriage)} type="submit">{isDraftAssessment(currentAssessment) ? 'Save triage' : currentAssessment ? 'Start reassessment' : 'Save triage'}</button>{currentAssessment && isDraftAssessment(currentAssessment) && canUpdateTriage && <button className={`${secondary} btn-tone btn-confirm`} disabled={busy || !currentAssessment.acuityLevel} type="button" title={currentAssessment.acuityLevel ? undefined : 'Choose the acuity and save first'} onClick={() => void command(`/api/v1/triage-assessments/${encodeURIComponent(str(currentAssessment, 'id', ''))}/finalize`, { expectedVersion: Number(currentAssessment.version) }, 'Triage finished.')}>Finish triage</button>}</div>
              </form>}
              {currentAssessment && str(currentAssessment, 'assessmentStatus') === 'finalized' && canUpdateTriage && <div className="mt-3 flex flex-wrap gap-2"><button className={`${secondary} btn-tone btn-confirm`} disabled={busy} type="button" onClick={() => { const reason = window.prompt('Why are you correcting this triage?'); if (!reason?.trim()) return; void command(`/api/v1/triage-assessments/${encodeURIComponent(str(currentAssessment, 'id', ''))}/corrections`, { expectedVersion: Number(currentAssessment.version), reason, acuityLevel: currentAssessment.acuityLevel, chiefComplaint: currentAssessment.chiefComplaint, arrivalModeCode: currentAssessment.arrivalModeCode, painScore: currentAssessment.painScore, consciousnessCode: currentAssessment.consciousnessCode, notes: currentAssessment.notes }); }}>Correct triage</button><button className="min-h-9 rounded-md border border-rose-200 px-3 text-sm font-medium text-rose-700 hover:bg-rose-50 btn-tone btn-danger" disabled={busy} type="button" onClick={() => { const reason = window.prompt('Why is this triage wrong?'); if (reason?.trim()) void command(`/api/v1/triage-assessments/${encodeURIComponent(str(currentAssessment, 'id', ''))}/void`, { expectedVersion: Number(currentAssessment.version), reason }); }}>Mark as entered in error</button></div>}
              <div className="mt-4 border-t border-slate-100 pt-3"><p className="text-xs font-semibold text-slate-500">Triage history</p>{visibleAssessmentHistory.length ? <ol className="mt-2 space-y-2">{visibleAssessmentHistory.map((entry) => <li key={entry.id} className="flex justify-between gap-3 text-xs text-slate-600"><span>{triageHistoryActionLabel(entry)}</span><span>{displayDate(entry.occurred_at)}</span></li>)}</ol> : <p className="mt-2 text-xs text-slate-500">Nothing saved yet.</p>}</div>
            </Section></div>

            <Section title="Next steps" eyebrow="Doctor, care and outcome">
              <div className="grid gap-4">
                {canUpdateEvents && <div className="rounded-lg border border-slate-100 p-3"><p className="text-sm font-semibold text-slate-800">Lead clinician</p><form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => void submit(event, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/assignments`, 'POST', Number(selected.version))}><div className="min-w-56 flex-1"><LeadClinicianField token={token} /></div><button className={`${secondary} btn-tone btn-confirm`} disabled={busy} type="submit">Assign</button></form><p className="mt-1 text-xs text-slate-500">The doctor responsible for this patient now.</p></div>}
                {canUpdateEvents && <div className="flex flex-wrap gap-2">{['awaiting_provider','in_care','observation'].filter((target) => transitionAllowed(status, target)).map((target) => <button key={target} type="button" className={secondary} disabled={busy} onClick={() => void command(`/api/v1/emergency-events/${encodeURIComponent(selectedId)}/transitions`, { expectedVersion: Number(selected.version), targetState: target }, `Now: ${STATUS_LABEL[target]}.`)}>{MOVE_LABEL[target]}</button>)}</div>}
                {canUpdateEvents && !['disposition_pending', 'closed', 'cancelled'].includes(status) && <form className="grid gap-3 rounded-lg border border-slate-100 p-3" onSubmit={(event) => void submit(event, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/disposition`, 'POST', Number(selected.version))}><p className="text-sm font-semibold text-slate-800">Outcome</p><Field label="What happens to the patient"><select className={input} name="disposition" defaultValue=""><option value="" disabled>Choose…</option><option value="discharged">Discharged home</option><option value="admitted">Admitted to a ward</option><option value="transferred">Transferred to another hospital</option><option value="LWBS">Left before being seen</option><option value="LAMA">Left against medical advice</option><option value="deceased">Died</option></select></Field><Field label="Reason (needed for leaving early or death)"><textarea className={`${input} min-h-16 py-2`} name="reason" maxLength={2000}/></Field><p className="text-xs text-slate-500">Discharge, admission and transfer are confirmed when that record is made; the visit stays open until then.</p><button className={`${primary} btn-tone btn-confirm`} type="submit" disabled={busy}>Save outcome</button></form>}
                {status === 'disposition_pending' && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Outcome chosen: <strong>{DISPOSITION_LABEL[str(selected, 'requestedDisposition', '')] ?? humanize(str(selected, 'requestedDisposition', ''))}</strong>. Waiting for the {str(selected, 'requestedDisposition', '') === 'admitted' ? 'admission' : str(selected, 'requestedDisposition', '') === 'transferred' ? 'transfer' : 'discharge'} record; the visit stays open until it is linked below.</p>}
                {status === 'disposition_pending' && str(selected, 'requestedDisposition', '') === 'admitted' && canUpdateEvents && <div className="grid gap-3 rounded-lg border border-blue-100 bg-blue-50/40 p-3" aria-label="Admit this patient">
                  <p className="text-sm font-semibold text-slate-800">Admit this patient</p>
                  {selectedHandoffMessage && <p role="status" className="text-sm text-blue-900">{selectedHandoffMessage}</p>}
                  {canReadAdmissions && <div className="grid gap-2"><button className={`${secondary} btn-tone btn-view`} type="button" disabled={busy || selectedLookupState === 'loading'} onClick={() => void findMatchingAdmissions()}>{selectedLookupState === 'loading' ? 'Checking…' : 'Check for an existing admission'}</button>
                    {selectedLookupState === 'ready' && selectedAdmissions.length > 0 && <ul className="grid gap-2" aria-label="Existing admissions">{selectedAdmissions.map((admission) => <li key={str(admission, 'id')} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white p-2"><span className="text-sm"><strong><RecordLink kind="admission" id={str(admission, 'id')}>{str(admission, 'admissionNumber', 'Admission')}</RecordLink></strong><span className="ml-2 text-xs text-slate-500">{humanize(str(admission, 'status', ''))}</span></span><button className={secondary} type="button" disabled={busy || !canUpdateAdmissions} onClick={() => void acknowledgeAdmission(str(admission, 'id', ''))}>Use this admission</button></li>)}</ul>}
                  </div>}
                  {selectedHandoffAdmissionId && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-white p-2"><span className="text-xs text-slate-700">Admission created for this visit.</span>{selectedHandoffAdmissionVerified ? <button className={`${secondary} btn-tone btn-secondary`} type="button" disabled={busy || !canUpdateAdmissions} onClick={() => void acknowledgeAdmission(selectedHandoffAdmissionId)}>Try linking again</button> : <span className="text-xs text-rose-700">This admission is for a different visit and was not linked.</span>}</div>}
                  {canCreateAdmissions && canUpdateAdmissions && <div className="grid gap-2 border-t border-slate-200 pt-3"><button className={`${primary} btn-tone btn-confirm`} type="button" disabled={busy || Boolean(selectedHandoffAdmissionId) || selectedLookupState !== 'ready' || selectedAdmissions.length > 0} onClick={() => void createAdmissionAndAcknowledge()}>{busy ? 'Working…' : selectedCreationNeedsLookup ? 'Try admitting again' : 'Admit now'}</button><p className="text-xs text-slate-600">Check for an existing admission first, so the patient is not admitted twice.</p></div>}
                </div>}
                {status === 'disposition_pending' && str(selected, 'requestedDisposition', '') !== 'admitted' && canUpdateEvents && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void submit(event, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/disposition-acknowledgement`)}><OwnerRecordSelect token={token} patientId={str(selected, 'patientId', '')} encounterId={str(selected, 'encounterId', '')} disposition={str(selected, 'requestedDisposition', '')} /><button className={`${secondary} btn-tone btn-confirm`} disabled={busy} type="submit">Link and close visit</button></form>}
                {canUpdateEvents && status === 'awaiting_triage' && <button className="justify-self-start rounded-md border border-rose-200 px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50 btn-tone btn-danger" type="button" disabled={busy} onClick={() => { const reason = window.prompt('Why was this registered by mistake?'); if (reason?.trim()) void command(`/api/v1/emergency-events/${encodeURIComponent(selectedId)}/cancel`, { expectedVersion: Number(selected.version), reason }, 'Registration cancelled.'); }}>Registered by mistake</button>}
              </div>
            </Section>
          </div>

          <div className="grid gap-5 2xl:grid-cols-2">
            <Section title="Orders and other records" eyebrow="Open in their own pages"><div className="flex flex-wrap gap-2"><Link className={secondary} href={`/clinical/${encodeURIComponent(str(selected, 'patientId', ''))}`}>Vital signs &amp; notes</Link><Link className={secondary} href={`/laboratory`}>Laboratory</Link><Link className={secondary} href={`/radiology`}>Radiology</Link><Link className={secondary} href={`/pharmacy?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Pharmacy</Link><Link className={secondary} href={`/nursing?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Nursing</Link><Link className={secondary} href={`/referrals?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Referrals</Link><Link className={secondary} href={`/billing?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Billing</Link></div></Section>
            <Section title="Activity" eyebrow="Who did what, and when">{visibleEpisodeHistory.length ? <ol className="max-h-72 space-y-3 overflow-auto">{visibleEpisodeHistory.map((entry) => <li key={str(entry, 'id')} className="border-l-2 border-blue-200 pl-3"><div className="flex flex-wrap justify-between gap-2"><span className="text-sm font-medium text-slate-800">{ACTIVITY_LABEL[str(entry, 'action', '')] ?? humanize(str(entry, 'action', '').split('.').pop() ?? '')}</span><time className="text-xs text-slate-500">{displayDate(entry.occurred_at)}</time></div><p className="mt-1 text-xs text-slate-500">by {str(entry, 'actor_name', 'a staff member')}</p>{typeof entry.reason === 'string' && entry.reason && <p className="mt-1 text-xs text-slate-600">Reason: {entry.reason}</p>}</li>)}</ol> : <p className="text-sm text-slate-500">Nothing recorded yet.</p>}</Section>
          </div>
        </>}
      </div>
    </div>
  </DsPage>;
}

/** Who brought the patient and who gave the information, with an Edit form. */
function ArrivalSummary({ token, selected, arrival, canEdit, onSaved }: { token: string; selected: Row; arrival: ArrivalDetails | null; canEdit: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<ArrivalDetails>(arrival ?? emptyArrival());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const brought = arrival ? [arrival.broughtByName, relationshipLabel(arrival.broughtByRelationship), arrival.broughtByPhone].filter(Boolean).join(' · ') : '';
  const informant = arrival ? [arrival.informantName, arrival.informantRelationship].filter(Boolean).join(' · ') : '';
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api(token, `/api/v1/emergency-events/${encodeURIComponent(str(selected, 'id', ''))}`, { method: 'PATCH', headers: { 'Idempotency-Key': idempotencyKey() }, body: JSON.stringify({ expectedVersion: Number(selected.version), arrival: value }) });
      setEditing(false); onSaved();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The arrival details could not be saved.'); }
    finally { setBusy(false); }
  }
  return <div className="border-t border-slate-100 px-5 py-4" aria-label="Arrival details">
    {!editing ? <div className="flex flex-wrap items-start justify-between gap-3">
      <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2"><div><dt className="text-xs font-semibold text-slate-500">Brought by</dt><dd className="text-slate-900">{brought || 'Not recorded'}</dd></div><div><dt className="text-xs font-semibold text-slate-500">Information given by</dt><dd className="text-slate-900">{informant || 'Not recorded'}</dd></div></dl>
      {canEdit && <button type="button" className={secondary} onClick={() => { setValue(arrival ?? emptyArrival()); setEditing(true); }}>{arrival ? 'Edit arrival details' : 'Add arrival details'}</button>}
    </div> : <form className="grid gap-3" onSubmit={(e) => void save(e)}>
      <ArrivalFields value={value} onChange={setValue} idPrefix="ed" />
      {error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      <div className="flex gap-2"><button type="submit" disabled={busy} className={`${primary} btn-tone btn-confirm`}>{busy ? 'Saving…' : 'Save arrival details'}</button><button type="button" className={secondary} onClick={() => setEditing(false)}>Cancel</button></div>
    </form>}
  </div>;
}

// Acuity colours (fix notes D14): 1 red, 2 orange, 3 yellow, 4 green, 5 blue.
const ACUITY: Record<number, { label: string; colour: string; bar: string; chip: string }> = {
  1: { label: 'Immediate', colour: 'red', bar: 'bg-red-600 text-white', chip: 'bg-red-600 text-white' },
  2: { label: 'Very urgent', colour: 'orange', bar: 'bg-orange-500 text-white', chip: 'bg-orange-500 text-white' },
  3: { label: 'Urgent', colour: 'yellow', bar: 'bg-yellow-300 text-yellow-950', chip: 'bg-yellow-300 text-yellow-950' },
  4: { label: 'Standard', colour: 'green', bar: 'bg-green-600 text-white', chip: 'bg-green-600 text-white' },
  5: { label: 'Non-urgent', colour: 'blue', bar: 'bg-blue-600 text-white', chip: 'bg-blue-600 text-white' },
};
const STATUS_LABEL: Record<string, string> = { awaiting_triage: 'Waiting for triage', triaged: 'Triaged', awaiting_provider: 'Waiting for doctor', in_care: 'With doctor', observation: 'Under observation', disposition_pending: 'Outcome pending', closed: 'Closed', cancelled: 'Cancelled' };
const MOVE_LABEL: Record<string, string> = { awaiting_provider: 'Waiting for doctor', in_care: 'Doctor is seeing the patient', observation: 'Under observation' };
const DISPOSITION_LABEL: Record<string, string> = { discharged: 'Discharged home', admitted: 'Admitted to a ward', transferred: 'Transferred to another hospital', LWBS: 'Left before being seen', LAMA: 'Left against medical advice', deceased: 'Died' };
const TRIAGE_STATUS: Record<string, string> = { draft: 'Not finished', finalized: 'Finished', voided: 'Entered in error' };
const TRIAGE_TYPE: Record<string, string> = { initial: 'Triage', reassessment: 'Reassessment', correction: 'Correction' };
const ACTIVITY_LABEL: Record<string, string> = {
  'emergency_episode.created': 'Visit opened', 'emergency_episode.updated': 'Details updated', 'emergency_episode.assigned': 'Lead clinician assigned',
  'emergency_episode.transitioned': 'Status changed', 'emergency_episode.triaged': 'Triage finished', 'emergency_episode.cancelled': 'Registration cancelled',
  'emergency_disposition.requested': 'Outcome chosen', 'emergency_disposition.acknowledged': 'Outcome record linked', 'emergency_disposition.closed': 'Visit closed',
};
const humanize = (v: string) => (v ? v.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()) : '');
function acuityOf(row: Row): number | null { const n = Number(row.acuityLevel); return n >= 1 && n <= 5 ? n : null; }
function patientLabel(row: Row) { return str(row, 'patientName', '') || 'Patient (name not recorded)'; }
function patientFacts(row: Row) {
  const sex = str(row, 'sexAtBirth', ''); const age = row.ageYears;
  return [str(row, 'medicalRecordNumber', '') || (str(row, 'provisionalCode', '') ? `Temporary ${str(row, 'provisionalCode')}` : 'No MRN yet'),
    typeof age === 'number' ? `${age} y` : '', sex && sex !== 'unknown' ? humanize(sex) : sex === 'unknown' ? 'Sex unknown' : ''].filter(Boolean).join(' · ');
}
function waitingMinutes(row: Row, now: number) { const t = new Date(String(row.startedAt ?? '')).valueOf(); return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 60000)); }
function formatWait(m: number | null) { if (m === null) return '—'; return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; }
function waitTone(m: number | null) { return m === null ? 'text-slate-500' : m >= 120 ? 'font-bold text-rose-700' : m >= 60 ? 'font-semibold text-amber-700' : 'text-slate-600'; }

function isDraftAssessment(row: Row | null) { return Boolean(row && str(row, 'assessmentStatus') === 'draft'); }
function transitionAllowed(from: string, to: string) {
  const map: Record<string, string[]> = { triaged: ['awaiting_provider','in_care','observation'], awaiting_provider: ['in_care','observation'], in_care: ['observation'], observation: ['in_care'], disposition_pending: ['in_care','observation'] };
  return map[from]?.includes(to) ?? false;
}
