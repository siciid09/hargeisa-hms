'use client';
import { connectionProblem, readAnswer } from '@/lib/answer-problem';
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { LengthHint } from '@/components/ui/length-hint';

// "My queue" work screen (backlog 2026-11-21 item 1): one screen for every station.
// Reception checks patients in; a doctor works their own line (Call next, finish the consult
// with an outcome that sends the patient on); pharmacy, laboratory, radiology and wards call
// and complete the patients sent to them. Done patients drop off the active list but stay
// findable through "Find a past visit".
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';

import { useHospitalContext } from '@/components/shell/hospital-shell';
import { RecordLink } from '@/components/ui/record-link';
import {
  CONSULT_OUTCOMES,
  CONSULT_OUTCOME_RULES,
  PRIORITY_REASONS,
  PRIORITY_REASON_LABELS,
  RETURNABLE_OUTCOMES,
  type PriorityReason,
  SERVICE_POINT_LABELS,
  validateConsultOutcomes,
  queuesForRole,
  waitMinutes,
  type ConsultOutcome,
  type QueuePriority,
  type QueueServicePoint,
} from '@/modules/queue-entries/queue-entry.workflow';

type Queue = { id: string; name: string; active: boolean; servicePoint: string | null; facilityId: string };
type Entry = {
  id: string; queueId: string; queueName: string | null; patientId: string; patientName: string | null; patientMrn: string | null;
  ticketNumber: string | null; priority: QueuePriority; status: string; assignedStaffId: string | null; assignedStaffName: string | null;
  joinedAt: string | null; calledAt: string | null; serviceStartedAt: string | null; completedAt: string | null;
  outcomes: string[]; note: string | null; fromEntryId: string | null; priorityReason: string | null; returnToDoctor: boolean;
  payStatus?: { state: 'paid' | 'not_paid' | 'needs_price' | 'cleared' | 'exempt' | 'no_charge'; owed: string; label: string; clearedBy?: string | null; reason?: string | null } | null;
  returned?: { returned: boolean; queueName?: string; ticketNumber?: string | null; reason?: string } | null;
};
type Board = {
  queue: Queue; mine: boolean; oldestWaitingAt: string | null;
  counts: { waiting: number; called: number; inService: number; completedToday: number; noShowToday: number };
  entries: Entry[];
};
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type StaffOption = { id: string; name: string; title: string | null };
type FinishResult = { entry: Entry; sentTo: { outcome: string; queueName: string; ticketNumber: string | null; alreadyQueued: boolean; returnsToDoctor?: boolean }[] };

const REFRESH_MS = 15_000;
const STORAGE_KEY = 'hms.workQueue';
const CONSULT_POINTS = new Set(['opd', 'emergency']);
const CLINICIAN_ROLES = new Set(['doctor', 'obstetrician', 'surgeon', 'anaesthetist', 'midwife']);
const MODULE_LINKS: Partial<Record<QueueServicePoint, { href: string; label: string }>> = {
  pharmacy: { href: '/pharmacy', label: 'Open Pharmacy' },
  laboratory: { href: '/laboratory', label: 'Open Laboratory' },
  radiology: { href: '/radiology', label: 'Open Radiology' },
  ward: { href: '/admissions', label: 'Open Admissions' },
};
const btn = 'inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-bold btn-tone';
const input = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const PRIORITY_STYLE: Record<QueuePriority, string> = {
  emergency: 'bg-rose-600 text-white', urgent: 'bg-amber-400 text-amber-950', routine: 'bg-slate-200 text-slate-700',
};

function formatWait(minutes: number | null) {
  if (minutes === null) return '—';
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
function waitTone(minutes: number | null) {
  if (minutes === null) return 'text-slate-500';
  return minutes >= 60 ? 'text-rose-700 font-bold' : minutes >= 30 ? 'text-amber-700 font-semibold' : 'text-slate-600';
}
function patientLabel(patient: Patient) { return patient.preferred_name?.trim() || [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' '); }
function time(value: string | null) { return value ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : ''; }
function dateTime(value: string | null) { return value ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : ''; }
const STATUS_LABEL: Record<string, string> = { waiting: 'Waiting', called: 'Called', in_service: 'In consultation', completed: 'Done', no_show: 'No-show', cancelled: 'Cancelled' };
const outcomeLabel = (value: string) => (CONSULT_OUTCOME_RULES as Record<string, { label: string }>)[value]?.label ?? value;

export function QueueWorkScreen() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canRead = permissions.has('queue_entries.read');
  const canUpdate = permissions.has('queue_entries.update');
  const canCheckIn = permissions.has('queue_entries.create') && permissions.has('patients.read');

  const [allQueues, setQueues] = useState<Queue[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const roleCode = shell?.context.role.code ?? '';
  const roleQueues = useMemo(() => (allQueues ? queuesForRole(roleCode, allQueues) : null), [allQueues, roleCode]);
  const queues = showAll ? allQueues : roleQueues;
  const hasOwnQueues = Boolean(roleQueues?.length);
  const [queueId, setQueueId] = useState('');
  // Clinicians see their own line by default; reception and nurses see the whole clinic.
  const [onlyMine, setOnlyMine] = useState(() => CLINICIAN_ROLES.has(shell?.context.role.code ?? ''));
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState('');
  // Kept apart: a refresh of the list must not wipe the reason an action was refused (walk 2026-11-30).
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [finishing, setFinishing] = useState<Entry | null>(null);
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [allowing, setAllowing] = useState<Entry | null>(null);
  const [allowReason, setAllowReason] = useState('');
  const [allowError, setAllowError] = useState('');
  const [nothingGiven, setNothingGiven] = useState<{ entry: Entry; written: number } | null>(null);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'The queue could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(path, { ...init, headers, cache: 'no-store' }).catch((cause) => { throw connectionProblem(cause, fallback); });
    return readAnswer<T>(response, fallback);
  }, [token]);

  // Queues to choose from; remember the last one on this device.
  useEffect(() => {
    if (!token || !canRead) return;
    const controller = new AbortController();
    api<Queue[]>('/api/v1/queues?active=true&limit=100', { signal: controller.signal }, 'Queues could not be loaded.')
      .then((list) => {
        setQueues(list);
        const mineList = queuesForRole(shell?.context.role.code, list);
        let linked = ''; let remembered = '';
        try { linked = new URLSearchParams(window.location.search).get('queue') || ''; remembered = window.localStorage.getItem(STORAGE_KEY) || ''; } catch { /* storage unavailable */ }
        // A link to a queue opens it even when it is not one of this role's queues.
        if (linked && list.some((q) => q.id === linked)) { if (!mineList.some((q) => q.id === linked)) setShowAll(true); setQueueId(linked); return; }
        setQueueId(mineList.some((q) => q.id === remembered) ? remembered : mineList.find((q) => q.servicePoint === 'opd')?.id ?? mineList[0]?.id ?? '');
      })
      .catch((cause) => { if (!controller.signal.aborted) { setQueues([]); setError(cause instanceof Error ? cause.message : 'Queues could not be loaded.'); } });
    return () => controller.abort();
  }, [api, token, canRead, shell?.context.role.code]);

  const queue = queues?.find((q) => q.id === queueId) ?? null;
  const isConsultQueue = CONSULT_POINTS.has(queue?.servicePoint ?? '');
  const mine = isConsultQueue && onlyMine;

  useEffect(() => {
    if (!token || !queueId) return;
    const controller = new AbortController();
    api<Board>(`/api/v1/queues/${encodeURIComponent(queueId)}/board${mine ? '?mine=1' : ''}`, { signal: controller.signal })
      .then((data) => { setBoard(data); setLoadError(''); setNow(Date.now()); })
      .catch((cause) => { if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : 'The queue could not be loaded.'); });
    return () => controller.abort();
  }, [api, token, queueId, mine, tick]);

  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  function chooseQueue(id: string) {
    setQueueId(id); setBoard(null); setNotice(''); setError(''); setFinishing(null);
    try { window.localStorage.setItem(STORAGE_KEY, id); } catch { /* storage unavailable */ }
  }

  async function post<T>(label: string, path: string, body: unknown, fallback: string): Promise<T | null> {
    setBusy(label); setError(''); setNotice('');
    try { return await api<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }, fallback); }
    catch (cause) { setError(cause instanceof Error ? cause.message : fallback); return null; }
    finally { setBusy(''); setTick((value) => value + 1); }
  }
  async function callNext() {
    const entry = await post<Entry>('call-next', `/api/v1/queues/${encodeURIComponent(queueId)}/actions/call-next`, mine ? { mine: true } : {}, 'Could not call the next patient.');
    if (entry) setNotice(`Called ${entry.ticketNumber ?? ''} — ${entry.patientName ?? 'patient'}. Ask them to come in.`);
  }
  async function act(entry: Entry, action: 'call' | 'start' | 'complete' | 'no_show' | 'call_later', message: string) {
    const updated = await post<Entry>(`${entry.id}:${action}`, `/api/v1/queue-entries/${encodeURIComponent(entry.id)}/actions/${action}`, {}, 'The queue could not be updated.');
    if (updated) setNotice(`${updated.ticketNumber ?? 'Patient'} ${message}.${updated.returned?.returned ? ` Sent back to the doctor: ${updated.returned.queueName} (ticket ${updated.returned.ticketNumber ?? '—'}).` : updated.returned ? ` ${updated.returned.reason}` : ''}`);
  }
  // Pay first: the doctor in charge, department head or admin may allow an unpaid patient (reason required).
  async function allowUnpaid() {
    if (!allowing) return;
    // Errors show inside the popup, where the person is looking (hand test note 13).
    setBusy(`${allowing.id}:allow`); setAllowError('');
    try { await api<{ basis: string }>('/api/v1/billing/clearances', { method: 'POST', body: JSON.stringify({ entityType: 'queue_entry', entityId: allowing.id, reason: allowReason.trim() }) }, 'Could not allow service without payment.'); }
    catch (cause) { setAllowError(cause instanceof Error ? cause.message : 'Could not allow service without payment.'); return; }
    finally { setBusy(''); setTick((value) => value + 1); }
    { setNotice(`${allowing.ticketNumber ?? 'Patient'} may be served without payment. The reason is recorded.`); setAllowing(null); setAllowReason(''); }
  }
  // Pharmacy: warn before closing a visit with nothing dispensed (hand test note 16).
  async function completePharmacy(entry: Entry) {
    setBusy(`${entry.id}:check`); setError('');
    const count = await api<{ written: number; dispensed: number }>(`/api/v1/queue-entries/${encodeURIComponent(entry.id)}/prescriptions`).catch(() => null);
    setBusy('');
    if (count && count.dispensed === 0) { setNothingGiven({ entry, written: count.written }); return; }
    await act(entry, 'complete', 'done');
  }
  async function sendBack(entry: Entry) {
    const updated = await post<Entry>(`${entry.id}:send-back`, `/api/v1/queue-entries/${encodeURIComponent(entry.id)}/actions/send-back`, {}, 'The patient could not be sent back.');
    if (updated?.returned?.returned) setNotice(`${updated.ticketNumber ?? 'Patient'} sent back to the doctor: ${updated.returned.queueName} (ticket ${updated.returned.ticketNumber ?? '—'}).`);
  }

  if (!shell) return <DsPage area="auto" aria-busy="true" className="p-6" role="status">Loading…</DsPage>;
  if (!canRead) return <DsPage area="auto" className="mx-auto max-w-3xl p-6"><p className="rounded-xl bg-amber-50 p-4 text-amber-900">Your role does not include access to patient queues. Ask an administrator if you need it.</p></DsPage>;

  const waiting = board?.entries.filter((e) => e.status === 'waiting') ?? [];
  const serving = board?.entries.filter((e) => e.status === 'called' || e.status === 'in_service') ?? [];
  const done = board?.entries.filter((e) => !['waiting', 'called', 'in_service'].includes(e.status)) ?? [];
  const moduleLink = queue?.servicePoint ? MODULE_LINKS[queue.servicePoint as QueueServicePoint] : undefined;

  return <DsPage area="clinical" className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
    <DsPageHeader title={queue ? `My Queue: ${queue.name}` : 'My Queue'} icon="queue" description={queue ? `You are working the ${queue.servicePoint ? (SERVICE_POINT_LABELS[queue.servicePoint as QueueServicePoint] ?? queue.servicePoint) : 'unnamed'} queue. Press Call next to bring in the next patient, then finish each visit.` : 'Pick your queue, call the next patient, and finish each visit.'} meta={<span>{shell.context.organizationName}</span>} actions={<>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-sm font-semibold text-slate-700">{showAll ? 'All queues' : 'Your queues'}
            <select className={`${input} mt-1 min-w-64`} value={queueId} onChange={(event) => chooseQueue(event.target.value)} disabled={!queues?.length} aria-label="Queue">
              {!queues?.length && <option value="">{queues ? 'No queue for your role' : 'Loading…'}</option>}
              {queues?.map((q) => <option key={q.id} value={q.id}>{q.name}{q.servicePoint ? ` — ${SERVICE_POINT_LABELS[q.servicePoint as QueueServicePoint] ?? q.servicePoint}` : ''}</option>)}
            </select>
          </label>
          {isConsultQueue && <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800">
            <input type="checkbox" className="h-5 w-5" checked={onlyMine} onChange={(event) => setOnlyMine(event.target.checked)} /> Only my patients
          </label>}
          {allQueues && roleQueues && allQueues.length > roleQueues.length && <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800">
            <input type="checkbox" className="h-5 w-5" checked={showAll} onChange={(event) => { setShowAll(event.target.checked); if (!event.target.checked && !roleQueues.some((q) => q.id === queueId)) chooseQueue(roleQueues[0]?.id ?? ''); }} /> Show all queues
          </label>}
        </div>
      </>} />
      {allQueues && allQueues.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">There are no active queues yet. An administrator can create them on <Link href="/queues" className="font-semibold underline">Queue Management</Link>.</p>}
      {allQueues && allQueues.length > 0 && !hasOwnQueues && !showAll && <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-base text-amber-900"><strong>You are not assigned to a clinic queue — ask admin.</strong> Your role ({shell.context.role.name}) has no queue of its own yet. An administrator sets what each queue is for on <Link href="/queues" className="font-semibold underline">Queue Management</Link>. You can still tick “Show all queues” to look at the others.</p>}
      {queue && !queue.servicePoint && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This queue has no type yet, so it cannot receive patients from a consultation. Set &ldquo;What this queue is for&rdquo; on <Link href="/queues" className="font-semibold underline">Queue Management</Link>.</p>}

    {notice && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-base font-semibold text-emerald-900">{notice}</p>}
    {(error || loadError) && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-base text-rose-800">{error || loadError}</p>}

    {queue && <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:grid-cols-[1fr_auto]">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {([
          ['Waiting', board?.counts.waiting ?? '…', 'text-blue-800'],
          [isConsultQueue ? 'In consultation' : 'Being served', board ? board.counts.called + board.counts.inService : '…', 'text-amber-700'],
          ['Done today', board?.counts.completedToday ?? '…', 'text-emerald-700'],
          ['Longest wait', board ? formatWait(waitMinutes(board.oldestWaitingAt, now)) : '…', waitTone(board ? waitMinutes(board.oldestWaitingAt, now) : null)],
        ] as const).map(([label, value, tone]) => <div key={label} className="rounded-xl bg-slate-50 p-3"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt><dd className={`mt-1 text-3xl font-bold ${tone}`}>{value}</dd></div>)}
      </dl>
      <div className="flex flex-wrap items-center gap-3">
        {canCheckIn && <button type="button" onClick={() => setCheckInOpen((value) => !value)} className={`${btn} btn-secondary min-h-14`}>{checkInOpen ? 'Close check-in' : 'Check in patient'}</button>}
        {moduleLink && <Link href={moduleLink.href} className={`${btn} btn-secondary min-h-14`}>{moduleLink.label}</Link>}
        {canUpdate && <button type="button" disabled={Boolean(busy) || waiting.length === 0 || !queue.active} onClick={() => void callNext()}
          className={`${btn} btn-view min-h-14 px-8 text-lg`}>{busy === 'call-next' ? 'Calling…' : 'Call next'}</button>}
      </div>
    </section>}

    {checkInOpen && queue && <CheckIn api={api} queue={queue} onDone={(entry) => { setCheckInOpen(false); setNotice(`${entry.patientName ?? 'Patient'} checked in — ticket ${entry.ticketNumber}${entry.assignedStaffName ? ` for ${entry.assignedStaffName}` : ''}.`); setTick((value) => value + 1); }} />}

    {allowing && <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/40 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setAllowing(null); }}>
      <form role="dialog" aria-modal="true" aria-label="Allow without payment" onSubmit={(e) => { e.preventDefault(); void allowUnpaid(); }} className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-2xl">
        <h2 className="text-lg font-bold text-slate-900">Allow without payment</h2>
        <p className="text-sm text-slate-600">{allowing.patientName} · {allowing.payStatus?.label}. Only the doctor in charge, the department head or an administrator can allow this. The reason is recorded.</p>
        {allowError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm font-semibold text-rose-800">{allowError}</p>}
        <label className="block text-sm font-semibold text-slate-700">Reason<textarea required minLength={3} maxLength={500} rows={3} value={allowReason} onChange={(e) => setAllowReason(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base" placeholder="e.g. Severe pain; family is paying at the cashier now" /><LengthHint value={allowReason} min={3} /></label>
        <div className="flex justify-end gap-2"><button type="button" onClick={() => setAllowing(null)} className={`${btn} btn-secondary`}>Cancel</button><button type="submit" disabled={Boolean(busy) || allowReason.trim().length < 3} className={`${btn} btn-warn`}>Allow</button></div>
      </form>
    </div>}
    {nothingGiven && <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/40 p-4" role="presentation" onKeyDown={(e) => { if (e.key === 'Escape') setNothingGiven(null); }}>
      <section role="alertdialog" aria-modal="true" aria-label="Nothing dispensed" className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-2xl">
        <h2 className="text-lg font-bold text-slate-900">Nothing dispensed</h2>
        <p className="text-base text-slate-700">{nothingGiven.entry.patientName}: {nothingGiven.written ? 'a prescription was written, but no medicine was given.' : 'no prescription was written for this visit.'} {nothingGiven.entry.fromEntryId ? 'You can send the patient back to the doctor.' : ''}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" autoFocus onClick={() => setNothingGiven(null)} className={`${btn} btn-secondary`}>Go back</button>
          <button type="button" onClick={() => { const { entry } = nothingGiven; setNothingGiven(null); void act(entry, 'complete', 'done'); }} className={`${btn} btn-warn`}>Done without medicine</button>
        </div>
      </section>
    </div>}
    {finishing && <FinishConsult api={api} entry={finishing} onCancel={() => setFinishing(null)}
      onDone={(result) => {
        setFinishing(null); setTick((value) => value + 1);
        const sent = result.sentTo.map((t) => `${t.queueName} (ticket ${t.ticketNumber ?? '—'}${t.alreadyQueued ? ', already there' : ''}${t.returnsToDoctor ? ', comes back to you after' : ''})`);
        setNotice(`${result.entry.ticketNumber ?? 'Patient'} finished. ${sent.length ? `Sent to ${sent.join(' and ')}.` : 'Visit closed.'}`);
      }} />}

    {queue && <div className="grid gap-5 lg:grid-cols-3">
      <Column title="Waiting" subtitle="Emergency first, then urgent, then by arrival" count={waiting.length} tone="border-t-blue-600"
        action={canUpdate && waiting.length > 0 && queue.active ? <button type="button" disabled={Boolean(busy)} onClick={() => void callNext()} className={`${btn} btn-view w-full min-h-12 text-base`}>{busy === 'call-next' ? 'Calling…' : `Call next (${waiting.length} waiting)`}</button> : undefined}>
        {waiting.map((entry) => <EntryCard key={entry.id} entry={entry} now={now}>
          {canUpdate && <>
            <button type="button" disabled={Boolean(busy)} onClick={() => void act(entry, 'call', 'called')} className={`${btn} btn-view`}>Call</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void act(entry, 'no_show', 'marked as no-show')} className={`${btn} btn-secondary`}>No-show</button>
            <ChangePriority api={api} entry={entry} onDone={(updated) => { setNotice(`${updated.ticketNumber ?? 'Patient'} is now ${updated.priority}${updated.priorityReason ? ` (${updated.priorityReason})` : ''}.`); setTick((value) => value + 1); }} />
          </>}
        </EntryCard>)}
        {board && waiting.length === 0 && <Empty>{mine ? 'Nobody is waiting for you.' : 'Nobody is waiting.'}</Empty>}
      </Column>
      <Column title={isConsultQueue ? 'In consultation' : 'Being served'} subtitle="Called or with you now" count={serving.length} tone="border-t-amber-500">
        {serving.map((entry) => <EntryCard key={entry.id} entry={entry} now={now}>
          {queue?.servicePoint === 'pharmacy' && <Link href={`/pharmacy?tab=orders&patientId=${encodeURIComponent(entry.patientId)}`} className={`${btn} btn-view`}>Prescriptions</Link>}
          {canUpdate && <>
            {entry.status === 'called' && <button type="button" disabled={Boolean(busy)} onClick={() => void act(entry, 'start', isConsultQueue ? 'is with the doctor' : 'is being served')} className={`${btn} btn-view`}>{isConsultQueue ? 'Patient arrived' : 'Start'}</button>}
            {isConsultQueue
              ? <button type="button" disabled={Boolean(busy)} onClick={() => setFinishing(entry)} className={`${btn} btn-confirm`}>Finish consult…</button>
              : <button type="button" disabled={Boolean(busy)} onClick={() => void (queue?.servicePoint === 'pharmacy' ? completePharmacy(entry) : act(entry, 'complete', 'done'))} className={`${btn} btn-confirm`}>Done</button>}
            {!isConsultQueue && entry.fromEntryId && !entry.returnToDoctor && <button type="button" disabled={Boolean(busy)} onClick={() => void sendBack(entry)} className={`${btn} btn-warn`}>Send back to doctor</button>}
            {entry.status === 'called' && <button type="button" disabled={Boolean(busy)} onClick={() => void act(entry, 'call_later', 'will be called later; the next patient comes first')} className={`${btn} btn-secondary`}>Call later</button>}
            {entry.status === 'called' && <button type="button" disabled={Boolean(busy)} onClick={() => void act(entry, 'no_show', 'marked as no-show')} className={`${btn} btn-secondary`}>No-show</button>}
            {entry.payStatus && UNPAID.has(entry.payStatus.state) && <button type="button" disabled={Boolean(busy)} onClick={() => { setAllowing(entry); setAllowReason(''); setAllowError(''); }} className={`${btn} btn-warn`}>Allow without payment</button>}
          </>}
        </EntryCard>)}
        {board && serving.length === 0 && <Empty>Press Call next to bring in the next patient.</Empty>}
      </Column>
      <Column title="Done today" subtitle="Finished, no-show or cancelled" count={done.length} tone="border-t-emerald-600">
        {done.map((entry) => <EntryCard key={entry.id} entry={entry} now={now} closed />)}
        {board && done.length === 0 && <Empty>No finished visits yet today.</Empty>}
      </Column>
    </div>}

    {queue && <History api={api} queueId={queue.id} />}
  </DsPage>;
}

function Column({ title, subtitle, count, tone, action, children }: { title: string; subtitle: string; count: number; tone: string; action?: React.ReactNode; children: React.ReactNode }) {
  return <section className={`min-w-0 rounded-2xl border border-t-4 border-slate-200 bg-white p-4 shadow-sm ${tone}`} aria-label={title}>
    <div className="mb-3 flex items-baseline justify-between gap-2"><h2 className="text-lg font-bold text-slate-900">{title}</h2><span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-sm font-bold text-slate-700">{count}</span></div>
    <p className="-mt-2 mb-3 text-xs text-slate-500">{subtitle}</p>
    {action && <div className="mb-3">{action}</div>}
    <ul className="space-y-3">{children}</ul>
  </section>;
}
function Empty({ children }: { children: React.ReactNode }) { return <li className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">{children}</li>; }

function EntryCard({ entry, now, closed, children }: { entry: Entry; now: number; closed?: boolean; children?: React.ReactNode }) {
  const waited = waitMinutes(entry.joinedAt, entry.calledAt ? new Date(entry.calledAt) : now);
  return <li className="rounded-xl border border-slate-200 p-3">
    <div className="flex items-start gap-3">
      <span className="min-w-16 rounded-lg bg-slate-900 px-2 py-1 text-center font-mono text-lg font-bold text-white">{entry.ticketNumber ?? <span className="text-xs">No ticket</span>}</span>
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold text-slate-900 [overflow-wrap:anywhere]"><RecordLink kind="patient" id={entry.patientId}>{entry.patientName?.trim() || `Patient ${entry.patientMrn ?? ''}`}</RecordLink></p>
        <p className="text-xs text-slate-500">MRN {entry.patientMrn || '—'}{entry.assignedStaffName ? ` · ${entry.assignedStaffName}` : ''}</p>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          <span className={`rounded px-1.5 py-0.5 text-xs font-bold uppercase ${PRIORITY_STYLE[entry.priority]}`}>{entry.priority}</span>
          {closed
            ? <span className="text-slate-600">{STATUS_LABEL[entry.status] ?? entry.status} {time(entry.completedAt) || (entry.joinedAt ? `· arrived ${time(entry.joinedAt)}` : '')}</span>
            : <span className={waitTone(waited)}>{entry.status === 'waiting' ? `Waiting ${formatWait(waited)}` : `Waited ${formatWait(waited)} · called ${time(entry.calledAt)}`}</span>}
        </p>
        {entry.payStatus && !closed && <PayTag status={entry.payStatus} />}
        {(entry.priorityReason || entry.returnToDoctor) && <p className="mt-1 flex flex-wrap gap-1.5 text-xs">{entry.priorityReason && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">{entry.priorityReason}</span>}{entry.returnToDoctor && !closed && <span className="rounded bg-violet-100 px-1.5 py-0.5 font-bold text-violet-900">Back to the doctor when done</span>}</p>}
        {entry.note && <p className="mt-1 text-xs text-slate-700">Note: {entry.note}</p>}
        {closed && entry.outcomes.length > 0 && <p className="mt-1 text-xs font-medium text-slate-700">{entry.outcomes.map(outcomeLabel).join(' · ')}</p>}
      </div>
    </div>
    {children && <div className="mt-3 flex flex-wrap gap-2">{children}</div>}
  </li>;
}

const PAY_TONE: Record<string, string> = { paid: 'bg-emerald-100 text-emerald-800', no_charge: 'bg-slate-100 text-slate-600', cleared: 'bg-sky-100 text-sky-900', exempt: 'bg-slate-100 text-slate-700', not_paid: 'bg-rose-100 text-rose-800', needs_price: 'bg-violet-100 text-violet-800' };
function PayTag({ status }: { status: NonNullable<Entry['payStatus']> }) {
  return <p className="mt-1 text-xs"><span title={status.reason ? `Reason: ${status.reason}${status.clearedBy ? ` (${status.clearedBy})` : ''}` : undefined} className={`rounded px-1.5 py-0.5 font-bold ${PAY_TONE[status.state] ?? 'bg-slate-100'}`}>{status.label}</span>{status.state === 'needs_price' && <span className="mt-1 block text-slate-700">Ask billing to set the price, or allow without payment. The cashier cannot take it yet.</span>}</p>;
}
const UNPAID = new Set(['not_paid', 'needs_price']);

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<T>;

function FinishConsult({ api, entry, onCancel, onDone }: { api: Api; entry: Entry; onCancel: () => void; onDone: (result: FinishResult) => void }) {
  const [picked, setPicked] = useState<ConsultOutcome[]>([]);
  const [returnToMe, setReturnToMe] = useState(true);
  const [note, setNote] = useState('');
  const [targets, setTargets] = useState<Record<string, Queue[]>>({});
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [written, setWritten] = useState<number | null>(null);
  const [sendWithout, setSendWithout] = useState(false);
  const wantsPharmacy = picked.some((o) => CONSULT_OUTCOME_RULES[o].servicePoint === 'pharmacy');
  // Prescription chosen but nothing written: say so before the patient walks to the pharmacy (note 16).
  useEffect(() => {
    if (!wantsPharmacy) return;
    const controller = new AbortController();
    api<{ written: number }>(`/api/v1/queue-entries/${encodeURIComponent(entry.id)}/prescriptions`, { signal: controller.signal }).then((r) => setWritten(r.written)).catch(() => { if (!controller.signal.aborted) setWritten(null); });
    return () => controller.abort();
  }, [api, entry.id, wantsPharmacy]);
  const noPrescription = wantsPharmacy && written === 0;

  // Destination queues per outcome, so the doctor can pick when there is more than one.
  useEffect(() => {
    const controller = new AbortController();
    const points = [...new Set(CONSULT_OUTCOMES.map((o) => CONSULT_OUTCOME_RULES[o].servicePoint).filter(Boolean))] as string[];
    Promise.all(points.map((point) => api<Queue[]>(`/api/v1/queues?active=true&servicePoint=${point}&limit=50`, { signal: controller.signal }).then((list) => [point, list] as const).catch(() => [point, []] as const)))
      .then((pairs) => { if (!controller.signal.aborted) setTargets(Object.fromEntries(pairs)); });
    return () => controller.abort();
  }, [api]);

  function toggle(outcome: ConsultOutcome) {
    setError('');
    setPicked((current) => {
      if (current.includes(outcome)) return current.filter((o) => o !== outcome);
      if (outcome === 'done' || outcome === 'refer') return [outcome];
      return [...current.filter((o) => o !== 'done' && o !== 'refer'), outcome];
    });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = validateConsultOutcomes(picked);
    if (!checked.ok) { setError(checked.message); return; }
    if (noPrescription && !sendWithout) { setError('No prescription written yet. Write it first, or tick "Send without a prescription".'); return; }
    setSaving(true); setError('');
    try {
      const chosenTargets = Object.fromEntries(Object.entries(chosen).filter(([outcome, id]) => id && picked.includes(outcome as ConsultOutcome)));
      onDone(await api<FinishResult>(`/api/v1/queue-entries/${encodeURIComponent(entry.id)}/actions/finish`, {
        method: 'POST', body: JSON.stringify({ outcomes: checked.outcomes, targets: chosenTargets, note: note.trim() || null, returnToDoctor: returnToMe }),
      }, 'The consultation could not be finished.'));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The consultation could not be finished.'); setSaving(false); }
  }

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="finish-title">
    <form onSubmit={submit} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6">
      <h2 id="finish-title" className="text-xl font-bold text-slate-950">Finish consultation</h2>
      <p className="mt-1 text-sm text-slate-600"><span className="font-semibold">{entry.ticketNumber}</span> · {entry.patientName} · MRN {entry.patientMrn}</p>
      <fieldset className="mt-4 space-y-2">
        <legend className="text-sm font-semibold text-slate-800">Where does the patient go next? (choose one or more)</legend>
        {CONSULT_OUTCOMES.map((outcome) => {
          const point = CONSULT_OUTCOME_RULES[outcome].servicePoint;
          const options = point ? targets[point] ?? [] : [];
          const missing = point && targets[point] !== undefined && options.length === 0;
          return <div key={outcome} className={`rounded-xl border p-3 ${picked.includes(outcome) ? 'border-blue-600 bg-blue-50' : 'border-slate-200'}`}>
            <label className="flex min-h-8 cursor-pointer items-center gap-3 text-base font-semibold text-slate-900">
              <input type="checkbox" className="h-5 w-5" checked={picked.includes(outcome)} onChange={() => toggle(outcome)} disabled={Boolean(missing)} />
              {CONSULT_OUTCOME_RULES[outcome].label}
            </label>
            {missing && <p className="ml-8 text-xs text-amber-800">No active {point} queue is set up yet.</p>}
            {picked.includes(outcome) && options.length > 1 && <select className={`${input} mt-2`} value={chosen[outcome] ?? ''} onChange={(event) => setChosen((c) => ({ ...c, [outcome]: event.target.value }))} aria-label={`${point} queue`}>
              <option value="">{options[0].name} (default)</option>{options.slice(1).map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
            </select>}
            {point === 'pharmacy' && picked.includes(outcome) && noPrescription && <div role="alert" className="mt-2 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="font-bold">No prescription written yet.</p>
              <Link href={`/clinical/${encodeURIComponent(entry.patientId)}?section=medications`} className={`${btn} btn-view`}>Write the prescription</Link>
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" className="h-5 w-5" checked={sendWithout} onChange={(event) => { setSendWithout(event.target.checked); setError(''); }} /> Send without a prescription</label>
            </div>}
            {outcome === 'refer' && picked.includes('refer') && <p className="ml-8 mt-1 text-xs text-slate-600">Record the referral details on the <Link href="/referrals" className="font-semibold underline">Referrals</Link> page.</p>}
            {outcome === 'admit' && picked.includes('admit') && <p className="ml-8 mt-1 text-xs text-slate-600">The ward queue gets the patient; create the admission on <Link href="/admissions" className="font-semibold underline">Admissions</Link>.</p>}
          </div>;
        })}
      </fieldset>
      {picked.some((outcome) => (RETURNABLE_OUTCOMES as readonly string[]).includes(outcome)) && <label className="mt-4 flex items-center gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3 text-base font-semibold text-violet-950">
        <input type="checkbox" className="h-5 w-5" checked={returnToMe} onChange={(event) => setReturnToMe(event.target.checked)} /> Return to me after the lab / radiology results
      </label>}
      <label className="mt-4 block text-sm font-semibold text-slate-800">Note for the next station (optional)
        <input className={`${input} mt-1`} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} placeholder="e.g. come back to me with the results" />
      </label>
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} className={`${btn} btn-secondary`}>Back</button>
        <button type="submit" disabled={saving || picked.length === 0} className={`${btn} btn-confirm min-h-12 px-6`}>{saving ? 'Saving…' : 'Finish and send'}</button>
      </div>
    </form>
  </div>;
}

function CheckIn({ api, queue, onDone }: { api: Api; queue: Queue; onDone: (entry: Entry) => void }) {
  const [term, setTerm] = useState('');
  const [matches, setMatches] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [priority, setPriority] = useState<QueuePriority>('routine');
  const [reason, setReason] = useState<PriorityReason | ''>('');
  const [reasonText, setReasonText] = useState('');
  const [appointments, setAppointments] = useState<TodayAppointment[]>([]);
  const [appointmentsTick, setAppointmentsTick] = useState(0);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [staffId, setStaffId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!CONSULT_POINTS.has(queue.servicePoint ?? '')) return;
    const controller = new AbortController();
    api<StaffOption[]>(`/api/v1/queues/${encodeURIComponent(queue.id)}/staff`, { signal: controller.signal }).then(setStaff).catch(() => setStaff([]));
    return () => controller.abort();
  }, [api, queue]);

  useEffect(() => {
    const text = term.trim();
    if (text.length < 2 || patient) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<Patient[]>(`/api/v1/patients/search?q=${encodeURIComponent(text)}&page=1&limit=8`, { signal: controller.signal }, 'Patient search failed.')
        .then(setMatches).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Patient search failed.'); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, term, patient]);
  const visible = patient || term.trim().length < 2 ? [] : matches;

  // Today's appointments for this clinic that are not checked in yet (needs appointments.read).
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<TodayAppointment[]>(`/api/v1/queues/${encodeURIComponent(queue.id)}/appointments`, { signal: controller.signal }).then(setAppointments).catch(() => setAppointments([]));
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [api, queue, appointmentsTick]);

  async function arrived(appointment: TodayAppointment) {
    setSaving(true); setError('');
    try {
      const entry = await api<Entry>(`/api/v1/queues/${encodeURIComponent(queue.id)}/actions/join`, {
        method: 'POST', body: JSON.stringify({ patientId: appointment.patientId, appointmentId: appointment.id, priority: 'routine', note: appointment.reason || null }),
      }, 'The patient could not be checked in.');
      setAppointmentsTick((value) => value + 1);
      onDone(entry);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The patient could not be checked in.'); }
    finally { setSaving(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!patient) { setError('Find and select the patient first.'); return; }
    if (reason === 'other' && !reasonText.trim()) { setError('Type the reason for priority.'); return; }
    setSaving(true); setError('');
    try {
      onDone(await api<Entry>(`/api/v1/queues/${encodeURIComponent(queue.id)}/actions/join`, {
        method: 'POST', body: JSON.stringify({ patientId: patient.id, priority, assignedStaffId: staffId || null, note: note.trim() || null, priorityReason: reason || null, priorityReasonText: reason === 'other' ? reasonText.trim() || null : null }),
      }, 'The patient could not be checked in.'));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The patient could not be checked in.'); setSaving(false); }
  }

  return <form onSubmit={submit} className="space-y-4 rounded-2xl border border-blue-200 bg-blue-50/60 p-5" aria-label="Check in patient">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-lg font-bold text-slate-900">Check in to {queue.name}</h2>
      <Link href="/patients" className="text-sm font-semibold text-blue-700 underline">New patient? Register first</Link>
    </div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {appointments.length > 0 && <section aria-label="Today's appointments" className="rounded-xl border border-slate-200 bg-white p-3">
      <h3 className="text-base font-bold text-slate-900">Today&rsquo;s appointments ({appointments.length})</h3>
      <p className="text-sm text-slate-600">When the patient arrives, press Arrived. They join the line in order of arrival, with their booked doctor.</p>
      <ul className="mt-2 divide-y divide-slate-100">{appointments.map((appointment) => <li key={appointment.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="text-base"><strong className="mr-2 font-mono">{time(appointment.scheduledStart)}</strong>{appointment.patientName ?? 'Patient'} <span className="text-sm text-slate-500">{appointment.patientMrn}{appointment.providerName ? ` · ${appointment.providerName}` : ''}</span></span>
        <button type="button" disabled={saving} onClick={() => void arrived(appointment)} className={`${btn} btn-confirm min-h-10`}>Arrived</button>
      </li>)}</ul>
    </section>}
    {patient
      ? <p className="rounded-lg bg-white p-3 text-base"><span className="font-semibold">{patientLabel(patient)}</span> <span className="text-slate-500">MRN {patient.medical_record_number}</span> <button type="button" onClick={() => { setPatient(null); setTerm(''); }} className="ml-2 font-semibold text-blue-700">Change</button></p>
      : <div><label className="block text-sm font-semibold text-slate-800" htmlFor="checkin-search">Patient</label>
        <input id="checkin-search" className={`${input} mt-1`} value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Name, part of a phone number, or MRN" autoFocus /><LengthHint value={term} min={2} />
        {visible.length > 0 && <ul className="mt-1 max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">{visible.map((match) => <li key={match.id}><button type="button" onClick={() => setPatient(match)} className="w-full px-3 py-3 text-left text-base hover:bg-slate-50">{patientLabel(match)} <span className="text-sm text-slate-500">MRN {match.medical_record_number}</span></button></li>)}</ul>}
      </div>}
    <div className="grid gap-3 sm:grid-cols-3">
      {CONSULT_POINTS.has(queue.servicePoint ?? '') && <label className="block text-sm font-semibold text-slate-800">Doctor
        <select className={`${input} mt-1`} value={staffId} onChange={(event) => setStaffId(event.target.value)}>
          <option value="">Next available doctor</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}{s.title ? ` — ${s.title}` : ''}</option>)}
        </select>
      </label>}
      <label className="block text-sm font-semibold text-slate-800">Priority
        <select className={`${input} mt-1`} value={priority} onChange={(event) => setPriority(event.target.value as QueuePriority)}>
          <option value="routine">Routine</option><option value="urgent">Urgent</option><option value="emergency">Emergency</option>
        </select>
      </label>
      <label className="block text-sm font-semibold text-slate-800">Priority reason (optional)
        <select className={`${input} mt-1`} value={reason} onChange={(event) => { const next = event.target.value as PriorityReason | ''; setReason(next); if (next && priority === 'routine') setPriority('urgent'); }}>
          <option value="">None</option>{PRIORITY_REASONS.map((value) => <option key={value} value={value}>{PRIORITY_REASON_LABELS[value]}</option>)}
        </select>
        {reason && <span className="mt-1 block text-xs font-normal text-slate-600">Counts as Urgent.</span>}
      </label>
      {reason === 'other' && <label className="block text-sm font-semibold text-slate-800">Type the reason
        <input className={`${input} mt-1`} value={reasonText} maxLength={120} onChange={(event) => setReasonText(event.target.value)} placeholder="e.g. Very weak, cannot wait" />
      </label>}
      <label className="block text-sm font-semibold text-slate-800">Note (optional)
        <input className={`${input} mt-1`} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} placeholder="Reason for visit" />
      </label>
    </div>
    <button type="submit" disabled={saving || !patient} className={`${btn} btn-confirm min-h-12 px-6`}>{saving ? 'Checking in…' : 'Check in and give ticket'}</button>
  </form>;
}

function History({ api, queueId }: { api: Api; queueId: string }) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    try { setResults(await api<Entry[]>(`/api/v1/queues/${encodeURIComponent(queueId)}/history?q=${encodeURIComponent(term.trim())}`, undefined, 'Search failed.')); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Search failed.'); }
  }
  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Find a past visit">
    <h2 className="text-lg font-bold text-slate-900">Find a past visit</h2>
    <form onSubmit={search} className="mt-3 flex flex-wrap gap-2">
      <input className={`${input} max-w-md`} value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Patient name, phone digits, MRN or ticket" aria-label="Search visits" /><LengthHint value={term} min={2} />
      <button type="submit" disabled={term.trim().length < 2} className={`${btn} btn-view min-h-11`}>Search</button>
    </form>
    {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
    {results && (results.length === 0 ? <p className="mt-3 text-sm text-slate-600">No visits found in this queue.</p>
      : <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[40rem] text-left text-sm">
        <thead><tr className="border-b border-slate-200 text-xs uppercase text-slate-500"><th className="p-2">Ticket</th><th className="p-2">Patient</th><th className="p-2">Arrived</th><th className="p-2">Status</th><th className="p-2">Doctor</th><th className="p-2">Outcome</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{results.map((e) => <tr key={e.id}>
          <td className="p-2 font-mono font-bold">{e.ticketNumber}</td>
          <td className="p-2"><RecordLink kind="patient" id={e.patientId}>{e.patientName || 'Patient'}</RecordLink> <span className="text-xs text-slate-500">{e.patientMrn}</span></td>
          <td className="p-2">{dateTime(e.joinedAt)}</td><td className="p-2">{STATUS_LABEL[e.status] ?? e.status}</td>
          <td className="p-2">{e.assignedStaffName ?? '—'}</td><td className="p-2">{e.outcomes.map(outcomeLabel).join(', ') || '—'}</td>
        </tr>)}</tbody>
      </table></div>)}
  </section>;
}

type TodayAppointment = { id: string; patientId: string; scheduledStart: string; patientName: string | null; patientMrn: string | null; providerName: string | null; reason: string | null };

/** Moves a waiting patient up (or down) the line; a reason is required. The ticket stays the same. */
function ChangePriority({ api, entry, onDone }: { api: Api; entry: Entry; onDone: (entry: Entry) => void }) {
  const [open, setOpen] = useState(false);
  const [priority, setPriority] = useState<QueuePriority>(entry.priority === 'routine' ? 'urgent' : entry.priority);
  const [reason, setReason] = useState<PriorityReason | ''>('');
  const [reasonText, setReasonText] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`${btn} btn-warn`}>Change priority</button>;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reason) { setError('Choose a reason.'); return; }
    if (reason === 'other' && !reasonText.trim()) { setError('Type the reason.'); return; }
    setSaving(true); setError('');
    try {
      onDone(await api<Entry>(`/api/v1/queue-entries/${encodeURIComponent(entry.id)}/actions/change-priority`, {
        method: 'POST', body: JSON.stringify({ priority, reason, reasonText: reason === 'other' ? reasonText.trim() : null }),
      }, 'The priority could not be changed.'));
      setOpen(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The priority could not be changed.'); }
    finally { setSaving(false); }
  }
  return <form onSubmit={save} aria-label="Change priority" className="mt-2 grid w-full gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:grid-cols-2">
    <label className="text-sm font-semibold text-slate-800">New priority
      <select className={`${input} mt-1`} value={priority} onChange={(event) => setPriority(event.target.value as QueuePriority)}>
        <option value="urgent">Urgent</option><option value="emergency">Emergency</option><option value="routine">Routine</option>
      </select>
    </label>
    <label className="text-sm font-semibold text-slate-800">Reason
      <select className={`${input} mt-1`} value={reason} onChange={(event) => setReason(event.target.value as PriorityReason | '')}>
        <option value="">Choose…</option>{PRIORITY_REASONS.map((value) => <option key={value} value={value}>{PRIORITY_REASON_LABELS[value]}</option>)}
      </select>
    </label>
    {reason === 'other' && <label className="text-sm font-semibold text-slate-800 sm:col-span-2">Type the reason
      <input className={`${input} mt-1`} value={reasonText} maxLength={120} onChange={(event) => setReasonText(event.target.value)} />
    </label>}
    {reason && reason !== 'other' && priority === 'routine' && <p className="text-xs text-amber-900 sm:col-span-2">{PRIORITY_REASON_LABELS[reason]} counts as Urgent, so the patient stays Urgent.</p>}
    {error && <p role="alert" className="text-sm text-rose-800 sm:col-span-2">{error}</p>}
    <div className="flex gap-2 sm:col-span-2"><button type="submit" disabled={saving} className={`${btn} btn-confirm`}>{saving ? 'Saving…' : 'Save priority'}</button><button type="button" onClick={() => setOpen(false)} className={`${btn} btn-secondary`}>Cancel</button></div>
  </form>;
}
