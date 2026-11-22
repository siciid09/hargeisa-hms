'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { humanizeLabel } from '@/lib/labels';
import { RecordLink } from '@/components/ui/record-link';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { ADMISSION_TYPES } from '@/lib/form-options';

type Admission = {
  id: string; admissionNumber: string; patientId: string; patientName: string | null; medicalRecordNumber: string | null;
  encounterId: string; encounterNumber: string | null; admissionType: string | null; admissionSource: string | null;
  admissionReason: string | null; admittedAt: string; expectedDischargeAt: string | null; dischargedAt: string | null;
  dischargeDisposition: string | null; status: 'admitted' | 'discharged'; facilityName: string | null; departmentName: string | null;
  currentBedNumber: string | null; currentWardName: string | null; currentRoomNumber: string | null; currentLocationName: string | null;
};
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Encounter = { id: string; encounterNumber: string; encounterType: string; status: string; startedAt: string | null; facilityName?: string | null; departmentName?: string | null };
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; page: number; limit: number; totalPages: number }; error?: { message?: string } };
type Filters = { q: string; status: string; admissionType: string; admissionSource: string; facilityName: string; departmentName: string; wardName: string; admittedFrom: string; admittedTo: string };
const initialFilters: Filters = { q: '', status: '', admissionType: '', admissionSource: '', facilityName: '', departmentName: '', wardName: '', admittedFrom: '', admittedTo: '' };

async function read<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let result: Envelope<T>;
  try { result = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !result.success || result.data === undefined) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again to continue.' : response.status === 403 ? 'Your account does not have permission to view this information.' : result.error?.message || fallback);
  return result;
}

function displayName(patient: Patient) { return patient.preferred_name?.trim() || [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' '); }
function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : 'Not recorded'; }
function date(value: string | null | undefined, withTime = false) {
  if (!value) return 'Not recorded';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return 'Not recorded';
  return new Intl.DateTimeFormat(undefined, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(parsed);
}
function dateInputToIso(value: string, end = false) { return value ? new Date(`${value}T${end ? '23:59:59' : '00:00:00'}`).toISOString() : ''; }

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>{children}</label>; }
const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100';

function StatusBadge({ status }: { status: string }) {
  const active = status === 'admitted';
  return <span className={`inline-flex w-fit items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${active ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-100 text-slate-700'}`}>{human(status)}</span>;
}

export function AdmissionsWorkspace({ mode = 'admissions' }: { mode?: 'admissions' | 'discharges' }) {
  const isDischargeView = mode === 'discharges';
  const viewFilters = { ...initialFilters, status: isDischargeView ? 'admitted' : '' };
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const [filters, setFilters] = useState(viewFilters);
  const [applied, setApplied] = useState(viewFilters);
  const [rows, setRows] = useState<Admission[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [patientQuery, setPatientQuery] = useState('');
  const [patientMatches, setPatientMatches] = useState<Patient[]>([]);
  const [patientLoading, setPatientLoading] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [encounters, setEncounters] = useState<Encounter[]>([]);
  const [encounterLoading, setEncounterLoading] = useState(false);
  const [formError, setFormError] = useState('');
  const admissionCreateAttemptRef = useRef<{ body: string; key: string } | null>(null);
  const createInFlightRef = useRef(false);
  const [form, setForm] = useState({ encounterId: '', admissionType: '', admissionSource: '', admissionReason: '', admittedAt: new Date().toISOString().slice(0, 16), expectedDischargeAt: '' });
  const canCreate = permissions.has('admissions.create');

  const fetchApi = useCallback(async <T,>(path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return read<T>(await fetch(path, { ...init, headers, cache: 'no-store' }), 'Admissions could not be loaded.');
  }, [token]);

  const loadAdmissions = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (applied.q.trim()) params.set('q', applied.q.trim());
      if (applied.status) params.set('status', applied.status);
      if (applied.admissionType.trim()) params.set('admissionType', applied.admissionType.trim());
      if (applied.admissionSource.trim()) params.set('admissionSource', applied.admissionSource.trim());
      if (applied.facilityName.trim()) params.set('facilityName', applied.facilityName.trim());
      if (applied.departmentName.trim()) params.set('departmentName', applied.departmentName.trim());
      if (applied.wardName.trim()) params.set('wardName', applied.wardName.trim());
      if (applied.admittedFrom) params.set('admittedFrom', dateInputToIso(applied.admittedFrom));
      if (applied.admittedTo) params.set('admittedTo', dateInputToIso(applied.admittedTo, true));
      const envelope = await fetchApi<Admission[]>(`/api/v1/admissions?${params}`);
      setRows(envelope.data ?? []);
      setTotal(envelope.meta?.total ?? 0);
      setTotalPages(envelope.meta?.totalPages ?? 0);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Admissions could not be loaded.'); }
    finally { setLoading(false); }
  }, [applied, fetchApi, page, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadAdmissions(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAdmissions, retry]);

  useEffect(() => {
    if (!createOpen || !selectedPatient || !token || !permissions.has('encounters.read')) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setEncounterLoading(true);
      void fetchApi<Encounter[]>(`/api/v1/encounters?patientId=${encodeURIComponent(selectedPatient.id)}&page=1&limit=50`, { signal: controller.signal })
        .then((result) => setEncounters(result.data ?? []))
        .catch((cause) => { if (!controller.signal.aborted) setFormError(cause instanceof Error ? cause.message : 'Encounters could not be loaded.'); })
        .finally(() => { if (!controller.signal.aborted) setEncounterLoading(false); });
    }, 150);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [createOpen, fetchApi, permissions, selectedPatient, token]);

  useEffect(() => {
    if (!createOpen || !token || !permissions.has('patients.read') || !patientQuery.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setPatientLoading(true);
      void fetchApi<Patient[]>(`/api/v1/patients/search?q=${encodeURIComponent(patientQuery.trim())}&page=1&limit=12`, { signal: controller.signal })
        .then((result) => setPatientMatches(result.data ?? []))
        .catch((cause) => { if (!controller.signal.aborted) setFormError(cause instanceof Error ? cause.message : 'Patient search failed.'); })
        .finally(() => { if (!controller.signal.aborted) setPatientLoading(false); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [createOpen, fetchApi, patientQuery, permissions, token]);

  useEffect(() => {
    if (!createOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) setCreateOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [createOpen, saving]);

  function updateFilter(key: keyof Filters, value: string) { setFilters((current) => ({ ...current, [key]: value })); }
  function applyFilters(event: React.FormEvent) { event.preventDefault(); setPage(1); setApplied({ ...filters }); }
  function resetCreate() {
    admissionCreateAttemptRef.current = null;
    setSelectedPatient(null); setPatientQuery(''); setPatientMatches([]); setEncounters([]); setFormError('');
    setForm({ encounterId: '', admissionType: '', admissionSource: '', admissionReason: '', admittedAt: new Date().toISOString().slice(0, 16), expectedDischargeAt: '' });
  }
  async function submitCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedPatient || !form.encounterId || createInFlightRef.current) { if (!selectedPatient || !form.encounterId) setFormError('Select a patient and an encounter before creating the admission.'); return; }
    createInFlightRef.current = true;
    setSaving(true); setFormError('');
    try {
      const payload = {
        patientId: selectedPatient.id, encounterId: form.encounterId, admissionType: form.admissionType || null,
        admissionSource: form.admissionSource || null, admissionReason: form.admissionReason || null,
        admittedAt: new Date(form.admittedAt).toISOString(), expectedDischargeAt: form.expectedDischargeAt ? new Date(form.expectedDischargeAt).toISOString() : null,
      };
      const body = JSON.stringify(payload);
      const priorAttempt = admissionCreateAttemptRef.current;
      const attempt = priorAttempt?.body === body ? priorAttempt : { body, key: crypto.randomUUID() };
      admissionCreateAttemptRef.current = attempt;
      await fetchApi<Admission>('/api/v1/admissions', { method: 'POST', headers: { 'Idempotency-Key': attempt.key }, body });
      admissionCreateAttemptRef.current = null;
      setCreateOpen(false); resetCreate(); setPage(1); setRetry((value) => value + 1); setNotice('Admission created successfully.');
      window.setTimeout(() => setNotice(''), 5000);
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : 'The admission could not be created.'); }
    finally { createInFlightRef.current = false; setSaving(false); }
  }

  return <main className="mx-auto w-full max-w-[1500px] space-y-5 px-4 py-6 sm:px-6 lg:px-8">
    <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-end sm:justify-between sm:p-7">
      <div><p className="text-xs font-semibold uppercase tracking-[.13em] text-blue-700">Patient care</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">{isDischargeView ? 'Discharge management' : 'Admissions'}</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">{isDischargeView ? 'Review admitted patients and open an admission record to complete its discharge workflow.' : 'Manage inpatient stays, bed assignments, transfers and discharge records linked to each patient encounter.'}</p></div>
      {!isDischargeView && canCreate && <button type="button" onClick={() => { resetCreate(); setCreateOpen(true); }} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 btn-tone btn-confirm"><Icon name="plus"/>New admission</button>}
    </header>

    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}

    <form onSubmit={applyFilters} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Search patient, MRN or location"><input className={inputClass} value={filters.q} onChange={(event) => updateFilter('q', event.target.value)} placeholder="Name, MRN, bed…" /></Field>
        <Field label="Status"><select className={inputClass} value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}><option value="">All statuses</option><option value="admitted">Admitted</option><option value="discharged">Discharged</option></select></Field>
        <Field label="Admission type"><ChoiceSelect className={inputClass} options={ADMISSION_TYPES} value={filters.admissionType} emptyLabel="Any" onChange={(value) => updateFilter('admissionType', value)} /></Field>
        <Field label="Admission source"><input className={inputClass} value={filters.admissionSource} onChange={(event) => updateFilter('admissionSource', event.target.value)} placeholder="Filter by source" /></Field>
        <Field label="Facility"><input className={inputClass} value={filters.facilityName} onChange={(event) => updateFilter('facilityName', event.target.value)} placeholder="Facility name" /></Field>
        <Field label="Department"><input className={inputClass} value={filters.departmentName} onChange={(event) => updateFilter('departmentName', event.target.value)} placeholder="Department name" /></Field>
        <Field label="Ward"><input className={inputClass} value={filters.wardName} onChange={(event) => updateFilter('wardName', event.target.value)} placeholder="Ward name" /></Field>
        <div className="grid grid-cols-2 gap-2"><Field label="Admitted from"><input className={inputClass} type="date" value={filters.admittedFrom} onChange={(event) => updateFilter('admittedFrom', event.target.value)} /></Field><Field label="Admitted to"><input className={inputClass} type="date" value={filters.admittedTo} onChange={(event) => updateFilter('admittedTo', event.target.value)} /></Field></div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-slate-500">{loading ? 'Loading admissions…' : `${total.toLocaleString()} ${total === 1 ? 'record' : 'records'}`}</p><div className="flex gap-2"><button type="button" className="min-h-10 rounded-xl border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 btn-tone btn-secondary" onClick={() => { setFilters(viewFilters); setApplied(viewFilters); setPage(1); }}>Clear filters</button><button type="submit" className="min-h-10 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 btn-tone btn-secondary">Apply filters</button></div></div>
    </form>

    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="Admission records">
      {loading ? <div className="space-y-3 p-5" aria-label="Loading admission records">{Array.from({ length: 6 }, (_, index) => <div key={index} className="h-14 animate-pulse rounded-xl bg-slate-100" />)}</div>
        : error ? <div className="p-8 text-center"><p role="alert" className="text-sm text-rose-800">{error}</p><button type="button" onClick={() => setRetry((value) => value + 1)} className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 btn-tone btn-secondary">Try again</button></div>
          : rows.length === 0 ? <div className="px-5 py-14 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-blue-50 text-blue-700"><Icon name="hospital" size={24}/></span><h2 className="mt-4 text-base font-semibold text-slate-900">{isDischargeView ? 'No admitted patients found' : 'No admissions found'}</h2><p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-500">{total === 0 && Object.values(applied).every((value) => !value) ? 'Admissions will appear here when an existing patient encounter is admitted.' : 'Try changing the filters or search terms.'}</p>{!isDischargeView && canCreate && permissions.has('patients.read') && <button type="button" onClick={() => setCreateOpen(true)} className="mt-4 text-sm font-semibold text-blue-700 hover:text-blue-900">Create an admission</button>}</div>
            : <>
              <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[1000px] border-collapse text-left"><thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500"><tr>{['Admission / patient', 'Care team and location', 'Admitted', 'Expected discharge', 'Status'].map((heading) => <th key={heading} className="px-5 py-3.5">{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{rows.map((row) => <tr key={row.id} className="align-top hover:bg-slate-50/70"><td className="px-5 py-4"><Link href={`/admissions/${encodeURIComponent(row.id)}`} className="font-semibold text-blue-800 hover:text-blue-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">{row.admissionNumber}</Link><p className="mt-1 text-sm font-medium text-slate-900"><RecordLink kind="patient" id={row.patientId}>{row.patientName || 'Patient name not recorded'}</RecordLink></p><p className="mt-1 text-xs text-slate-500">MRN {row.medicalRecordNumber || 'Not recorded'}{row.encounterNumber ? ` · ${row.encounterNumber}` : ''}</p></td><td className="px-5 py-4"><p className="text-sm font-medium text-slate-800">{[row.facilityName, row.departmentName].filter(Boolean).join(' · ') || 'Care location not recorded'}</p><p className="mt-1 text-xs text-slate-500">{[row.currentWardName, row.currentRoomNumber && `Room ${row.currentRoomNumber}`, row.currentBedNumber && `Bed ${row.currentBedNumber}`].filter(Boolean).join(' · ') || row.currentLocationName || 'No current bed assignment'}</p><p className="mt-1 text-xs text-slate-500">{[human(row.admissionType), human(row.admissionSource)].filter((value) => value !== 'Not recorded').join(' · ')}</p></td><td className="px-5 py-4 text-sm text-slate-700">{date(row.admittedAt, true)}</td><td className="px-5 py-4 text-sm text-slate-700">{date(row.expectedDischargeAt, true)}</td><td className="px-5 py-4"><StatusBadge status={row.status}/></td></tr>)}</tbody></table></div>
              <div className="divide-y divide-slate-100 md:hidden">{rows.map((row) => <Link key={row.id} href={`/admissions/${encodeURIComponent(row.id)}`} className="block p-4 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-600"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-semibold text-blue-800">{row.admissionNumber}</p><p className="mt-1 break-words text-sm font-semibold text-slate-900">{row.patientName || 'Patient name not recorded'}</p><p className="mt-1 text-xs text-slate-500">MRN {row.medicalRecordNumber || 'Not recorded'}</p></div><StatusBadge status={row.status}/></div><p className="mt-3 text-sm text-slate-700">{[row.currentWardName, row.currentRoomNumber && `Room ${row.currentRoomNumber}`, row.currentBedNumber && `Bed ${row.currentBedNumber}`].filter(Boolean).join(' · ') || row.currentLocationName || row.facilityName || 'Location not recorded'}</p><p className="mt-1 text-xs text-slate-500">Admitted {date(row.admittedAt, true)}</p></Link>)}</div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 sm:px-5"><p className="text-xs text-slate-500">Page {page}{totalPages ? ` of ${totalPages}` : ''}</p><div className="flex gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Previous</button><button type="button" disabled={page >= totalPages || loading} onClick={() => setPage((value) => value + 1)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Next</button></div></div>
            </>}
    </section>

    {createOpen && <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setCreateOpen(false); }}><section role="dialog" aria-modal="true" aria-labelledby="new-admission-title" className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-7"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Inpatient workflow</p><h2 id="new-admission-title" className="mt-1 text-xl font-semibold text-slate-950">New admission</h2><p className="mt-1 text-sm text-slate-600">Select a patient and one of their existing encounters. The server assigns the admission number and admitting staff.</p></div><button type="button" disabled={saving} onClick={() => setCreateOpen(false)} aria-label="Close admission form" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><span aria-hidden="true">×</span></button></div>
      {(!permissions.has('patients.read') || !permissions.has('encounters.read')) ? <p role="status" className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">Patient and encounter read access is required to create an admission from an existing clinical encounter.</p> : <form onSubmit={submitCreate} className="mt-6 space-y-5">
        {formError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">{formError}</p>}
        {!selectedPatient ? <div><Field label="Find patient by name or medical record number"><input autoFocus className={inputClass} value={patientQuery} onChange={(event) => { setPatientQuery(event.target.value); setPatientMatches([]); }} placeholder="Start typing a patient name, phone or MRN" /></Field>{patientLoading && <p className="mt-2 text-xs text-slate-500">Searching patients…</p>}{patientQuery.trim() && !patientLoading && <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-slate-200">{patientMatches.length ? patientMatches.map((patient) => <button type="button" key={patient.id} onClick={() => { setSelectedPatient(patient); setPatientQuery(''); setPatientMatches([]); setEncounters([]); setForm((current) => ({ ...current, encounterId: '' })); setFormError(''); }} className="block w-full border-b border-slate-100 px-3 py-3 text-left last:border-0 hover:bg-blue-50"><span className="block text-sm font-semibold text-slate-900">{displayName(patient)}</span><span className="mt-1 block text-xs text-slate-500">MRN {patient.medical_record_number}</span></button>) : <p className="px-3 py-4 text-sm text-slate-500">No patient matches. Search uses registered patient records.</p>}</div>}</div> : <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50 p-3"><div className="min-w-0"><p className="text-sm font-semibold text-slate-900">{displayName(selectedPatient)}</p><p className="mt-1 text-xs text-slate-600">MRN {selectedPatient.medical_record_number}</p></div><button type="button" onClick={() => { setSelectedPatient(null); setEncounters([]); setForm((current) => ({ ...current, encounterId: '' })); }} className="shrink-0 text-sm font-semibold text-blue-800">Change patient</button></div>}
        {selectedPatient && <><Field label="Existing encounter"><select className={inputClass} required value={form.encounterId} onChange={(event) => setForm((current) => ({ ...current, encounterId: event.target.value }))}><option value="">{encounterLoading ? 'Loading encounters…' : 'Choose an encounter'}</option>{encounters.map((encounter) => <option key={encounter.id} value={encounter.id}>{encounter.encounterNumber} · {human(encounter.encounterType)} · {human(encounter.status)}{encounter.facilityName ? ` · ${encounter.facilityName}` : ''}</option>)}</select>{!encounterLoading && encounters.length === 0 && <span className="mt-1 block text-xs text-amber-800">No existing encounters are available for this patient.</span>}</Field>
          <div className="grid gap-4 sm:grid-cols-2"><Field label="Admission type"><ChoiceSelect allowOther aria-label="Admission type" className={inputClass} options={ADMISSION_TYPES} value={form.admissionType} onChange={(value) => setForm((current) => ({ ...current, admissionType: value }))} /></Field><Field label="Admission source"><input className={inputClass} value={form.admissionSource} onChange={(event) => setForm((current) => ({ ...current, admissionSource: event.target.value }))} placeholder="Recorded admission source" /></Field><Field label="Admitted at"><input required type="datetime-local" className={inputClass} value={form.admittedAt} onChange={(event) => setForm((current) => ({ ...current, admittedAt: event.target.value }))} /></Field><Field label="Expected discharge"><input type="datetime-local" className={inputClass} value={form.expectedDischargeAt} onChange={(event) => setForm((current) => ({ ...current, expectedDischargeAt: event.target.value }))} /></Field></div>
          <Field label="Admission reason"><textarea rows={3} maxLength={5000} className={`${inputClass} py-2.5`} value={form.admissionReason} onChange={(event) => setForm((current) => ({ ...current, admissionReason: event.target.value }))} /></Field></>}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" disabled={saving} onClick={() => setCreateOpen(false)} className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 btn-tone btn-danger">Cancel</button><button type="submit" disabled={saving || !selectedPatient || !form.encounterId || !permissions.has('patients.read') || !permissions.has('encounters.read')} className="min-h-11 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 btn-tone btn-confirm">{saving ? 'Creating admission…' : 'Create admission'}</button></div>
      </form>}
    </section></div>}
  </main>;
}
