'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type Discrepancy = { itemCode: string; itemName: string; unit: string | null; locationName: string; batchNumber: string | null; onHand: number | null; ledgerQuantity: number | null;
  difference: number; movements: number; lastMovementAt: string | null; status: string };
type ExpiryRow = { itemCode: string; itemName: string; unit: string | null; locationName: string; batchNumber: string | null; expiryDate: string | null; daysToExpiry: number; onHand: number };
type LowRow = { itemCode: string; itemName: string; unit: string | null; locationName: string; available: number; minimumLevel: number | null; reorderLevel: number | null; belowMinimum: boolean };
type Report = { generatedAt: string; balanced: boolean; summary: { positionsChecked: number; discrepancies: number; expiredOnHand: number; expiringSoon: number; belowMinimum: number; atOrBelowReorder: number; expiringWithinDays: number };
  discrepancies: Discrepancy[]; expiredOnHand: ExpiryRow[]; expiringSoon: ExpiryRow[]; lowStock: LowRow[] };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };

const STATUS_LABEL: Record<string, string> = { mismatch: 'Balance ≠ ledger', balance_without_history: 'Balance with no movements', history_without_balance: 'Movements with no balance row' };
const when = (v: string | null) => (v ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)) : '—');
const qty = (v: number | null, unit: string | null) => (v == null ? '—' : `${Number(v.toFixed(3))}${unit ? ` ${unit}` : ''}`);

export function InventoryReconciliation() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const allowed = permissions.has('stock_balances.read') && permissions.has('stock_transactions.read');
  const [days, setDays] = useState(90);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [run, setRun] = useState(0);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (signal: AbortSignal) => {
    const response = await fetch(`/api/v1/inventory/reconciliation?expiringWithinDays=${days}`, { headers: { Authorization: `Bearer ${token || ''}` }, cache: 'no-store', signal });
    let body: Envelope<Report>;
    try { body = await response.json() as Envelope<Report>; } catch { throw new Error('The reconciliation could not be run.'); }
    if (!response.ok || !body.success || !body.data) throw new Error(body.error?.message || 'The reconciliation could not be run.');
    return body.data;
  }, [token, days]);

  useEffect(() => {
    if (!token || !allowed || run === 0) return;
    const c = new AbortController();
    load(c.signal).then((r) => { setReport(r); setError(''); }).catch((e) => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'The reconciliation could not be run.'); })
      .finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [load, token, allowed, run]);

  if (!allowed) return null;
  const table = (headings: string[], rows: React.ReactNode[][]) => <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
    <thead className="text-xs uppercase text-slate-500"><tr>{headings.map((h) => <th key={h} className="px-2 py-1.5">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-slate-100">{rows.map((cells, i) => <tr key={i}>{cells.map((c, j) => <td key={j} className="px-2 py-1.5">{c}</td>)}</tr>)}</tbody></table></div>;

  return <section aria-labelledby="stock-reconciliation-title" className="mx-auto mt-6 w-[calc(100%-2rem)] max-w-[1552px] rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 id="stock-reconciliation-title" className="text-lg font-semibold text-slate-950">Stock reconciliation</h2>
        <p className="text-sm text-slate-600">Checks every stock balance against the movement ledger, and lists expired stock, stock expiring soon and items at or below reorder level.</p></div>
      <div className="flex items-end gap-2">
        <label className="text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Expiry window</span>
          <select className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[30, 60, 90, 180].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
        <button type="button" disabled={loading} onClick={() => { setLoading(true); setRun((v) => v + 1); }} className="inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50">{loading ? 'Checking…' : report ? 'Run again' : 'Run reconciliation'}</button>
      </div>
    </div>
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {report && <div className="mt-4 space-y-5">
      <p role="status" className={`rounded-xl px-4 py-3 text-sm font-semibold ${report.balanced ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'}`}>
        {report.balanced ? `✓ All ${report.summary.positionsChecked} stock positions match the ledger.` : `⚠ ${report.summary.discrepancies} of ${report.summary.positionsChecked} stock positions do not match the ledger.`} Generated {when(report.generatedAt)}.</p>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([['Discrepancies', report.summary.discrepancies], ['Expired on hand', report.summary.expiredOnHand], [`Expiring ≤ ${report.summary.expiringWithinDays} d`, report.summary.expiringSoon], ['At/below reorder', report.summary.atOrBelowReorder]] as const)
        .map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">{label}</dt><dd className={`text-xl font-semibold ${value > 0 && !label.startsWith('Expiring') ? 'text-rose-700' : 'text-slate-900'}`}>{value}</dd></div>)}</dl>
      {report.discrepancies.length > 0 && <div><h3 className="text-sm font-semibold text-rose-800">Ledger discrepancies</h3>
        {table(['Item', 'Location', 'Batch', 'On hand', 'Ledger', 'Difference', 'Issue', 'Last movement'], report.discrepancies.map((r) => [`${r.itemName} (${r.itemCode})`, r.locationName, r.batchNumber ?? '—', qty(r.onHand, r.unit), qty(r.ledgerQuantity, r.unit), qty(r.difference, r.unit), STATUS_LABEL[r.status] ?? r.status, when(r.lastMovementAt)]))}
        <p className="mt-1 text-xs text-slate-500">Correct a discrepancy with an audited stock adjustment (with a reason), never by editing balances.</p></div>}
      {report.expiredOnHand.length > 0 && <div><h3 className="text-sm font-semibold text-rose-800">Expired stock still on hand — quarantine and adjust out</h3>
        {table(['Item', 'Location', 'Batch', 'Expired', 'On hand'], report.expiredOnHand.map((r) => [`${r.itemName} (${r.itemCode})`, r.locationName, r.batchNumber ?? '—', `${r.expiryDate} (${-r.daysToExpiry} d ago)`, qty(r.onHand, r.unit)]))}</div>}
      {report.expiringSoon.length > 0 && <div><h3 className="text-sm font-semibold text-amber-800">Expiring soon</h3>
        {table(['Item', 'Location', 'Batch', 'Expires', 'On hand'], report.expiringSoon.map((r) => [`${r.itemName} (${r.itemCode})`, r.locationName, r.batchNumber ?? '—', `${r.expiryDate} (in ${r.daysToExpiry} d)`, qty(r.onHand, r.unit)]))}</div>}
      {report.lowStock.length > 0 && <div><h3 className="text-sm font-semibold text-slate-800">At or below reorder level</h3>
        {table(['Item', 'Location', 'Available', 'Minimum', 'Reorder level'], report.lowStock.map((r) => [`${r.itemName} (${r.itemCode})${r.belowMinimum ? ' — below minimum' : ''}`, r.locationName, qty(r.available, r.unit), qty(r.minimumLevel, r.unit), qty(r.reorderLevel, r.unit)]))}</div>}
    </div>}
  </section>;
}
