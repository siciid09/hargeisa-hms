'use client';

// Settings → Address lists (backlog 2026-11-21 item 6): administrators add, rename, reorder and
// hide the regions and districts offered in patient registration. Hidden entries stay on the
// patients who already have them.
import { useCallback, useEffect, useState, type FormEvent } from 'react';

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;
type Entry = { id: string; name: string; active: boolean; sortOrder: number };
type Region = Entry & { districts: Entry[] };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };

async function read<T>(response: Response, fallback: string): Promise<T> {
  let body: Envelope<T>;
  try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || fallback);
  return body.data;
}
const input = 'h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-base outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const small = 'inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-bold btn-tone';

export function AddressListsAdmin({ apiFetch, canEdit }: { apiFetch: ApiFetch; canEdit: boolean }) {
  const [regions, setRegions] = useState<Region[] | null>(null);
  const [openId, setOpenId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [newRegion, setNewRegion] = useState('');
  const [newDistrict, setNewDistrict] = useState('');
  const [renaming, setRenaming] = useState<{ kind: 'region' | 'district'; id: string; name: string } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiFetch('/api/v1/address-regions?all=1', { signal: controller.signal }).then((r) => read<Region[]>(r, 'The lists could not be loaded.'))
        .then(setRegions).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'The lists could not be loaded.'); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, tick]);

  const send = useCallback(async (path: string, method: 'POST' | 'PATCH', body: unknown, success: string) => {
    setBusy(true); setError(''); setNotice('');
    try {
      await read(await apiFetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), 'The change could not be saved.');
      setNotice(success); setTick((value) => value + 1); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The change could not be saved.'); return false; }
    finally { setBusy(false); }
  }, [apiFetch]);

  const move = (kind: 'region' | 'district', list: Entry[], index: number, delta: number) => {
    const other = list[index + delta];
    if (!other) return;
    const path = (entry: Entry) => kind === 'region' ? `/api/v1/address-regions/${entry.id}` : `/api/v1/address-districts/${entry.id}`;
    // Renumber the two entries by swapping their positions.
    void (async () => {
      const a = list[index]; const aOrder = index + 1; const bOrder = index + 1 + delta;
      if (await send(path(a), 'PATCH', { sortOrder: bOrder }, 'Order saved.')) await send(path(other), 'PATCH', { sortOrder: aOrder }, 'Order saved.');
    })();
  };

  function row(kind: 'region' | 'district', entry: Entry, list: Entry[], index: number, extra?: React.ReactNode) {
    const path = kind === 'region' ? `/api/v1/address-regions/${entry.id}` : `/api/v1/address-districts/${entry.id}`;
    const isRenaming = renaming?.id === entry.id;
    return <div className={`flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 ${entry.active ? 'bg-white' : 'bg-slate-100 text-slate-500'}`}>
      {isRenaming ? <form className="flex flex-1 gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); void send(path, 'PATCH', { name: renaming.name }, 'Name saved.').then((ok) => ok && setRenaming(null)); }}>
        <input className={input} value={renaming.name} maxLength={120} aria-label="New name" onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} autoFocus />
        <button type="submit" disabled={busy || !renaming.name.trim()} className={`${small} btn-confirm`}>Save</button>
        <button type="button" className={`${small} btn-secondary`} onClick={() => setRenaming(null)}>Cancel</button>
      </form> : <span className="min-w-0 flex-1 text-base font-semibold">{entry.name}{!entry.active && <span className="ml-2 text-xs font-bold uppercase">Hidden</span>}</span>}
      {extra}
      {canEdit && !isRenaming && <>
        <button type="button" aria-label={`Move ${entry.name} up`} disabled={busy || index === 0} onClick={() => move(kind, list, index, -1)} className={`${small} btn-secondary`}>↑</button>
        <button type="button" aria-label={`Move ${entry.name} down`} disabled={busy || index === list.length - 1} onClick={() => move(kind, list, index, 1)} className={`${small} btn-secondary`}>↓</button>
        <button type="button" disabled={busy} onClick={() => setRenaming({ kind, id: entry.id, name: entry.name })} className={`${small} btn-secondary`}>Rename</button>
        <button type="button" disabled={busy} onClick={() => void send(path, 'PATCH', { active: !entry.active }, entry.active ? `${entry.name} hidden from new registrations.` : `${entry.name} shown again.`)} className={`${small} ${entry.active ? 'btn-warn' : 'btn-confirm'}`}>{entry.active ? 'Hide' : 'Show'}</button>
      </>}
    </div>;
  }

  if (!regions) return error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>;
  return <div className="space-y-4" aria-label="Address lists">
    <p className="text-sm text-slate-600">These are the regions and districts offered when registering a patient. Reception can still choose &ldquo;Other&rdquo; and type a place that is not listed. Hiding an entry does not change patients who already have it.</p>
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <ul className="space-y-2">{regions.map((region, index) => <li key={region.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2">
      {row('region', region, regions, index, <button type="button" onClick={() => { setOpenId(openId === region.id ? '' : region.id); setNewDistrict(''); }} className={`${small} btn-view`} aria-expanded={openId === region.id}>{region.districts.length} districts</button>)}
      {openId === region.id && <div className="ml-4 mt-2 space-y-1.5 border-l-2 border-slate-200 pl-3">
        {region.districts.map((district, districtIndex) => <div key={district.id}>{row('district', district, region.districts, districtIndex)}</div>)}
        {canEdit && <form className="flex gap-2 pt-1" onSubmit={(event: FormEvent) => { event.preventDefault(); void send(`/api/v1/address-regions/${region.id}`, 'POST', { name: newDistrict }, `${newDistrict.trim()} added to ${region.name}.`).then((ok) => ok && setNewDistrict('')); }}>
          <input className={input} value={newDistrict} maxLength={120} onChange={(e) => setNewDistrict(e.target.value)} placeholder={`New district in ${region.name}`} aria-label={`New district in ${region.name}`} />
          <button type="submit" disabled={busy || !newDistrict.trim()} className={`${small} btn-confirm`}>Add district</button>
        </form>}
      </div>}
    </li>)}</ul>
    {canEdit && <form className="flex gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); void send('/api/v1/address-regions', 'POST', { name: newRegion }, `${newRegion.trim()} added.`).then((ok) => ok && setNewRegion('')); }}>
      <input className={input} value={newRegion} maxLength={120} onChange={(e) => setNewRegion(e.target.value)} placeholder="New region" aria-label="New region" />
      <button type="submit" disabled={busy || !newRegion.trim()} className={`${small} btn-confirm`}>Add region</button>
    </form>}
  </div>;
}
