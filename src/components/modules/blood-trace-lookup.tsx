'use client';

// Blood traceability lookup: find the patient (name, MRN, phone) or donor (name, donor number)
// instead of typing an ID, and read the history as tables instead of raw JSON.
import { useMemo, useState } from 'react';
import { PatientSearchField, type PickedPatient } from '@/components/ui/record-pickers';

type Row = Record<string, unknown>;
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Donor = { id: string; name: string; detail: string };

const human = (v: unknown) => String(v ?? '—').replaceAll('_', ' ');
const when = (v: unknown) => (v ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(String(v))) : '—');

function Table({ title, rows, columns }: { title: string; rows: Row[]; columns: Array<[string, string, 'date'?]> }) {
  return <section className="space-y-2"><h4 className="text-sm font-semibold text-slate-900">{title} <span className="font-normal text-slate-500">({rows.length})</span></h4>
    {rows.length === 0 ? <p className="text-sm text-slate-500">None recorded.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
      <thead className="text-xs uppercase text-slate-500"><tr>{columns.map(([, label]) => <th key={label} className="px-2 py-1.5">{label}</th>)}</tr></thead>
      <tbody className="divide-y divide-slate-100">{rows.map((r, i) => <tr key={String(r.id ?? r.transfusionId ?? r.issueId ?? i)}>{columns.map(([key, label, kind]) => <td key={label} className="px-2 py-1.5">{kind === 'date' ? when(r[key]) : human(r[key])}</td>)}</tr>)}</tbody>
    </table></div>}
  </section>;
}

export function BloodTraceLookup({ token, facilityId, canTraceDonors }: { token: string; facilityId: string; canTraceDonors: boolean }) {
  const [kind, setKind] = useState<'patients' | 'donors' | 'units'>(canTraceDonors ? 'units' : 'patients');
  const [unitNumber, setUnitNumber] = useState('');
  const [directed, setDirected] = useState<Row[] | null>(null);
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  const [donorQuery, setDonorQuery] = useState('');
  const [donors, setDonors] = useState<Donor[] | null>(null);
  const [donor, setDonor] = useState<Donor | null>(null);
  const [data, setData] = useState<unknown>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const call = useMemo(() => async <T,>(path: string) => {
    const r = await fetch(path, { headers: { Authorization: `Bearer ${token}`, 'X-Facility-Id': facilityId }, cache: 'no-store' });
    const b = await r.json().catch(() => ({})) as Envelope<T>;
    if (!r.ok || !b.success || b.data === undefined) throw new Error(b.error?.message || 'The lookup failed.');
    return b.data;
  }, [token, facilityId]);

  async function findDonors(e: React.FormEvent) {
    e.preventDefault(); setError(''); setDonor(null);
    if (donorQuery.trim().length < 2) { setError('Type at least 2 characters of the donor name or number.'); return; }
    try {
      const rows = await call<Row[] | { items: Row[] }>(`/api/v1/blood-workflow/donors?facilityId=${encodeURIComponent(facilityId)}&q=${encodeURIComponent(donorQuery.trim())}&limit=20`);
      const list = Array.isArray(rows) ? rows : rows.items ?? [];
      setDonors(list.map((d) => ({ id: String(d.id), name: String(d.fullName ?? 'Donor'), detail: [d.donorNumber, d.donorType && human(d.donorType)].filter(Boolean).join(' · ') })));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Donor search failed.'); }
  }
  /** Note 91: type or scan the number on the bag label. */
  async function traceUnit(e: React.FormEvent) {
    e.preventDefault(); setError(''); setData(null);
    if (unitNumber.trim().length < 3) { setError('Type or scan the unit number from the bag label.'); return; }
    setBusy(true);
    try { setData(await call<unknown>(`/api/v1/blood-workflow/traceability/units/${encodeURIComponent(unitNumber.trim())}?facilityId=${encodeURIComponent(facilityId)}`)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The unit could not be found.'); }
    finally { setBusy(false); }
  }
  async function trace() {
    const id = kind === 'patients' ? patient?.id : donor?.id;
    if (kind === 'patients' && id) { setDirected(null); void call<Row[]>(`/api/v1/blood-workflow/traceability/directed/${encodeURIComponent(id)}?facilityId=${encodeURIComponent(facilityId)}`).then(setDirected).catch(() => setDirected(null)); }
    if (!id) return;
    setBusy(true); setError(''); setData(null);
    try { setData(await call<unknown>(`/api/v1/blood-workflow/traceability/${kind}/${encodeURIComponent(id)}?facilityId=${encodeURIComponent(facilityId)}`)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Traceability could not be loaded.'); }
    finally { setBusy(false); }
  }

  const donorResult = (kind === 'donors' && data && typeof data === 'object' && !Array.isArray(data)) ? data as { donor?: Row; donations?: Row[]; units?: Row[]; patientLinks?: Row[] } : null;
  const patientRows = kind === 'patients' && Array.isArray(data) ? data as Row[] : null;
  const unitTrace = kind === 'units' && data && typeof data === 'object' ? data as { unit: Row; movements: Row[]; recipients: Row[] } : null;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-xs font-medium text-slate-700">Look up
        <select value={kind} onChange={(e) => { setKind(e.target.value as 'patients' | 'donors' | 'units'); setData(null); setError(''); }} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm">
          {canTraceDonors && <option value="units">Blood unit number (bag label)</option>}<option value="patients">Patient transfusion history</option>{canTraceDonors && <option value="donors">Donor trace</option>}
        </select></label>
    </div>
    {kind === 'units' && <form onSubmit={(e) => void traceUnit(e)} className="flex flex-wrap items-end gap-2">
      <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-semibold text-slate-800">Unit number<input autoFocus value={unitNumber} onChange={(e) => setUnitNumber(e.target.value)} placeholder="BU-2026-00012 (type or scan)" className="min-h-12 rounded-xl border border-slate-300 px-3 font-mono text-lg tracking-wide" /></label>
      <button disabled={busy} className="min-h-12 rounded-xl bg-rose-800 px-5 text-sm font-bold text-white disabled:opacity-60">{busy ? 'Searching…' : 'Show the full trace'}</button>
    </form>}
    {kind === 'units' ? null : kind === 'patients' ? <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
      <PatientSearchField token={token} name="" value={patient} onChange={(p) => { setPatient(p); setData(null); }} />
      <button type="button" disabled={!patient || busy} onClick={() => void trace()} className="min-h-10 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-view">{busy ? 'Searching…' : 'Show history'}</button>
    </div> : <div className="space-y-2">
      <form onSubmit={(e) => void findDonors(e)} className="flex flex-wrap gap-2">
        <input aria-label="Donor name or number" value={donorQuery} onChange={(e) => setDonorQuery(e.target.value)} placeholder="Donor name or donor number" className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm" />
        <button className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold btn-tone btn-view">Find donor</button>
      </form>
      {donors && (donors.length === 0 ? <p className="text-sm text-slate-500">No donors match.</p> : <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">{donors.map((d) => <li key={d.id}>
        <button type="button" onClick={() => { setDonor(d); setData(null); }} className={`w-full px-3 py-2 text-left text-sm hover:bg-blue-50 ${donor?.id === d.id ? 'bg-blue-50' : ''}`}><strong>{d.name}</strong> <span className="text-slate-500">{d.detail}</span></button></li>)}</ul>)}
      {donor && <button type="button" disabled={busy} onClick={() => void trace()} className="min-h-10 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Searching…' : `Trace ${donor.name}`}</button>}
    </div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {unitTrace && <ol aria-label="Trace of this unit" className="grid gap-3 md:grid-cols-4">
      {([['Donor', [unitTrace.unit.donorName, unitTrace.unit.donorNumber].filter(Boolean).join(' · ') || 'Not recorded', unitTrace.unit.forPatientMrn ? `Gave for ${String(unitTrace.unit.forPatientName ?? '')} (${String(unitTrace.unit.forPatientMrn)})` : ''],
        ['Donation', String(unitTrace.unit.donationNumber ?? '—'), when(unitTrace.unit.donatedAt)],
        ['Unit', String(unitTrace.unit.unitNumber), [`${String(unitTrace.unit.aboGroup ?? '?')}${unitTrace.unit.rhD === true ? ' Rh+' : unitTrace.unit.rhD === false ? ' Rh−' : ''}`, human(unitTrace.unit.componentType), `expires ${when(unitTrace.unit.expiresAt)}`, human(unitTrace.unit.status)].join(' · ')],
        ['Received by', unitTrace.recipients.length ? unitTrace.recipients.map((p) => `${String(p.patientName ?? '')} (${String(p.medicalRecordNumber ?? '')})`).join(', ') : 'Not issued to a patient', unitTrace.recipients.map((p) => `issued ${when(p.issuedAt)}${p.transfusionStatus ? ` · transfusion ${human(p.transfusionStatus)}` : ''}`).join('; ')]] as const).map(([step, main, detail]) =>
        <li key={step} className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 pl-6"><span aria-hidden="true" className="absolute inset-y-0 left-0 w-2 bg-rose-800" /><p className="text-sm text-slate-600">{step}</p><p className="mt-0.5 text-lg font-bold leading-snug text-slate-950 [overflow-wrap:anywhere]">{main}</p>{detail && <p className="mt-1 text-sm text-slate-700">{detail}</p>}</li>)}
    </ol>}
    {unitTrace && <Table title="Movements of this unit" rows={unitTrace.movements} columns={[['occurredAt', 'When', 'date'], ['movementType', 'What happened'], ['fromStatus', 'From'], ['toStatus', 'To'], ['reason', 'Reason']]} />}
    {patientRows && directed && directed.length > 0 && <Table title="Blood given for this patient (family or directed donors)" rows={directed} columns={[['collectedAt', 'Given', 'date'], ['donationNumber', 'Donation'], ['donorName', 'Donor'], ['unitNumbers', 'Units'], ['qualificationState', 'Status']]} />}
    {patientRows && <Table title="Transfusions" rows={patientRows} columns={[['startedAt', 'Started', 'date'], ['status', 'Status'], ['unitNumber', 'Unit'], ['componentType', 'Component'], ['volumeMl', 'Volume (ml)'], ['reactionClassification', 'Reaction'], ['reactionSeverity', 'Severity']]} />}
    {donorResult && <div className="space-y-4">
      {donorResult.donor && <p className="text-sm text-slate-700"><strong>{String(donorResult.donor.fullName ?? '')}</strong> · {String(donorResult.donor.donorNumber ?? '')} · eligibility {human(donorResult.donor.eligibilityStatus)}</p>}
      <Table title="Donations" rows={donorResult.donations ?? []} columns={[['donationNumber', 'Donation'], ['collectedAt', 'Collected', 'date'], ['screeningState', 'Screening'], ['qualificationState', 'Qualification']]} />
      <Table title="Units" rows={donorResult.units ?? []} columns={[['unitNumber', 'Unit'], ['componentType', 'Component'], ['status', 'Status'], ['qualificationState', 'Qualification'], ['expiresAt', 'Expires', 'date']]} />
      <Table title="Issued to patients" rows={donorResult.patientLinks ?? []} columns={[['issuedAt', 'Issued', 'date'], ['status', 'Issue status'], ['transfusionStatus', 'Transfusion']]} />
    </div>}
  </div>;
}
