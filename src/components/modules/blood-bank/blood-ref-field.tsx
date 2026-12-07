'use client';

// Blood Bank forms choose records by name and number. They used to ask for typed record IDs, which
// nobody has (found while walking hand-test day 2, 2026-11-30: a doctor could not request blood).
import { useEffect, useId, useState } from 'react';
import { SearchSelect } from '@/components/ui/search-select';
import { AdmissionSelect, DepartmentSelect, PatientSearchField, StaffPickerField, VisitSelect, type PickedPatient } from '@/components/ui/record-pickers';
import { humanizeLabel } from '@/lib/labels';

type Row = Record<string, unknown>;
const LISTS: Record<string, { list: string; label: string; none: string; text: (row: Row) => string; keep?: (row: Row) => boolean }> = {
  donorId: { list: 'donors', label: 'Donor', none: 'No donors yet', text: (r) => [r.donorNumber, r.fullName].filter(Boolean).join(' · ') },
  donationId: { list: 'donations', label: 'Donation', none: 'No donations yet', text: (r) => [r.donationNumber, r.donorNumber, r.collectedAt ? String(r.collectedAt).slice(0, 10) : ''].filter(Boolean).join(' · ') },
  bloodRequestId: { list: 'requests', label: 'Blood request', none: 'No blood requests yet', text: (r) => [r.requestNumber, r.medicalRecordNumber, humanizeLabel(String(r.componentType ?? '')), humanizeLabel(String(r.status ?? ''))].filter(Boolean).join(' · ') },
  bloodUnitId: { list: 'units', label: 'Blood unit', none: 'No blood units yet', text: (r) => [r.unitNumber, humanizeLabel(String(r.componentType ?? '')), [r.aboGroup, r.rhD === true ? '+' : r.rhD === false ? '−' : ''].filter(Boolean).join(''), humanizeLabel(String(r.status ?? ''))].filter(Boolean).join(' · ') },
  bloodIssueId: { list: 'issues', label: 'Received unit', none: 'No received units yet', text: (r) => [r.unitNumber, r.requestNumber, r.medicalRecordNumber].filter(Boolean).join(' · '), keep: (r) => Boolean(r.receivedAt) && !r.returnedAt },
  componentType: { list: 'components', label: 'Blood product', none: 'No blood products set up', text: (r) => String(r.displayName ?? humanizeLabel(String(r.code ?? ''))) },
};
const PATIENT_FIELDS = new Set(['patientId', 'encounterId', 'admissionId', 'requestingDepartmentId', 'requestingClinicianStaffId', 'forPatientId']);
export const isBloodRef = (name: string) => name in LISTS || PATIENT_FIELDS.has(name);

function ListSelect({ name, required, facilityId, fetcher }: { name: string; required?: boolean; facilityId: string; fetcher: (path: string) => Promise<Response> }) {
  const spec = LISTS[name]; const id = useId();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    fetcher(`/api/v1/blood-workflow/${spec.list}?${new URLSearchParams({ facilityId, limit: '100', offset: '0' })}`).then((r) => r.json())
      .then((body: { success?: boolean; data?: Row[]; error?: { message?: string } }) => { if (!live) return; if (!body.success || !Array.isArray(body.data)) throw new Error(body.error?.message); setRows(body.data.filter(spec.keep ?? (() => true))); })
      .catch((cause) => { if (live) { setRows([]); setError((cause instanceof Error && cause.message) || 'The list could not be loaded.'); } });
    return () => { live = false; };
  }, [facilityId, fetcher, spec]);
  // Note 107: a long choice (DON-… · DNR-… · date) must not push the box over the next column.
  return <label className="grid min-w-0 gap-1.5 text-sm font-medium text-slate-700" htmlFor={id}><span>{spec.label}{required ? '' : ' (optional)'}</span>
    <select id={id} name={name} required={required} defaultValue="" disabled={!rows} className="w-full min-w-0 max-w-full truncate rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal">
      <option value="">{!rows ? 'Loading…' : rows.length ? 'Choose…' : spec.none}</option>
      {rows?.map((row) => { const value = String((name === 'componentType' ? row.code : row.id) ?? ''); return <option key={value} value={value}>{spec.text(row)}</option>; })}
    </select>{error && <span role="alert" className="text-rose-800">{error}</span>}</label>;
}

/** Note 90: donors are found by name, donor number or phone; only eligible donors can be chosen. */
function DonorPicker({ required, facilityId, fetcher }: { required?: boolean; facilityId: string; fetcher: (path: string) => Promise<Response> }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [value, setValue] = useState('');
  useEffect(() => {
    let live = true;
    fetcher(`/api/v1/blood-workflow/donors?${new URLSearchParams({ facilityId, limit: '100', offset: '0' })}`).then((r) => r.json())
      .then((body: { success?: boolean; data?: Row[]; error?: { message?: string } }) => { if (!live) return; if (!body.success || !Array.isArray(body.data)) throw new Error(body.error?.message); setRows(body.data); })
      .catch((cause) => { if (live) { setRows([]); setError((cause instanceof Error && cause.message) || 'The donors could not be loaded.'); } });
    return () => { live = false; };
  }, [facilityId, fetcher]);
  const eligible = (rows ?? []).filter((d) => d.eligibilityStatus === 'eligible');
  const waiting = (rows ?? []).length - eligible.length;
  return <div className="grid gap-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
    <input type="hidden" name="donorId" value={value} required={required} />
    <SearchSelect label="Donor" emptyLabel={rows ? 'Type a name, donor number or phone' : 'Loading donors…'} loading={!rows} error={error} value={value} onChange={setValue}
      options={eligible.map((d) => ({ value: String(d.id), label: `${String(d.fullName ?? 'Donor')} · ${String(d.donorNumber ?? '')}`, hint: [d.phone, d.sexAtBirth && humanizeLabel(String(d.sexAtBirth))].filter(Boolean).join(' · ') }))} />
    {rows && <span className="text-sm font-normal text-slate-600">{eligible.length === 0 ? 'No donor is eligible yet. Record the eligibility decision first (Donors, Actions, Eligibility).' : waiting > 0 ? `Only eligible donors are listed. ${waiting} ${waiting === 1 ? 'donor is' : 'donors are'} not eligible yet.` : 'Only eligible donors are listed.'}</span>}
  </div>;
}

/** Note 92: a family or directed donor gives blood for a specific patient. */
function ForPatientField({ token }: { token: string }) {
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  return <div className="sm:col-span-2"><PatientSearchField token={token} name="forPatientId" label="Donating for a patient (family or directed donor)" required={false} value={patient} onChange={setPatient} /></div>;
}

export function BloodRefField({ name, required, token, facilityId, fetcher, patient, onPatient }: { name: string; required?: boolean; token: string; facilityId: string; fetcher: (path: string) => Promise<Response>; patient: PickedPatient | null; onPatient: (p: PickedPatient | null) => void }) {
  if (name === 'patientId') return <div className="sm:col-span-2"><PatientSearchField token={token} required={Boolean(required)} value={patient} onChange={onPatient} /></div>;
  if (name === 'donorId') return <DonorPicker required={required} facilityId={facilityId} fetcher={fetcher} />;
  if (name === 'forPatientId') return <ForPatientField token={token} />;
  if (name === 'encounterId') return <VisitSelect key={patient?.id ?? 'none'} token={token} patientId={patient?.id ?? null} onlyOpen />;
  if (name === 'admissionId') return <AdmissionSelect key={patient?.id ?? 'none'} token={token} patientId={patient?.id ?? null} />;
  if (name === 'requestingDepartmentId') return <DepartmentSelect token={token} name={name} label="Department that asks" facilityId={facilityId} />;
  if (name === 'requestingClinicianStaffId') return <StaffPickerField token={token} name={name} label="Doctor who asks" required={false} />;
  return <ListSelect name={name} required={required} facilityId={facilityId} fetcher={fetcher} />;
}
