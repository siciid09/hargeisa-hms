'use client';

// Shared pickers so staff never type record IDs. Each picker searches or lists records by what
// people know (patient name, MRN or phone; visit date and type; colleague name; facility and
// department names; invoice or payment number) and writes the chosen ID into a hidden input
// with the given `name`, so FormData-based forms keep working unchanged.
import { useEffect, useId, useMemo, useState } from 'react';
import { humanizeLabel } from '@/lib/labels';

type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
export type PickedPatient = { id: string; name: string; mrn: string | null; detail: string };

const inputClass = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const labelClass = 'grid gap-1 text-xs font-medium text-slate-700';
const human = (v: unknown) => humanizeLabel(String(v ?? ''), '');
const day = (v: unknown) => { if (!v) return ''; const d = new Date(String(v)); return Number.isNaN(d.valueOf()) ? '' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(d); };
const str = (row: Record<string, unknown>, ...keys: string[]) => { for (const k of keys) { const v = row[k]; if (v !== null && v !== undefined && v !== '') return String(v); } return ''; };
const asList = (data: unknown): Array<Record<string, unknown>> => Array.isArray(data) ? data as Array<Record<string, unknown>> : (data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items)) ? (data as { items: Array<Record<string, unknown>> }).items : [];

async function getJson<T>(token: string, path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal });
  let b: Envelope<T>;
  try { b = await r.json() as Envelope<T>; } catch { throw new Error('The list could not be loaded.'); }
  if (!r.ok || !b.success || b.data === undefined) throw new Error(b.error?.message || 'The list could not be loaded.');
  return b.data;
}

function useDebounced(value: string, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Loads a list whenever `path` changes (null = nothing to load). */
function useList(token: string, path: string | null) {
  const [state, setState] = useState<{ key: string; rows: Array<Record<string, unknown>>; error: string }>({ key: '', rows: [], error: '' });
  useEffect(() => {
    if (!path || !token) return;
    const c = new AbortController();
    getJson<unknown>(token, path, c.signal).then((d) => setState({ key: path, rows: asList(d), error: '' }))
      .catch((e) => { if (!c.signal.aborted) setState({ key: path, rows: [], error: e instanceof Error ? e.message : 'The list could not be loaded.' }); });
    return () => c.abort();
  }, [token, path]);
  const current = path !== null && state.key === path;
  return { rows: current ? state.rows : [], error: current ? state.error : '', loading: path !== null && !current };
}

/** Search-as-you-type record picker with a listbox of results and a chosen-value chip. */
function SearchPicker<T extends { id: string }>({ label, name, required, hint, value, onChange, search, render, describe, placeholder }: {
  label: string; name?: string; required?: boolean; hint?: string; value: T | null; onChange: (v: T | null) => void;
  search: (q: string, signal: AbortSignal) => Promise<T[]>; render: (v: T) => string; describe?: (v: T) => string; placeholder: string;
}) {
  const id = useId();
  const [q, setQ] = useState('');
  const debounced = useDebounced(q.trim());
  const [results, setResults] = useState<{ q: string; rows: T[]; error: string }>({ q: '', rows: [], error: '' });
  useEffect(() => {
    if (value || debounced.length < 2) return;
    const c = new AbortController();
    search(debounced, c.signal).then((rows) => setResults({ q: debounced, rows, error: '' }))
      .catch((e) => { if (!c.signal.aborted) setResults({ q: debounced, rows: [], error: e instanceof Error ? e.message : 'Search failed.' }); });
    return () => c.abort();
  }, [debounced, value, search]);
  const searching = !value && debounced.length >= 2 && results.q !== debounced;
  const rows = results.q === debounced ? results.rows : [];
  return <div className={labelClass}>
    <label htmlFor={`${id}-q`}>{label}{required ? '' : ' (optional)'}</label>
    {name && <input type="hidden" name={name} value={value?.id ?? ''} />}
    {value ? <div className="flex min-h-10 items-center justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 text-sm text-emerald-950">
      <span><strong>{render(value)}</strong>{describe ? <span className="text-emerald-800"> · {describe(value)}</span> : null}</span>
      <button type="button" onClick={() => { onChange(null); setQ(''); }} className="text-xs font-semibold text-emerald-800 underline">Change</button>
    </div> : <>
      <input id={`${id}-q`} type="search" autoComplete="off" className={inputClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined} aria-controls={`${id}-list`} required={required && !value} />
      {hint && <span id={`${id}-hint`} className="text-[11px] font-normal text-slate-500">{hint}</span>}
      {debounced.length >= 2 && <ul id={`${id}-list`} role="listbox" aria-label={`${label} search results`} className="max-h-56 overflow-y-auto rounded-md border border-slate-200 bg-white text-sm shadow-sm">
        {searching ? <li className="px-3 py-2 text-slate-500">Searching…</li>
          : results.error ? <li role="alert" className="px-3 py-2 text-rose-800">{results.error}</li>
          : rows.length === 0 ? <li className="px-3 py-2 text-slate-500">No matches.</li>
          : rows.map((r) => <li key={r.id}><button type="button" role="option" aria-selected={false} onClick={() => onChange(r)} className="w-full px-3 py-2 text-left hover:bg-blue-50">
            <span className="font-medium text-slate-900">{render(r)}</span>{describe ? <span className="text-slate-500"> · {describe(r)}</span> : null}</button></li>)}
      </ul>}
    </>}
  </div>;
}

/** Patient search by name, medical record number or phone. */
export function PatientSearchField({ token, label = 'Patient', name = 'patientId', required = true, value, onChange }: {
  token: string; label?: string; name?: string; required?: boolean; value: PickedPatient | null; onChange: (p: PickedPatient | null) => void;
}) {
  const search = useMemo(() => async (q: string, signal: AbortSignal) => {
    const rows = asList(await getJson<unknown>(token, `/api/v1/patients/search?q=${encodeURIComponent(q)}&page=1&limit=8`, signal));
    return rows.map((p) => ({ id: str(p, 'id'), name: [str(p, 'preferred_name', 'first_name'), str(p, 'last_name')].filter(Boolean).join(' ') || 'Unnamed patient',
      mrn: str(p, 'medical_record_number') || null, detail: [str(p, 'medical_record_number'), human(str(p, 'sex_at_birth')), day(str(p, 'date_of_birth'))].filter(Boolean).join(' · ') }));
  }, [token]);
  return <SearchPicker label={label} name={name} required={required} value={value} onChange={onChange} search={search} placeholder="Name, MRN or phone"
    hint="Type at least 2 letters of the name, the MRN or a phone number." render={(p) => p.name} describe={(p) => p.detail} />;
}

/** The patient's visits (encounters), newest first. */
export function VisitSelect({ token, patientId, name = 'encounterId', label = 'Visit', required = false, value, onChange, onlyOpen = false }: {
  token: string; patientId: string | null; name?: string; label?: string; required?: boolean; value?: string; onChange?: (id: string) => void; onlyOpen?: boolean;
}) {
  const id = useId();
  const { rows, error, loading } = useList(token, patientId ? `/api/v1/encounters?patientId=${encodeURIComponent(patientId)}&page=1&limit=30` : null);
  const visits = rows.filter((e) => !onlyOpen || !['completed', 'cancelled', 'entered_in_error'].includes(str(e, 'status')));
  const [own, setOwn] = useState('');
  const selected = value ?? own;
  return <label className={labelClass} htmlFor={id}><span>{label}{required ? '' : ' (optional)'}</span>
    <select id={id} name={name} className={inputClass} required={required} disabled={!patientId || loading} value={selected} onChange={(e) => { setOwn(e.target.value); onChange?.(e.target.value); }}>
      <option value="">{!patientId ? 'Choose the patient first' : loading ? 'Loading visits…' : visits.length ? (required ? 'Choose a visit' : 'No specific visit') : 'No visits for this patient'}</option>
      {visits.map((e) => <option key={str(e, 'id')} value={str(e, 'id')}>{[str(e, 'encounterNumber', 'encounter_number'), human(str(e, 'encounterType', 'encounter_type')), day(str(e, 'startedAt', 'started_at')), human(str(e, 'status'))].filter(Boolean).join(' · ')}</option>)}
    </select>{error && <span role="alert" className="text-rose-800">{error}</span>}</label>;
}

/** The patient's admissions (active first). */
export function AdmissionSelect({ token, patientId, name = 'admissionId', label = 'Admission', required = false }: { token: string; patientId: string | null; name?: string; label?: string; required?: boolean }) {
  const id = useId();
  const { rows, error, loading } = useList(token, patientId ? `/api/v1/admissions?patientId=${encodeURIComponent(patientId)}&limit=20` : null);
  const sorted = [...rows].sort((a, b) => Number(str(b, 'status') === 'admitted') - Number(str(a, 'status') === 'admitted'));
  return <label className={labelClass} htmlFor={id}><span>{label}{required ? '' : ' (optional)'}</span>
    <select id={id} name={name} className={inputClass} required={required} disabled={!patientId || loading} defaultValue="">
      <option value="">{!patientId ? 'Choose the patient first' : loading ? 'Loading…' : sorted.length ? 'Not linked to an admission' : 'No admissions'}</option>
      {sorted.map((a) => <option key={str(a, 'id')} value={str(a, 'id')}>{[str(a, 'admissionNumber', 'admission_number'), human(str(a, 'status')), day(str(a, 'admittedAt', 'admitted_at'))].filter(Boolean).join(' · ')}</option>)}
    </select>{error && <span role="alert" className="text-rose-800">{error}</span>}</label>;
}

export type PickedStaff = { id: string; name: string; detail: string };
/** Colleague search by name or title (staff directory: any active staff member). */
export function StaffSearchField({ token, label, name, required = true, value, onChange }: { token: string; label: string; name?: string; required?: boolean; value: PickedStaff | null; onChange: (s: PickedStaff | null) => void }) {
  const search = useMemo(() => async (q: string, signal: AbortSignal) => {
    const rows = asList(await getJson<unknown>(token, `/api/v1/staff-directory?q=${encodeURIComponent(q)}`, signal));
    return rows.slice(0, 10).map((s) => ({ id: str(s, 'id'), name: str(s, 'name'), detail: [str(s, 'title'), ...(Array.isArray(s.departments) ? (s.departments as Array<{ name: string }>).map((d) => d.name) : [])].filter(Boolean).join(' · ') }));
  }, [token]);
  return <SearchPicker label={label} name={name} required={required} value={value} onChange={onChange} search={search} placeholder="Colleague name or title" render={(s) => s.name} describe={(s) => s.detail} />;
}

/** Facility list (by name). */
export function FacilitySelect({ token, name, label = 'Facility', required = false, value, onChange }: { token: string; name?: string; label?: string; required?: boolean; value?: string; onChange?: (id: string) => void }) {
  const id = useId();
  const { rows, error, loading } = useList(token, '/api/v1/facilities?page=1&limit=100');
  const [own, setOwn] = useState('');
  return <label className={labelClass} htmlFor={id}><span>{label}{required ? '' : ' (optional)'}</span>
    <select id={id} name={name} className={inputClass} required={required} disabled={loading} value={value ?? own} onChange={(e) => { setOwn(e.target.value); onChange?.(e.target.value); }}>
      <option value="">{loading ? 'Loading…' : 'Choose a facility'}</option>
      {rows.filter((f) => f.active !== false).map((f) => <option key={str(f, 'id')} value={str(f, 'id')}>{str(f, 'name')}</option>)}
    </select>{error && <span role="alert" className="text-rose-800">{error}</span>}</label>;
}

/** Department list, optionally limited to one facility. */
export function DepartmentSelect({ token, name, label = 'Department', facilityId, required = false }: { token: string; name?: string; label?: string; facilityId?: string | null; required?: boolean }) {
  const id = useId();
  const { rows, error, loading } = useList(token, '/api/v1/departments?page=1&limit=100');
  const list = rows.filter((d) => d.active !== false && (!facilityId || str(d, 'facilityId', 'facility_id') === facilityId));
  return <label className={labelClass} htmlFor={id}><span>{label}{required ? '' : ' (optional)'}</span>
    <select id={id} name={name} className={inputClass} required={required} disabled={loading} defaultValue="">
      <option value="">{loading ? 'Loading…' : 'Choose a department'}</option>
      {list.map((d) => <option key={str(d, 'id')} value={str(d, 'id')}>{str(d, 'name')}</option>)}
    </select>{error && <span role="alert" className="text-rose-800">{error}</span>}</label>;
}

/** Shared equipment/asset search by name, tag or serial number. */
export function AssetSearchField({ token, label = 'Linked asset', name = 'assetId', required = false }: { token: string; label?: string; name?: string; required?: boolean }) {
  const [value, setValue] = useState<{ id: string; name: string; detail: string } | null>(null);
  const search = useMemo(() => async (q: string, signal: AbortSignal) => {
    const rows = asList(await getJson<unknown>(token, `/api/v1/assets?name=${encodeURIComponent(q)}&limit=10`, signal));
    return rows.map((a) => ({ id: str(a, 'id'), name: str(a, 'name') || str(a, 'assetNumber'), detail: [str(a, 'assetNumber'), str(a, 'serialNumber'), human(str(a, 'status'))].filter(Boolean).join(' · ') }));
  }, [token]);
  return <SearchPicker label={label} name={name} required={required} value={value} onChange={setValue} search={search} placeholder="Asset name" render={(a) => a.name} describe={(a) => a.detail} />;
}

/** A patient's invoices or payments, from the billing account summary. */
export function BillingRecordSelect({ token, patientId, kind, name, label, required = false, value, onChange, filter }: {
  token: string; patientId: string | null; kind: 'invoices' | 'payments'; name?: string; label: string; required?: boolean; value?: string; onChange?: (id: string, row: Record<string, unknown> | null) => void;
  filter?: (row: Record<string, unknown>) => boolean;
}) {
  const id = useId();
  const [state, setState] = useState<{ key: string; rows: Array<Record<string, unknown>>; error: string }>({ key: '', rows: [], error: '' });
  const path = patientId ? `/api/v1/billing/accounts/${encodeURIComponent(patientId)}` : null;
  useEffect(() => {
    if (!path || !token) return;
    const c = new AbortController();
    getJson<Record<string, unknown>>(token, path, c.signal).then((d) => setState({ key: path, rows: asList(d[kind]), error: '' }))
      .catch((e) => { if (!c.signal.aborted) setState({ key: path, rows: [], error: e instanceof Error ? e.message : 'Could not load billing records.' }); });
    return () => c.abort();
  }, [token, path, kind]);
  const rows = (state.key === path ? state.rows : []).filter((r) => !filter || filter(r));
  const [own, setOwn] = useState('');
  const label2 = (r: Record<string, unknown>) => kind === 'invoices'
    ? [str(r, 'invoice_number'), human(str(r, 'status')), `balance ${str(r, 'balance_amount') || '0'} ${str(r, 'currency')}`].join(' · ')
    : [str(r, 'payment_number'), human(str(r, 'payment_method')), `${str(r, 'amount')} ${str(r, 'currency')}`, day(str(r, 'paid_at'))].filter(Boolean).join(' · ');
  return <label className={labelClass} htmlFor={id}><span>{label}{required ? '' : ' (optional)'}</span>
    <select id={id} name={name} className={inputClass} required={required} disabled={!patientId || (path !== null && state.key !== path)} value={value ?? own}
      onChange={(e) => { setOwn(e.target.value); onChange?.(e.target.value, rows.find((r) => str(r, 'id') === e.target.value) ?? null); }}>
      <option value="">{!patientId ? 'Choose the patient first' : state.key !== path ? 'Loading…' : rows.length ? (required ? 'Choose one' : 'None') : `No ${kind} for this patient`}</option>
      {rows.map((r) => <option key={str(r, 'id')} value={str(r, 'id')}>{label2(r)}</option>)}
    </select>{state.key === path && state.error && <span role="alert" className="text-rose-800">{state.error}</span>}</label>;
}

/** Completed clinical work that can be billed for this patient (and visit). Writes sourceType + sourceId. */
export function BillableWorkSelect({ token, patientId, encounterId }: { token: string; patientId: string | null; encounterId?: string | null }) {
  const id = useId();
  const path = patientId ? `/api/v1/billing/charges/sources?patientId=${encodeURIComponent(patientId)}${encounterId ? `&encounterId=${encodeURIComponent(encounterId)}` : ''}` : null;
  const { rows, error, loading } = useList(token, path);
  const [choice, setChoice] = useState('');
  const chosen = rows.find((r) => `${str(r, 'sourceType')}:${str(r, 'sourceId')}` === choice);
  return <label className={labelClass} htmlFor={id}><span>Clinical work being billed (optional)</span>
    <input type="hidden" name="sourceType" value={chosen ? str(chosen, 'sourceType') : ''} />
    <input type="hidden" name="sourceId" value={chosen ? str(chosen, 'sourceId') : ''} />
    <select id={id} className={inputClass} disabled={!patientId || loading} value={choice} onChange={(e) => setChoice(e.target.value)}>
      <option value="">{!patientId ? 'Choose the patient first' : loading ? 'Loading…' : rows.length ? 'Not linked to clinical work' : 'No unbilled completed work'}</option>
      {rows.map((r) => <option key={`${str(r, 'sourceType')}:${str(r, 'sourceId')}`} value={`${str(r, 'sourceType')}:${str(r, 'sourceId')}`}>{[str(r, 'label'), day(str(r, 'occurredAt'))].filter(Boolean).join(' · ')}</option>)}
    </select>{error && <span role="alert" className="text-rose-800">{error}</span>}</label>;
}

/** Self-contained colleague picker for uncontrolled forms. */
export function StaffPickerField({ token, label, name, required = true }: { token: string; label: string; name: string; required?: boolean }) {
  const [value, setValue] = useState<PickedStaff | null>(null);
  return <StaffSearchField token={token} label={label} name={name} required={required} value={value} onChange={setValue} />;
}

/** Facility then department (department list follows the chosen facility). */
export function FacilityDepartmentFields({ token, facilityName, departmentName, facilityLabel = 'Facility', departmentLabel = 'Department', required = false }: {
  token: string; facilityName: string; departmentName: string; facilityLabel?: string; departmentLabel?: string; required?: boolean;
}) {
  const [facilityId, setFacilityId] = useState('');
  return <>
    <FacilitySelect token={token} name={facilityName} label={facilityLabel} required={required} value={facilityId} onChange={setFacilityId} />
    <DepartmentSelect key={facilityId} token={token} name={departmentName} label={departmentLabel} facilityId={facilityId || null} required={required} />
  </>;
}
