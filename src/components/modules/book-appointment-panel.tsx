'use client';

// Book appointment side panel (backlog 2026-11-22b item 2), opened from the patient page.
// Patient already filled in → clinic → doctor (or "Any available") → suggested next 3 free slots
// (one click) → calendar (green = free slots, grey = full) → free times → reason → Book.
// Confirmation shows the appointment reference and a printable slip. Warns when the patient
// already has an appointment that day. Follow-up buttons: in 1 week, 2 weeks, 1 month.
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Icon } from '@/components/ui/icon';
import { LengthHint } from '@/components/ui/length-hint';
import { APPOINTMENT_TYPES, APPOINTMENT_TYPE_LABELS, appointmentTypeLabel } from '@/lib/appointment-types';

type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Clinic = { id: string; name: string; facilityId: string; facilityName: string; doctors: { id: string; name: string; title: string | null }[] };
type Slot = { start: string; end: string; providerStaffId: string; providerName: string; locationId: string | null; locationName: string | null };
type Day = { date: string; slots: Slot[] };
type Booked = { id: string; scheduledStart: string; scheduledEnd: string | null; status: string; departmentName?: string | null; providerName?: string | null };
export type BookingPatient = { id: string; name: string; mrn: string; phone?: string | null };
/** Reschedule an existing appointment: same clinic and doctor preselected, a reason for the change is required. */
export type RescheduleTarget = { id: string; departmentId: string | null; providerStaffId: string | null; appointmentType: string | null; reason: string | null; currentStart: string };

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const addDays = (date: string, n: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
const daysInMonth = (first: string) => { const d = new Date(`${first}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };

export function BookAppointmentPanel({ patient, token, onClose, onBooked, reschedule }: { patient: BookingPatient; token: string; onClose: () => void; onBooked?: () => void; reschedule?: RescheduleTarget | null }) {
  const [timezone, setTimezone] = useState('Africa/Mogadishu');
  const localDate = useCallback((iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)), [timezone]);
  const time = useCallback((iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso)), [timezone]);
  const longDate = useCallback((iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso)), [timezone]);
  const today = useMemo(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date()), []);

  const [clinics, setClinics] = useState<Clinic[] | null>(null);
  const [clinicId, setClinicId] = useState(reschedule?.departmentId ?? '');
  const [doctorId, setDoctorId] = useState(reschedule?.providerStaffId ?? '');
  const [changeReason, setChangeReason] = useState('');
  const [month, setMonth] = useState(monthStart(today));
  const [days, setDays] = useState<Day[] | null>(null);
  const [suggested, setSuggested] = useState<Slot[] | null>(null);
  const [suggestFailed, setSuggestFailed] = useState(false);
  const [suggestTick, setSuggestTick] = useState(0);
  const [selectedDate, setSelectedDate] = useState('');
  const [slot, setSlot] = useState<Slot | null>(null);
  const [reason, setReason] = useState(reschedule?.reason ?? '');
  const [type, setType] = useState(reschedule?.appointmentType && (APPOINTMENT_TYPES as readonly string[]).includes(reschedule.appointmentType) ? reschedule.appointmentType : '');
  const [existing, setExisting] = useState<Booked[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const advancedFor = useRef('');
  const [booked, setBooked] = useState<{ id: string; reference: string; slot: Slot; clinic: Clinic; reason: string; type: string } | null>(null);
  const [jumpTo, setJumpTo] = useState('');

  const api = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init?.body) { headers.set('Content-Type', 'application/json'); headers.set('Idempotency-Key', globalThis.crypto.randomUUID()); }
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({})) as Envelope<T>;
    if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || 'The request could not be completed.');
    return body.data;
  }, [token]);

  // Clinics and the patient's existing appointments.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      api<Clinic[]>('/api/v1/appointments/booking-options').then((list) => { setClinics(list); if (list.length === 1) setClinicId((current) => current || list[0].id); }).catch((cause) => setError(cause instanceof Error ? cause.message : 'Clinics could not be loaded.'));
      api<Booked[]>(`/api/v1/appointments?patientId=${encodeURIComponent(patient.id)}&page=1&limit=100&scheduledOrder=desc`).then((list) => setExisting(Array.isArray(list) ? list : [])).catch(() => setExisting([]));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [api, patient.id]);

  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); }; document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey); }, [onClose]);

  const clinic = clinics?.find((c) => c.id === clinicId) ?? null;
  const doctorParam = doctorId ? `&providerStaffId=${encodeURIComponent(doctorId)}` : '';

  // Suggested: the next 3 free slots from today.
  useEffect(() => {
    if (!clinicId) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      setSuggested(null); setSuggestFailed(false);
      api<{ timezone: string; days: Day[] }>(`/api/v1/appointments/free-slots?departmentId=${encodeURIComponent(clinicId)}${doctorParam}&from=${today}&days=28`).then((data) => {
        if (!alive) return;
        setTimezone(data.timezone);
        const seen = new Set<string>(); const next: Slot[] = [];
        for (const day of data.days) for (const s of day.slots) { if (next.length < 3 && !seen.has(s.start)) { seen.add(s.start); next.push(s); } }
        setSuggested(next);
      }).catch(() => { if (alive) { setSuggested([]); setSuggestFailed(true); } });
    }, 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [api, clinicId, doctorParam, today, suggestTick]);

  // The calendar month.
  useEffect(() => {
    if (!clinicId) return;
    let alive = true;
    const from = month < monthStart(today) ? monthStart(today) : month;
    const start = from === monthStart(today) ? today : from;
    const count = daysInMonth(month) - Number(start.slice(8)) + 1;
    const timer = window.setTimeout(() => {
      setDays(null);
      api<{ timezone: string; days: Day[] }>(`/api/v1/appointments/free-slots?departmentId=${encodeURIComponent(clinicId)}${doctorParam}&from=${start}&days=${Math.max(1, count)}`).then((data) => {
        if (!alive) return;
        setTimezone(data.timezone); setDays(data.days);
        // Nothing left this month (its last evening, for example): go on to the next month once, instead of
        // a grey calendar with nothing to press (found 2026-11-30). Pressing Previous month still works.
        const key = `${clinicId}|${doctorParam}`;
        if (!jumpTo && month === monthStart(today) && advancedFor.current !== key && !data.days.some((d) => d.slots.length)) { advancedFor.current = key; setMonth(monthStart(addDays(month, 32))); return; }
        if (jumpTo) { const target = data.days.find((d) => d.date >= jumpTo && d.slots.length); setSelectedDate(target?.date ?? jumpTo); setJumpTo(''); }
      }).catch((cause) => { if (alive) { setDays([]); setError(cause instanceof Error ? cause.message : 'Free times could not be loaded.'); } });
    }, 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [api, clinicId, doctorParam, jumpTo, month, today]);

  const byDate = useMemo(() => new Map((days ?? []).map((d) => [d.date, d.slots])), [days]);
  const daySlots = useMemo(() => {
    const seen = new Set<string>();
    return (byDate.get(selectedDate) ?? []).filter((s) => (doctorId ? true : !seen.has(s.start) && Boolean(seen.add(s.start))));
  }, [byDate, doctorId, selectedDate]);
  const sameDay = slot ? existing.filter((a) => a.status?.toLowerCase() !== 'cancelled' && localDate(a.scheduledStart) === localDate(slot.start)) : [];

  function choose(s: Slot) { setSlot(s); setSelectedDate(localDate(s.start)); setMonth(monthStart(localDate(s.start))); setError(''); }
  function followUp(daysAhead: number) { const target = addDays(today, daysAhead); setSlot(null); setMonth(monthStart(target)); setJumpTo(target); }

  const missing = !clinic ? 'Choose the clinic.' : !slot ? 'Choose a free time (green days on the calendar).' : !type ? 'Choose the appointment type.' : reschedule && changeReason.trim().length < 3 ? 'Write why the appointment is moved (at least 3 characters).' : '';
  async function book() {
    if (missing || !slot || !clinic) { setError(missing); setTried(true); bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    setBusy(true); setError('');
    try {
      const body = JSON.stringify({
        facilityId: clinic.facilityId, departmentId: clinic.id, providerStaffId: slot.providerStaffId, patientId: patient.id,
        appointmentType: type, reason: reason.trim() || null, locationId: slot.locationId, scheduledDate: localDate(slot.start), scheduledStart: slot.start, scheduledEnd: slot.end,
        ...(reschedule ? { changeReason: changeReason.trim() } : {}),
      });
      const created = reschedule
        ? await api<{ id: string; metadata?: { appointmentReference?: string } }>(`/api/v1/appointments/${encodeURIComponent(reschedule.id)}`, { method: 'PATCH', body })
        : await api<{ id: string; metadata?: { appointmentReference?: string } }>('/api/v1/appointments', { method: 'POST', body });
      setBooked({ id: created.id, reference: created.metadata?.appointmentReference ?? 'Booked', slot, clinic, reason: reason.trim(), type });
      setExisting((list) => [{ id: created.id, scheduledStart: slot.start, scheduledEnd: slot.end, status: 'booked', departmentName: clinic.name, providerName: slot.providerName }, ...list]);
      onBooked?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The appointment could not be booked.'); bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); }
    finally { setBusy(false); }
  }

  const first = new Date(`${month}T00:00:00Z`);
  const leading = first.getUTCDay();
  const cells = Array.from({ length: leading + daysInMonth(month) }, (_, i) => (i < leading ? null : addDays(month, i - leading)));
  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  const field = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100';

  return <div className="fixed inset-0 z-[120] flex justify-end bg-slate-950/40 backdrop-blur-[1px]" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside role="dialog" aria-modal="true" aria-labelledby="book-title" className="booking-panel flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
      <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-5">
        <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-[.14em] text-blue-700">{reschedule ? 'Reschedule appointment' : 'Book appointment'}</p>
          <h2 id="book-title" className="mt-1 truncate text-xl font-bold text-slate-950">{patient.name}</h2>
          <p className="text-sm text-slate-600">{patient.mrn}{patient.phone ? ` · ${patient.phone}` : ''}</p></div>
        <button type="button" onClick={onClose} aria-label="Close booking panel" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-100"><Icon name="close" size={18} /></button>
      </header>

      {booked ? <div className="flex-1 overflow-y-auto p-5">
        <section className="booking-slip rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-5" aria-label="Appointment slip">
          <p className="flex items-center gap-2 text-lg font-bold text-emerald-900"><Icon name="check" size={20} /> {reschedule ? 'Appointment moved' : 'Appointment booked'}</p>
          <p className="mt-3 font-mono text-3xl font-bold tracking-wide text-slate-950">{booked.reference}</p>
          <dl className="mt-4 grid gap-2 text-base">
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Patient</dt><dd className="font-semibold">{patient.name} · {patient.mrn}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">When</dt><dd className="font-semibold">{longDate(booked.slot.start)}, {time(booked.slot.start)}–{time(booked.slot.end)}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Clinic</dt><dd>{booked.clinic.name} · {booked.clinic.facilityName}{booked.slot.locationName ? ` · ${booked.slot.locationName}` : ''}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Doctor</dt><dd>{booked.slot.providerName}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Type</dt><dd>{appointmentTypeLabel(booked.type)}</dd></div>
            {booked.reason && <div><dt className="text-xs font-semibold uppercase text-slate-500">Reason</dt><dd>{booked.reason}</dd></div>}
          </dl>
          <p className="mt-4 text-sm text-slate-700">Please arrive 15 minutes early and bring this slip.</p>
        </section>
        <div className="mt-4 flex flex-wrap gap-2 print:hidden">
          <button type="button" onClick={() => window.print()} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm btn-tone btn-view"><Icon name="list" size={16} />Print slip</button>
          <button type="button" onClick={() => { setBooked(null); setSlot(null); setReason(''); setType(''); }} className="min-h-11 rounded-xl px-4 text-sm btn-tone btn-secondary">Book another</button>
          <button type="button" onClick={onClose} className="min-h-11 rounded-xl px-4 text-sm btn-tone btn-secondary">Done</button>
        </div>
      </div> : <div ref={bodyRef} className="flex-1 space-y-5 overflow-y-auto p-5">
        {error && <p role="alert" className="rounded-xl border-2 border-rose-400 bg-rose-50 p-3 text-base font-semibold text-rose-900">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold text-slate-700">Clinic
            <select className={field} value={clinicId} onChange={(e) => { setClinicId(e.target.value); setDoctorId(''); setSlot(null); setSelectedDate(''); }}>
              <option value="">{clinics === null ? 'Loading…' : 'Choose a clinic'}</option>
              {clinics?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className="text-sm font-semibold text-slate-700">Doctor
            <select className={field} value={doctorId} disabled={!clinic} onChange={(e) => { setDoctorId(e.target.value); setSlot(null); }}>
              <option value="">Any available</option>
              {clinic?.doctors.map((d) => <option key={d.id} value={d.id}>{d.name}{d.title ? ` · ${d.title}` : ''}</option>)}
            </select></label>
        </div>
        {clinics?.length === 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">No clinic has doctors with clinic hours yet. Ask the department head to set clinic hours.</p>}

        {clinic && <>
          <section aria-label="Suggested slots">
            <h3 className="text-sm font-bold text-slate-900">Suggested: next 3 free slots</h3>
            {suggested === null ? <p className="mt-2 text-sm text-slate-500">Finding free times…</p>
              : suggested.length ? <div className="mt-2 grid gap-2 sm:grid-cols-3">{suggested.map((s) => <button key={`${s.start}-${s.providerStaffId}`} type="button" onClick={() => choose(s)}
                aria-pressed={slot?.start === s.start && slot.providerStaffId === s.providerStaffId}
                className={`rounded-xl border-2 p-3 text-left transition ${slot?.start === s.start && slot.providerStaffId === s.providerStaffId ? 'border-blue-600 bg-blue-50' : 'border-emerald-200 bg-emerald-50 hover:border-emerald-400'}`}>
                <span className="block text-sm font-bold text-slate-900">{new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(s.start))}</span>
                <span className="block text-lg font-bold text-emerald-800">{time(s.start)}</span>
                <span className="block truncate text-xs text-slate-600">{s.providerName}</span></button>)}</div>
              : suggestFailed ? <p role="alert" className="mt-2 text-sm text-rose-800">The free times could not be loaded. <button type="button" className="font-semibold underline" onClick={() => setSuggestTick((n) => n + 1)}>Try again</button></p>
              : <p className="mt-2 text-sm text-slate-500">No free times in the next 4 weeks.</p>}
          </section>

          <section aria-label="Follow-up">
            <h3 className="text-sm font-bold text-slate-900">Follow-up</h3>
            <div className="mt-2 flex flex-wrap gap-2">{[['In 1 week', 7], ['In 2 weeks', 14], ['In 1 month', 30]].map(([label, n]) => <button key={label} type="button" onClick={() => followUp(Number(n))} className="min-h-10 rounded-lg px-3 text-sm btn-tone btn-secondary">{label}</button>)}</div>
          </section>

          <section aria-label="Calendar" className="rounded-2xl border border-slate-200 p-3">
            <div className="flex items-center justify-between">
              <button type="button" aria-label="Previous month" disabled={month <= monthStart(today)} onClick={() => setMonth(monthStart(addDays(month, -1)))} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100 disabled:opacity-30"><span className="inline-block rotate-180"><Icon name="chevron" size={16} /></span></button>
              <h3 className="text-base font-bold text-slate-900">{monthLabel}</h3>
              <button type="button" aria-label="Next month" onClick={() => setMonth(monthStart(addDays(month, 32)))} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100"><Icon name="chevron" size={16} /></button>
            </div>
            <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs font-semibold text-slate-500">{WEEKDAYS.map((w) => <span key={w}>{w}</span>)}</div>
            <div className="mt-1 grid grid-cols-7 gap-1">{cells.map((date, i) => {
              if (!date) return <span key={`blank-${i}`} />;
              const count = byDate.get(date)?.length ?? 0;
              const loaded = days !== null && byDate.has(date);
              const free = loaded && count > 0;
              const selected = date === selectedDate;
              return <button key={date} type="button" disabled={!free} onClick={() => { setSelectedDate(date); setSlot(null); }}
                aria-label={`${date}: ${free ? `${count} free` : 'full'}`} aria-pressed={selected}
                className={`h-11 rounded-lg text-sm font-bold transition ${selected ? 'bg-blue-700 text-white ring-2 ring-blue-300' : free ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200' : 'bg-slate-100 text-slate-400'}`}>{Number(date.slice(8))}</button>;
            })}</div>
            <p className="mt-2 flex gap-4 text-xs text-slate-600"><span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-emerald-200" /> Free slots</span><span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-slate-200" /> Full or closed</span>{days === null && <span>Loading…</span>}</p>
          </section>

          {selectedDate && <section aria-label="Free times">
            <h3 className="text-sm font-bold text-slate-900">Free times on {new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${selectedDate}T00:00:00Z`))}</h3>
            {daySlots.length ? <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">{daySlots.map((s) => { const active = slot?.start === s.start && (doctorId ? true : slot?.providerStaffId === s.providerStaffId); return <button key={`${s.start}-${s.providerStaffId}`} type="button" onClick={() => choose(s)} aria-pressed={active}
              className={`min-h-11 rounded-lg border text-sm font-bold ${active ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:border-blue-400'}`}>{time(s.start)}</button>; })}</div>
              : <p className="mt-2 text-sm text-slate-500">No free times on this day.</p>}
          </section>}

          {slot && <section aria-label="Chosen time" className="rounded-xl bg-blue-50 p-3 text-sm text-blue-950"><strong>{longDate(slot.start)}, {time(slot.start)}</strong> with {slot.providerName}{slot.locationName ? ` · ${slot.locationName}` : ''}</section>}
          {sameDay.length > 0 && <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><strong>Already booked that day:</strong> {sameDay.map((a) => `${time(a.scheduledStart)}${a.departmentName ? ` (${a.departmentName})` : ''}`).join(', ')}. You can still book if this is intended.</p>}

          <fieldset><legend className="text-sm font-semibold text-slate-700">Appointment type (required)</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">{APPOINTMENT_TYPES.map((t) => <label key={t} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${type === t ? 'border-blue-600 bg-blue-50 text-blue-900' : 'border-slate-300 text-slate-700'}`}><input type="radio" name="appointment-type" value={t} checked={type === t} onChange={() => setType(t)} className="h-4 w-4" />{APPOINTMENT_TYPE_LABELS[t]}</label>)}</div></fieldset>
          <label className="block text-sm font-semibold text-slate-700">Reason<textarea className={`${field} py-2`} rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Follow-up after lab results" /></label>
          {reschedule && <label className="block text-sm font-semibold text-slate-700">Why is it moved? (required)<textarea className={`${field} py-2`} rows={2} maxLength={1000} value={changeReason} onChange={(e) => { setChangeReason(e.target.value); setError(''); }} placeholder="e.g. Patient asked for a later day" /><LengthHint value={changeReason} min={3} /></label>}
        </>}
      </div>}

      {!booked && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 p-4">
        {missing && <p id="booking-missing" className={`mr-auto text-sm ${tried ? 'font-semibold text-rose-800' : 'text-slate-600'}`}>{missing}</p>}
        <button type="button" onClick={onClose} className="min-h-11 rounded-xl px-4 text-sm btn-tone btn-secondary">Cancel</button>
        <button type="button" disabled={busy} aria-describedby={missing ? 'booking-missing' : undefined} onClick={() => void book()} className="min-h-11 rounded-xl px-6 text-base btn-tone btn-confirm">{busy ? 'Saving…' : reschedule ? 'Reschedule' : 'Book'}</button>
      </footer>}
    </aside>
  </div>;
}
