'use client';

// Fix notes 2026-11-24 C4/C7: one step to order imaging. Patient -> study (common studies fill in
// the modality and body site) -> priority -> reason -> Create order. The imaging request and the
// order are created together; the patient's open visit and the facility are filled in for you.
import { formatMrn } from '@/lib/mrn';
import { useEffect, useState } from 'react';
import { COMMON_IMAGING_STUDIES, IMAGING_BODY_SITES, IMAGING_MODALITIES } from '@/lib/imaging-catalog';

type Api = <T>(path: string, init?: RequestInit) => Promise<T>;
type PatientOption = { id: string; preferred_name?: string | null; first_name?: string | null; middle_name?: string | null; last_name?: string | null; medical_record_number?: string | null };
type FacilityOption = { id: string; name: string };
type EncounterOption = { id: string; encounterNumber?: string | null; status?: string | null; facilityId?: string | null };

const OTHER = '__other__';
const OPEN_VISIT = new Set(['planned', 'arrived', 'triaged', 'in_progress', 'onleave']);
const field = 'mt-1 block h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base';
const patientName = (p: PatientOption) => p.preferred_name?.trim() || [p.first_name, p.middle_name, p.last_name].filter((x) => x?.trim()).join(' ') || 'Patient';

export function NewImagingOrder({ api, onCreated }: { api: Api; onCreated: (orderId: string, label: string) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<PatientOption[]>([]);
  const [patient, setPatient] = useState<PatientOption | null>(null);
  const [visit, setVisit] = useState<EncounterOption | null>(null);
  const [facilities, setFacilities] = useState<FacilityOption[]>([]);
  const [facilityId, setFacilityId] = useState('');
  const [study, setStudy] = useState('');
  const [otherName, setOtherName] = useState('');
  const [modality, setModality] = useState('');
  const [bodySite, setBodySite] = useState('');
  const [otherSite, setOtherSite] = useState('');
  const [priority, setPriority] = useState('routine');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingRequestId, setPendingRequestId] = useState(''); // request saved, order not yet

  useEffect(() => {
    if (!open || facilities.length) return;
    void api<FacilityOption[]>('/api/v1/facilities?active=true&page=1&limit=100').then((list) => { setFacilities(list); if (list.length === 1) setFacilityId(list[0].id); }).catch(() => setFacilities([]));
  }, [api, open, facilities.length]);

  // Search after a short pause, never on every letter.
  useEffect(() => {
    const term = search.trim();
    if (patient || term.length < 3) { setResults([]); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      void api<PatientOption[]>(`/api/v1/patients?${new URLSearchParams({ q: term, page: '1', limit: '8' })}`).then((list) => { if (active) setResults(list); }).catch(() => { if (active) setResults([]); });
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, search, patient]);

  // The patient's open visit is linked automatically.
  useEffect(() => {
    if (!patient) { setVisit(null); return; }
    let active = true;
    void api<EncounterOption[]>(`/api/v1/encounters?${new URLSearchParams({ patientId: patient.id, page: '1', limit: '20' })}`)
      .then((list) => { if (!active) return; const open = list.find((e) => OPEN_VISIT.has(String(e.status))) ?? null; setVisit(open); if (open?.facilityId) setFacilityId(open.facilityId); }).catch(() => { if (active) setVisit(null); });
    return () => { active = false; };
  }, [api, patient]);

  const common = COMMON_IMAGING_STUDIES.find((s) => s.name === study);
  const finalModality = common?.modality ?? modality;
  const finalSite = common?.bodySite ?? (bodySite === OTHER ? otherSite.trim() : bodySite);
  const finalName = common?.name ?? otherName.trim();

  function reset() {
    setSearch(''); setPatient(null); setStudy(''); setOtherName(''); setModality(''); setBodySite(''); setOtherSite('');
    setPriority('routine'); setReason(''); setErrors({}); setFormError(''); setPendingRequestId('');
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!patient) next.patient = search.trim().length < 3 ? 'Type at least 3 letters of the name, phone or MRN, then pick the patient.' : 'Pick the patient from the list.';
    if (!study) next.study = 'Choose the study.';
    if (study === OTHER && finalName.length < 3) next.otherName = 'Type the study name (at least 3 characters).';
    if (study === OTHER && !modality) next.modality = 'Choose the modality.';
    if (study === OTHER && !finalSite) next.bodySite = 'Choose the body site.';
    if (!facilityId) next.facility = 'Choose the facility.';
    setErrors(next); setFormError('');
    if (Object.keys(next).length || !patient) return;
    setBusy(true);
    try {
      let requestId = pendingRequestId;
      if (!requestId) {
        const request = await api<{ id: string }>('/api/v1/service-requests', { method: 'POST', body: JSON.stringify({
          facilityId, patientId: patient.id, encounterId: visit?.id ?? null, requestType: 'imaging', category: 'imaging',
          serviceName: finalName, status: 'active', intent: 'order', priority, reason: reason.trim() || null,
        }) });
        requestId = request.id; setPendingRequestId(requestId);
      }
      const order = await api<{ id: string }>('/api/v1/imaging-orders', { method: 'POST', body: JSON.stringify({ serviceRequestId: requestId, modality: finalModality, bodySite: finalSite }) });
      onCreated(order.id, `${finalName} for ${patientName(patient)}`);
      reset(); setOpen(false);
    } catch (cause) {
      setFormError(`${cause instanceof Error ? cause.message : 'The order could not be created.'}${pendingRequestId ? '' : ''} Nothing else needs to be typed again — click Create order to try again.`);
    } finally { setBusy(false); }
  }

  if (!open) return <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-11 items-center rounded-lg bg-blue-700 px-5 text-base font-bold text-white btn-tone btn-confirm">New imaging order</button>;

  const err = (key: string) => errors[key] ? <p id={`nio-${key}-error`} className="mt-1 text-sm font-medium text-rose-800">{errors[key]}</p> : null;
  return <form noValidate onSubmit={(e) => void submit(e)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); }}
    aria-label="New imaging order" className="grid gap-4 rounded-xl border-2 border-blue-200 bg-white p-5 md:grid-cols-2">
    <h2 className="text-lg font-bold text-slate-900 md:col-span-2">New imaging order</h2>
    {formError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900 md:col-span-2">{formError}</p>}
    <div className="relative md:col-span-2">
      <label className="text-sm font-semibold text-slate-700" htmlFor="nio-patient">Patient</label>
      <input id="nio-patient" autoComplete="off" value={patient ? `${patientName(patient)} · ${patient.medical_record_number ?? ''}` : search} aria-invalid={Boolean(errors.patient)} aria-describedby={errors.patient ? 'nio-patient-error' : undefined}
        onChange={(e) => { setPatient(null); setSearch(e.target.value); setErrors((x) => ({ ...x, patient: '' })); }} placeholder="Name, phone or MRN (at least 3 characters)" className={field} />
      {!patient && results.length > 0 && <ul role="listbox" aria-label="Matching patients" className="mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
        {results.map((p) => <li key={p.id}><button type="button" role="option" aria-selected={false} onClick={() => { setPatient(p); setResults([]); }} className="block w-full px-3 py-2 text-left hover:bg-blue-50"><span className="font-semibold text-slate-900">{patientName(p)}</span> <span className="text-sm text-slate-500">{formatMrn(p.medical_record_number)}</span></button></li>)}
      </ul>}
      {err('patient')}
      {patient && <p className="mt-1 text-sm text-slate-600">{visit ? `Linked to the open visit ${visit.encounterNumber ?? ''}.` : 'No open visit — the order is saved without one.'}</p>}
    </div>
    <div className="text-sm font-semibold text-slate-700"><label htmlFor="nio-study">Study</label>
      <select id="nio-study" value={study} onChange={(e) => { setStudy(e.target.value); setErrors((x) => ({ ...x, study: '' })); }} aria-invalid={Boolean(errors.study)} aria-describedby={errors.study ? 'nio-study-error' : undefined} className={field}>
        <option value="">Choose…</option>
        {IMAGING_MODALITIES.map((m) => { const list = COMMON_IMAGING_STUDIES.filter((s) => s.modality === m.code); return list.length ? <optgroup key={m.code} label={m.label}>{list.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}</optgroup> : null; })}
        <option value={OTHER}>Other study…</option>
      </select>{err('study')}
      {common && <span className="mt-1 block text-sm font-normal text-slate-600">{IMAGING_MODALITIES.find((m) => m.code === common.modality)?.label} · {common.bodySite}</span>}
    </div>
    <label className="text-sm font-semibold text-slate-700">Priority
      <select value={priority} onChange={(e) => setPriority(e.target.value)} className={field}><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="stat">Emergency (now)</option></select>
    </label>
    {study === OTHER && <>
      <label className="text-sm font-semibold text-slate-700 md:col-span-2">Study name<input value={otherName} onChange={(e) => setOtherName(e.target.value)} maxLength={200} className={field} placeholder="e.g. X-ray of both feet" />{err('otherName')}</label>
      <label className="text-sm font-semibold text-slate-700">Modality<select value={modality} onChange={(e) => setModality(e.target.value)} className={field}><option value="">Choose…</option>{IMAGING_MODALITIES.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}</select>{err('modality')}</label>
      <label className="text-sm font-semibold text-slate-700">Body site<select value={bodySite} onChange={(e) => setBodySite(e.target.value)} className={field}><option value="">Choose…</option>{IMAGING_BODY_SITES.map((b) => <option key={b} value={b}>{b}</option>)}<option value={OTHER}>Other…</option></select>
        {bodySite === OTHER && <input value={otherSite} onChange={(e) => setOtherSite(e.target.value)} maxLength={200} className={field} placeholder="Type the body site" aria-label="Other body site" />}{err('bodySite')}</label>
    </>}
    {facilities.length > 1 && !visit?.facilityId && <label className="text-sm font-semibold text-slate-700">Facility<select value={facilityId} onChange={(e) => setFacilityId(e.target.value)} className={field}><option value="">Choose…</option>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>{err('facility')}</label>}
    <label className="text-sm font-semibold text-slate-700 md:col-span-2">Reason for the study
      <textarea rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base" placeholder="e.g. Cough for 3 weeks, fever" />
    </label>
    <div className="flex justify-end gap-2 md:col-span-2">
      <button type="button" onClick={() => { reset(); setOpen(false); }} disabled={busy} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 btn-tone btn-secondary">Cancel</button>
      <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-blue-700 px-5 text-sm font-bold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Creating…' : 'Create order'}</button>
    </div>
  </form>;
}
