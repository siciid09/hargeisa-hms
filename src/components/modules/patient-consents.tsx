'use client';
import { DateField } from '@/components/ui/date-field';
import { StaffPicker, type PickedStaff } from '@/components/ui/staff-picker';
import { LengthHint } from '@/components/ui/length-hint';

import { useCallback, useEffect, useState } from 'react';
import { CONSENT_TYPES, SIGNER_RELATIONSHIPS } from '@/modules/consents/consent-options';
import { humanizeLabel } from '@/lib/labels';

type Consent = {
  id: string; consentType: string; status: 'granted' | 'withdrawn' | 'expired'; signedByName: string | null; signerRelationship: string | null;
  signedByPatient: boolean; grantedAt: string | null; expiresAt: string | null; withdrawnAt: string | null; witnessName: string | null;
  notes: string | null; withdrawalReason: string | null; signerCapacityNote: string | null;
};
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };

const inputClass = 'min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-950 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100';
const buttonClass = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';
const STATUS_STYLE = { granted: 'bg-emerald-700 text-white border-emerald-700', withdrawn: 'bg-rose-100 text-rose-950 border-rose-200', expired: 'bg-slate-200 text-slate-900 border-slate-200' } as const;
const STATUS_BAR = { granted: 'bg-emerald-700', withdrawn: 'bg-rose-700', expired: 'bg-slate-400' } as const;

function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : '—'; }
function when(value: string | null) { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.valueOf()) ? '—' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(d); }

export function PatientConsents({ patientId, token, permissions }: { patientId: string; token: string | null | undefined; permissions: Set<string> }) {
  const canRead = permissions.has('consents.read');
  const canCreate = permissions.has('consents.create') && permissions.has('staff.read');
  const canWithdraw = permissions.has('consents.withdraw');
  const [consents, setConsents] = useState<Consent[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Consents could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    let body: Envelope<T>;
    try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
    if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || fallback);
    return body.data;
  }, [token]);

  useEffect(() => {
    if (!token || !canRead) return;
    const controller = new AbortController();
    api<Consent[]>(`/api/v1/patients/${encodeURIComponent(patientId)}/consents`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]) })
      .then((data) => { setConsents(data); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof DOMException && cause.name === 'TimeoutError' ? 'This is taking too long to load. Check the connection and press Retry.' : cause instanceof Error ? cause.message : 'Consents could not be loaded.'); });
    return () => controller.abort();
  }, [api, token, canRead, patientId, reload]);

  async function withdraw(id: string) {
    setBusy(true); setError('');
    try {
      await api(`/api/v1/consents/${encodeURIComponent(id)}/actions/withdraw`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) }, 'The consent could not be withdrawn.');
      setNotice('Consent withdrawn.'); setWithdrawing(null); setReason(''); setReload((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The consent could not be withdrawn.'); }
    finally { setBusy(false); }
  }

  if (!canRead) return null;
  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="patient-consents-title">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="patient-consents-title" className="text-lg font-bold text-slate-950">Consents</h2><p className="text-sm text-slate-600">Signed by the patient or a guardian, with a staff witness. Consents are withdrawn, never edited.</p></div>
      {canCreate && <button type="button" onClick={() => setAdding((value) => !value)} className="min-h-11 rounded-xl bg-emerald-800 px-5 text-sm font-bold text-white hover:bg-emerald-900">{adding ? 'Close form' : 'Record consent'}</button>}
    </div>
    {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {adding && <ConsentForm token={token ?? ''} api={api} patientId={patientId} onSaved={() => { setAdding(false); setNotice('Consent recorded.'); setReload((value) => value + 1); }} />}
    {consents === null ? <p className="mt-4 text-sm text-slate-500">{error ? <button type="button" onClick={() => { setError(''); setReload((value) => value + 1); }} className="font-semibold text-slate-800 underline">Retry</button> : 'Loading consents…'}</p>
      : consents.length === 0 ? <p className="mt-4 text-sm text-slate-500">No consents recorded.</p>
      : <ul className="mt-4 grid gap-3">{consents.map((consent) => <li key={consent.id} className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 pl-6"><span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${STATUS_BAR[consent.status] ?? 'bg-slate-400'}`} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex flex-wrap items-center gap-2 text-lg font-bold text-slate-950">{human(consent.consentType)} <span className={`rounded-full border px-3 py-0.5 text-sm font-bold ${STATUS_STYLE[consent.status]}`}>{human(consent.status)}</span></p>
            {canWithdraw && consent.status !== 'withdrawn' && withdrawing !== consent.id && <button type="button" onClick={() => { setWithdrawing(consent.id); setReason(''); }} className={`${buttonClass} border border-rose-300 bg-white text-rose-800 btn-tone btn-danger`}>Withdraw</button>}
          </div>
          <p className="mt-1 text-base text-slate-800">Signed by {consent.signedByName || '—'} ({consent.signedByPatient ? 'patient' : human(consent.signerRelationship)}) on {when(consent.grantedAt)} · witness {consent.witnessName || '—'}{consent.expiresAt ? ` · expires ${when(consent.expiresAt)}` : ''}</p>
          {consent.signerCapacityNote && <p className="text-xs text-slate-500">Why a representative signed: {consent.signerCapacityNote}</p>}
          {consent.notes && <p className="text-xs text-slate-500">{consent.notes}</p>}
          {consent.status === 'withdrawn' && <p className="text-xs text-rose-800">Withdrawn {when(consent.withdrawnAt)}{consent.withdrawalReason ? ` — ${consent.withdrawalReason}` : ''}</p>}
          {withdrawing === consent.id && <div className="mt-2 flex flex-wrap gap-2">
            <input className={`${inputClass} max-w-sm`} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason for withdrawal (required)" aria-label="Reason for withdrawal" /><LengthHint value={reason} min={3} />
            <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void withdraw(consent.id)} className={`${buttonClass} bg-rose-700 text-white btn-tone btn-confirm`}>{busy ? 'Saving…' : 'Confirm withdrawal'}</button>
            <button type="button" onClick={() => setWithdrawing(null)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Back</button>
          </div>}
        </li>)}</ul>}
  </section>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<T>;

function ConsentForm({ token, api, patientId, onSaved }: { token: string; api: Api; patientId: string; onSaved: () => void }) {
  const [witness, setWitness] = useState<PickedStaff | null>(null);
  const [form, setForm] = useState({ consentType: 'treatment', signedByName: '', signerRelationship: 'self', signerCapacityNote: '', witnessStaffId: '', expiresAt: '', notes: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const guardian = form.signerRelationship !== 'self';

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.signedByName.trim().length < 2) { setError('Enter the name of the person who signed.'); return; }
    if (!form.witnessStaffId) { setError('Choose the staff witness.'); return; }
    if (guardian && !form.signerCapacityNote.trim()) { setError('Explain why a guardian or representative signed.'); return; }
    setSaving(true); setError('');
    try {
      await api(`/api/v1/patients/${encodeURIComponent(patientId)}/consents`, { method: 'POST', body: JSON.stringify({
        consentType: form.consentType, signedByName: form.signedByName.trim(), signerRelationship: form.signerRelationship,
        signerCapacityNote: guardian ? form.signerCapacityNote.trim() : null, witnessStaffId: form.witnessStaffId,
        expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:00`).toISOString() : null, notes: form.notes.trim() || null,
      }) }, 'The consent could not be recorded.');
      onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The consent could not be recorded.'); setSaving(false); }
  }

  return <form onSubmit={submit} aria-label="Record consent" className="mt-4 space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
    {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-900">{error}</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">Consent for</span><select className={inputClass} value={form.consentType} onChange={set('consentType')}>{CONSENT_TYPES.map((type) => <option key={type} value={type}>{human(type)}</option>)}</select></label>
      <label className="block text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">Signed by</span><select className={inputClass} value={form.signerRelationship} onChange={set('signerRelationship')}>{SIGNER_RELATIONSHIPS.map((value) => <option key={value} value={value}>{value === 'self' ? 'The patient' : human(value)}</option>)}</select></label>
      <label className="block text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">Signer’s full name</span><input className={inputClass} maxLength={200} value={form.signedByName} onChange={set('signedByName')} /></label>
      <StaffPicker token={token} label="Staff witness" required recent="consent-witness" value={witness} onChange={(person) => { setWitness(person); setForm((current) => ({ ...current, witnessStaffId: person?.id ?? '' })); }} />
      {guardian && <label className="block text-sm sm:col-span-2"><span className="mb-1.5 block text-sm font-semibold text-slate-800">Why the patient did not sign</span><input className={inputClass} maxLength={500} value={form.signerCapacityNote} onChange={set('signerCapacityNote')} placeholder="e.g. patient is a minor / unconscious" /></label>}
      <label className="block text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">Expires (optional)</span><DateField value={form.expiresAt} onChange={(nextDate) => setForm((current) => ({ ...current, expiresAt: nextDate }))} /></label>
    </div>
    <label className="block text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">Notes (optional)</span><textarea className={`${inputClass} min-h-16 py-2`} maxLength={2000} value={form.notes} onChange={set('notes')} /></label>
    <button type="submit" disabled={saving} className="min-h-12 rounded-xl bg-emerald-800 px-6 text-base font-bold text-white hover:bg-emerald-900 disabled:opacity-60">{saving ? 'Saving…' : 'Record consent'}</button>
  </form>;
}
