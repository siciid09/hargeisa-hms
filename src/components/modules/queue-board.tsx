'use client';

import { useCallback, useEffect, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import {
  QUEUE_ENTRY_RULES,
  availableQueueEntryActions,
  type QueueEntryAction,
  type QueuePriority,
} from '@/modules/queue-entries/queue-entry.workflow';
import { RecordLink } from '@/components/ui/record-link';

type Entry = {
  id: string; patientId: string; patientName: string | null; patientMrn: string | null; ticketNumber: string | null;
  priority: QueuePriority; status: string; joinedAt: string | null; calledAt: string | null; serviceStartedAt: string | null; completedAt: string | null;
};
type Board = {
  queue: { id: string; name: string; active: boolean };
  counts: { waiting: number; called: number; inService: number; completedToday: number; noShowToday: number };
  entries: Entry[];
};
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };

const REFRESH_MS = 20_000;
const buttonClass = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';
const inputClass = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const PRIORITY_STYLE: Record<QueuePriority, string> = {
  emergency: 'bg-rose-600 text-white', urgent: 'bg-amber-400 text-amber-950', routine: 'bg-slate-200 text-slate-700',
};

async function read<T>(response: Response, fallback: string): Promise<T> {
  let result: Envelope<T>;
  try { result = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !result.success || result.data === undefined) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again.' : result.error?.message || fallback);
  return result.data;
}
function minutesSince(value: string | null, now: number) {
  if (!value) return '';
  const minutes = Math.max(0, Math.round((now - new Date(value).valueOf()) / 60000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
function patientLabel(patient: Patient) { return patient.preferred_name?.trim() || [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' '); }
function statusLabel(status: string) { return status === 'in_service' ? 'In service' : status === 'no_show' ? 'No-show' : status[0].toUpperCase() + status.slice(1); }

export function QueueBoard({ queueId }: { queueId: string }) {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = new Set(shell?.context.permissions ?? []);
  const canRead = permissions.has('queue_entries.read');
  const canUpdate = permissions.has('queue_entries.update');
  const canCreate = permissions.has('queue_entries.create') && permissions.has('patients.read');

  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [adding, setAdding] = useState(false);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'The queue could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) headers.set('Content-Type', 'application/json');
    return read<T>(await fetch(path, { ...init, headers, cache: 'no-store' }), fallback);
  }, [token]);

  useEffect(() => {
    if (!token || !canRead) return;
    const controller = new AbortController();
    api<Board>(`/api/v1/queues/${encodeURIComponent(queueId)}/board`, { signal: controller.signal })
      .then((data) => { setBoard(data); setError(''); setNow(Date.now()); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'The queue could not be loaded.'); });
    return () => controller.abort();
  }, [api, token, canRead, queueId, tick]);

  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  async function run(label: string, path: string, body: unknown, message: (entry: Entry) => string) {
    setBusy(label); setError(''); setNotice('');
    try {
      const entry = await api<Entry>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }, 'The queue could not be updated.');
      setNotice(message(entry)); setCancelling(null); setReason(''); setTick((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The queue could not be updated.'); setTick((value) => value + 1); }
    finally { setBusy(''); }
  }
  const act = (entry: Entry, action: QueueEntryAction, actionReason?: string) => run(`${entry.id}:${action}`,
    `/api/v1/queue-entries/${encodeURIComponent(entry.id)}/actions/${action}`, actionReason ? { reason: actionReason } : {},
    (updated) => `${updated.ticketNumber ?? 'Entry'}: ${statusLabel(updated.status).toLowerCase()}.`);

  if (!canRead) return <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Viewing the queue requires the queue_entries.read permission.</p>;
  if (!board) return error ? <p role="alert" className="mt-3 text-sm text-rose-800">{error}</p> : <p className="mt-3 text-sm text-slate-600" role="status">Loading queue…</p>;

  const serving = board.entries.filter((e) => e.status === 'called' || e.status === 'in_service');
  const waiting = board.entries.filter((e) => e.status === 'waiting');
  const closed = board.entries.filter((e) => !['waiting', 'called', 'in_service'].includes(e.status));

  const row = (entry: Entry) => <li key={entry.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
    <div className="flex min-w-0 items-center gap-3">
      <span className="w-16 shrink-0 font-mono text-lg font-bold text-slate-900">{entry.ticketNumber ?? '—'}</span>
      <div className="min-w-0">
        <p className="truncate font-medium text-slate-900"><RecordLink kind="patient" id={entry.patientId}>{entry.patientName || 'Patient'}</RecordLink> <span className="text-xs text-slate-500">MRN <RecordLink kind="patient" id={entry.patientId}>{entry.patientMrn || '—'}</RecordLink></span></p>
        <p className="text-xs text-slate-500"><span className={`mr-2 rounded px-1.5 py-0.5 text-xs font-bold uppercase ${PRIORITY_STYLE[entry.priority]}`}>{entry.priority}</span>
          {statusLabel(entry.status)} · {entry.status === 'waiting' ? `waiting ${minutesSince(entry.joinedAt, now)}` : entry.status === 'called' ? `called ${minutesSince(entry.calledAt, now)} ago` : entry.status === 'in_service' ? `in service ${minutesSince(entry.serviceStartedAt, now)}` : ''}</p>
      </div>
    </div>
    {canUpdate && <div className="flex flex-wrap gap-1.5">
      {cancelling === entry.id ? <>
        <input className={`${inputClass} w-48`} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason (required)" aria-label="Cancellation reason" />
        <button type="button" disabled={!reason.trim() || Boolean(busy)} onClick={() => void act(entry, 'cancel', reason.trim())} className={`${buttonClass} bg-rose-700 text-white btn-tone btn-confirm`}>Confirm</button>
        <button type="button" onClick={() => { setCancelling(null); setReason(''); }} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Back</button>
      </> : availableQueueEntryActions(entry.status).map((action) => <button key={action} type="button" disabled={Boolean(busy)}
        onClick={() => { if (action === 'cancel') { setCancelling(entry.id); setReason(''); } else void act(entry, action); }}
        className={`${buttonClass} ${action === 'cancel' || action === 'no_show' ? 'border border-slate-300 bg-white text-slate-700' : 'bg-blue-700 text-white hover:bg-blue-800'}`}>
        {busy === `${entry.id}:${action}` ? '…' : QUEUE_ENTRY_RULES[action].label}</button>)}
    </div>}
  </li>;

  return <div className="mt-3 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <dl className="flex flex-wrap gap-4 text-sm">
        {([['Waiting', board.counts.waiting], ['Called', board.counts.called], ['In service', board.counts.inService], ['Done today', board.counts.completedToday], ['No-shows', board.counts.noShowToday]] as const)
          .map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="text-lg font-semibold text-slate-900">{value}</dd></div>)}
      </dl>
      <div className="flex gap-2">
        {canCreate && <button type="button" onClick={() => setAdding((value) => !value)} className={`${buttonClass} border border-slate-300 bg-white text-slate-800 btn-tone btn-confirm`}>Add patient</button>}
        {canUpdate && <button type="button" disabled={Boolean(busy) || waiting.length === 0 || !board.queue.active}
          onClick={() => void run('call-next', `/api/v1/queues/${encodeURIComponent(queueId)}/actions/call-next`, {}, (entry) => `Called ${entry.ticketNumber ?? ''} — ${entry.patientName ?? 'patient'}.`)}
          className={`${buttonClass} bg-blue-700 px-4 text-white hover:bg-blue-800`}>{busy === 'call-next' ? 'Calling…' : 'Call next patient'}</button>}
      </div>
    </div>
    {!board.queue.active && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This queue is inactive; patients cannot join or be called.</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {adding && <AddToQueue api={api} queueId={queueId} onAdded={(entry) => { setAdding(false); setNotice(`${entry.patientName ?? 'Patient'} joined as ${entry.ticketNumber}.`); setTick((value) => value + 1); }} />}
    <section><h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Now serving</h4>
      {serving.length ? <ul className="divide-y divide-slate-100">{serving.map(row)}</ul> : <p className="mt-1 text-sm text-slate-500">Nobody has been called.</p>}</section>
    <section><h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Waiting — emergency first, then urgent, then routine</h4>
      {waiting.length ? <ul className="divide-y divide-slate-100">{waiting.map(row)}</ul> : <p className="mt-1 text-sm text-slate-500">No patients waiting.</p>}</section>
    {closed.length > 0 && <details><summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">Today’s closed entries ({closed.length})</summary><ul className="divide-y divide-slate-100">{closed.map(row)}</ul></details>}
  </div>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<T>;

function AddToQueue({ api, queueId, onAdded }: { api: Api; queueId: string; onAdded: (entry: Entry) => void }) {
  const [term, setTerm] = useState('');
  const [matches, setMatches] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [priority, setPriority] = useState<QueuePriority>('routine');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const query = term.trim();
    if (query.length < 2 || patient) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<Patient[]>(`/api/v1/patients/search?q=${encodeURIComponent(query)}&page=1&limit=8`, { signal: controller.signal }, 'Patient search failed.')
        .then(setMatches).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Patient search failed.'); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, term, patient]);
  const visible = patient || term.trim().length < 2 ? [] : matches;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!patient) { setError('Select a patient.'); return; }
    setSaving(true); setError('');
    try { onAdded(await api<Entry>(`/api/v1/queues/${encodeURIComponent(queueId)}/actions/join`, { method: 'POST', body: JSON.stringify({ patientId: patient.id, priority }) }, 'The patient could not be added.')); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The patient could not be added.'); setSaving(false); }
  }

  return <form onSubmit={submit} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    {patient ? <p className="text-sm"><span className="font-semibold">{patientLabel(patient)}</span> <span className="text-slate-500">MRN {patient.medical_record_number}</span> <button type="button" onClick={() => { setPatient(null); setTerm(''); }} className="ml-2 font-semibold text-blue-700">Change</button></p>
      : <><input className={inputClass} value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Search patient by name, phone or MRN" aria-label="Patient search" autoFocus />
        {visible.length > 0 && <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">{visible.map((match) => <li key={match.id}><button type="button" onClick={() => setPatient(match)} className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50">{patientLabel(match)} <span className="text-slate-500">MRN {match.medical_record_number}</span></button></li>)}</ul>}</>}
    <div className="flex flex-wrap items-center gap-2">
      <select className={`${inputClass} w-44`} value={priority} onChange={(event) => setPriority(event.target.value as QueuePriority)} aria-label="Priority">
        <option value="routine">Routine</option><option value="urgent">Urgent</option><option value="emergency">Emergency</option>
      </select>
      <button type="submit" disabled={saving || !patient} className={`${buttonClass} bg-blue-700 text-white btn-tone btn-confirm`}>{saving ? 'Adding…' : 'Add to queue'}</button>
    </div>
  </form>;
}
