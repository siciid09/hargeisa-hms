'use client';

// Daily cash-up (owner decision 7): each cashier's takings for a day split by method, to match the
// cash drawer and the Zaad / eDahab merchant statements. Printable.
import { useEffect, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { Icon } from '@/components/ui/icon';

type Method = { count: number; usd: string; slsh: string };
type Report = { date: string; scope: 'mine' | 'all'; cashiers: { cashier: string; methods: Record<string, Method>; total: string; slsh: string; reversed: { count: number; usd: string } }[];
  totalsByMethod: Record<string, string>; grandTotal: string; slshTotal: string; refunds: { cashier: string; count: number; usd: string }[] };
const METHODS: [string, string][] = [['cash', 'Cash'], ['zaad', 'Zaad'], ['edahab', 'eDahab'], ['card', 'Card'], ['bank_transfer', 'Bank'], ['mobile_money', 'Mobile money'], ['other', 'Other']];
const usd = (v: string | number) => `USD ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function CashUp() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const [date, setDate] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date()));
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/v1/billing/cash-up?date=${date}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
        .then(async (r) => { const b = await r.json(); if (!r.ok || !b.success) throw new Error(b.error?.message || 'The cash-up could not be loaded.'); setReport(b.data); setError(''); })
        .catch((c) => { if (!controller.signal.aborted) setError(c instanceof Error ? c.message : 'The cash-up could not be loaded.'); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [date, token]);
  const used = report ? METHODS.filter(([m]) => report.totalsByMethod[m]) : [];

  return <main className="bill-statement mx-auto w-full max-w-6xl space-y-5 p-4 pb-12 sm:p-6 lg:p-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-[.14em] text-blue-700">{shell?.context.organizationName}</p><h1 className="text-3xl font-bold text-slate-950">Daily cash-up</h1>
        <p className="text-slate-600">{report?.scope === 'mine' ? 'Your takings' : 'All cashiers'} for {report?.date ?? date}. Match against the cash drawer and the Zaad / eDahab statements.</p></div>
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        <label className="text-sm font-semibold text-slate-700">Day<input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="mt-1 block min-h-10 rounded-lg border border-slate-300 px-3" /></label>
        <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm btn-tone btn-view"><Icon name="list" size={16} />Print</button>
      </div>
    </header>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-800">{error}</p>}
    {report && <>
      <section aria-label="Totals" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-bold uppercase text-slate-500">Total received</p><p className="text-2xl font-bold">{usd(report.grandTotal)}</p></div>
        {used.map(([m, label]) => <div key={m} className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-bold uppercase text-slate-500">{label}</p><p className="text-2xl font-bold">{usd(report.totalsByMethod[m])}</p></div>)}
        {Number(report.slshTotal) > 0 && <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-bold uppercase text-slate-500">Handed over in SLSH</p><p className="text-2xl font-bold">SLSH {Number(report.slshTotal).toLocaleString('en-US')}</p></div>}
      </section>
      <section aria-label="By cashier" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">Cashier</th>{used.map(([m, l]) => <th key={m} className="px-4 py-3 text-right">{l}</th>)}<th className="px-4 py-3 text-right">SLSH</th><th className="px-4 py-3 text-right">Reversed</th><th className="px-4 py-3 text-right">Total</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{report.cashiers.map((c) => <tr key={c.cashier}><td className="px-4 py-3 font-semibold">{c.cashier}</td>
            {used.map(([m]) => <td key={m} className="px-4 py-3 text-right tabular-nums">{c.methods[m] ? <>{usd(c.methods[m].usd)}<span className="block text-xs text-slate-500">{c.methods[m].count} payment{c.methods[m].count === 1 ? '' : 's'}</span></> : '—'}</td>)}
            <td className="px-4 py-3 text-right tabular-nums">{Number(c.slsh) > 0 ? Number(c.slsh).toLocaleString('en-US') : '—'}</td>
            <td className="px-4 py-3 text-right tabular-nums">{c.reversed.count ? `${usd(c.reversed.usd)} (${c.reversed.count})` : '—'}</td>
            <td className="px-4 py-3 text-right font-bold tabular-nums">{usd(c.total)}</td></tr>)}
            {!report.cashiers.length && <tr><td colSpan={used.length + 4} className="px-4 py-8 text-center text-slate-500">No payments on this day.</td></tr>}</tbody></table>
      </section>
      {report.refunds.length > 0 && <section aria-label="Refunds" className="rounded-2xl border border-slate-200 bg-white p-4"><h2 className="font-bold">Refunds paid out</h2>
        <ul className="mt-2 text-sm">{report.refunds.map((r) => <li key={r.cashier}>{r.cashier}: {usd(r.usd)} ({r.count})</li>)}</ul></section>}
    </>}
  </main>;
}
