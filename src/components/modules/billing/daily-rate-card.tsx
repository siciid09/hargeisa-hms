'use client';

// Today's USD -> SLSH rate (owner decision 6). Everyone in billing sees it; the finance manager
// (billing.exchange_rates.manage) sets or corrects it for today.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type Rate = { rate: string; rateDate: string; setBy?: string | null } | null;

export function DailyRateCard() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const canSet = shell?.context.permissions.includes('billing.exchange_rates.manage') ?? false;
  const [rate, setRate] = useState<Rate | undefined>(undefined);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const call = useCallback(async (init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(init?.method === 'POST' ? '/api/v1/billing/exchange-rates' : '/api/v1/billing/exchange-rates/today', { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.success) throw new Error(body.error?.message || 'The rate could not be loaded.');
    return body.data as Rate;
  }, [token]);

  useEffect(() => { if (!token) return; const timer = window.setTimeout(() => { call().then(setRate).catch(() => setRate(null)); }, 0); return () => window.clearTimeout(timer); }, [call, token]);

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try { const saved = await call({ method: 'POST', body: JSON.stringify({ rate: value }) }); setRate(saved); setValue(''); setMessage('Rate saved for today.'); }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : 'The rate could not be saved.'); }
    finally { setBusy(false); }
  }

  return <section aria-label="Today's exchange rate" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Today&rsquo;s rate</p>
      <p className="text-xl font-bold text-slate-900">{rate === undefined ? '…' : rate ? `1 USD = ${Number(rate.rate).toLocaleString('en-US')} SLSH` : 'Not set yet'}</p>
      {rate === null && !canSet && <p className="text-sm text-amber-800">SLSH payments wait until the finance manager sets today&rsquo;s rate.</p>}</div>
    {canSet && <form onSubmit={(e) => void save(e)} className="flex flex-wrap items-end gap-2">
      <label className="text-sm font-semibold text-slate-700">SLSH for 1 USD<input inputMode="decimal" required value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 8500" className="mt-1 block min-h-10 w-36 rounded-lg border border-slate-300 px-3" /></label>
      <button type="submit" disabled={busy} className="min-h-10 rounded-lg px-4 text-sm btn-tone btn-confirm">{rate ? 'Correct rate' : 'Set rate'}</button>
    </form>}
    {message && <p role="status" className="w-full text-sm text-slate-700">{message}</p>}
  </section>;
}
