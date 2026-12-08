'use client';

// Emergency / Triage pickers: staff never type encounter, staff or owner-record IDs.
import { shortNumber } from '@/lib/short-number';
import { useEffect, useState } from 'react';
import { PatientSearchField, StaffSearchField, VisitSelect, type PickedPatient, type PickedStaff } from '@/components/ui/record-pickers';

/** Register an arrival: find the patient, then choose their open visit (writes encounterId). */
export function ArrivalVisitFields({ token, initialPatient = null }: { token: string; initialPatient?: PickedPatient | null }) {
  const [patient, setPatient] = useState<PickedPatient | null>(initialPatient);
  // No `name` on the patient search: the arrival API takes only the visit.
  return <>
    <PatientSearchField token={token} name="" value={patient} onChange={setPatient} />
    <VisitSelect key={patient?.id ?? 'none'} token={token} patientId={patient?.id ?? null} name="encounterId" label="Open visit" required onlyOpen />
  </>;
}

/**
 * M1: register an unidentified patient (no name, unknown sex, approximate age) and open an emergency
 * visit, so care starts at once. The record gets a temporary name like "Unidentified male, about 40
 * (U-1A2B3C)" and is linked to the real record later from the patient page ("Link to real record").
 */
export function UnknownPatientRegistration({ token, onRegistered }: { token: string; onRegistered: (patient: PickedPatient, message: string) => void }) {
  const [facilities, setFacilities] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const c = new AbortController();
    fetch('/api/v1/facilities?page=1&limit=50', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: c.signal })
      .then((r) => r.json()).then((b: { data?: unknown }) => { const list = (Array.isArray(b.data) ? b.data : ((b.data as { items?: Row[] })?.items ?? [])) as Row[]; setFacilities(list.map((f) => ({ id: s(f, 'id'), name: s(f, 'name') })).filter((f) => f.id)); })
      .catch(() => { /* the form shows "No facility" */ });
    return () => c.abort();
  }, [token]);
  async function call(path: string, body: unknown) {
    const r = await fetch(path, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(body) });
    const b = await r.json() as { success?: boolean; data?: Row; error?: { message?: string } };
    if (!r.ok || !b.success || !b.data) throw new Error(b.error?.message || 'The request could not be saved.');
    return b.data;
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const age = String(form.get('approximateAge') ?? '').trim();
    setBusy(true); setError('');
    try {
      const patient = await call('/api/v1/emergency/provisional-patients', { reason: String(form.get('reason') ?? '').trim(), sexAtBirth: String(form.get('sexAtBirth') || 'unknown'), approximateAgeYears: age ? Number(age) : null });
      const visit = await call('/api/v1/encounters', { facilityId: String(form.get('facilityId') ?? ''), patientId: s(patient, 'id'), encounterType: 'emergency', status: 'in_progress', startedAt: new Date().toISOString() });
      const name = s(patient, 'displayName') || 'Unidentified patient';
      onRegistered({ id: s(patient, 'id'), name, mrn: null, detail: 'Unidentified · temporary record' }, `${name} registered with visit ${s(visit, 'encounterNumber', 'encounter_number')}. Choose the visit below and register the arrival.`);
      event.currentTarget?.reset();
    } catch (e) { setError(e instanceof Error ? e.message : 'The unknown patient could not be registered.'); } finally { setBusy(false); }
  }
  const field = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm';
  return <form className="grid gap-3" onSubmit={(e) => void submit(e)} aria-label="Register an unknown patient">
    <p className="text-sm text-slate-700">No name or ID? Register now and care can start. Link the record to the real patient later from the patient page.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-xs font-medium text-slate-700">Sex<select name="sexAtBirth" className={field} defaultValue="unknown"><option value="unknown">Unknown</option><option value="male">Male</option><option value="female">Female</option></select></label>
      <label className="grid gap-1 text-xs font-medium text-slate-700">Approximate age (years)<input name="approximateAge" type="number" min={0} max={120} className={field} /></label>
    </div>
    <label className="grid gap-1 text-xs font-medium text-slate-700">What you know (required)<textarea name="reason" required maxLength={2000} rows={2} className={`${field} py-2`} placeholder="e.g. Brought by bystanders after a road accident, no ID" /></label>
    <label className="grid gap-1 text-xs font-medium text-slate-700">Facility<select name="facilityId" required className={field}>{facilities.length ? facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>) : <option value="">No facility</option>}</select></label>
    {error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    <button type="submit" disabled={busy || !facilities.length} className="min-h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Registering…' : 'Register unknown patient'}</button>
  </form>;
}

/** Assign lead clinician by name (writes leadStaffId). */
export function LeadClinicianField({ token }: { token: string }) {
  const [staff, setStaff] = useState<PickedStaff | null>(null);
  return <StaffSearchField token={token} label="Lead clinician" name="leadStaffId" value={staff} onChange={setStaff} />;
}

type Row = Record<string, unknown>;
const s = (r: Row, ...k: string[]) => { for (const key of k) if (r[key] != null && r[key] !== '') return String(r[key]); return ''; };
const when = (v: string) => (v ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)) : '');

/** The discharge or transfer record for this patient and visit that completes the disposition (writes resourceId). */
export function OwnerRecordSelect({ token, patientId, encounterId, disposition }: { token: string; patientId: string; encounterId: string; disposition: string }) {
  const path = disposition === 'discharged' ? `/api/v1/discharges?patientId=${encodeURIComponent(patientId)}&page=1&limit=20`
    : disposition === 'transferred' ? `/api/v1/patient-transfers?patientId=${encodeURIComponent(patientId)}&page=1&limit=20` : null;
  const [state, setState] = useState<{ key: string; rows: Row[]; error: string }>({ key: '', rows: [], error: '' });
  useEffect(() => {
    if (!path) return;
    const c = new AbortController();
    fetch(path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: c.signal })
      .then(async (r) => { const b = await r.json() as { success?: boolean; data?: unknown; error?: { message?: string } }; if (!r.ok || !b.success) throw new Error(b.error?.message || 'Records could not be loaded.');
        const list = Array.isArray(b.data) ? b.data as Row[] : ((b.data as { items?: Row[] })?.items ?? []); setState({ key: path, rows: list, error: '' }); })
      .catch((e) => { if (!c.signal.aborted) setState({ key: path, rows: [], error: e instanceof Error ? e.message : 'Records could not be loaded.' }); });
    return () => c.abort();
  }, [token, path]);
  if (!path) return <p className="text-xs text-slate-600">Nothing to link for this outcome.</p>;
  const rows = (state.key === path ? state.rows : []).filter((r) => s(r, 'encounterId', 'encounter_id') === encounterId);
  const label = (r: Row) => disposition === 'discharged'
    ? ['Discharge', s(r, 'disposition'), when(s(r, 'dischargedAt', 'discharged_at'))].filter(Boolean).join(' · ')
    : [shortNumber(s(r, 'transferNumber', 'transfer_number')) || 'Transfer', s(r, 'status'), when(s(r, 'requestedAt', 'requested_at', 'createdAt'))].filter(Boolean).join(' · ');
  return <label className="grid min-w-56 flex-1 gap-1 text-xs font-medium text-slate-700"><span>{disposition === 'discharged' ? 'Discharge record' : 'Transfer record'}</span>
    <select name="resourceId" required className="min-h-9 rounded-md border border-slate-300 bg-white px-2 text-sm" disabled={state.key !== path} defaultValue="">
      <option value="">{state.key !== path ? 'Loading…' : rows.length ? 'Choose the record' : `No ${disposition === 'discharged' ? 'discharge' : 'transfer'} recorded for this visit yet`}</option>
      {rows.map((r) => <option key={s(r, 'id')} value={s(r, 'id')}>{label(r)}</option>)}
    </select>{state.error && <span role="alert" className="text-rose-800">{state.error}</span>}</label>;
}
