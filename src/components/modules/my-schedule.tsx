'use client';

// My Schedule (design system, backlog 2026-11-22c item 4a): the signed-in staff member's week at a
// glance — clinic hours, shifts, appointments and leave on a week calendar — with clock in / out
// for the current shift and leave requests. Clinic hours are view only (the department head edits
// them); only your own records are shown.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { appointmentTypeLabel } from '@/lib/appointment-types';
import { DateField } from '@/components/ui/date-field';
import { DsAlert, DsBadge, DsButton, DsEmpty, DsField, DsPage, DsPageHeader, DsPanel, DsSkeletonRows, DsSubHeader, type DsTone } from '@/components/ui/ds';

type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Row = Record<string, unknown> & { id: string };
type Schedule = { staff: { id: string; name: string; title: string | null }; facilities: { id: string; name: string }[]; clinicHours: Row[]; shifts: Row[]; leave: Row[]; appointments?: Row[] };
type Item = { kind: 'clinic' | 'shift' | 'appt' | 'leave'; key: string; title: string; detail: string };

const LEAVE_TYPES = ['Annual leave', 'Sick leave', 'Maternity leave', 'Paternity leave', 'Study leave', 'Compassionate leave', 'Unpaid leave', 'Time off (hours)'];
const LEAVE_STATE: Record<string, [string, DsTone]> = { requested: ['Waiting for approval', 'warn'], under_review: ['Being reviewed', 'info'], approved: ['Approved', 'good'], rejected: ['Rejected', 'bad'], cancelled: ['Cancelled', 'neutral'] };
const SHIFT_STATE: Record<string, string> = { scheduled: 'Scheduled', in_progress: 'On shift now', completed: 'Completed', missed: 'Missed' };
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const str = (row: Row, key: string) => (row[key] === null || row[key] === undefined ? '' : String(row[key]));
const hospitalToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date());
const addDays = (date: string, n: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// The working week in Somaliland starts on Saturday.
const weekStart = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 1) % 7));
const dayLabel = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export function MySchedule() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = new Set(shell?.context.permissions ?? []);
  const [data, setData] = useState<Schedule | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [offset, setOffset] = useState(0); // weeks from this week
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [today] = useState(hospitalToday);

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
    }) })).then((ok) => { if (ok) { form.reset(); setLeaveOpen(false); } });
  }

  const days = useMemo(() => { const start = addDays(weekStart(today), offset * 7); return Array.from({ length: 7 }, (_, i) => addDays(start, i)); }, [offset, today]);
  const byDay = useMemo(() => {
    const map = new Map<string, Item[]>();
    if (!data) return map;
    for (const date of days) {
      const items: Item[] = [];
      for (const l of data.leave) if (['approved', 'requested', 'under_review'].includes(str(l, 'workflowStatus')) && str(l, 'startDate') <= date && date <= str(l, 'endDate'))
        items.push({ kind: 'leave', key: `l${l.id}`, title: str(l, 'leaveType'), detail: LEAVE_STATE[str(l, 'workflowStatus')]?.[0] ?? '' });
      for (const s of data.shifts) if (str(s, 'startsAt').slice(0, 10) === date)
        items.push({ kind: 'shift', key: `s${s.id}`, title: `${str(s, 'startsAt').slice(11)}–${str(s, 'endsAt').slice(11)} shift`, detail: [str(s, 'departmentName'), SHIFT_STATE[str(s, 'workflowStatus')]].filter(Boolean).join(', ') });
      for (const c of data.clinicHours) if (Number(c.weekday) === weekday(date))
        items.push({ kind: 'clinic', key: `c${c.id}${date}`, title: `Clinic ${str(c, 'startsAt')}–${str(c, 'endsAt')}`, detail: str(c, 'departmentName') });
      for (const a of data.appointments ?? []) if (str(a, 'startsAt').slice(0, 10) === date)
        items.push({ kind: 'appt', key: `a${a.id}`, title: `${str(a, 'startsAt').slice(11)} ${str(a, 'patientName')}`, detail: appointmentTypeLabel(str(a, 'appointmentType')) || str(a, 'reason') });
      map.set(date, items);
    }
    return map;
  }, [data, days]);

  if (!shell) return <DsPage area="auto" aria-busy="true" className="p-6">Loading…</DsPage>;
  const current = data?.shifts.find((s) => str(s, 'workflowStatus') === 'in_progress') ?? data?.shifts.find((s) => str(s, 'workflowStatus') === 'scheduled');
  const onShift = current && str(current, 'workflowStatus') === 'in_progress';
  const todaysAppointments = (data?.appointments ?? []).filter((a) => str(a, 'startsAt').slice(0, 10) === today);
  const canRequest = permissions.has('leave_requests.create');

  return <DsPage area="overview" label="My Schedule">
    <DsPageHeader icon="calendar" title="My Schedule" description="Your clinic hours, shifts, appointments and leave. Only you can see these details."
      meta={data ? <><span>{data.staff.name}{data.staff.title ? `, ${data.staff.title}` : ''}</span><span>{todaysAppointments.length} appointment{todaysAppointments.length === 1 ? '' : 's'} today</span></> : undefined}
      actions={canRequest ? <DsButton variant="on-band" icon="plus" onClick={() => { setLeaveOpen(true); window.setTimeout(() => document.getElementById('leave-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0); }}>Request leave</DsButton> : undefined} />
    {notice && <DsAlert tone="success">{notice}</DsAlert>}
    {error && <DsAlert tone="error">{error}</DsAlert>}
    {!data && !error && <DsPanel flush label="Loading"><DsSkeletonRows rows={4} label="Loading your schedule" /></DsPanel>}

    {data && <>

      <section aria-label="Week" className="grid gap-3">
        <DsSubHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DsButton variant="secondary" size="sm" disabled={offset <= 0} onClick={() => setOffset((o) => o - 1)} aria-label="Previous week">Previous</DsButton>
            <DsButton variant={offset === 0 ? 'primary' : 'secondary'} size="sm" onClick={() => setOffset(0)}>This week</DsButton>
            <DsButton variant="secondary" size="sm" disabled={offset >= 3} onClick={() => setOffset((o) => o + 1)} aria-label="Next week">Next</DsButton>
            <strong className="ml-2 text-lg">{dayLabel(days[0])} – {dayLabel(days[6])}</strong>
          </div>
          <div className="flex flex-wrap gap-2 text-sm" aria-label="Colour key"><span className="ds-ev ds-ev-clinic">Clinic hours</span><span className="ds-ev ds-ev-shift">Shift</span><span className="ds-ev ds-ev-appt">Appointment</span><span className="ds-ev ds-ev-leave">Leave</span></div>
        </DsSubHeader>
        <div className="ds-week">{days.map((date) => { const items = byDay.get(date) ?? []; return <div key={date} className="ds-week-day" data-today={date === today ? '' : undefined} aria-label={`${DAY_NAMES[weekday(date)]} ${dayLabel(date)}`}>
          <header><span>{DAY_NAMES[weekday(date)]}{date === today ? ', today' : ''}</span><b>{Number(date.slice(8))}</b></header>
          <div className="ds-week-items">{items.length ? items.map((item) => <span key={item.key} className={`ds-ev ds-ev-${item.kind}`}><b>{item.title}</b>{item.detail}</span>) : <span className="text-sm text-[var(--ds-ink-3)]">Free</span>}</div>
        </div>; })}</div>
      </section>

      {current && <section aria-label="My shifts" className="ds-panel">
        <div className="ds-panel-head"><div><h2>Shifts</h2><p>{current ? (onShift ? 'You are on shift now.' : 'Your next shift.') : ''}</p></div></div>
        {current && <div className="ds-panel-body flex flex-wrap items-center justify-between gap-4">
          <div><p className="m-0 text-2xl font-bold">{str(current, 'startsAt').slice(0, 10) === today ? 'Today' : dayLabel(str(current, 'startsAt').slice(0, 10))}, {str(current, 'startsAt').slice(11)}–{str(current, 'endsAt').slice(11)}</p>
            <p className="m-0 text-[var(--ds-ink-3)]">{[str(current, 'departmentName'), str(current, 'shiftType')].filter(Boolean).join(', ')}</p></div>
          {permissions.has('attendance.clock') && <DsButton size="lg" variant={onShift ? 'danger' : 'primary'} disabled={busy}
            onClick={() => void run(onShift ? 'Clocked out.' : 'Clocked in.', () => api(`/api/v1/attendance/${onShift ? 'clock-out' : 'clock-in'}`, { method: 'POST', body: JSON.stringify({ shiftId: current.id, expectedVersion: Number(current.version) }) }))}>
            {onShift ? 'Clock out' : 'Clock in'}</DsButton>}
        </div>}
      </section>}

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-label="Clinic hours" className="ds-panel">
          <div className="ds-panel-head"><div><h2>Clinic hours</h2><p>When patients can book with you. Your department head changes them.</p></div></div>
          {data.clinicHours.length ? <ul className="ds-rows">{data.clinicHours.map((row) => <li key={row.id} className="ds-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
            <div><p className="ds-row-title">{str(row, 'day')}</p><p className="ds-row-meta">{[str(row, 'departmentName'), str(row, 'locationName')].filter(Boolean).join(', ')}</p></div>
            <span className="text-right"><b>{str(row, 'startsAt')}–{str(row, 'endsAt')}</b><br /><span className="text-sm text-[var(--ds-ink-3)]">{row.slotMinutes ? `${str(row, 'slotMinutes')}-minute appointments` : ''}</span></span>
          </li>)}</ul> : <DsEmpty icon="clock" title="No clinic hours are set for you">Your department head sets clinic hours when you see patients by appointment.</DsEmpty>}
        </section>

        <section aria-label="My appointments" className="ds-panel">
          <div className="ds-panel-head"><div><h2>My appointments</h2><p>Today and the next four weeks.</p></div></div>
          {(data.appointments ?? []).length ? <ul className="ds-rows">{(data.appointments ?? []).slice(0, 12).map((row) => <li key={row.id} className="ds-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
            <div className="min-w-0"><p className="ds-row-title">{str(row, 'startsAt').slice(0, 10) === today ? 'Today' : dayLabel(str(row, 'startsAt').slice(0, 10))} {str(row, 'startsAt').slice(11)}, {str(row, 'patientName')}</p>
              <p className="ds-row-meta"><span className="ds-mono">{str(row, 'mrn')}</span><span>{appointmentTypeLabel(str(row, 'appointmentType'))}</span><span>{str(row, 'departmentName')}</span></p></div>
            <DsBadge tone="info">{str(row, 'status').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</DsBadge>
          </li>)}</ul> : <DsEmpty icon="calendar" title="No appointments booked with you">Appointments booked with you will appear here and on the week view.</DsEmpty>}
        </section>
      </div>

      <section aria-label="My leave" className="ds-panel">
        <div className="ds-panel-head"><div><h2>Leave and time off</h2><p>Your requests and their answers.</p></div>
          {canRequest && !leaveOpen && data.leave.length > 0 && <DsButton variant="secondary" size="sm" icon="plus" onClick={() => setLeaveOpen(true)}>Request leave</DsButton>}</div>
        {canRequest && (leaveOpen || data.leave.length === 0) && (data.facilities.length
          ? <form id="leave-form" onSubmit={requestLeave} aria-label="Request leave" className="grid gap-3 border-b border-[var(--ds-line)] p-[18px] sm:grid-cols-2">
              <DsField label="Type of leave"><select name="leaveType" required className="ds-select" defaultValue=""><option value="">Choose…</option>{LEAVE_TYPES.map((type) => <option key={type}>{type}</option>)}</select></DsField>
              <DsField label="Where you work"><select name="facilityId" required className="ds-select" defaultValue={data.facilities[0]?.id}>{data.facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></DsField>
              <DsField label="First day"><DateField name="startDate" required min={today} /></DsField>
              <DsField label="Last day"><DateField name="endDate" required min={today} /></DsField>
              <div className="sm:col-span-2"><DsField label="Reason (optional)"><input name="reason" maxLength={2000} placeholder="e.g. Family wedding" className="ds-input" /></DsField></div>
              <div className="flex gap-2 sm:col-span-2"><DsButton type="submit" disabled={busy}>Request leave</DsButton>{data.leave.length > 0 && <DsButton variant="ghost" onClick={() => setLeaveOpen(false)}>Close</DsButton>}</div>
            </form>
          : <div className="p-4"><DsAlert tone="warning" title="You are not in a department yet.">Leave cannot be requested here until an administrator adds you to your department.</DsAlert></div>)}
        {data.leave.length ? <ul className="ds-rows">{data.leave.map((row) => { const state = str(row, 'workflowStatus'); const [label, tone] = LEAVE_STATE[state] ?? [state, 'neutral' as DsTone]; return <li key={row.id} className="ds-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
          <div className="min-w-0"><p className="ds-row-title">{str(row, 'leaveType')}: {dayLabel(str(row, 'startDate'))} to {dayLabel(str(row, 'endDate'))}</p>
            <p className="ds-row-meta"><span>{str(row, 'reason')}</span>{state === 'rejected' && row.rejectionReason ? <span>Reason for refusal: {str(row, 'rejectionReason')}</span> : null}</p></div>
          <div className="ds-row-actions"><DsBadge tone={tone} dot>{label}</DsBadge>
            {state === 'requested' && permissions.has('leave_requests.cancel') && <DsButton variant="secondary" size="sm" disabled={busy} onClick={() => void run('Leave request cancelled.', () => api(`/api/v1/leave-requests/${row.id}/cancel`, { method: 'POST', body: JSON.stringify({ expectedVersion: Number(row.version) }) }))}>Cancel</DsButton>}</div>
        </li>; })}</ul> : <DsEmpty icon="calendar" title="No leave requests yet">When you ask for leave, it shows here with your department head’s answer.</DsEmpty>}
      </section>
    </>}
  </DsPage>;
}
