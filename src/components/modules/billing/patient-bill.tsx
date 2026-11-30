'use client';
import { StayBillPanel } from './stay-bill-panel';
import { RecordLink } from '@/components/ui/record-link';
import { LengthHint } from '@/components/ui/length-hint';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

// One clear patient bill (BILLING-PROPOSAL.md 2.5): totals, unpaid items by visit / stay, Take
// payment, payment history with receipts, Print statement.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { Icon } from '@/components/ui/icon';

type Row = Record<string, unknown>;
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Item = { chargeId: string; description: string; amount: string; state: string; invoiceId: string | null; invoiceNumber: string | null; createdAt: string; needsPrice: boolean; serviceCode?: string };
type Group = { key: string; kind: 'stay' | 'visit' | 'other'; label: string; date: string; items: Item[]; owed: string };
type Invoice = { id: string; invoice_number: string; invoice_date: string; status: string; total_amount: string; paid_amount: string; balance_amount: string };
type Payment = { id: string; receiptNumber: string; method: string; reference: string | null; currency: string; amount: string; status: string; paidAt: string; receivedBy: string };
type Stay = { id: string; admissionNumber: string; admittedAt: string; wardType: string | null; wardName: string | null; depositExpected: string | null };
type Bill = { patient: { id: string; name: string; mrn: string; phone: string | null }; account: Row | null; currency: string; stay: Stay | null; totals: { charged: string; paid: string; owed: string; credit: string }; groups: Group[]; openInvoices: Invoice[]; payments: Payment[] };

const STATE: Record<string, [string, string]> = {
  not_billed: ['Not paid', 'bg-amber-100 text-amber-900'], on_draft_invoice: ['Not paid', 'bg-amber-100 text-amber-900'],
  invoiced_unpaid: ['Invoiced, not paid', 'bg-rose-100 text-rose-800'], part_paid: ['Part paid', 'bg-orange-100 text-orange-900'], paid: ['Paid', 'bg-emerald-100 text-emerald-800'],
};
export const PAYMENT_METHODS: [string, string][] = [['cash', 'Cash'], ['zaad', 'Zaad'], ['edahab', 'eDahab'], ['card', 'Card'], ['bank_transfer', 'Bank transfer'], ['other', 'Other']];
const MOBILE_MONEY = new Set(['zaad', 'edahab']);
const HISTORIC_METHODS: Record<string, string> = { mobile_money: 'Mobile money' };
const methodLabel = (m: string) => PAYMENT_METHODS.find(([v]) => v === m)?.[1] ?? HISTORIC_METHODS[m] ?? m.replace(/_/g, ' ');
const money = (value: string | number, currency: string) => `${currency} ${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value: string) => (value ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(new Date(value)) : '');

export function PatientBill({ patientId }: { patientId: string }) {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canCollect = permissions.has('billing.payments.create');
  const [bill, setBill] = useState<Bill | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [paying, setPaying] = useState(false);
  const [depositing, setDepositing] = useState(false);

  const api = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) { headers.set('Content-Type', 'application/json'); headers.set('Idempotency-Key', globalThis.crypto.randomUUID()); }
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({})) as Envelope<T>;
    if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || 'The request could not be completed.');
    return body.data;
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(() => { api<Bill>(`/api/v1/billing/patients/${encodeURIComponent(patientId)}/bill`).then((b) => { setBill(b); setError(''); }).catch((cause) => setError(cause instanceof Error ? cause.message : 'The bill could not be loaded.')); }, 0);
    return () => window.clearTimeout(timer);
  }, [api, patientId, tick, token]);

  if (!bill) return <DsPage area="auto" aria-busy={!error} className="mx-auto max-w-6xl p-6">{error ? <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">{error}</p> : <p className="text-slate-500">Loading the bill…</p>}</DsPage>;
  const cur = bill.currency;
  const owed = Number(bill.totals.owed);
  const tiles: [string, string, string][] = [['Charged', bill.totals.charged, 'text-slate-900'], ['Paid', bill.totals.paid, 'text-emerald-700'], ['Owed', bill.totals.owed, owed > 0 ? 'text-rose-700' : 'text-slate-900'], ['Credit', bill.totals.credit, 'text-blue-700']];

  return <DsPage area="finance" className="bill-statement mx-auto w-full max-w-6xl space-y-5 p-4 pb-12 sm:p-6 lg:p-8">
    <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
      <Link href="/billing/patients" className="text-sm font-semibold text-blue-700 hover:underline">← Find another patient</Link>
      <div className="flex flex-wrap gap-2">
        <Link href={`/patients/${encodeURIComponent(bill.patient.id)}`} className="inline-flex min-h-10 items-center rounded-lg px-3 text-sm btn-tone btn-secondary">Patient record</Link>
        <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm btn-tone btn-secondary"><Icon name="list" size={16} />Print statement</button>
        {canCollect && owed > 0 && <button type="button" onClick={() => setPaying(true)} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm btn-tone btn-confirm">Take payment</button>}
      </div>
    </div>
    <DsPageHeader title={bill.patient.name} description=<>{bill.patient.mrn}{bill.patient.phone ? ` · ${bill.patient.phone}` : ''}{bill.account ? ` · Account ${String(bill.account.account_number)}` : ' · No billing account yet'}</> icon="receipt" />
    {bill.groups.some((g) => g.items.some((i) => i.needsPrice)) && <section aria-label="Needs price" role="note" className="rounded-2xl border border-violet-300 bg-violet-50 p-4 text-violet-950 print:hidden">
      <p className="font-bold">No price yet, so it is not in the totals below</p>
      <ul className="mt-1 list-disc pl-5 text-sm">{bill.groups.flatMap((g) => g.items.filter((i) => i.needsPrice).map((i) => <li key={i.chargeId}>{i.description} <span className="text-violet-800">({date(i.createdAt)})</span></li>))}</ul>
      <p className="mt-1 text-sm">The cashier cannot take this payment until billing sets the price in Billing, Pricing.</p>
    </section>}
    <section aria-label="Totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tiles.map(([label, value, tone]) => <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p><p className={`mt-1 text-2xl font-bold tabular-nums ${tone}`}>{money(value, cur)}</p></div>)}</section>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {bill.stay && <section aria-label="Stay" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-4">
      <div><p className="font-bold text-sky-950">Admitted · {bill.stay.admissionNumber}{bill.stay.wardName ? ` · ${bill.stay.wardName}` : ''}</p>
        <p className="text-sm text-sky-900">Billed at discharge. Deposit expected: {money(bill.stay.depositExpected ?? '0', cur)} · Credit on account: {money(bill.totals.credit, cur)}</p></div>
      {canCollect && Number(bill.stay.depositExpected ?? 0) > Number(bill.totals.credit) && <button type="button" onClick={() => setDepositing(true)} className="min-h-10 rounded-lg px-4 text-sm btn-tone btn-confirm print:hidden">Take deposit</button>}
    </section>}

    {/* The discharge message sends staff to a billing officer, who cannot open the Admission page (walk 2026-11-30). */}
    {bill.stay && token && permissions.has('billing.clearance.discharge') && <div className="print:hidden"><StayBillPanel admissionId={bill.stay.id} token={token} permissions={permissions} /></div>}

    <section aria-label="Charges" className="space-y-3">
      <h2 className="text-lg font-bold text-slate-900">Charges by visit and stay</h2>
      {bill.groups.length === 0 && <p className="rounded-xl bg-slate-50 p-4 text-slate-600">No charges yet.</p>}
      {bill.groups.map((group) => <article key={group.key} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-3">
          <h3 className="font-bold text-slate-900">{group.label} <span className="ml-1 text-sm font-normal text-slate-500">{date(group.date)}</span></h3>
          {Number(group.owed) > 0 && <span className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-800">Owed {money(group.owed, cur)}</span>}
        </header>
        <table className="w-full text-sm"><tbody className="divide-y divide-slate-100">{group.items.map((item) => { const [label, tone] = STATE[item.state] ?? [item.state, 'bg-slate-100']; return <tr key={item.chargeId}>
          <td className="px-4 py-2.5"><span className="font-medium text-slate-900">{item.description}</span>{item.needsPrice && <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-bold text-violet-800">Needs price</span>}<span className="block text-xs text-slate-500">{date(item.createdAt)}{item.invoiceNumber ? ` · Invoice ${item.invoiceNumber}` : ''}</span></td>
          <td className="px-4 py-2.5 text-right"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{label}</span></td>
          <td className="w-36 px-4 py-2.5 text-right font-semibold tabular-nums">{money(item.amount, cur)}</td></tr>; })}</tbody></table>
      </article>)}
    </section>

    <section aria-label="Payments" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-lg font-bold text-slate-900">Payments and receipts</h2>
      {bill.payments.length ? <table className="mt-2 w-full text-sm"><thead className="text-left text-xs uppercase text-slate-500"><tr><th className="py-2">Receipt</th><th>Date</th><th>Method</th><th className="text-right">Amount</th><th className="print:hidden" /></tr></thead>
        <tbody className="divide-y divide-slate-100">{bill.payments.map((p) => <tr key={p.id}><td className="py-2 font-mono font-semibold"><RecordLink kind="payment" id={p.id}>{p.receiptNumber}</RecordLink></td><td>{date(p.paidAt)}</td><td>{methodLabel(p.method)}{p.reference ? ` · ${p.reference}` : ''}{p.status !== 'completed' ? ` (${p.status})` : ''}</td>
          <td className="text-right font-semibold tabular-nums">{money(p.amount, p.currency)}</td><td className="text-right print:hidden"><Link href={`/billing/receipts/${encodeURIComponent(p.id)}`} className="rounded-lg px-3 py-1.5 text-sm btn-tone btn-view">Receipt</Link></td></tr>)}</tbody></table>
        : <p className="mt-2 text-slate-500">No payments yet.</p>}
    </section>

    {depositing && bill.stay && <TakeDeposit bill={bill} api={api} onClose={() => setDepositing(false)} onDone={() => setTick((t) => t + 1)} />}
    {paying && <TakePayment bill={bill} api={api} onClose={() => setPaying(false)} onDone={() => { setTick((t) => t + 1); }} />}
  </DsPage>;
}

function TakePayment({ bill, api, onClose, onDone }: { bill: Bill; api: <T>(path: string, init?: RequestInit) => Promise<T>; onClose: () => void; onDone: () => void }) {
  const cur = bill.currency;
  const unbilled = bill.groups.flatMap((g) => g.items.filter((i) => i.state === 'not_billed').map((i) => ({ ...i, group: g.label })));
  const [charges, setCharges] = useState<Set<string>>(() => new Set(unbilled.filter((i) => !i.needsPrice).map((i) => i.chargeId)));
  const [invoices, setInvoices] = useState<Set<string>>(() => new Set(bill.openInvoices.map((i) => i.id)));
  const selected = unbilled.filter((i) => charges.has(i.chargeId)).reduce((s, i) => s + Number(i.amount), 0) + bill.openInvoices.filter((i) => invoices.has(i.id)).reduce((s, i) => s + Number(i.balance_amount), 0);
  const [amount, setAmount] = useState(selected.toFixed(2));
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [paidIn, setPaidIn] = useState<'USD' | 'SLS'>('USD');
  const [slsh, setSlsh] = useState('');
  const [rate, setRate] = useState<{ rate: string; rateDate: string } | null | undefined>(undefined);
  useEffect(() => { const timer = window.setTimeout(() => { api<{ rate: string; rateDate: string } | null>('/api/v1/billing/exchange-rates/today').then(setRate).catch(() => setRate(null)); }, 0); return () => window.clearTimeout(timer); }, [api]);
  const slshUsd = rate && Number(slsh) > 0 ? Math.round(Number(slsh) / Number(rate.rate) * 100) / 100 : 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ paymentId: string; receiptNumber: string; credit: string } | null>(null);
  const toggle = (set: Set<string>, id: string, update: (s: Set<string>) => void) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); update(next); };
  useEffect(() => { const timer = window.setTimeout(() => setAmount(selected.toFixed(2)), 0); return () => window.clearTimeout(timer); }, [selected]);

  async function submit() {
    setBusy(true); setError('');
    try {
      const result = await api<{ payment: { id: string }; receiptNumber: string; credit: string }>(`/api/v1/billing/patients/${encodeURIComponent(bill.patient.id)}/collect`, { method: 'POST', body: JSON.stringify({
        chargeIds: [...charges], invoiceIds: [...invoices], amount: paidIn === 'SLS' ? slshUsd.toFixed(2) : amount, paymentMethod: method, providerReference: reference.trim() || null,
        tenderCurrency: paidIn, tenderAmount: paidIn === 'SLS' ? slsh.replace(/[ ,]/g, '') : null }) });
      setDone({ paymentId: result.payment.id, receiptNumber: result.receiptNumber, credit: result.credit });
      onDone();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The payment could not be saved.'); }
    finally { setBusy(false); }
  }
  const field = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base';
  return <div className="fixed inset-0 z-[120] flex justify-end bg-slate-950/40 print:hidden" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <aside role="dialog" aria-modal="true" aria-label="Take payment" className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
      <header className="flex items-center justify-between border-b border-slate-200 p-5"><div><p className="text-xs font-bold uppercase tracking-[.14em] text-blue-700">Take payment</p><h2 className="text-xl font-bold">{bill.patient.name}</h2></div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full border border-slate-200"><Icon name="close" size={18} /></button></header>
      {done ? <div className="flex-1 space-y-4 p-5"><p className="rounded-xl bg-emerald-50 p-4 text-lg font-bold text-emerald-900">Payment saved · <RecordLink kind="payment" id={done.paymentId}>{done.receiptNumber}</RecordLink></p>
        {Number(done.credit) > 0 && <p className="text-sm text-slate-700">{money(done.credit, cur)} was more than owed and is kept as credit on the account.</p>}
        <div className="flex gap-2"><Link href={`/billing/receipts/${encodeURIComponent(done.paymentId)}`} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm btn-tone btn-view"><Icon name="list" size={16} />Print receipt</Link><button type="button" onClick={onClose} className="min-h-11 rounded-xl px-4 text-sm btn-tone btn-secondary">Done</button></div></div>
      : <div className="flex-1 space-y-4 overflow-y-auto p-5">
        <fieldset><legend className="text-sm font-bold text-slate-900">What is being paid</legend>
          <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {bill.openInvoices.map((i) => <label key={i.id} className="flex items-center gap-3 p-3 text-sm"><input type="checkbox" checked={invoices.has(i.id)} onChange={() => toggle(invoices, i.id, setInvoices)} className="h-5 w-5" /><span className="flex-1">Invoice {i.invoice_number}<span className="block text-xs text-slate-500">{date(i.invoice_date)}</span></span><span className="font-semibold tabular-nums">{money(i.balance_amount, cur)}</span></label>)}
            {unbilled.map((i) => <label key={i.chargeId} className={`flex items-center gap-3 p-3 text-sm ${i.needsPrice ? 'opacity-60' : ''}`}><input type="checkbox" disabled={i.needsPrice} checked={charges.has(i.chargeId)} onChange={() => toggle(charges, i.chargeId, setCharges)} className="h-5 w-5" /><span className="flex-1">{i.description}<span className="block text-xs text-slate-500">{i.group}{i.needsPrice ? ' · needs a price from Billing first' : ''}</span></span><span className="font-semibold tabular-nums">{money(i.amount, cur)}</span></label>)}
          </div></fieldset>
        <p className="flex justify-between rounded-xl bg-slate-50 p-3 text-base font-bold"><span>Selected</span><span className="tabular-nums">{money(selected, cur)}</span></p>
        <fieldset><legend className="text-sm font-semibold text-slate-700">Paid in</legend><div className="mt-1 flex gap-2">{(['USD', 'SLS'] as const).map((c) => <button key={c} type="button" aria-pressed={paidIn === c} onClick={() => setPaidIn(c)} className={`min-h-10 flex-1 rounded-lg text-sm btn-tone ${paidIn === c ? 'btn-view' : 'btn-secondary'}`}>{c === 'SLS' ? 'SLSH' : 'USD'}</button>)}</div></fieldset>
        {paidIn === 'USD' ? <label className="block text-sm font-semibold text-slate-700">Amount received ({cur})<input className={field} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          : rate ? <div className="space-y-1"><label className="block text-sm font-semibold text-slate-700">Amount received (SLSH)<input className={field} inputMode="numeric" value={slsh} placeholder={Math.round(selected * Number(rate.rate)).toLocaleString('en-US')} onChange={(e) => setSlsh(e.target.value)} /></label>
            <p className="text-sm text-slate-600">Today&rsquo;s rate: 1 USD = {Number(rate.rate).toLocaleString('en-US')} SLSH{slshUsd > 0 ? ` · Recorded as ${money(slshUsd, cur)}` : ''}</p></div>
          : <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{rate === undefined ? 'Loading today’s rate…' : 'Today’s USD to SLSH rate is not set yet. Ask the finance manager to set it on the Patient Bill page.'}</p>}
        <label className="block text-sm font-semibold text-slate-700">Method<select className={field} value={method} onChange={(e) => setMethod(e.target.value)}>{PAYMENT_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        {method !== 'cash' && <label className="block text-sm font-semibold text-slate-700">{MOBILE_MONEY.has(method) ? `${methodLabel(method)} transaction ID (required)` : 'Reference (optional)'}<input className={field} value={reference} required={MOBILE_MONEY.has(method)} onChange={(e) => setReference(e.target.value)} maxLength={120} placeholder={MOBILE_MONEY.has(method) ? 'From the SMS confirmation' : ''} /><LengthHint value={reference} min={4} /></label>}
        {MOBILE_MONEY.has(method) && <p className="text-xs text-slate-600">Check the SMS confirmation before saving. A transaction ID can only be used once.</p>}
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      </div>}
      {!done && <footer className="flex justify-end gap-2 border-t border-slate-200 p-4"><button type="button" onClick={onClose} className="min-h-11 rounded-xl px-4 text-sm btn-tone btn-secondary">Cancel</button>
        <button type="button" disabled={busy || selected <= 0 || (paidIn === 'USD' ? !(Number(amount) > 0) : !(slshUsd > 0)) || (MOBILE_MONEY.has(method) && reference.trim().length < 4)} onClick={() => void submit()} className="min-h-11 rounded-xl px-6 text-base btn-tone btn-confirm">{busy ? 'Saving…' : `Save payment`}</button></footer>}
    </aside>
  </div>;
}

function TakeDeposit({ bill, api, onClose, onDone }: { bill: Bill; api: <T>(path: string, init?: RequestInit) => Promise<T>; onClose: () => void; onDone: () => void }) {
  const due = Math.max(0, Number(bill.stay?.depositExpected ?? 0) - Number(bill.totals.credit));
  const [amount, setAmount] = useState(due.toFixed(2));
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ paymentId: string; receiptNumber: string } | null>(null);
  async function submit() {
    setBusy(true); setError('');
    try {
      const result = await api<{ payment: { id: string }; receiptNumber: string }>(`/api/v1/billing/patients/${encodeURIComponent(bill.patient.id)}/collect`, { method: 'POST', body: JSON.stringify({ deposit: true, amount, paymentMethod: method, providerReference: reference.trim() || null }) });
      setDone({ paymentId: result.payment.id, receiptNumber: result.receiptNumber }); onDone();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The deposit could not be saved.'); }
    finally { setBusy(false); }
  }
  const field = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base';
  return <div className="fixed inset-0 z-[120] flex justify-end bg-slate-950/40 print:hidden" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <aside role="dialog" aria-modal="true" aria-label="Take deposit" className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
      <header className="border-b border-slate-200 p-5"><p className="text-xs font-bold uppercase tracking-[.14em] text-blue-700">Admission deposit</p><h2 className="text-xl font-bold">{bill.patient.name}</h2><p className="text-sm text-slate-600">Kept as credit on the account and used against the stay invoice.</p></header>
      {done ? <div className="flex-1 space-y-4 p-5"><p className="rounded-xl bg-emerald-50 p-4 text-lg font-bold text-emerald-900">Deposit saved · <RecordLink kind="payment" id={done.paymentId}>{done.receiptNumber}</RecordLink></p>
        <div className="flex gap-2"><Link href={`/billing/receipts/${encodeURIComponent(done.paymentId)}`} className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm btn-tone btn-view">Print receipt</Link><button type="button" onClick={onClose} className="min-h-11 rounded-xl px-4 text-sm btn-tone btn-secondary">Done</button></div></div>
      : <div className="flex-1 space-y-4 p-5">
        <label className="block text-sm font-semibold text-slate-700">Amount (USD)<input className={field} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="block text-sm font-semibold text-slate-700">Method<select className={field} value={method} onChange={(e) => setMethod(e.target.value)}>{PAYMENT_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        {method !== 'cash' && <label className="block text-sm font-semibold text-slate-700">{MOBILE_MONEY.has(method) ? `${methodLabel(method)} transaction ID (required)` : 'Reference (optional)'}<input className={field} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} /><LengthHint value={reference} min={4} /></label>}
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      </div>}
      {!done && <footer className="flex justify-end gap-2 border-t border-slate-200 p-4"><button type="button" onClick={onClose} className="min-h-11 rounded-xl px-4 text-sm btn-tone btn-secondary">Cancel</button>
        <button type="button" disabled={busy || !(Number(amount) > 0) || (MOBILE_MONEY.has(method) && reference.trim().length < 4)} onClick={() => void submit()} className="min-h-11 rounded-xl px-6 text-base btn-tone btn-confirm">{busy ? 'Saving…' : 'Save deposit'}</button></footer>}
    </aside>
  </div>;
}
