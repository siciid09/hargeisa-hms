'use client';

// Printable receipt (BILLING-PROPOSAL.md 2.6): A4 or 80 mm thermal. Shows the hospital, receipt
// number, patient and MRN, items paid, method and mobile-money reference, cashier, date and time
// and the balance left. A reprint is marked COPY (every print is audited by the server).
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { Icon } from '@/components/ui/icon';

type Row = Record<string, unknown>;
type Receipt = { payment: Row & { items?: Row[] }; allocations: Row[]; refunds: Row[] };
const s = (row: Row | undefined, key: string) => (row?.[key] === null || row?.[key] === undefined ? '' : String(row[key]));
const money = (value: string, currency: string) => `${currency} ${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', mobile_money: 'Mobile money', zaad: 'Zaad', edahab: 'eDahab', other: 'Other' };

export function PaymentReceipt({ paymentId }: { paymentId: string }) {
  const shell = useHospitalContext();
  const token = shell?.token;
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState('');
  const [layout, setLayout] = useState<'a4' | 'thermal'>('a4');
  // Note 118: Chrome needs a real page height ("auto" is ignored and it prints A4/Letter): the receipt's own length.
  const receiptRef = useRef<HTMLElement>(null);
  const [paperMm, setPaperMm] = useState(200);
  useEffect(() => {
    const el = receiptRef.current;
    if (layout !== 'thermal' || !el) return;
    const frame = window.requestAnimationFrame(() => setPaperMm(Math.max(80, Math.ceil(el.offsetHeight * 25.4 / 96) + 8)));
    return () => window.cancelAnimationFrame(frame);
  }, [layout, receipt]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/v1/billing/payments/${encodeURIComponent(paymentId)}/receipt`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
        .then(async (response) => { const body = await response.json(); if (!response.ok || !body.success) throw new Error(body.error?.message || 'The receipt could not be loaded.'); setReceipt(body.data); })
        .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'The receipt could not be loaded.'); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [paymentId, token]);

  if (error) return <main className="p-6"><p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">{error}</p></main>;
  if (!receipt) return <main className="p-6 text-slate-500">Loading receipt…</main>;
  const p = receipt.payment;
  const cur = s(p, 'currency');
  const tendered = (p.metadata as Row | undefined)?.tendered as Row | undefined;
  const thermal = layout === 'thermal';
  const credit = Number(s(p, 'amount')) - receipt.allocations.reduce((sum, a) => sum + Number(s(a, 'amount')), 0);
  const paidAt = s(p, 'paid_at') ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Mogadishu' }).format(new Date(s(p, 'paid_at'))) : '';

  return <main className="mx-auto w-full max-w-4xl space-y-4 p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
      <Link href={`/billing/patients/${encodeURIComponent(s(p, 'patient_id'))}`} className="text-sm font-semibold text-blue-700 hover:underline">← Patient bill</Link>
      <div className="flex gap-2">
        <div role="group" aria-label="Receipt size" className="flex rounded-lg border border-slate-300 p-0.5">
          {(['a4', 'thermal'] as const).map((value) => <button key={value} type="button" aria-pressed={layout === value} onClick={() => setLayout(value)} className={`min-h-9 rounded-md px-3 text-sm btn-tone ${layout === value ? 'btn-view' : 'btn-secondary'}`}>{value === 'a4' ? 'A4' : '80 mm'}</button>)}
        </div>
        <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm btn-tone btn-view"><Icon name="list" size={16} />Print</button>
      </div>
    </div>
    {/* Note 118: the paper size of the whole printed page follows the choice, so a thermal printer gets an
        80 mm wide page (before, Chrome printed A4 with the receipt small in a corner). */}
    <style>{thermal ? `@media print { @page { size: 80mm ${paperMm}mm; margin: 2mm; } html, body { width: 80mm; } }` : '@media print { @page { size: A4; margin: 12mm; } }'}</style>
    <article ref={receiptRef} aria-label="Receipt" className={`payment-receipt relative mx-auto bg-white text-slate-950 ${thermal ? 'receipt-thermal w-[80mm] p-3 font-mono text-[12px] leading-snug' : 'receipt-a4 max-w-[190mm] rounded-xl border border-slate-300 p-8 text-sm'}`}>
      {p.is_copy === true && <p aria-label="Copy" className={`text-center font-bold tracking-[.3em] text-rose-700 ${thermal ? 'text-base' : 'absolute right-6 top-6 rotate-[-8deg] rounded border-2 border-rose-600 px-3 py-1 text-xl'}`}>COPY</p>}
      <header className={thermal ? 'text-center' : 'flex items-start justify-between'}>
        <div><p className={`font-bold ${thermal ? 'text-sm' : 'text-xl'}`}>{s(p, 'hospital_name')}</p><p className="text-slate-600">Payment receipt</p></div>
        <div className={thermal ? 'mt-1' : 'text-right'}><p className="font-mono font-bold">{s(p, 'receipt_number')}</p><p className="text-slate-600">{paidAt}</p></div>
      </header>
      <dl className={`mt-4 grid gap-1 ${thermal ? '' : 'grid-cols-2'}`}>
        <div><dt className="inline text-slate-500">Patient: </dt><dd className="inline font-semibold">{s(p, 'patient_name')}</dd></div>
        <div><dt className="inline text-slate-500">MRN: </dt><dd className="inline font-semibold">{s(p, 'medical_record_number')}</dd></div>
        <div><dt className="inline text-slate-500">Method: </dt><dd className="inline">{METHOD[s(p, 'payment_method')] ?? s(p, 'payment_method')}{s(p, 'provider_reference') ? ` · Ref ${s(p, 'provider_reference')}` : ''}</dd></div>
        <div><dt className="inline text-slate-500">Cashier: </dt><dd className="inline">{s(p, 'received_by_name')}</dd></div>
      </dl>
      <table className="mt-4 w-full"><thead><tr className="border-b border-slate-400 text-left"><th className="py-1">Item</th><th className="py-1 text-right">Amount</th></tr></thead>
        <tbody>{(p.items ?? []).map((item, index) => <tr key={index} className="border-b border-dashed border-slate-200"><td className="py-1">{s(item, 'description')}{Number(s(item, 'quantity')) > 1 ? ` × ${Number(s(item, 'quantity'))}` : ''}</td><td className="py-1 text-right tabular-nums">{money(s(item, 'line_total'), cur)}</td></tr>)}
          {!(p.items ?? []).length && <tr><td colSpan={2} className="py-1 text-slate-600">Payment on account</td></tr>}</tbody></table>
      <div className="mt-3 space-y-0.5 text-right">
        <p className="text-base font-bold">Paid: {money(s(p, 'amount'), cur)}</p>
        {tendered && <p>Paid in SLSH: SLSH {Number(tendered.amount ?? 0).toLocaleString('en-US')} at {String(tendered.rate ?? '')} SLSH = 1 USD</p>}
        {credit > 0 && <p>Kept as credit: {money(credit.toFixed(2), cur)}</p>}
        <p>Balance left: {money(s(p, 'balance_left'), cur)}</p>
        {s(p, 'status') === 'reversed' && <p className="font-bold text-rose-700">REVERSED: {s(p, 'reversal_reason')}</p>}
      </div>
      <p className={`mt-4 text-center text-slate-600 ${thermal ? '' : 'border-t border-slate-200 pt-3'}`}>Thank you. Keep this receipt.</p>
    </article>
  </main>;
}
