'use client';

// Billing → Pricing (hand test 2026-11-30, notes 35 and 36): the form stretches with the page instead
// of being cut off, every price column is visible, the list scrolls under its own header, and dates
// are chosen on a calendar (also when ending a price, which used to ask for typed YYYY-MM-DD).
import { useState, type FormEvent, type ReactNode } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { DateField } from '@/components/ui/date-field';
import { HOSPITAL_TZ, formatDate, formatDateNumeric } from '@/lib/dates';
import { connectionProblem, readAnswer } from '@/lib/answer-problem';

type Row = Record<string, unknown>;
const s = (row: Row, key: string) => (typeof row[key] === 'string' || typeof row[key] === 'number' ? String(row[key]) : '');
const day = (row: Row, key: string) => (s(row, key) ? formatDateNumeric(s(row, key)) : '').split('/').reverse().join('-');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: HOSPITAL_TZ }).format(new Date());
const input = 'block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900';

function Labelled({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return <div className="min-w-0"><label htmlFor={htmlFor} className="mb-1 block text-sm font-semibold text-slate-700">{label}</label>{children}</div>;
}

export function PricingPanel({ prices, services, onChanged }: { prices: Row[]; services: Row[]; onChanged: (notice: string) => void }) {
  const shell = useHospitalContext();
  const token = shell?.token;
  const can = (permission: string) => shell?.context.permissions.includes(permission) ?? false;
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState('');
  const [ending, setEnding] = useState<Row | null>(null);
  const [endOn, setEndOn] = useState('');
  const [error, setError] = useState('');
  const [endError, setEndError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(url: string, method: string, body: Row, fallback: string) {
    const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' })
      .catch((cause) => { throw connectionProblem(cause, fallback); });
    return readAnswer<Row>(response, fallback);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!from) { setError('Choose the date the price starts.'); return; }
    setBusy(true); setError('');
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget).entries());
      const saved = await send('/api/v1/billing/pricing', 'POST', { ...values, effectiveFrom: from, effectiveTo: to }, 'The price could not be saved.');
      const priced = Number(saved.chargesPriced ?? 0);
      onChanged(priced ? `Price saved. ${priced === 1 ? '1 waiting charge now has' : `${priced} waiting charges now have`} this price.` : 'Price saved.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The price could not be saved.'); }
    finally { setBusy(false); }
  }
  async function end(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ending) return;
    if (!endOn) { setEndError('Choose the last day of this price.'); return; }
    setBusy(true); setEndError('');
    try {
      await send(`/api/v1/billing/pricing/${s(ending, 'price_list_id')}`, 'PATCH', { effectiveTo: endOn }, 'The price could not be ended.');
      onChanged(`${s(ending, 'service_name')}: the price ends on ${formatDate(endOn)}.`);
    } catch (cause) { setEndError(cause instanceof Error ? cause.message : 'The price could not be ended.'); }
    finally { setBusy(false); }
  }
  const alert = (text: string) => text && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">{text}</p>;
  const statusOf = (row: Row) => !row.active ? 'Inactive' : day(row, 'effective_to') && day(row, 'effective_to') < today() ? 'Ended' : day(row, 'effective_from') > today() ? 'Starts later' : 'In use';

  return <div className="space-y-5">
    <section aria-label="Set a price" style={{ position: 'relative', zIndex: 20 }} className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <h2 className="border-b border-slate-100 px-4 py-3 text-base font-semibold text-slate-900">Set a price</h2>
      {can('billing.pricing.create') ? <form className="space-y-4 p-4" onSubmit={(e) => void save(e)}>
        {alert(error)}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Labelled label="Service" htmlFor="price-service"><select id="price-service" name="serviceId" required className={input}><option value="">Choose a service</option>{services.map((x) => <option key={s(x, 'id')} value={s(x, 'id')}>{s(x, 'code')} · {s(x, 'name')}</option>)}</select></Labelled>
          <Labelled label="Price" htmlFor="price-amount"><input id="price-amount" name="price" inputMode="decimal" placeholder="0.00" required pattern="[0-9]{1,12}([.][0-9]{1,2})?" title="A number such as 5 or 5.00" className={input} /></Labelled>
          <Labelled label="Currency" htmlFor="price-currency"><input id="price-currency" name="currency" defaultValue="USD" required maxLength={3} className={input} /></Labelled>
          <Labelled label="Effective from" htmlFor="price-from"><DateField id="price-from" aria-label="Effective from" openOnClick required value={from} onChange={setFrom} /></Labelled>
          <Labelled label="Effective to (optional)" htmlFor="price-to"><DateField id="price-to" aria-label="Effective to (optional)" openOnClick value={to} onChange={setTo} min={from || undefined} /></Labelled>
          <Labelled label="Price list name" htmlFor="price-list"><input id="price-list" name="name" defaultValue="Standard" required maxLength={120} className={input} /></Labelled>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-72 text-sm text-slate-600">A saved price cannot be changed. To change it, end the old price, then save the new one from a later date.</p>
          <button type="submit" disabled={busy} style={{ whiteSpace: 'nowrap' }} className="min-h-11 rounded-lg px-5 text-sm font-semibold btn-tone btn-confirm">Save price</button>
        </div>
      </form> : <p className="p-4 text-sm text-slate-600">Pricing changes are not permitted for your role.</p>}
    </section>

    <section aria-label="Price history" style={{ isolation: 'isolate' }} className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <h2 className="border-b border-slate-100 px-4 py-3 text-base font-semibold text-slate-900">Price history</h2>
      {!prices.length ? <p className="p-6 text-center text-sm text-slate-600">No prices yet.</p>
        : <div className="max-h-[70vh] overflow-auto rounded-b-xl" tabIndex={0} role="region" aria-label="Price list">
          <table className="w-full min-w-[820px] text-left text-sm" data-price-list>
            <thead><tr>{['Code', 'Service', 'Price', 'From', 'To', 'Status', ''].map((h) => <th key={h || 'actions'} className="px-3 py-3 font-semibold" style={{ position: 'sticky', top: 0, zIndex: 3, background: '#f1f6f3' }}>{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead>
            <tbody>{prices.map((row, index) => <tr key={s(row, 'item_id') || index} className="border-b border-slate-100">
              <td className="whitespace-nowrap px-3 py-2">{s(row, 'code')}</td>
              <td className="px-3 py-2">{s(row, 'service_name')}</td>
              <td className="whitespace-nowrap px-3 py-2 font-semibold">{s(row, 'currency')} {s(row, 'price')}</td>
              <td className="whitespace-nowrap px-3 py-2">{formatDateNumeric(s(row, 'effective_from'))}</td>
              <td className="whitespace-nowrap px-3 py-2">{formatDateNumeric(s(row, 'effective_to')) || 'No end'}</td>
              <td className="whitespace-nowrap px-3 py-2">{statusOf(row)}</td>
              <td className="px-3 py-2 text-right">{can('billing.pricing.update') && ['In use', 'Starts later'].includes(statusOf(row)) && <button type="button" style={{ whiteSpace: 'nowrap' }} className="min-h-10 rounded-lg px-4 text-sm font-semibold btn-tone btn-secondary" aria-label={`End price of ${s(row, 'service_name')}`} onClick={() => { setEnding(row); setEndOn(''); setEndError(''); }}>End price</button>}</td>
            </tr>)}</tbody>
          </table>
        </div>}
    </section>

    {ending && <div className="fixed inset-0 z-[200] grid place-items-center bg-slate-900/40 p-4" onKeyDown={(e) => { if (e.key === 'Escape') setEnding(null); }}>
      <form role="dialog" aria-modal="true" aria-label="End price" onSubmit={(e) => void end(e)} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
        <div><h2 className="text-lg font-bold text-slate-900">End price</h2><p className="text-sm text-slate-700">{s(ending, 'service_name')}: {s(ending, 'currency')} {s(ending, 'price')}</p></div>
        {alert(endError)}
        <Labelled label="Last day of this price" htmlFor="price-end"><DateField id="price-end" aria-label="Last day of this price" openOnClick required value={endOn} onChange={setEndOn} min={day(ending, 'effective_from') || undefined} max={day(ending, 'effective_to') || undefined} /></Labelled>
        <p className="text-sm text-slate-600">The next price must start on a later date.</p>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setEnding(null)} className="min-h-11 rounded-lg px-4 text-sm font-semibold btn-tone btn-secondary">Cancel</button><button type="submit" disabled={busy} className="min-h-11 rounded-lg px-4 text-sm font-semibold btn-tone btn-confirm">End this price</button></div>
      </form>
    </div>}
  </div>;
}
