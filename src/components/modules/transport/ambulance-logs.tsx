'use client';
import { DateField } from '@/components/ui/date-field';

// Fleet → Fuel, trip log and equipment for one ambulance (backlog 2026-11-21 item 8).
// Odometer and fuel entries come from ambulance_usage_logs; the equipment list (with condition and
// next check date) from ambulance_equipment. Vehicles linked to an asset point to Asset Maintenance.
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { getEquipment, getUsage, recordUsage, saveEquipment, type Ambulance, type EquipmentItem, type UsageEntry } from './transport-api';

const CONDITIONS: Record<string, string> = { working: 'Working', needs_service: 'Needs service', broken: 'Broken', missing: 'Missing', removed: 'Removed' };
const field = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100';
const btn = 'inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-bold btn-tone';
const when = (value: string | null) => (value ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—');

export function AmbulanceLogs({ token, organizationId, ambulances, canUpdate }: { token: string; organizationId: string; ambulances: Ambulance[]; canUpdate: boolean }) {
  const [ambulanceId, setAmbulanceId] = useState(ambulances[0]?.id ?? '');
  const [usage, setUsage] = useState<UsageEntry[] | null>(null);
  const [equipment, setEquipment] = useState<EquipmentItem[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const ambulance = ambulances.find((item) => item.id === ambulanceId) ?? null;

  useEffect(() => {
    if (!ambulanceId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      Promise.all([getUsage(token, organizationId, ambulanceId, controller.signal), getEquipment(token, organizationId, ambulanceId, controller.signal)])
        .then(([u, e]) => { setUsage(u); setEquipment(e); setError(''); })
        .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'The log could not be loaded.'); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [token, organizationId, ambulanceId, tick]);

  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(label); setTick((value) => value + 1); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The change could not be saved.'); return false; }
    finally { setBusy(false); }
  }

  function submitUsage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = {
      odometerKm: String(data.get('odometerKm') ?? '').trim() || undefined, fuelAdded: String(data.get('fuelAdded') ?? '').trim() || undefined,
      fuelUnit: String(data.get('fuelAdded') ?? '').trim() ? 'litres' : undefined, reason: String(data.get('reason') ?? '').trim() || undefined,
    };
    void run('Fuel / trip log entry saved.', () => recordUsage(token, organizationId, ambulanceId, body)).then((ok) => ok && form.reset());
  }

  function submitEquipment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = { name: String(data.get('name') ?? '').trim(), quantity: Number(data.get('quantity') || 1), nextCheckAt: String(data.get('nextCheckAt') ?? '') || undefined };
    void run(`${body.name} added.`, () => saveEquipment(token, organizationId, ambulanceId, body)).then((ok) => ok && form.reset());
  }

  const lastOdometer = usage?.find((entry) => entry.odometerKm !== null)?.odometerKm ?? null;
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label="Fuel, trip log and equipment">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-lg font-bold text-slate-900">Fuel, trip log and equipment</h2><p className="text-sm text-slate-600">Record odometer readings and fuel, and keep the equipment list up to date.</p></div>
      <label className="text-sm font-semibold text-slate-700">Ambulance
        <select className={`${field} mt-1 min-w-56`} value={ambulanceId} onChange={(event) => { setAmbulanceId(event.target.value); setUsage(null); setEquipment(null); setNotice(''); }}>
          {ambulances.map((item) => <option key={item.id} value={item.id}>{item.ambulanceCode}{item.registrationNumber ? ` · ${item.registrationNumber}` : ''}</option>)}
        </select>
      </label>
    </div>
    {ambulance?.assetId && <p className="mt-2 text-sm">This vehicle is registered as an asset: its repairs and services are on <Link href="/asset-maintenance" className="font-semibold text-sky-800 underline">Asset Maintenance</Link>.</p>}
    {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    <div className="mt-4 grid gap-5 lg:grid-cols-2">
      <div>
        <h3 className="text-base font-bold text-slate-900">Fuel and trip log {lastOdometer !== null && <span className="ml-2 text-sm font-medium text-slate-600">Last odometer {lastOdometer.toLocaleString()} km</span>}</h3>
        {canUpdate && <form onSubmit={submitUsage} className="mt-2 grid gap-2 sm:grid-cols-3" aria-label="Record fuel or odometer">
          <label className="text-sm font-semibold text-slate-700">Odometer (km)<input name="odometerKm" type="number" min={0} step="0.1" placeholder={lastOdometer !== null ? String(lastOdometer) : 'e.g. 125400'} className={`${field} mt-1`} /></label>
          <label className="text-sm font-semibold text-slate-700">Fuel added (litres)<input name="fuelAdded" type="number" min={0} max={1000} step="0.1" placeholder="e.g. 40" className={`${field} mt-1`} /></label>
          <label className="text-sm font-semibold text-slate-700">Reason<input name="reason" maxLength={200} placeholder="Refuel, end of shift…" className={`${field} mt-1`} /></label>
          <button type="submit" disabled={busy} className={`${btn} btn-confirm sm:col-span-3`}>Save entry</button>
        </form>}
        {usage === null ? <p className="mt-2 text-sm text-slate-500">Loading…</p> : usage.length === 0 ? <p className="mt-2 text-sm text-slate-500">No entries yet.</p>
          : <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">{usage.map((entry) => <li key={entry.id} className="px-3 py-2 text-sm">
            <div className="flex flex-wrap justify-between gap-2"><span className="font-semibold text-slate-900">{entry.odometerKm !== null ? `${entry.odometerKm.toLocaleString()} km` : ''}{entry.odometerKm !== null && entry.fuelAdded !== null ? ' · ' : ''}{entry.fuelAdded !== null ? `${entry.fuelAdded} ${entry.fuelUnit ?? 'litres'} fuel` : ''}</span><span className="text-xs text-slate-500">{when(entry.recordedAt)}</span></div>
            <p className="text-xs text-slate-600">{entry.reason ?? ''}{entry.recordedByName ? ` · ${entry.recordedByName}` : ''}</p>
          </li>)}</ul>}
      </div>

      <div>
        <h3 className="text-base font-bold text-slate-900">Equipment on board</h3>
        {equipment === null ? <p className="mt-2 text-sm text-slate-500">Loading…</p> : equipment.length === 0 ? <p className="mt-2 text-sm text-slate-500">No equipment listed yet.</p>
          : <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">{equipment.map((item) => {
            const due = item.nextCheckAt && new Date(item.nextCheckAt) < new Date();
            return <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <div><p className="font-semibold text-slate-900">{item.name} <span className="font-normal text-slate-500">×{item.quantity}</span></p>
                <p className={`text-xs ${due ? 'font-bold text-rose-700' : 'text-slate-600'}`}>Checked {when(item.lastCheckedAt)}{item.nextCheckAt ? ` · next check ${item.nextCheckAt.slice(0, 10)}${due ? ' — OVERDUE' : ''}` : ''}</p></div>
              {canUpdate ? <select aria-label={`Condition of ${item.name}`} disabled={busy} value={item.condition ?? 'working'} onChange={(event) => void run(`${item.name}: ${CONDITIONS[event.target.value]}.`, () => saveEquipment(token, organizationId, ambulanceId, { equipmentId: item.id, condition: event.target.value, checkedNow: true }))} className="min-h-10 rounded-lg border border-slate-300 px-2 text-sm">
                {Object.entries(CONDITIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select> : <span className="text-sm font-semibold">{CONDITIONS[item.condition ?? 'working'] ?? item.condition}</span>}
            </li>;
          })}</ul>}
        {canUpdate && <form onSubmit={submitEquipment} className="mt-2 grid gap-2 sm:grid-cols-[1fr_6rem_10rem]" aria-label="Add equipment">
          <label className="text-sm font-semibold text-slate-700">Item<input name="name" required maxLength={160} placeholder="e.g. Oxygen cylinder, stretcher" className={`${field} mt-1`} /></label>
          <label className="text-sm font-semibold text-slate-700">Qty<input name="quantity" type="number" min={1} max={1000} defaultValue={1} className={`${field} mt-1`} /></label>
          <label className="text-sm font-semibold text-slate-700">Next check<DateField name="nextCheckAt" /></label>
          <button type="submit" disabled={busy} className={`${btn} btn-confirm sm:col-span-3`}>Add equipment</button>
        </form>}
      </div>
    </div>
  </section>;
}
