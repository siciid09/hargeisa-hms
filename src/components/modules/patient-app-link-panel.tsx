'use client';

// Patient app Step 2 (owner decision 2026-12-05): reception checks the ID card, then gives a one-time code.
// The code is shown once, large, to read out or write on a slip; only its hash is kept.
import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/lib/dates';

type Link = { linked: boolean; login: string | null; linkedAt: string | null; linkedBy: string | null; linkedMethod: string | null; codeWaitingUntil: string | null };

export function PatientAppLinkPanel({ token, patientId, patientName }: { token: string; patientId: string; patientName: string }) {
  const [link, setLink] = useState<Link | null>(null);
  const [error, setError] = useState('');
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [idChecked, setIdChecked] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  const call = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(`/api/v1/patients/${encodeURIComponent(patientId)}/app-link${path}`, { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({})) as { success?: boolean; data?: T; error?: { message?: string } };
    if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || 'This could not be done. Try again.');
    return body.data;
  }, [patientId, token]);

  useEffect(() => {
    let live = true;
    void call<Link>('').then((data) => { if (live) setLink(data); }).catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : 'Could not load.'); });
    return () => { live = false; };
  }, [call, reload]);

  async function give() {
    if (!idChecked) { setError('Check the patient’s ID card first, then tick the box.'); return; }
    setBusy(true); setError('');
    try { setCode(await call<{ code: string; expiresAt: string }>('/code', { method: 'POST', body: '{}' })); setIdChecked(false); setReload((n) => n + 1); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The code could not be made.'); }
    finally { setBusy(false); }
  }
  async function unlink() {
    setBusy(true); setError('');
    try { await call('/unlink', { method: 'POST', body: JSON.stringify({ reason }) }); setUnlinking(false); setReason(''); setCode(null); setReload((n) => n + 1); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The login could not be unlinked.'); }
    finally { setBusy(false); }
  }

  return <section aria-label="Patient app" className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 pl-7 shadow-sm">
    <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${link?.linked ? 'bg-emerald-700' : 'bg-slate-400'}`} />
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-lg font-bold text-slate-950">Patient app</h2>
        <p className="mt-1 text-sm text-slate-700">{!link ? 'Loading…' : link.linked ? <>Linked to <strong>{link.login}</strong>{link.linkedAt ? ` since ${formatDateTime(link.linkedAt)}` : ''}{link.linkedBy ? `, code given by ${link.linkedBy}` : ''}.</> : 'Not linked. Give a code so the patient can see their own record in the app.'}</p>
        {link?.codeWaitingUntil && !code && <p className="mt-1 text-sm font-semibold text-amber-900">A code is waiting until {formatDateTime(link.codeWaitingUntil)}. A new code replaces it.</p>}
      </div>
      <span className={`rounded-full px-3 py-1 text-sm font-bold ${link?.linked ? 'bg-emerald-700 text-white' : 'bg-slate-200 text-slate-900'}`}>{link?.linked ? 'Linked' : 'Not linked'}</span>
    </div>
    {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-900">{error}</p>}

    {code && <div role="status" className="mt-4 rounded-2xl border-2 border-emerald-800 bg-emerald-50 p-4">
      <p className="text-sm font-semibold text-emerald-950">Give this code to {patientName}. It works once, until {formatDateTime(code.expiresAt)}. It is shown only now.</p>
      <p className="mt-2 font-mono text-4xl font-bold tracking-[0.2em] text-slate-950" aria-label={`App code ${code.code.split('').join(' ')}`}>{code.code}</p>
      <p className="mt-2 text-sm text-emerald-950">New to the app: Create account, then type this code with an email and password. Already has an app account: sign in, then Link my hospital record.</p>
    </div>}

    {link && !link.linked && !code && <div className="mt-4 flex flex-wrap items-center gap-3">
      <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-900"><input type="checkbox" className="h-5 w-5" checked={idChecked} onChange={(e) => { setIdChecked(e.target.checked); setError(''); }} />I checked the patient&apos;s ID card</label>
      <button type="button" disabled={busy} onClick={() => void give()} className="min-h-11 rounded-xl bg-emerald-800 px-5 text-sm font-bold text-white hover:bg-emerald-900 disabled:opacity-60">{busy ? 'Making…' : link.codeWaitingUntil ? 'Give a new app code' : 'Give app code'}</button>
    </div>}

    {link?.linked && !unlinking && <button type="button" onClick={() => setUnlinking(true)} className="mt-4 min-h-11 rounded-xl border border-rose-300 bg-white px-4 text-sm font-bold text-rose-800 hover:bg-rose-50">Unlink the app login</button>}
    {unlinking && <div className="mt-4 grid gap-2 sm:max-w-xl">
      <label className="grid gap-1.5 text-sm font-semibold text-slate-900">Why is the login unlinked?<input className="min-h-11 rounded-xl border border-slate-300 px-3 text-base font-normal" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: new phone, or not the patient's account" /></label>
      <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => void unlink()} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-bold text-white disabled:opacity-60">{busy ? 'Unlinking…' : 'Unlink'}</button><button type="button" onClick={() => setUnlinking(false)} className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800">Keep it</button></div>
    </div>}
  </section>;
}
