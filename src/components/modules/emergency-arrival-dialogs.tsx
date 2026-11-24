'use client';

// Fix notes 2026-11-24 D10/D12/D15: emergency staff start a visit themselves, without reception.
// - New arrival: find the patient (or register a new one who can talk), record who brought them
//   and who gave the information; the open visit is used, or an emergency visit is started.
// - Unknown patient: no name or ID; one form registers the temporary record, starts the visit and
//   opens the emergency episode.
import { useEffect, useState } from 'react';
import { PatientSearchField, type PickedPatient } from '@/components/ui/record-pickers';

type Row = Record<string, unknown>;
export type ArrivalDetails = { broughtByName: string | null; broughtByPhone: string | null; broughtByRelationship: string | null; informantName: string | null; informantRelationship: string | null };
export const RELATIONSHIPS = [['family', 'Family'], ['bystander', 'Bystander'], ['police', 'Police'], ['ambulance', 'Ambulance crew'], ['self', 'Came alone'], ['other', 'Other']] as const;
export const relationshipLabel = (v: string | null | undefined) => RELATIONSHIPS.find(([k]) => k === v)?.[1] ?? (v || '');
const OPEN_VISIT = new Set(['planned', 'in_progress']);
const field = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900';
const s = (r: Row | null | undefined, ...k: string[]) => { for (const key of k) if (r?.[key] != null && r[key] !== '') return String(r[key]); return ''; };

async function call<T = Row>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body) { headers.set('Content-Type', 'application/json'); headers.set('Idempotency-Key', crypto.randomUUID()); }
  const r = await fetch(path, { ...init, headers, cache: 'no-store' });
  const b = await r.json().catch(() => ({})) as { success?: boolean; data?: T; error?: { message?: string; details?: { message?: string }[] } };
  if (!r.ok || !b.success || b.data === undefined) throw new Error(b.error?.details?.[0]?.message || b.error?.message || 'The request could not be saved.');
  return b.data;
}

function useFacilities(token: string) {
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    const c = new AbortController();
    call<unknown>(token, '/api/v1/facilities?active=true&page=1&limit=50', { signal: c.signal })
      .then((d) => { const rows = (Array.isArray(d) ? d : ((d as { items?: Row[] })?.items ?? [])) as Row[]; setList(rows.map((f) => ({ id: s(f, 'id'), name: s(f, 'name') })).filter((f) => f.id)); })
      .catch(() => { if (!c.signal.aborted) setList([]); });
    return () => c.abort();
  }, [token]);
  return list;
}

/** Brought by + information given by (shared by both forms and the edit form). */
export function ArrivalFields({ value, onChange, idPrefix }: { value: ArrivalDetails; onChange: (v: ArrivalDetails) => void; idPrefix: string }) {
  const set = (k: keyof ArrivalDetails, v: string) => onChange({ ...value, [k]: v || null });
  return <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-3">
    <legend className="px-1 text-sm font-bold text-slate-800">Brought by</legend>
    <label className="grid gap-1 text-sm font-medium text-slate-700" htmlFor={`${idPrefix}-bb-name`}>Name<input id={`${idPrefix}-bb-name`} className={field} maxLength={200} value={value.broughtByName ?? ''} onChange={(e) => set('broughtByName', e.target.value)} /></label>
    <label className="grid gap-1 text-sm font-medium text-slate-700" htmlFor={`${idPrefix}-bb-phone`}>Phone<input id={`${idPrefix}-bb-phone`} className={field} maxLength={40} inputMode="tel" value={value.broughtByPhone ?? ''} onChange={(e) => set('broughtByPhone', e.target.value)} placeholder="+252 63 …" /></label>
    <label className="grid gap-1 text-sm font-medium text-slate-700" htmlFor={`${idPrefix}-bb-rel`}>Relationship<select id={`${idPrefix}-bb-rel`} className={field} value={value.broughtByRelationship ?? ''} onChange={(e) => set('broughtByRelationship', e.target.value)}><option value="">Choose…</option>{RELATIONSHIPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
    <p className="text-sm font-bold text-slate-800 sm:col-span-3">Information given by</p>
    <label className="grid gap-1 text-sm font-medium text-slate-700 sm:col-span-2" htmlFor={`${idPrefix}-inf-name`}>Name<input id={`${idPrefix}-inf-name`} className={field} maxLength={200} value={value.informantName ?? ''} onChange={(e) => set('informantName', e.target.value)} placeholder="Who told you what happened" /></label>
    <label className="grid gap-1 text-sm font-medium text-slate-700" htmlFor={`${idPrefix}-inf-rel`}>Who they are<input id={`${idPrefix}-inf-rel`} className={field} maxLength={100} value={value.informantRelationship ?? ''} onChange={(e) => set('informantRelationship', e.target.value)} placeholder="e.g. Brother, the patient" /></label>
  </fieldset>;
}
export const emptyArrival = (): ArrivalDetails => ({ broughtByName: null, broughtByPhone: null, broughtByRelationship: null, informantName: null, informantRelationship: null });

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return <div className="fixed inset-0 z-[120] grid place-items-center overflow-y-auto bg-slate-950/45 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div role="dialog" aria-modal="true" aria-label={title} className="my-6 w-full max-w-2xl rounded-2xl bg-white p-5 shadow-2xl">
      <div className="mb-4 flex items-start justify-between gap-3"><h2 className="text-xl font-bold text-slate-900">{title}</h2><button type="button" onClick={onClose} className="rounded-md px-2 text-2xl leading-none text-slate-500 hover:bg-slate-100" aria-label={`Close ${title}`}>×</button></div>
      {children}
    </div>
  </div>;
}

/** Use the patient's open visit, or start an emergency visit; then open the emergency episode. */
async function openEpisode(token: string, patientId: string, facilityId: string, eventType: string, arrival: ArrivalDetails) {
  const visits = await call<Row[]>(token, `/api/v1/encounters?patientId=${encodeURIComponent(patientId)}&page=1&limit=20`);
  let visit = (visits ?? []).find((v) => OPEN_VISIT.has(s(v, 'status')));
  if (!visit) visit = await call(token, '/api/v1/encounters', { method: 'POST', body: JSON.stringify({ facilityId, patientId, encounterType: 'emergency', status: 'in_progress', startedAt: new Date().toISOString() }) });
  const event = await call(token, `/api/v1/encounters/${encodeURIComponent(s(visit, 'id'))}/emergency-events`, { method: 'POST', body: JSON.stringify({ eventType, arrival }) });
  return { eventId: s(event, 'id'), visitNumber: s(visit, 'encounterNumber', 'encounter_number') };
}

const FACILITY_KEY = 'hms.emergencyFacility';
function rememberedFacility(facilities: { id: string }[] | null) {
  if (!facilities) return '';
  if (facilities.length === 1) return facilities[0].id;
  try { const id = window.localStorage.getItem(FACILITY_KEY) ?? ''; return facilities.some((f) => f.id === id) ? id : ''; } catch { return ''; }
}
function remember(id: string) { try { window.localStorage.setItem(FACILITY_KEY, id); } catch { /* storage unavailable */ } }

function FacilityField({ facilities, value, onChange }: { facilities: { id: string; name: string }[] | null; value: string; onChange: (v: string) => void }) {
  if (facilities && facilities.length === 1) return null;
  return <label className="grid gap-1 text-sm font-medium text-slate-700">Facility<select className={field} value={value} onChange={(e) => onChange(e.target.value)} required><option value="">{facilities ? 'Choose…' : 'Loading…'}</option>{facilities?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>;
}

export function NewArrivalDialog({ token, onClose, onOpened }: { token: string; onClose: () => void; onOpened: (eventId: string, message: string) => void }) {
  const facilities = useFacilities(token);
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [np, setNp] = useState({ first: '', father: '', grandfather: '', sex: '', age: '', phone: '' });
  const [eventType, setEventType] = useState('emergency');
  const [arrival, setArrival] = useState<ArrivalDetails>(emptyArrival);
  const [facilityId, setFacilityId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const facility = facilityId || rememberedFacility(facilities);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!isNew && !patient) next.patient = 'Find the patient, or choose "New patient".';
    if (isNew && np.first.trim().length < 2) next.first = 'Type the first name (at least 2 letters).';
    if (isNew && np.father.trim().length < 2) next.father = "Type the father's name (at least 2 letters).";
    if (isNew && !np.sex) next.sex = 'Choose male or female.';
    if (isNew && np.age && !(Number(np.age) >= 0 && Number(np.age) <= 120)) next.age = 'Age must be between 0 and 120.';
    if (isNew && np.phone && !/^\+?[0-9().\-\s]{7,25}$/.test(np.phone.trim())) next.phone = 'Enter a phone number like +252 63 412 3456.';
    if (!facility) next.facility = 'Choose the facility.';
    setErrors(next); setError('');
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      let id = patient?.id ?? ''; let name = patient?.name ?? '';
      if (isNew) {
        const age = np.age ? Number(np.age) : null;
        const created = await call(token, '/api/v1/emergency/patients', { method: 'POST', body: JSON.stringify({
          first_name: np.first.trim(), middle_name: np.father.trim(), last_name: np.grandfather.trim() || null, sex_at_birth: np.sex,
          date_of_birth: age !== null ? `${new Date().getFullYear() - age}-01-01` : null, date_of_birth_estimated: age !== null ? true : undefined,
          ...(np.phone.trim() ? { contacts: [{ contact_type: 'phone', contact_value: np.phone.trim(), label: 'mobile' }] } : {}),
        }) });
        id = s(created, 'id'); name = [np.first, np.father, np.grandfather].filter((x) => x.trim()).join(' ');
      }
      remember(facility);
      const opened = await openEpisode(token, id, facility, eventType, arrival);
      onOpened(opened.eventId, `${name} is in the emergency queue (visit ${opened.visitNumber}). Triage is next.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The arrival could not be saved.'); }
    finally { setBusy(false); }
  }
  const err = (k: string) => errors[k] ? <span className="text-sm font-medium text-rose-800">{errors[k]}</span> : null;
  const npSet = (k: keyof typeof np) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setNp((x) => ({ ...x, [k]: e.target.value }));
  return <Dialog title="New arrival" onClose={onClose}>
    <form noValidate className="grid gap-4" onSubmit={(e) => void submit(e)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); }}>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Is the patient registered?">
        <button type="button" aria-pressed={!isNew} onClick={() => setIsNew(false)} className={`min-h-10 rounded-lg border px-4 text-sm font-bold ${!isNew ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 text-slate-700'}`}>Patient already registered</button>
        <button type="button" aria-pressed={isNew} onClick={() => { setIsNew(true); setPatient(null); }} className={`min-h-10 rounded-lg border px-4 text-sm font-bold ${isNew ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 text-slate-700'}`}>New patient</button>
      </div>
      {!isNew && <div><PatientSearchField token={token} name="" value={patient} onChange={setPatient} />{err('patient')}</div>}
      {isNew && <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium text-slate-700">First name<input className={field} value={np.first} onChange={npSet('first')} maxLength={160} />{err('first')}</label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Father&apos;s name<input className={field} value={np.father} onChange={npSet('father')} maxLength={160} />{err('father')}</label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Grandfather&apos;s name<input className={field} value={np.grandfather} onChange={npSet('grandfather')} maxLength={160} /></label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Sex<select className={field} value={np.sex} onChange={npSet('sex')}><option value="">Choose…</option><option value="male">Male</option><option value="female">Female</option></select>{err('sex')}</label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Age (years)<input className={field} value={np.age} onChange={npSet('age')} inputMode="numeric" maxLength={3} />{err('age')}</label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Phone<input className={field} value={np.phone} onChange={npSet('phone')} inputMode="tel" maxLength={25} placeholder="+252 63 …" />{err('phone')}</label>
      </div>}
      <label className="grid gap-1 text-sm font-medium text-slate-700">How they arrived<select className={field} value={eventType} onChange={(e) => setEventType(e.target.value)}><option value="emergency">Walked in / brought in</option><option value="ambulance_arrival">Ambulance</option><option value="interfacility_transfer">Transfer from another hospital</option></select></label>
      <ArrivalFields value={arrival} onChange={setArrival} idPrefix="na" />
      <FacilityField facilities={facilities} value={facility} onChange={setFacilityId} />{err('facility')}
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700">Cancel</button><button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-blue-700 px-5 text-sm font-bold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Saving…' : 'Start emergency visit'}</button></div>
    </form>
  </Dialog>;
}

export function UnknownPatientDialog({ token, onClose, onOpened }: { token: string; onClose: () => void; onOpened: (eventId: string, message: string) => void }) {
  const facilities = useFacilities(token);
  const [sex, setSex] = useState('unknown');
  const [age, setAge] = useState('');
  const [reason, setReason] = useState('');
  const [arrival, setArrival] = useState<ArrivalDetails>(emptyArrival);
  const [facilityId, setFacilityId] = useState('');
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const facility = facilityId || rememberedFacility(facilities);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (reason.trim().length < 3) next.reason = 'Write what you know (at least 3 characters), e.g. "Road accident, no ID".';
    if (age && !(Number(age) >= 0 && Number(age) <= 120)) next.age = 'Age must be between 0 and 120.';
    if (!facility) next.facility = 'Choose the facility.';
    setFieldError(next); setError('');
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const patient = await call(token, '/api/v1/emergency/provisional-patients', { method: 'POST', body: JSON.stringify({ reason: reason.trim(), sexAtBirth: sex, approximateAgeYears: age ? Number(age) : null }) });
      remember(facility);
      const opened = await openEpisode(token, s(patient, 'id'), facility, 'emergency', arrival);
      onOpened(opened.eventId, `${s(patient, 'displayName') || 'Unidentified patient'} is in the emergency queue (visit ${opened.visitNumber}). Triage is next.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The unknown patient could not be registered.'); }
    finally { setBusy(false); }
  }
  return <Dialog title="Unknown patient" onClose={onClose}>
    <form noValidate className="grid gap-4" onSubmit={(e) => void submit(e)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); }}>
      <p className="text-sm text-slate-700">No name or ID? Register now so care can start. The patient gets a temporary name such as &ldquo;Unidentified male, about 40 (U-1A2B3C)&rdquo;. Link it to the real record when you know who they are.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium text-slate-700">Sex<select className={field} value={sex} onChange={(e) => setSex(e.target.value)}><option value="unknown">Unknown</option><option value="male">Male</option><option value="female">Female</option></select></label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Approximate age (years)<input className={field} value={age} onChange={(e) => setAge(e.target.value)} inputMode="numeric" maxLength={3} />{fieldError.age && <span className="text-sm font-medium text-rose-800">{fieldError.age}</span>}</label>
      </div>
      <label className="grid gap-1 text-sm font-medium text-slate-700">What you know<textarea className={`${field} py-2`} rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Found after a road accident, no ID" />{fieldError.reason && <span className="text-sm font-medium text-rose-800">{fieldError.reason}</span>}</label>
      <ArrivalFields value={arrival} onChange={setArrival} idPrefix="up" />
      <FacilityField facilities={facilities} value={facility} onChange={setFacilityId} />{fieldError.facility && <span className="text-sm font-medium text-rose-800">{fieldError.facility}</span>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700">Cancel</button><button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-rose-700 px-5 text-sm font-bold text-white disabled:opacity-50 btn-tone btn-danger">{busy ? 'Registering…' : 'Register and start visit'}</button></div>
    </form>
  </Dialog>;
}
