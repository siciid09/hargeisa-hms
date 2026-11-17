'use client';

// Emergency / Triage pickers: staff never type encounter, staff or owner-record IDs.
import { useEffect, useState } from 'react';
import { PatientSearchField, StaffSearchField, VisitSelect, type PickedPatient, type PickedStaff } from '@/components/ui/record-pickers';

/** Register an arrival: find the patient, then choose their open visit (writes encounterId). */
export function ArrivalVisitFields({ token }: { token: string }) {
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  // No `name` on the patient search: the arrival API takes only the visit.
  return <>
    <PatientSearchField token={token} name="" value={patient} onChange={setPatient} />
    <VisitSelect key={patient?.id ?? 'none'} token={token} patientId={patient?.id ?? null} name="encounterId" label="Open visit" required onlyOpen />
  </>;
}

/** Assign lead clinician by name (writes leadStaffId). */
export function LeadClinicianField({ token }: { token: string }) {
  const [staff, setStaff] = useState<PickedStaff | null>(null);
  return <StaffSearchField token={token} label="Lead clinician" name="leadStaffId" value={staff} onChange={setStaff} />;
}

type Row = Record<string, unknown>;
const s = (r: Row, ...k: string[]) => { for (const key of k) if (r[key] != null && r[key] !== '') return String(r[key]); return ''; };
const when = (v: string) => (v ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)) : '');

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
  if (!path) return <p className="text-xs text-slate-600">This disposition has no owner record to choose.</p>;
  const rows = (state.key === path ? state.rows : []).filter((r) => s(r, 'encounterId', 'encounter_id') === encounterId);
  const label = (r: Row) => disposition === 'discharged'
    ? ['Discharge', s(r, 'disposition'), when(s(r, 'dischargedAt', 'discharged_at'))].filter(Boolean).join(' · ')
    : [s(r, 'transferNumber', 'transfer_number') || 'Transfer', s(r, 'status'), when(s(r, 'requestedAt', 'requested_at', 'createdAt'))].filter(Boolean).join(' · ');
  return <label className="grid min-w-56 flex-1 gap-1 text-xs font-medium text-slate-700"><span>{disposition === 'discharged' ? 'Discharge record' : 'Transfer record'}</span>
    <select name="resourceId" required className="min-h-9 rounded-md border border-slate-300 bg-white px-2 text-sm" disabled={state.key !== path} defaultValue="">
      <option value="">{state.key !== path ? 'Loading…' : rows.length ? 'Choose the record' : `No ${disposition === 'discharged' ? 'discharge' : 'transfer'} recorded for this visit yet`}</option>
      {rows.map((r) => <option key={s(r, 'id')} value={s(r, 'id')}>{label(r)}</option>)}
    </select>{state.error && <span role="alert" className="text-rose-800">{state.error}</span>}</label>;
}
