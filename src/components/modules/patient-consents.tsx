'use client';
import { DateField } from '@/components/ui/date-field';
import { LengthHint } from '@/components/ui/length-hint';

import { useCallback, useEffect, useState } from 'react';
import { CONSENT_TYPES, SIGNER_RELATIONSHIPS } from '@/modules/consents/consent-options';
import { humanizeLabel } from '@/lib/labels';

type Consent = {
  id: string; consentType: string; status: 'granted' | 'withdrawn' | 'expired'; signedByName: string | null; signerRelationship: string | null;
  signedByPatient: boolean; grantedAt: string | null; expiresAt: string | null; withdrawnAt: string | null; witnessName: string | null;
  notes: string | null; withdrawalReason: string | null; signerCapacityNote: string | null;
};
type Staff = { id: string; displayName?: string | null; firstName?: string | null; lastName?: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };

const inputClass = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const buttonClass = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';
const STATUS_STYLE = { granted: 'bg-emerald-50 text-emerald-900 border-emerald-200', withdrawn: 'bg-rose-50 text-rose-900 border-rose-200', expired: 'bg-slate-100 text-slate-700 border-slate-200' } as const;

function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : '—'; }
function when(value: string | null) { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.valueOf()) ? '—' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(d); }
function staffLabel(staff: Staff) { return staff.displayName?.trim() || [staff.firstName, staff.lastName].filter(Boolean).join(' ') || 'Staff member'; }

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
      <div><h2 id="patient-consents-title" className="text-lg font-semibold text-slate-950">Consents</h2><p className="text-sm text-slate-600">Signed by the patient or a guardian, with a staff witness. Consents are withdrawn, never edited.</p></div>
      {canCreate && <button type="button" onClick={() => setAdding((value) => !value)} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800 btn-tone btn-confirm`}>{adding ? 'Close form' : 'Record consent'}</button>}
    </div>
    {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {adding && <ConsentForm api={api} patientId={patientId} onSaved={() => { setAdding(false); setNotice('Consent recorded.'); setReload((value) => value + 1); }} />}
    {consents === null ? <p className="mt-4 text-sm text-slate-500">{error ? <button type="button" onClick={() => { setError(''); setReload((value) => value + 1); }} className="font-semibold text-slate-800 underline">Retry</button> : 'Loading consents…'}</p>
      : consents.length === 0 ? <p className="mt-4 text-sm text-slate-500">No consents recorded.</p>
      : <ul className="mt-4 divide-y divide-slate-100">{consents.map((consent) => <li key={consent.id} className="py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-slate-900">{human(consent.consentType)} <span className={`ml-2 rounded-full border px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[consent.status]}`}>{human(consent.status)}</span></p>
            {canWithdraw && consent.status !== 'withdrawn' && withdrawing !== consent.id && <button type="button" onClick={() => { setWithdrawing(consent.id); setReason(''); }} className={`${buttonClass} border border-rose-300 bg-white text-rose-800 btn-tone btn-danger`}>Withdraw</button>}
          </div>
          <p className="mt-1 text-sm text-slate-700">Signed by {consent.signedByName || '—'} ({consent.signedByPatient ? 'patient' : human(consent.signerRelationship)}) on {when(consent.grantedAt)} · witness {consent.witnessName || '—'}{consent.expiresAt ? ` · expires ${when(consent.expiresAt)}` : ''}</p>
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

function ConsentForm({ api, patientId, onSaved }: { api: Api; patientId: string; onSaved: () => void }) {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [form, setForm] = useState({ consentType: 'treatment', signedByName: '', signerRelationship: 'self', signerCapacityNote: '', witnessStaffId: '', expiresAt: '', notes: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { api<Staff[]>('/api/v1/staff?page=1&limit=100&employmentStatus=active').then(setStaff).catch(() => setStaff([])); }, [api]);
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

  return <form onSubmit={submit} className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Consent for</span><select className={inputClass} value={form.consentType} onChange={set('consentType')}>{CONSENT_TYPES.map((type) => <option key={type} value={type}>{human(type)}</option>)}</select></label>
      <label className="block text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Signed by</span><select className={inputClass} value={form.signerRelationship} onChange={set('signerRelationship')}>{SIGNER_RELATIONSHIPS.map((value) => <option key={value} value={value}>{value === 'self' ? 'The patient' : human(value)}</option>)}</select></label>
      <label className="block text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Signer’s full name</span><input className={inputClass} maxLength={200} value={form.signedByName} onChange={set('signedByName')} /></label>
      <label className="block text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Staff witness</span><select className={inputClass} value={form.witnessStaffId} onChange={set('witnessStaffId')}><option value="">Choose witness</option>{staff.map((member) => <option key={member.id} value={member.id}>{staffLabel(member)}</option>)}</select></label>
      {guardian && <label className="block text-sm sm:col-span-2"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Why the patient did not sign</span><input className={inputClass} maxLength={500} value={form.signerCapacityNote} onChange={set('signerCapacityNote')} placeholder="e.g. patient is a minor / unconscious" /></label>}
      <label className="block text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Expires (optional)</span><DateField value={form.expiresAt} onChange={(nextDate) => setForm((current) => ({ ...current, expiresAt: nextDate }))} /></label>
    </div>
    <label className="block text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Notes (optional)</span><textarea className={`${inputClass} min-h-16 py-2`} maxLength={2000} value={form.notes} onChange={set('notes')} /></label>
    <button type="submit" disabled={saving} className={`${buttonClass} bg-blue-700 text-white btn-tone btn-confirm`}>{saving ? 'Saving…' : 'Record consent'}</button>
  </form>;
}
