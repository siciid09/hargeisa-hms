'use client';

// My Schedule (owner request 2026-11-22): the signed-in staff member's own clinic hours (view only;
// the department head edits them), upcoming shifts with clock in / clock out, and leave requests
// with a form to ask for leave and cancel a pending request.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { appointmentTypeLabel } from '@/lib/appointment-types';

type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Row = Record<string, unknown> & { id: string };
type Schedule = { staff: { id: string; name: string; title: string | null }; facilities: { id: string; name: string }[]; clinicHours: Row[]; shifts: Row[]; leave: Row[]; appointments?: Row[] };

const LEAVE_TYPES = ['Annual leave', 'Sick leave', 'Maternity leave', 'Paternity leave', 'Study leave', 'Compassionate leave', 'Unpaid leave', 'Time off (hours)'];
const LEAVE_STATE: Record<string, string> = { requested: 'Waiting for approval', under_review: 'Being reviewed', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
const LEAVE_TONE: Record<string, string> = { requested: 'bg-amber-100 text-amber-900', under_review: 'bg-sky-100 text-sky-900', approved: 'bg-emerald-100 text-emerald-900', rejected: 'bg-rose-100 text-rose-900', cancelled: 'bg-slate-200 text-slate-700' };
const SHIFT_STATE: Record<string, string> = { scheduled: 'Scheduled', in_progress: 'On shift now', completed: 'Completed', missed: 'Missed' };
const input = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100';
const btn = 'inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-bold btn-tone';
const str = (row: Row, key: string) => (row[key] === null || row[key] === undefined ? '' : String(row[key]));

export function MySchedule() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = new Set(shell?.context.permissions ?? []);
  const [data, setData] = useState<Schedule | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  const api = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) { headers.set('Content-Type', 'application/json'); headers.set('Idempotency-Key', globalThis.crypto.randomUUID()); }
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({})) as Envelope<T>;
    if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || 'The request could not be completed.');
    return body.data;
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<Schedule>('/api/v1/me/schedule', { signal: controller.signal }).then((value) => { setData(value); setError(''); })
        .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Your schedule could not be loaded.'); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [api, token, tick]);

  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(label); setTick((value) => value + 1); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The change could not be saved.'); return false; }
    finally { setBusy(false); }
  }

  function requestLeave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries()) as Record<string, string>;
    if (values.endDate < values.startDate) { setError('The last day cannot be before the first day.'); return; }
    void run('Leave requested. Your department head will review it.', () => api('/api/v1/leave-requests', { method: 'POST', body: JSON.stringify({
      facilityId: values.facilityId, leaveType: values.leaveType, startDate: values.startDate, endDate: values.endDate, reason: values.reason?.trim() || null,
    }) })).then((ok) => { if (ok) form.reset(); });
  }

  if (!shell) return <main className="p-6">Loading…</main>;
  return <main className="mx-auto w-full max-w-6xl space-y-5 p-4 sm:p-6 lg:p-8">
    <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-bold uppercase tracking-wider text-blue-700">{shell.context.organizationName}</p>
      <h1 className="mt-1 text-3xl font-bold text-slate-950">My Schedule</h1>
      <p className="mt-1 text-base text-slate-600">{data ? `${data.staff.name}${data.staff.title ? ` · ${data.staff.title}` : ''}. ` : ''}Your clinic hours, shifts and leave. Only you can see this page&rsquo;s details.</p>
    </header>
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-base font-semibold text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-base text-rose-800">{error}</p>}
    {!data && !error && <p className="text-base text-slate-500">Loading…</p>}

    {data && <>
      <section aria-label="Clinic hours" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">Clinic hours</h2>
        <p className="text-sm text-slate-600">The hours when patients can book appointments with you. To change them, ask your department head.</p>
        {data.clinicHours.length ? <ul className="mt-3 grid gap-2 sm:grid-cols-2">{data.clinicHours.map((row) => <li key={row.id} className="rounded-xl border border-slate-200 p-3">
          <p className="text-base font-bold text-slate-900">{str(row, 'day')} · {str(row, 'startsAt')}–{str(row, 'endsAt')}</p>
          <p className="text-sm text-slate-600">{[str(row, 'departmentName'), str(row, 'locationName'), row.slotMinutes ? `${str(row, 'slotMinutes')}-minute appointments` : ''].filter(Boolean).join(' · ')}</p>
        </li>)}</ul> : <p className="mt-3 rounded-lg bg-slate-50 p-4 text-base text-slate-600">No clinic hours are set for you.</p>}
      </section>

      {data.appointments && data.appointments.length > 0 && <section aria-label="My appointments" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">My appointments (next 7 days)</h2>
        <ul className="mt-3 divide-y divide-slate-100">{data.appointments.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><div><p className="font-bold text-slate-900">{str(row, 'startsAt')}–{str(row, 'endsAt')} · {str(row, 'patientName')}</p><p className="text-sm text-slate-600">{[str(row, 'mrn'), appointmentTypeLabel(str(row, 'appointmentType')), str(row, 'departmentName'), str(row, 'reference')].filter(Boolean).join(' · ')}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold capitalize text-slate-700">{str(row, 'status').replace(/_/g, ' ')}</span></li>)}</ul>
      </section>}

      <section aria-label="My shifts" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">Shifts (next 30 days)</h2>
        {data.shifts.length ? <ul className="mt-3 divide-y divide-slate-100">{data.shifts.map((row) => {
          const state = str(row, 'workflowStatus');
          return <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div><p className="text-base font-bold text-slate-900">{str(row, 'startsAt')} → {str(row, 'endsAt').slice(11)}</p>
              <p className="text-sm text-slate-600">{[str(row, 'departmentName'), str(row, 'shiftType'), SHIFT_STATE[state] ?? state].filter(Boolean).join(' · ')}</p></div>
            {permissions.has('attendance.clock') && (state === 'scheduled' || state === 'in_progress') && <button type="button" disabled={busy}
              onClick={() => void run(state === 'scheduled' ? 'Clocked in.' : 'Clocked out.', () => api(`/api/v1/attendance/${state === 'scheduled' ? 'clock-in' : 'clock-out'}`, { method: 'POST', body: JSON.stringify({ shiftId: row.id, expectedVersion: Number(row.version) }) }))}
              className={`${btn} ${state === 'scheduled' ? 'btn-confirm' : 'btn-warn'}`}>{state === 'scheduled' ? 'Clock in' : 'Clock out'}</button>}
          </li>;
        })}</ul> : <p className="mt-3 rounded-lg bg-slate-50 p-4 text-base text-slate-600">No shifts are planned for you in the next 30 days.</p>}
      </section>

      <section aria-label="My leave" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">Leave and time off</h2>
        {permissions.has('leave_requests.create') && (data.facilities.length ? <form onSubmit={requestLeave} aria-label="Request leave" className="mt-3 grid gap-3 rounded-xl border border-blue-100 bg-blue-50/60 p-4 sm:grid-cols-2">
          <label className="text-sm font-semibold text-slate-700">Type of leave<select name="leaveType" required className={`${input} mt-1`}><option value="">Choose…</option>{LEAVE_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label>
          <label className="text-sm font-semibold text-slate-700">Where you work<select name="facilityId" required className={`${input} mt-1`} defaultValue={data.facilities[0]?.id}>{data.facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label className="text-sm font-semibold text-slate-700">First day<input name="startDate" type="date" required className={`${input} mt-1`} /></label>
          <label className="text-sm font-semibold text-slate-700">Last day<input name="endDate" type="date" required className={`${input} mt-1`} /></label>
          <label className="text-sm font-semibold text-slate-700 sm:col-span-2">Reason (optional)<input name="reason" maxLength={2000} placeholder="e.g. Family wedding" className={`${input} mt-1`} /></label>
          <div className="sm:col-span-2"><button type="submit" disabled={busy} className={`${btn} btn-confirm`}>Request leave</button></div>
        </form> : <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">You are not assigned to a department yet, so leave cannot be requested here. Ask an administrator to add you to your department.</p>)}
        {data.leave.length ? <ul className="mt-4 divide-y divide-slate-100">{data.leave.map((row) => {
          const state = str(row, 'workflowStatus');
          return <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div><p className="text-base font-bold text-slate-900">{str(row, 'leaveType')} · {str(row, 'startDate')} to {str(row, 'endDate')}</p>
              <p className="text-sm text-slate-600">{str(row, 'reason')}{state === 'rejected' && row.rejectionReason ? ` · Reason for refusal: ${str(row, 'rejectionReason')}` : ''}</p></div>
            <div className="flex items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${LEAVE_TONE[state] ?? 'bg-slate-100'}`}>{LEAVE_STATE[state] ?? state}</span>
              {state === 'requested' && permissions.has('leave_requests.cancel') && <button type="button" disabled={busy} onClick={() => void run('Leave request cancelled.', () => api(`/api/v1/leave-requests/${row.id}/cancel`, { method: 'POST', body: JSON.stringify({ expectedVersion: Number(row.version) }) }))} className={`${btn} btn-secondary min-h-9`}>Cancel</button>}</div>
          </li>;
        })}</ul> : <p className="mt-3 text-base text-slate-600">No leave requests yet.</p>}
      </section>
    </>}
  </main>;
}
