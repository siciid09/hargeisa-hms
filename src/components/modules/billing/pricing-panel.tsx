'use client';

// Billing → Pricing (hand test 2026-11-30, notes 35 and 36): the form stretches with the page instead
// of being cut off, every price column is visible, the list scrolls under its own header, and dates
// are chosen on a calendar (also when ending a price, which used to ask for typed YYYY-MM-DD).
import { useState, type FormEvent, type ReactNode } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { DateField } from '@/components/ui/date-field';
import { DsBadge, DsButton, DsDetailGrid, DsDrawer, DsFilterBar, DsListRow } from '@/components/ui/ds';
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
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Row | null>(null);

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

  const amount = (row: Row) => { const n = Number(s(row, 'price')); return `${s(row, 'currency')} ${Number.isFinite(n) ? n.toFixed(2) : s(row, 'price')}`; };
  const term = search.trim().toLowerCase();
  const shown = prices.filter((row) => (!term || `${s(row, 'code')} ${s(row, 'service_name')}`.toLowerCase().includes(term)) && (!status || statusOf(row) === status));
  const canEnd = (row: Row) => can('billing.pricing.update') && ['In use', 'Starts later'].includes(statusOf(row));
  const startEnding = (row: Row) => { setSelected(null); setEnding(row); setEndOn(''); setEndError(''); };
  const toneOf = (row: Row) => statusOf(row) === 'In use' ? 'good' as const : statusOf(row) === 'Starts later' ? 'info' as const : 'neutral' as const;

  return <div className="space-y-3">
    {can('billing.pricing.create') && <div className="flex justify-end"><DsButton onClick={() => { setError(''); setCreating(true); }}>Set a price</DsButton></div>}
    <DsFilterBar search={search} onSearch={setSearch} placeholder="Service code or name" count={shown.length} onClear={() => { setSearch(''); setStatus(''); }}>
      <label className="ds-field"><span>Status</span><select className="ds-select" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{['In use', 'Starts later', 'Ended', 'Inactive'].map((x) => <option key={x}>{x}</option>)}</select></label>
    </DsFilterBar>
    <section aria-label="Price history" className="grid gap-2">
      {!shown.length ? <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">No prices yet.</p>
        : shown.map((row, index) => <DsListRow key={s(row, 'item_id') || index} tone={toneOf(row)} onOpen={() => setSelected(row)} title={s(row, 'service_name')}
          badge={<DsBadge tone={toneOf(row)}>{statusOf(row)}</DsBadge>}
          meta={[s(row, 'code'), `From ${formatDateNumeric(s(row, 'effective_from'))}`, formatDateNumeric(s(row, 'effective_to')) ? `To ${formatDateNumeric(s(row, 'effective_to'))}` : 'No end']}
          action={<div className="flex items-center gap-3"><span className="text-right font-semibold tabular-nums">{amount(row)}</span>{canEnd(row) && <DsButton size="sm" variant="secondary" aria-label={`End price of ${s(row, 'service_name')}`} onClick={() => startEnding(row)}>End price</DsButton>}</div>} />)}
    </section>

    {creating && <DsDrawer title="Set a price" onClose={() => setCreating(false)}>
      <form className="space-y-4" onSubmit={(e) => void save(e)}>
        {alert(error)}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Labelled label="Service" htmlFor="price-service"><select id="price-service" name="serviceId" required className={input}><option value="">Choose a service</option>{services.map((x) => <option key={s(x, 'id')} value={s(x, 'id')}>{s(x, 'code')} · {s(x, 'name')}</option>)}</select></Labelled>
          <Labelled label="Price" htmlFor="price-amount"><input id="price-amount" name="price" inputMode="decimal" placeholder="0.00" required pattern="[0-9]{1,12}([.][0-9]{1,2})?" title="A number such as 5 or 5.00" className={input} /></Labelled>
          <Labelled label="Currency" htmlFor="price-currency"><input id="price-currency" name="currency" defaultValue="USD" required maxLength={3} className={input} /></Labelled>
          <Labelled label="Effective from" htmlFor="price-from"><DateField id="price-from" aria-label="Effective from" openOnClick required value={from} onChange={setFrom} /></Labelled>
          <Labelled label="Effective to (optional)" htmlFor="price-to"><DateField id="price-to" aria-label="Effective to (optional)" openOnClick value={to} onChange={setTo} min={from || undefined} /></Labelled>
          <Labelled label="Price list name" htmlFor="price-list"><input id="price-list" name="name" defaultValue="Standard" required maxLength={120} className={input} /></Labelled>
        </div>
        <p className="text-sm text-slate-600">A saved price cannot be changed. To change it, end the old price, then save the new one from a later date.</p>
        <DsButton type="submit" disabled={busy}>Save price</DsButton>
      </form>
    </DsDrawer>}

    {selected && <DsDrawer title={s(selected, 'service_name')} subtitle="Price" onClose={() => setSelected(null)} footer={canEnd(selected) ? <DsButton size="sm" variant="secondary" onClick={() => startEnding(selected)}>End price</DsButton> : undefined}>
      <DsDetailGrid items={[{ label: 'Code', value: s(selected, 'code') }, { label: 'Price', value: <strong>{amount(selected)}</strong> }, { label: 'From', value: formatDateNumeric(s(selected, 'effective_from')) }, { label: 'To', value: formatDateNumeric(s(selected, 'effective_to')) || 'No end' }, { label: 'Status', value: statusOf(selected) }, { label: 'Price list', value: s(selected, 'name') || '—' }]} />
    </DsDrawer>}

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
