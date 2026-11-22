'use client';

// Admission deposit setting (owner decision 4): an amount in USD, 0 by default, optionally per ward
// type. Everyone in billing sees it; the finance manager (billing.settings.manage) changes it.
import { useEffect, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type Setting = { default: string; byWardType: Record<string, string> };

export function DepositSettingsCard() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const canEdit = shell?.context.permissions.includes('billing.settings.manage') ?? false;
  const [setting, setSetting] = useState<Setting | null>(null);
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<[string, string][]>([]);
  const [base, setBase] = useState('0');
  const [message, setMessage] = useState('');

  const call = async (init?: RequestInit) => {
    const headers = new Headers(init?.headers); headers.set('Authorization', `Bearer ${token || ''}`); if (init?.body) headers.set('Content-Type', 'application/json');
    const response = await fetch('/api/v1/billing/settings/deposit', { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.success) throw new Error(body.error?.message || 'The deposit setting could not be loaded.');
    return body.data as Setting;
  };
  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(() => {
      fetch('/api/v1/billing/settings/deposit', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }).then((r) => r.json()).then((b) => { if (b.success) setSetting(b.data); }).catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [token]);

  function startEdit() { setBase(setting?.default ?? '0'); setRows(Object.entries(setting?.byWardType ?? {})); setEditing(true); setMessage(''); }
  async function save(event: FormEvent) {
    event.preventDefault();
    try { const saved = await call({ method: 'PUT', body: JSON.stringify({ default: base, byWardType: Object.fromEntries(rows.filter(([w]) => w.trim())) }) }); setSetting(saved); setEditing(false); setMessage('Deposit setting saved.'); }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : 'Could not save.'); }
  }
  const usd = (v: string) => `USD ${Number(v).toFixed(2)}`;
  return <section aria-label="Admission deposit" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Admission deposit</p>
        <p className="text-base font-semibold text-slate-900">{setting ? (Number(setting.default) > 0 ? usd(setting.default) : 'No deposit') : '…'}{setting && Object.keys(setting.byWardType).length > 0 ? ` · ${Object.entries(setting.byWardType).map(([w, v]) => `${w}: ${usd(v)}`).join(' · ')}` : ''}</p></div>
      {canEdit && !editing && <button type="button" onClick={startEdit} className="min-h-10 rounded-lg px-3 text-sm btn-tone btn-secondary">Change</button>}
    </div>
    {editing && <form onSubmit={(e) => void save(e)} className="mt-3 space-y-2">
      <label className="block text-sm font-semibold text-slate-700">Default (USD, 0 = no deposit)<input value={base} onChange={(e) => setBase(e.target.value)} inputMode="decimal" className="mt-1 block min-h-10 w-40 rounded-lg border border-slate-300 px-3" /></label>
      {rows.map(([ward, value], i) => <div key={i} className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold text-slate-700">Ward type<input value={ward} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} placeholder="e.g. icu" className="mt-1 block min-h-10 w-40 rounded-lg border border-slate-300 px-3" /></label>
        <label className="text-sm font-semibold text-slate-700">USD<input value={value} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} inputMode="decimal" className="mt-1 block min-h-10 w-28 rounded-lg border border-slate-300 px-3" /></label>
        <button type="button" onClick={() => setRows((r) => r.filter((_, j) => j !== i))} className="min-h-10 rounded-lg px-3 text-sm btn-tone btn-secondary">Remove</button></div>)}
      <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setRows((r) => [...r, ['', '']])} className="min-h-10 rounded-lg px-3 text-sm btn-tone btn-secondary">Add ward type</button>
        <button type="submit" className="min-h-10 rounded-lg px-4 text-sm btn-tone btn-confirm">Save</button><button type="button" onClick={() => setEditing(false)} className="min-h-10 rounded-lg px-3 text-sm btn-tone btn-secondary">Cancel</button></div>
    </form>}
    {message && <p role="status" className="mt-2 text-sm text-slate-700">{message}</p>}
  </section>;
}
