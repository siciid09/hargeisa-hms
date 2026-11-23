'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { ArrivalVisitFields, LeadClinicianField, OwnerRecordSelect, UnknownPatientRegistration } from './emergency-pickers';
import type { PickedPatient } from '@/components/ui/record-pickers';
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
  if (!response.ok || !result.success || result.data === undefined) throw new Error(result.error?.message || 'The Emergency/Triage request could not be completed.');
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
  const [queueState, setQueueState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [arrivalPatient, setArrivalPatient] = useState<PickedPatient | null>(null);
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
    setQueueState('loading');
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

  async function submit(event: FormEvent<HTMLFormElement>, path: string, method = 'POST', expectedVersion?: number, omit: string[] = []) {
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
      setNotice('Saved. Episode and clinical history have been updated.');
      refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The action could not be completed.'); }
    finally { setBusy(false); }
  }

  async function command(path: string, payload: Row = {}) {
    if (!token) return;
    setBusy(true); setNotice(''); setError('');
    try {
      await api(token, path, { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey(), 'X-Request-Id': idempotencyKey() }, body: JSON.stringify(payload) });
      setNotice('Action recorded.'); refresh();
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
      if (matching.length === 0) setHandoffMessage('No matching admission exists yet. Create one below, or refresh the list after recovering a previous attempt.');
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
    setBusy(true); setNotice(''); setError(''); setHandoffMessage('Verifying the admission and acknowledging the Emergency disposition…');
    try {
      const result = await api<Row>(token, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/disposition-acknowledgement`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKeyForAttempt, 'X-Request-Id': idempotencyKey() }, body: JSON.stringify({ resourceId: admissionId }),
      });
      if (str(result, 'workflowStatus', '') !== 'closed' || str(result, 'disposition', '') !== 'admitted') {
        throw new Error('The server did not confirm the admitted disposition. The matching admission remains available to retry acknowledgement.');
      }
      setHandoffAdmissionId('');
      setHandoffAdmissionVerified(false);
      setHandoffMessage('');
      if (acknowledgementKeyRef.current?.eventId === selectedId && acknowledgementKeyRef.current.resourceId === admissionId) {
        acknowledgementKeyRef.current = null;
      }
      setNotice('Admission verified and Emergency disposition acknowledged.');
      refresh();
    } catch (caught) {
      setHandoffAdmissionId(admissionId);
      setHandoffAdmissionVerified(true);
      setHandoffMessage('The admission is retained. Retry acknowledgement or find the matching admission; do not create another admission.');
      setError(caught instanceof Error ? caught.message : 'Admission acknowledgement failed.');
    } finally { acknowledgementInFlightRef.current = false; setBusy(false); }
  }

  async function createAdmissionAndAcknowledge() {
    if (!token || !selected || !canCreateAdmissions || !canUpdateAdmissions || !canUpdateEvents || admissionCreationInFlightRef.current) return;
    admissionCreationInFlightRef.current = true;
    setHandoffEventId(selectedId);
    setBusy(true); setNotice(''); setError(''); setHandoffMessage('Creating the admission for this patient and encounter…');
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
      if (!admissionId) throw new Error('The admission response did not include an admission ID. Find the matching admission before retrying to avoid a duplicate.');
      if (str(created, 'encounterId', '') !== encounterId || str(created, 'patientId', '') !== patientId || str(created, 'status', '') !== 'admitted') {
        throw new Error('The created admission does not match this episode. It was not acknowledged. Contact an administrator before proceeding.');
      }
      if (admissionCreateAttemptRef.current === attempt) admissionCreateAttemptRef.current = null;
      if (selectedIdRef.current !== attempt.eventId) return;
      setCreationNeedsLookup(false);
      setHandoffAdmissionId(admissionId);
      setHandoffMessage('Admission created. The server will verify its patient, encounter, and organization before acknowledging this episode.');
      setHandoffAdmissionVerified(true);
      await acknowledgeAdmission(admissionId);
    } catch (caught) {
      setCreationNeedsLookup(true);
      setHandoffMessage('The disposition remains pending. Retry creation to recover the same request, or find matching admissions.');
      setError(caught instanceof Error ? caught.message : 'Admission creation failed.');
    } finally { admissionCreationInFlightRef.current = false; setBusy(false); }
  }

  if (!shell) return <DsPage area="auto" aria-busy="true" className="mx-auto max-w-7xl px-4 py-8"><div className={`${panel} p-6`}><h1 className="text-lg font-semibold text-slate-900">Loading Emergency workspace</h1><p className="mt-2 text-sm text-slate-600">Checking your hospital access…</p></div></DsPage>;

  return <DsPage area="clinical" className="mx-auto max-w-[1500px] space-y-5 px-4 py-6 lg:px-7">
    <DsPageHeader title="Emergency & Triage" description="Coordinate arrival, acuity, clinical care, and disposition in the patient’s encounter." icon="siren" actions={<><div className="flex flex-wrap gap-2"><Link className={secondary} href="/patients">Patients</Link><Link className={secondary} href="/appointments">Encounters</Link><button className={`${secondary} btn-tone btn-secondary`} type="button" onClick={refresh}>Refresh queue</button></div></>} />

    {(notice || error) && <div role={error ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm ${error ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{error || notice}<button type="button" className="ml-3 font-semibold underline" onClick={() => { setError(''); setNotice(''); }}>Dismiss</button></div>}

    {!canReadEvents && <div className={`${panel} p-5`}><h2 className="font-semibold text-slate-900">Emergency access is unavailable</h2><p className="mt-1 text-sm text-slate-600">Your current role does not have <code>emergency_events.read</code>.</p></div>}

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(310px,.75fr)_minmax(0,1.75fr)]">
      <div className="space-y-5">
        <Section title="Active emergency queue" eyebrow="Arrival · triage · care · disposition" action={<Badge tone="blue">{events.length} active</Badge>}>
          {queueState === 'loading' ? <p className="py-8 text-center text-sm text-slate-500">Loading active episodes…</p> : queueState === 'error' ? <p className="py-6 text-sm text-rose-700">Queue unavailable. Refresh to retry.</p> : events.length === 0 ? <div className="rounded-lg bg-slate-50 px-4 py-8 text-center"><p className="text-sm font-medium text-slate-700">No active episodes</p><p className="mt-1 text-xs text-slate-500">New arrivals appear here after an encounter is opened.</p></div> : <ul className="divide-y divide-slate-100">{events.map((row) => {
            const rowId = str(row, 'id', ''); const active = rowId === selectedId;
            return <li key={rowId}><button type="button" onClick={() => setSelectedId(rowId)} className={`w-full rounded-lg px-3 py-3 text-left transition ${active ? 'bg-blue-50 ring-1 ring-blue-200' : 'hover:bg-slate-50'}`}>
              <span className="flex items-start justify-between gap-2"><span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-900">{str(row, 'eventType', 'Emergency arrival')}</span><span className="mt-1 block truncate font-mono text-xs text-slate-500">Patient {str(row, 'patientId', '')}</span></span><Badge tone={str(row, 'workflowStatus') === 'disposition_pending' ? 'amber' : 'blue'}>{str(row, 'workflowStatus').replaceAll('_', ' ')}</Badge></span>
              <span className="mt-2 flex justify-between gap-2 text-xs text-slate-500"><span>Episode opened</span><span>{displayDate(row.startedAt)}</span></span>
            </button></li>;
          })}</ul>}
        </Section>

        {canCreateEvents && <Section title="Register an arrival" eyebrow="Encounter-bound"><form className="grid gap-3" onSubmit={(event) => void submit(event, `/api/v1/encounters/${encodeURIComponent(String(new FormData(event.currentTarget).get('encounterId') ?? ''))}/emergency-events`, 'POST', undefined, ['encounterId'])}>
          <ArrivalVisitFields key={arrivalPatient?.id ?? 'none'} token={token} initialPatient={arrivalPatient} />
          <Field label="Arrival type"><select className={input} name="eventType" defaultValue="emergency"><option value="emergency">Emergency arrival</option><option value="ambulance_arrival">Ambulance arrival</option><option value="interfacility_transfer">Interfacility transfer</option></select></Field>
          <p className="text-xs leading-5 text-slate-500">The encounter determines the patient and organization. Patient data is not copied into an Emergency shadow record.</p>
          <button className={`${primary} btn-tone btn-view`} disabled={busy} type="submit">Open Emergency episode</button>
        </form></Section>}
        {canCreateEvents && <Section title="Unknown patient" eyebrow="No name or ID"><UnknownPatientRegistration token={token} onRegistered={(patient, message) => { setArrivalPatient(patient); setError(''); setNotice(message); }} /></Section>}
      </div>

      <div className="space-y-5">
        {!selected ? <div className={`${panel} p-8 text-center text-sm text-slate-600`}>Choose an episode from the active queue to review or continue care.</div> : <>
          <Section title="Episode overview" eyebrow="Shared patient and encounter context" action={<Badge tone={str(selected, 'workflowStatus') === 'disposition_pending' ? 'amber' : 'blue'}>{str(selected, 'workflowStatus').replaceAll('_', ' ')}</Badge>}>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Episode</p><p className="mt-1 break-all font-mono text-xs text-slate-800">{str(selected, 'id')}</p></div>
              <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Patient</p><Link className="mt-1 block truncate text-sm font-medium text-blue-700 hover:underline" href={`/clinical/${encodeURIComponent(str(selected, 'patientId', ''))}`}>{str(selected, 'patientId')}</Link></div>
              <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Encounter</p><Link className="mt-1 block truncate text-sm font-medium text-blue-700 hover:underline" href={`/clinical/${encodeURIComponent(str(selected, 'patientId', ''))}`}>{str(selected, 'encounterId')}</Link></div>
              <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Opened</p><p className="mt-1 text-sm text-slate-800">{displayDate(selected.startedAt)}</p></div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4"><Link className={secondary} href={`/clinical/${encodeURIComponent(str(selected, 'patientId', ''))}`}>Patient record</Link><Link className={secondary} href={`/laboratory?encounterId=${encodeURIComponent(str(selected, 'encounterId', ''))}`}>Laboratory</Link><Link className={secondary} href={`/radiology?encounterId=${encodeURIComponent(str(selected, 'encounterId', ''))}`}>Radiology</Link><Link className={secondary} href={`/nursing?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Nursing</Link><Link className={secondary} href={`/admissions?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Admissions / beds</Link><Link className={secondary} href={`/billing?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Billing</Link></div>
          </Section>

          <div className="grid gap-5 2xl:grid-cols-2">
            <Section title="Triage assessment" eyebrow="Five-level acuity · retained revisions" action={currentAssessment ? <Badge tone={str(currentAssessment, 'assessmentStatus') === 'finalized' ? 'green' : 'amber'}>{str(currentAssessment, 'assessmentStatus')}</Badge> : undefined}>
              {canReadTriage && visibleTriage.length > 0 ? <div className="mb-4 space-y-2">{visibleTriage.map((item) => <div key={str(item, 'id')} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2"><span><strong className="text-sm text-slate-900">{str(item, 'assessmentType')} assessment</strong><span className="ml-2 text-xs text-slate-500">{displayDate(item.assessedAt)}</span></span><span className="flex items-center gap-2"><Badge tone={str(item, 'assessmentStatus') === 'finalized' ? 'green' : 'slate'}>{str(item, 'assessmentStatus')}</Badge><span className="text-sm font-semibold text-slate-700">{item.acuityLevel ? `Level ${str(item, 'acuityLevel')}` : 'Acuity pending'}</span></span></div>)}</div> : <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">No triage assessment is recorded for this episode.</p>}
              {(canCreateTriage || (isDraftAssessment(currentAssessment) && canUpdateTriage)) && !['closed','cancelled','legacy_unclassified'].includes(str(selected, 'workflowStatus')) && <form className="grid gap-3" onSubmit={(event) => {
                const isDraft = currentAssessment && str(currentAssessment, 'assessmentStatus') === 'draft';
                const route = isDraft ? `/api/v1/triage-assessments/${encodeURIComponent(str(currentAssessment, 'id', ''))}` : `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/triage-assessments`;
                void submit(event, route, isDraft ? 'PATCH' : 'POST', isDraft ? Number(currentAssessment?.version) : undefined);
              }}>
                <div className="grid gap-3 sm:grid-cols-2"><Field label="Acuity level"><select className={input} name="acuityLevel" defaultValue={str(currentAssessment ?? {}, 'acuityLevel', '')}><option value="">Select level</option><option value="1">1 · Immediate</option><option value="2">2 · Very urgent</option><option value="3">3 · Urgent</option><option value="4">4 · Standard</option><option value="5">5 · Lower urgency</option></select></Field><Field label="Arrival mode"><select className={input} name="arrivalModeCode" defaultValue={str(currentAssessment ?? {}, 'arrivalModeCode', 'unknown')}><option value="unknown">Unknown</option><option value="walk_in">Walk-in</option><option value="ambulance">Ambulance</option><option value="private_vehicle">Private vehicle</option><option value="interfacility_transfer">Interfacility transfer</option><option value="referral">Referral</option><option value="police">Police</option><option value="other">Other</option></select></Field></div>
                <div className="grid gap-3 sm:grid-cols-2"><Field label="Pain score (0–10)"><input className={input} name="painScore" type="number" min="0" max="10" step="1" defaultValue={currentAssessment?.painScore == null ? '' : String(currentAssessment.painScore)} /></Field><Field label="Consciousness"><select className={input} name="consciousnessCode" defaultValue={str(currentAssessment ?? {}, 'consciousnessCode', 'unable_to_assess')}><option value="unable_to_assess">Unable to assess</option><option value="alert">Alert</option><option value="responds_to_voice">Responds to voice</option><option value="responds_to_pain">Responds to pain</option><option value="unresponsive">Unresponsive</option></select></Field></div>
                <Field label="Chief complaint"><textarea className={`${input} min-h-20 py-2`} name="chiefComplaint" maxLength={5000} defaultValue={str(currentAssessment ?? {}, 'chiefComplaint', '')} /></Field>
                <Field label="Triage note"><textarea className={`${input} min-h-16 py-2`} name="notes" maxLength={5000} defaultValue={str(currentAssessment ?? {}, 'notes', '')} /></Field>
                <div className="flex flex-wrap gap-2"><button className={`${primary} btn-tone btn-confirm`} disabled={busy || (!isDraftAssessment(currentAssessment) && !canCreateTriage) || (isDraftAssessment(currentAssessment) && !canUpdateTriage)} type="submit">{isDraftAssessment(currentAssessment) ? 'Save draft' : currentAssessment ? 'Create reassessment draft' : 'Create triage draft'}</button>{currentAssessment && isDraftAssessment(currentAssessment) && canUpdateTriage && <button className={`${secondary} btn-tone btn-confirm`} disabled={busy || !currentAssessment.acuityLevel} type="button" onClick={() => void command(`/api/v1/triage-assessments/${encodeURIComponent(str(currentAssessment, 'id', ''))}/finalize`, { expectedVersion: Number(currentAssessment.version) })}>Finalize assessment</button>}</div>
              </form>}
              {!canCreateTriage && <p className="text-sm text-slate-500">Your role does not have permission to create triage assessments.</p>}
              {currentAssessment && str(currentAssessment, 'assessmentStatus') === 'finalized' && <div className="mt-3 flex flex-wrap gap-2">{canCreateTriage && <button className={`${secondary} btn-tone btn-confirm`} disabled={busy} type="button" onClick={() => document.getElementById('triage-form')?.scrollIntoView({ behavior: 'smooth' })}>Start reassessment</button>}{canUpdateTriage && <button className={`${secondary} btn-tone btn-confirm`} disabled={busy} type="button" onClick={() => { const reason = window.prompt('Reason for correcting this finalized assessment:'); if (!reason?.trim()) return; void command(`/api/v1/triage-assessments/${encodeURIComponent(str(currentAssessment, 'id', ''))}/corrections`, { expectedVersion: Number(currentAssessment.version), reason, acuityLevel: currentAssessment.acuityLevel, chiefComplaint: currentAssessment.chiefComplaint, arrivalModeCode: currentAssessment.arrivalModeCode, painScore: currentAssessment.painScore, consciousnessCode: currentAssessment.consciousnessCode, notes: currentAssessment.notes }); }}>Create correction</button>}{canUpdateTriage && <button className="min-h-9 rounded-md border border-rose-200 px-3 text-sm font-medium text-rose-700 hover:bg-rose-50 btn-tone btn-danger" disabled={busy} type="button" onClick={() => { const reason = window.prompt('Reason for voiding this assessment:'); if (reason?.trim()) void command(`/api/v1/triage-assessments/${encodeURIComponent(str(currentAssessment, 'id', ''))}/void`, { expectedVersion: Number(currentAssessment.version), reason }); }}>Void record</button>}</div>}
              <div id="triage-form" className="mt-4 border-t border-slate-100 pt-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Triage history</p>{visibleAssessmentHistory.length ? <ol className="mt-2 space-y-2">{visibleAssessmentHistory.map((entry) => <li key={entry.id} className="flex justify-between gap-3 text-xs text-slate-600"><span>{triageHistoryActionLabel(entry)}</span><span>{displayDate(entry.occurred_at)}</span></li>)}</ol> : <p className="mt-2 text-xs text-slate-500">History entries appear after a draft or clinical action is saved.</p>}</div>
            </Section>

            <Section title="Episode actions" eyebrow="Named, versioned lifecycle commands">
              <div className="grid gap-4">
                <div className="rounded-lg border border-slate-100 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Assign lead clinician</p><form className="mt-2 flex gap-2" onSubmit={(event) => void submit(event, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/assignments`, 'POST', Number(selected.version))}><LeadClinicianField token={token} /><button className={`${secondary} btn-tone btn-confirm`} disabled={busy || !canUpdateEvents} type="submit">Assign</button></form><p className="mt-1 text-xs text-slate-500">Assignment is separate from the authenticated actor. Only active staff in this organization are accepted.</p></div>
                {canUpdateEvents && <div className="flex flex-wrap gap-2">{['awaiting_provider','in_care','observation'].filter((target) => transitionAllowed(str(selected, 'workflowStatus'), target)).map((target) => <button key={target} type="button" className={secondary} disabled={busy} onClick={() => void command(`/api/v1/emergency-events/${encodeURIComponent(selectedId)}/transitions`, { expectedVersion: Number(selected.version), targetState: target })}>Move to {target.replaceAll('_', ' ')}</button>)}</div>}
                {canUpdateEvents && <form className="grid gap-3 rounded-lg border border-slate-100 p-3" onSubmit={(event) => void submit(event, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/disposition`, 'POST', Number(selected.version))}><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Disposition</p><Field label="Requested outcome"><select className={input} name="disposition" defaultValue=""><option value="" disabled>Select outcome</option><option value="discharged">Discharged · owner acknowledgement required</option><option value="admitted">Admitted · owner acknowledgement required</option><option value="transferred">Transferred · owner acknowledgement required</option><option value="LWBS">Left without being seen</option><option value="LAMA">Left against medical advice</option><option value="deceased">Deceased · verified patient record required</option></select></Field><Field label="Reason when required"><textarea className={`${input} min-h-16 py-2`} name="reason" maxLength={2000}/></Field><button className={`${primary} btn-tone btn-confirm`} type="submit" disabled={busy}>Request disposition</button></form>}
                {str(selected, 'workflowStatus') === 'disposition_pending' && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Waiting for the owning destination module to confirm this disposition. The episode remains open until that record is acknowledged.</p>}
                {str(selected, 'workflowStatus') === 'disposition_pending' && str(selected, 'requestedDisposition', '') === 'admitted' && canUpdateEvents && <div className="grid gap-3 rounded-lg border border-blue-100 bg-blue-50/40 p-3" aria-label="Emergency admission handoff">
                  <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Complete admission handoff</p><p className="mt-1 text-sm text-slate-700">Patient <span className="font-mono text-xs">{str(selected, 'patientId')}</span> · Encounter <span className="font-mono text-xs">{str(selected, 'encounterId')}</span></p><p className="mt-1 text-xs text-slate-500">Organization: {shell.context.organizationName}. The authorized encounter supplies facility context; the server verifies the admission belongs to this patient, encounter, and organization.</p></div>
                  {selectedHandoffMessage && <p role="status" className="text-sm text-blue-900">{selectedHandoffMessage}</p>}
                  {canReadAdmissions ? <div className="grid gap-2"><button className={`${secondary} btn-tone btn-view`} type="button" disabled={busy || selectedLookupState === 'loading' || !canReadAdmissions} onClick={() => void findMatchingAdmissions()}>{selectedLookupState === 'loading' ? 'Finding matching admissions…' : 'Find matching admission'}</button>
                    {selectedLookupState === 'ready' && selectedAdmissions.length > 0 && <ul className="grid gap-2" aria-label="Matching admissions">{selectedAdmissions.map((admission) => <li key={str(admission, 'id')} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white p-2"><span className="text-sm"><strong><RecordLink kind="admission" id={str(admission, 'id')}>{str(admission, 'admissionNumber', 'Admission')}</RecordLink></strong><span className="ml-2 text-xs text-slate-500">{str(admission, 'status')}</span><span className="block font-mono text-xs text-slate-500">{str(admission, 'id')}</span></span><button className={secondary} type="button" disabled={busy || !canUpdateAdmissions} onClick={() => void acknowledgeAdmission(str(admission, 'id', ''))}>Select and acknowledge</button></li>)}</ul>}
                  </div> : <p className="text-xs text-amber-800">Your role needs <code>admissions.read</code> to find an existing admission.</p>}
                  {selectedHandoffAdmissionId && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-white p-2"><span className="text-xs text-slate-700">Admission created and linked to this episode.</span>{selectedHandoffAdmissionVerified ? <button className={`${secondary} btn-tone btn-secondary`} type="button" disabled={busy || !canUpdateAdmissions} onClick={() => void acknowledgeAdmission(selectedHandoffAdmissionId)}>Retry acknowledgement</button> : <span className="text-xs text-rose-700">Admission details did not match this episode; acknowledgement is blocked.</span>}</div>}
                  {canCreateAdmissions && canUpdateAdmissions ? <div className="grid gap-2 border-t border-slate-200 pt-3"><p className="text-xs text-slate-600">First find matching admissions. Creation is enabled only after the authorized lookup confirms that none exists, and still requires your explicit confirmation.</p><button className={`${primary} btn-tone btn-confirm`} type="button" disabled={busy || Boolean(selectedHandoffAdmissionId) || selectedLookupState !== 'ready' || selectedAdmissions.length > 0} onClick={() => void createAdmissionAndAcknowledge()}>{busy ? 'Working…' : selectedCreationNeedsLookup ? 'Retry admission creation' : 'Create admission and acknowledge'}</button>{selectedCreationNeedsLookup && !selectedHandoffAdmissionId && <p className="text-xs text-amber-800">The same request and idempotency key are retained. Retry to recover a committed admission, or find a matching admission.</p>}</div> : <p className="text-xs text-amber-800">Creating and completing this handoff requires <code>admissions.create</code> and <code>admissions.update</code>.</p>}
                </div>}
                {str(selected, 'workflowStatus') === 'disposition_pending' && str(selected, 'requestedDisposition', '') !== 'admitted' && canUpdateEvents && <form className="flex gap-2" onSubmit={(event) => void submit(event, `/api/v1/emergency-events/${encodeURIComponent(selectedId)}/disposition-acknowledgement`)}><OwnerRecordSelect token={token} patientId={str(selected, 'patientId', '')} encounterId={str(selected, 'encounterId', '')} disposition={str(selected, 'requestedDisposition', '')} /><button className={`${secondary} btn-tone btn-confirm`} disabled={busy} type="submit">Acknowledge owner record</button></form>}
                {canUpdateEvents && str(selected, 'workflowStatus') === 'awaiting_triage' && <button className="justify-self-start rounded-md border border-rose-200 px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50 btn-tone btn-danger" type="button" disabled={busy} onClick={() => { const reason = window.prompt('Reason for cancelling this pre-triage registration:'); if (reason?.trim()) void command(`/api/v1/emergency-events/${encodeURIComponent(selectedId)}/cancel`, { expectedVersion: Number(selected.version), reason }); }}>Cancel erroneous registration</button>}
              </div>
            </Section>
          </div>

          <div className="grid gap-5 2xl:grid-cols-2">
            <Section title="Care coordination" eyebrow="Use the owning clinical modules"><p className="text-sm leading-6 text-slate-600">Observations, nursing work, laboratory and radiology orders, medications, beds, referrals, and billing remain in their own records. Emergency holds the episode and links back to the shared patient and encounter.</p><div className="mt-3 flex flex-wrap gap-2"><Link className={secondary} href={`/clinical/${encodeURIComponent(str(selected, 'patientId', ''))}`}>Observations &amp; clinical record</Link><Link className={secondary} href={`/pharmacy?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Pharmacy</Link><Link className={secondary} href={`/referrals?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Referrals</Link><Link className={secondary} href={`/discharges?patientId=${encodeURIComponent(str(selected, 'patientId', ''))}`}>Discharge workflow</Link></div></Section>
            <Section title="Episode activity" eyebrow="Authenticated audit history">{visibleEpisodeHistory.length ? <ol className="max-h-72 space-y-3 overflow-auto">{visibleEpisodeHistory.map((entry) => <li key={str(entry, 'id')} className="border-l-2 border-blue-200 pl-3"><div className="flex flex-wrap justify-between gap-2"><span className="text-sm font-medium text-slate-800">{str(entry, 'action').replaceAll('_', ' ')}</span><time className="text-xs text-slate-500">{displayDate(entry.occurred_at)}</time></div><p className="mt-1 text-xs text-slate-500">Recorded by application user {str(entry, 'user_id', 'unknown actor')}</p>{typeof entry.reason === 'string' && entry.reason && <p className="mt-1 text-xs text-slate-600">Reason: {entry.reason}</p>}</li>)}</ol> : <p className="text-sm text-slate-500">No activity has been recorded yet.</p>}</Section>
          </div>
        </>}
      </div>
    </div>
  </DsPage>;
}

function isDraftAssessment(row: Row | null) { return Boolean(row && str(row, 'assessmentStatus') === 'draft'); }
function transitionAllowed(from: string, to: string) {
  const map: Record<string, string[]> = { triaged: ['awaiting_provider','in_care','observation'], awaiting_provider: ['in_care','observation'], in_care: ['observation'], observation: ['in_care'], disposition_pending: ['in_care','observation'] };
  return map[from]?.includes(to) ?? false;
}
