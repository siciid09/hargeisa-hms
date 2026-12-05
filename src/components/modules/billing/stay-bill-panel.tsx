'use client';

// Discharge checklist: the stay bill (BILLING-PROPOSAL.md 2.3 / step 6, owner decision 3).
// Shows "Bill settled" or the balance; Billing can issue one invoice for the whole stay; a billing
// officer or finance manager can approve discharge with a balance (reason required). The balance
// stays on the patient account.
import { useCallback, useEffect, useState } from 'react';
import { LengthHint } from '@/components/ui/length-hint';
import Link from 'next/link';

type Settlement = { patientId: string; charged: string; credit: string; balance: string; needsPrice: number; settled: boolean; approval: { reason: string; approvedBy: string | null } | null };

export function StayBillPanel({ admissionId, token, permissions }: { admissionId: string; token: string; permissions: Set<string> }) {
  const [s, setS] = useState<Settlement | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [approving, setApproving] = useState(false);
  const [reason, setReason] = useState('');
  const [tick, setTick] = useState(0);

  const api = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init?.body !== undefined) { headers.set('Content-Type', 'application/json'); headers.set('Idempotency-Key', globalThis.crypto.randomUUID()); }
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.success) throw new Error(body.error?.message || 'The stay bill could not be loaded.');
    return body.data as T;
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => { api<Settlement>(`/api/v1/billing/admissions/${encodeURIComponent(admissionId)}/settlement`).then((v) => { setS(v); setError(''); }).catch((c) => setError(c instanceof Error ? c.message : 'The stay bill could not be loaded.')); }, 0);
    return () => window.clearTimeout(timer);
  }, [admissionId, api, tick]);

  async function run(label: string, work: () => Promise<unknown>) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(label); setTick((t) => t + 1); } catch (c) { setError(c instanceof Error ? c.message : 'The change could not be saved.'); } finally { setBusy(false); }
  }
  const usd = (v: string) => `USD ${Number(v).toFixed(2)}`;
  return <section aria-label="Stay bill" className={`mt-4 rounded-xl border p-4 ${!s ? 'border-slate-200' : s.settled ? 'border-emerald-300 bg-emerald-50' : s.approval ? 'border-sky-300 bg-sky-50' : 'border-amber-300 bg-amber-50'}`}>
    {!s && !error && <p className="text-sm text-slate-600">Checking the stay bill…</p>}
    {s && <>
      <p className="text-base font-bold text-slate-900">{s.settled ? 'Bill settled' : s.approval ? `Balance ${usd(s.balance)} · discharge approved` : s.needsPrice ? 'The bill is not final yet' : `Balance owed: ${usd(s.balance)}`}</p>
      {Boolean(s.needsPrice) && !s.settled && <p className="text-sm font-semibold text-amber-950">{s.needsPrice === 1 ? '1 charge has no price yet' : `${s.needsPrice} charges have no price yet`}, so the bill is not final. Billing must set the price or approve discharge.{s.balance ? ` Owed so far: ${usd(s.balance)}.` : ''}</p>}
      <p className="text-sm text-slate-700">Stay charges {usd(s.charged)} · deposit / credit {usd(s.credit)}</p>
      {s.approval && <p className="mt-1 text-sm text-sky-900">Approved by {s.approval.approvedBy ?? 'Billing'}: {s.approval.reason}. The balance stays on the patient account.</p>}
      {!s.settled && !s.approval && <p className="mt-1 text-sm text-amber-900">The patient can be discharged after the bill is settled at the cashier, or when a billing officer or the finance manager approves discharge with a balance.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href={`/billing/patients/${encodeURIComponent(s.patientId)}`} className="inline-flex min-h-10 items-center rounded-lg px-3 text-sm btn-tone btn-secondary">Open patient bill</Link>
        {permissions.has('billing.invoices.create') && Number(s.balance) > 0 && <button type="button" disabled={busy} onClick={() => void run('Stay invoice issued; deposit credit applied.', () => api(`/api/v1/billing/admissions/${encodeURIComponent(admissionId)}/stay-invoice`, { method: 'POST', body: '{}' }))} className="min-h-10 rounded-lg px-3 text-sm btn-tone btn-view">Issue stay invoice</button>}
        {permissions.has('billing.clearance.discharge') && !s.settled && !s.approval && <button type="button" disabled={busy} onClick={() => setApproving(true)} className="min-h-10 rounded-lg px-3 text-sm btn-tone btn-warn">Approve discharge with balance</button>}
      </div>
      {approving && <form aria-label="Approve discharge with balance" onSubmit={(e) => { e.preventDefault(); void run('Discharge with a balance approved. The balance stays on the account.', () => api(`/api/v1/billing/admissions/${encodeURIComponent(admissionId)}/approve-discharge`, { method: 'POST', body: JSON.stringify({ reason }) })).then(() => setApproving(false)); }} className="mt-3 space-y-2">
        <label className="block text-sm font-semibold text-slate-700">Reason<textarea required minLength={3} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="e.g. Family will pay the balance next week" /><LengthHint value={reason} min={3} /></label>
        <div className="flex gap-2"><button type="submit" disabled={busy || reason.trim().length < 3} className="min-h-10 rounded-lg px-4 text-sm btn-tone btn-warn">Approve</button><button type="button" onClick={() => setApproving(false)} className="min-h-10 rounded-lg px-3 text-sm btn-tone btn-secondary">Cancel</button></div>
      </form>}
    </>}
    {notice && <p role="status" className="mt-2 text-sm font-semibold text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
  </section>;
}
