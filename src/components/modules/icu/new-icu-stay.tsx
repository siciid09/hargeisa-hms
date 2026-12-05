'use client';

// New ICU stay (found while writing the manual test guide, 2026-11-25): there was no screen to start an
// ICU stay, so nobody could admit a patient to ICU. Patient -> their current hospital admission (the
// visit comes from it) -> ICU bed -> reason -> Create. The stay waits for the patient; "Admit to ICU"
// (Transfer / Discharge tab of the stay) moves the patient in.
import { useEffect, useState } from 'react';
import { PatientSearchField, type PickedPatient } from '@/components/ui/record-pickers';

type Admission = { id: string; encounterId: string; admissionNumber?: string | null; status: string; admittedAt?: string | null; wardName?: string | null };
type Bed = { id: string; bedNumber: string; operationalStatus?: string | null; occupied?: boolean };
const field = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900';

export function NewIcuStay({ token, unit, beds, onClose, onCreated }: { token: string; unit: { id: string; name: string; facilityId: string }; beds: Bed[]; onClose: () => void; onCreated: (message: string) => void }) {
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  const [admissions, setAdmissions] = useState<Admission[] | null>(null);
  const [admissionId, setAdmissionId] = useState('');
  const [bedId, setBedId] = useState('');
  const [reason, setReason] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [acuity, setAcuity] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body) { headers.set('Content-Type', 'application/json'); headers.set('Idempotency-Key', crypto.randomUUID()); }
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({})) as { success?: boolean; data?: T; error?: { message?: string } };
    if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || 'This could not be saved. Try again.');
    return body.data;
  }

  useEffect(() => {
    if (!patient) return;
    let alive = true;
    void call<Admission[] | { items: Admission[] }>(`/api/v1/admissions?patientId=${encodeURIComponent(patient.id)}&status=admitted&page=1&limit=10`)
      .then((data) => { if (!alive) return; const list = Array.isArray(data) ? data : data.items ?? []; setAdmissions(list); setAdmissionId(list[0]?.id ?? ''); })
      .catch(() => { if (alive) setAdmissions([]); });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patient?.id]);

  const freeBeds = beds.filter((bed) => !bed.occupied && (bed.operationalStatus ?? 'available') === 'available');
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const admission = admissions?.find((a) => a.id === admissionId);
    if (!patient) { setError('Find and choose the patient.'); return; }
    if (!admission) { setError('The patient must be admitted to the hospital first (Admissions & Discharge > New admission).'); return; }
    if (!acuity) { setError('Choose the acuity: how ill is the patient?'); return; }
    if (reason.trim().length < 3) { setError('Write the reason for ICU (at least 3 characters).'); return; }
    setBusy(true); setError('');
    try {
      const now = new Date();
      const stayNumber = `ICU-${now.toISOString().slice(0, 10).replaceAll('-', '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      await call('/api/v1/icu-stays', { method: 'POST', body: JSON.stringify({
        facilityId: unit.facilityId, patientId: patient.id, encounterId: admission.encounterId, admissionId: admission.id, icuUnitId: unit.id,
        icuBedId: bedId || undefined, stayNumber, admissionDatetime: now.toISOString(), admissionReason: reason.trim(),
        primaryDiagnosis: diagnosis.trim() || null, acuityLevel: acuity || null, status: 'awaiting_admission',
      }) });
      onCreated(`ICU stay ${stayNumber} created for ${patient.name}. Open it below and press "Admit to ICU" when the patient arrives.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The ICU stay could not be created.'); }
    finally { setBusy(false); }
  }

  return <div className="fixed inset-0 z-[120] grid place-items-center overflow-y-auto bg-slate-950/45 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <form role="dialog" aria-modal="true" aria-label="New ICU stay" onSubmit={(e) => void submit(e)} noValidate className="my-6 grid w-full max-w-xl gap-4 rounded-2xl bg-white p-5 shadow-2xl">
      <h2 className="text-xl font-bold text-slate-900">New ICU stay · {unit.name}</h2>
      <PatientSearchField token={token} name="" value={patient} onChange={(next) => { setPatient(next); setAdmissions(null); setAdmissionId(''); }} />
      {patient && admissions && admissions.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This patient is not admitted to the hospital. Admit them first (Admissions &amp; Discharge &gt; New admission), then come back.</p>}
      {admissions && admissions.length > 1 && <label className="grid gap-1 text-sm font-semibold text-slate-700">Hospital admission<select className={field} value={admissionId} onChange={(e) => setAdmissionId(e.target.value)}>{admissions.map((a) => <option key={a.id} value={a.id}>{a.admissionNumber || 'Admission'}{a.wardName ? ` · ${a.wardName}` : ''}</option>)}</select></label>}
      {admissions && admissions.length === 1 && <p className="text-sm text-slate-600">Hospital admission: <strong>{admissions[0].admissionNumber || 'current admission'}</strong></p>}
      <label className="grid gap-1 text-sm font-semibold text-slate-700">ICU bed<select className={field} value={bedId} onChange={(e) => setBedId(e.target.value)}><option value="">Choose later (needed before Admit to ICU)</option>{freeBeds.map((bed) => <option key={bed.id} value={bed.id}>{bed.bedNumber}</option>)}</select>{freeBeds.length === 0 && <span className="text-xs font-medium text-amber-800">No free ICU bed in this unit.</span>}</label>
      <label className="grid gap-1 text-sm font-semibold text-slate-700">Reason for ICU<textarea className={`${field} py-2`} rows={2} maxLength={5000} value={reason} onChange={(e) => { setReason(e.target.value); setError(''); }} placeholder="e.g. Respiratory failure, needs ventilation" /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold text-slate-700">Main diagnosis<input className={field} maxLength={500} value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} /></label>
        <label className="grid gap-1 text-sm font-semibold text-slate-700">Acuity<select className={field} value={acuity} onChange={(e) => setAcuity(e.target.value)}><option value="">Choose…</option><option value="critical">Critical</option><option value="high">High</option><option value="moderate">Moderate</option></select></label>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose} disabled={busy} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700">Cancel</button><button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-blue-700 px-5 text-sm font-bold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Creating…' : 'Create ICU stay'}</button></div>
    </form>
  </div>;
}
