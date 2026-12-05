'use client';

// ICU setup (owner decision 2026-11-25): administrators create ICU units and ICU beds here instead of
// through the API. An ICU bed is placed on a ward (the shared physical bed), with its equipment.
import { useCallback, useEffect, useState } from 'react';

type Unit = { id: string; code: string | null; name: string | null; icuType: string | null; capacity: number | null; facilityId: string | null };
type Ward = { id: string; name: string; code?: string | null };
type Facility = { id: string; name: string };
const field = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900';
const ICU_TYPES = [['general', 'General ICU'], ['medical', 'Medical ICU'], ['surgical', 'Surgical ICU'], ['cardiac', 'Cardiac ICU'], ['neonatal', 'Neonatal ICU (NICU)'], ['paediatric', 'Paediatric ICU (PICU)'], ['hdu', 'High dependency unit']] as const;

export function IcuSetup({ token, units, onChanged }: { token: string; units: Unit[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [unitForm, setUnitForm] = useState({ facilityId: '', code: '', name: '', icuType: 'general', capacity: '' });
  const [bedFor, setBedFor] = useState<Unit | null>(null);
  const [wards, setWards] = useState<Ward[]>([]);
  const [bedForm, setBedForm] = useState({ wardId: '', bedNumber: '', hasOxygen: true, hasCardiacMonitor: true, hasVentilator: false, hasSuction: false });
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const call = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body) { headers.set('Content-Type', 'application/json'); headers.set('Idempotency-Key', crypto.randomUUID()); }
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    const body = await response.json().catch(() => ({})) as { success?: boolean; data?: T; error?: { message?: string } };
    if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || 'This could not be saved. Try again.');
    return body.data;
  }, [token]);
  const list = <T,>(data: unknown) => (Array.isArray(data) ? data : ((data as { items?: T[] })?.items ?? [])) as T[];

  useEffect(() => {
    if (!open || facilities.length) return;
    void call<unknown>('/api/v1/facilities?active=true&page=1&limit=50').then((d) => { const f = list<Facility>(d); setFacilities(f); if (f.length === 1) setUnitForm((x) => ({ ...x, facilityId: f[0].id })); }).catch(() => undefined);
  }, [call, facilities.length, open]);
  useEffect(() => {
    if (!bedFor?.facilityId) return;
    void call<unknown>(`/api/v1/wards?facilityId=${encodeURIComponent(bedFor.facilityId)}&page=1&limit=100`).then((d) => setWards(list<Ward>(d))).catch(() => setWards([]));
  }, [bedFor, call]);

  async function addUnit(event: React.FormEvent) {
    event.preventDefault();
    if (!unitForm.facilityId) { setMessage({ tone: 'error', text: 'Choose the facility.' }); return; }
    if (unitForm.code.trim().length < 2 || unitForm.name.trim().length < 2) { setMessage({ tone: 'error', text: 'Type a code and a name (at least 2 characters each).' }); return; }
    setBusy(true); setMessage(null);
    try {
      await call('/api/v1/icu-units', { method: 'POST', body: JSON.stringify({ facilityId: unitForm.facilityId, code: unitForm.code.trim(), name: unitForm.name.trim(), icuType: unitForm.icuType, capacity: Number(unitForm.capacity) || 0 }) });
      setMessage({ tone: 'ok', text: `ICU unit ${unitForm.name.trim()} added. Now add its beds.` });
      setUnitForm((x) => ({ ...x, code: '', name: '', capacity: '' })); onChanged();
    } catch (cause) { setMessage({ tone: 'error', text: cause instanceof Error ? cause.message : 'The unit could not be added.' }); }
    finally { setBusy(false); }
  }
  async function addBed(event: React.FormEvent) {
    event.preventDefault();
    if (!bedFor) return;
    if (!bedForm.wardId) { setMessage({ tone: 'error', text: 'Choose the ward the bed is on.' }); return; }
    if (!bedForm.bedNumber.trim()) { setMessage({ tone: 'error', text: 'Type the bed number.' }); return; }
    setBusy(true); setMessage(null);
    try {
      const { wardId, bedNumber, ...equipment } = bedForm;
      await call('/api/v1/icu-beds', { method: 'POST', body: JSON.stringify({ icuUnitId: bedFor.id, wardId, bedNumber: bedNumber.trim(), ...equipment }) });
      setMessage({ tone: 'ok', text: `Bed ${bedNumber.trim()} added to ${bedFor.name}.` });
      setBedForm((x) => ({ ...x, bedNumber: '' })); onChanged();
    } catch (cause) { setMessage({ tone: 'error', text: cause instanceof Error ? cause.message : 'The bed could not be added.' }); }
    finally { setBusy(false); }
  }

  if (!open) return <button type="button" onClick={() => setOpen(true)} className="justify-self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">ICU setup (units and beds)</button>;
  return <section aria-label="ICU setup" className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-bold text-slate-900">ICU setup</h2><p className="text-sm text-slate-600">Add ICU units, then the beds in each unit. Each ICU bed sits on a ward.</p></div><button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700">Close setup</button></div>
    {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ${message.tone === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-900'}`}>{message.text}</p>}
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{units.map((unit) => <li key={unit.id} className="relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 pl-6"><span aria-hidden="true" className="absolute inset-y-0 left-0 w-2 bg-emerald-800" /><span><strong className="block text-xl leading-tight text-slate-950">{unit.name}</strong><span className="mt-1 block text-sm text-slate-700">{unit.code} · {ICU_TYPES.find(([k]) => k === unit.icuType)?.[1] ?? unit.icuType ?? 'ICU'}{unit.capacity ? ` · capacity ${unit.capacity}` : ''}</span></span><button type="button" onClick={() => { setBedFor(unit); setMessage(null); }} className="min-h-11 self-start rounded-xl bg-emerald-800 px-4 text-sm font-bold text-white">Add bed</button></li>)}
      {units.length === 0 && <li className="text-sm text-slate-600">No ICU units yet. Add the first one below.</li>}</ul>

    {bedFor && <form noValidate onSubmit={(e) => void addBed(e)} aria-label="Add ICU bed" className="grid gap-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3 sm:grid-cols-2">
      <p className="text-sm font-bold text-slate-800 sm:col-span-2">Add a bed to {bedFor.name}</p>
      <label className="grid gap-1 text-sm font-medium text-slate-700">Ward<select className={field} value={bedForm.wardId} onChange={(e) => setBedForm((x) => ({ ...x, wardId: e.target.value }))}><option value="">Choose…</option>{wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>{wards.length === 0 && <span className="text-xs text-amber-800">No wards in this facility. Add one in Wards, Rooms &amp; Beds.</span>}</label>
      <label className="grid gap-1 text-sm font-medium text-slate-700">Bed number<input className={field} maxLength={50} value={bedForm.bedNumber} onChange={(e) => setBedForm((x) => ({ ...x, bedNumber: e.target.value }))} placeholder="e.g. ICU-3" /></label>
      <fieldset className="flex flex-wrap gap-4 text-sm text-slate-700 sm:col-span-2"><legend className="mb-1 font-medium">Equipment at this bed</legend>
        {([['hasOxygen', 'Oxygen'], ['hasCardiacMonitor', 'Cardiac monitor'], ['hasVentilator', 'Ventilator'], ['hasSuction', 'Suction']] as const).map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={bedForm[k]} onChange={(e) => setBedForm((x) => ({ ...x, [k]: e.target.checked }))} /> {l}</label>)}
      </fieldset>
      <div className="flex gap-2 sm:col-span-2"><button type="submit" disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Add bed'}</button><button type="button" onClick={() => setBedFor(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Done</button></div>
    </form>}

    <form noValidate onSubmit={(e) => void addUnit(e)} aria-label="Add ICU unit" className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
      <p className="text-sm font-bold text-slate-800 sm:col-span-2">Add ICU unit</p>
      {facilities.length > 1 && <label className="grid gap-1 text-sm font-medium text-slate-700">Facility<select className={field} value={unitForm.facilityId} onChange={(e) => setUnitForm((x) => ({ ...x, facilityId: e.target.value }))}><option value="">Choose…</option>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>}
      <label className="grid gap-1 text-sm font-medium text-slate-700">Unit name<input className={field} maxLength={200} value={unitForm.name} onChange={(e) => setUnitForm((x) => ({ ...x, name: e.target.value }))} placeholder="e.g. Main ICU" /></label>
      <label className="grid gap-1 text-sm font-medium text-slate-700">Unit code<input className={field} maxLength={50} value={unitForm.code} onChange={(e) => setUnitForm((x) => ({ ...x, code: e.target.value }))} placeholder="e.g. ICU-MAIN" /></label>
      <label className="grid gap-1 text-sm font-medium text-slate-700">Type<select className={field} value={unitForm.icuType} onChange={(e) => setUnitForm((x) => ({ ...x, icuType: e.target.value }))}>{ICU_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="grid gap-1 text-sm font-medium text-slate-700">Capacity (beds)<input className={field} inputMode="numeric" maxLength={3} value={unitForm.capacity} onChange={(e) => setUnitForm((x) => ({ ...x, capacity: e.target.value.replace(/\D/g, '') }))} /></label>
      <div className="sm:col-span-2"><button type="submit" disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Add ICU unit'}</button></div>
    </form>
  </section>;
}
