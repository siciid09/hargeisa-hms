'use client';

// M1 (owner 2026-11-23): unidentified emergency patients.
// - A temporary record (identity "provisional") shows a banner and "Link to real record".
// - A linked record ("merged") points to the real patient.
// - The real patient lists the temporary records linked to it (their visits stay there, with history).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { PatientSearchField, type PickedPatient } from '@/components/ui/record-pickers';

type Row = Record<string, unknown>;
const s = (r: Row | null | undefined, k: string) => (r && r[k] != null ? String(r[k]) : '');
const when = (v: string) => (v ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Mogadishu' }).format(new Date(v)) : '');

export function PatientIdentityPanel({ token, patient, canLink, onLinked }: {
  token: string; patient: { id: string; identity_status?: string | null; merged_into_patient_id?: string | null; provisional_code?: string | null; preferred_name?: string | null; mother_patient_id?: string | null };
  canLink: boolean; onLinked: (realPatientId: string) => void;
}) {
  const status = patient.identity_status ?? 'identified';
  const [linked, setLinked] = useState<Row[]>([]);
  const [babies, setBabies] = useState<Row[]>([]);
  const [open, setOpen] = useState(false);
  const [real, setReal] = useState<PickedPatient | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (status !== 'identified') return;
    const c = new AbortController();
    fetch(`/api/v1/patients/${encodeURIComponent(patient.id)}/linked-records`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: c.signal })
      .then((r) => r.json()).then((b: { data?: { temporaryRecords?: Row[]; babies?: Row[] } }) => { setLinked(b.data?.temporaryRecords ?? []); setBabies(b.data?.babies ?? []); }).catch(() => { /* optional panel */ });
    return () => c.abort();
  }, [token, patient.id, status]);

  async function link(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!real) { setError('Choose the real patient record.'); return; }
    const form = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/v1/emergency/provisional-patients/${encodeURIComponent(patient.id)}/reconcile`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ canonicalPatientId: real.id, reason: String(form.get('reason') ?? '').trim(), evidenceReference: String(form.get('evidence') ?? '').trim() }) });
      const b = await r.json() as { success?: boolean; error?: { message?: string } };
      if (!r.ok || !b.success) throw new Error(b.error?.message || 'The records could not be linked.');
      setOpen(false); onLinked(real.id);
    } catch (e) { setError(e instanceof Error ? e.message : 'The records could not be linked.'); } finally { setBusy(false); }
  }

  if (status === 'provisional') return <section aria-label="Unidentified patient" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="font-bold">Unidentified – not yet linked {patient.provisional_code ? `(${patient.provisional_code})` : ''}</p>
        <p className="mt-1 text-sm">Care can continue on this record. When you know who this is, link it to their real record (register them first if they are new). Visits and notes stay here and remain visible from the real record.</p></div>
      {canLink && !open && <button type="button" onClick={() => setOpen(true)} className="min-h-10 rounded-lg bg-amber-700 px-4 text-sm font-bold text-white hover:bg-amber-800">Link to real record</button>}
      {!canLink && <p className="rounded-lg bg-white/70 px-3 py-2 text-sm font-semibold">When you know who this is, ask reception or an administrator to link it to the real record.</p>}
    </div>
    {open && <form onSubmit={(e) => void link(e)} className="mt-4 grid gap-3 rounded-xl bg-white p-4 text-slate-900" aria-label="Link to real record">
      <PatientSearchField token={token} label="Real patient record" name="" value={real} onChange={setReal} />
      <label className="grid gap-1 text-xs font-medium text-slate-700">How was the patient identified? (required)<input name="evidence" required maxLength={500} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" placeholder="e.g. National ID card seen, confirmed by family" /></label>
      <label className="grid gap-1 text-xs font-medium text-slate-700">Reason (required)<input name="reason" required maxLength={2000} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" placeholder="e.g. Patient woke up and gave their name" /></label>
      {error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className="min-h-10 rounded-lg bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Linking…' : 'Link records'}</button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700">Cancel</button></div>
    </form>}
  </section>;

  if (status === 'merged' && patient.merged_into_patient_id) return <section aria-label="Linked record" className="rounded-2xl border border-sky-300 bg-sky-50 p-4 text-sky-950">
    <p className="font-bold">This temporary record was linked to the real patient.</p>
    <p className="mt-1 text-sm">Its visits and notes are kept here with their history. <Link className="font-bold underline" href={`/patients/${encodeURIComponent(patient.merged_into_patient_id)}`}>Open the real patient record</Link></p>
  </section>;

  // M7: mother and baby links.
  const family = <>{patient.mother_patient_id && <section aria-label="Mother" className="rounded-2xl border border-pink-200 bg-pink-50 p-4 text-pink-950"><p className="font-bold">Newborn registered from Maternity</p><p className="mt-1 text-sm"><Link className="font-bold underline" href={`/patients/${encodeURIComponent(patient.mother_patient_id)}`}>Open the mother's record</Link></p></section>}
    {babies.length > 0 && <section aria-label="Babies" className="rounded-2xl border border-pink-200 bg-white p-4"><p className="font-bold text-slate-900">Babies registered as patients</p><ul className="mt-2 grid gap-1 text-sm">{babies.map((b) => <li key={s(b, 'id')}><Link className="font-semibold text-pink-800 underline" href={`/patients/${encodeURIComponent(s(b, 'id'))}`}>{s(b, 'preferred_name') || 'Baby'}</Link><span className="text-slate-600"> · {s(b, 'medical_record_number')} · {s(b, 'newborn_number')}{s(b, 'birth_at') ? ` · born ${when(s(b, 'birth_at'))}` : ''}</span></li>)}</ul></section>}</>;
  if (!linked.length) return patient.mother_patient_id || babies.length ? family : null;
  return <>{family}<section aria-label="Linked temporary records" className="rounded-2xl border border-sky-200 bg-white p-4">
    <p className="font-bold text-slate-900">Earlier temporary records linked to this patient</p>
    <ul className="mt-2 grid gap-1 text-sm">{linked.map((r) => <li key={s(r, 'id')}><Link className="font-semibold text-sky-800 underline" href={`/patients/${encodeURIComponent(s(r, 'id'))}`}>{s(r, 'temporary_name') || 'Temporary record'}</Link>
      <span className="text-slate-600"> · linked {when(s(r, 'linked_at'))}{s(r, 'evidence_reference') ? ` · ${s(r, 'evidence_reference')}` : ''}</span></li>)}</ul>
  </section></>;
}
