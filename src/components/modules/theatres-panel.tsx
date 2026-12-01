'use client';

// Operating theatres (owner decision 2026-11-30): there was no screen to make one, so nothing could be
// scheduled in Surgery without help. A theatre is a location of type "theatre"; switching one off keeps
// its past operations but it can no longer be booked.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { connectionProblem, readAnswer } from '@/lib/answer-problem';

type Theatre = { id: string; name: string; code: string | null; floor: string | null; active: boolean; locationType?: string };
type Draft = { id: string | null; name: string; code: string; floor: string; active: boolean };
const blank: Draft = { id: null, name: '', code: '', floor: '', active: true };
const input = 'block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900';

export function TheatresPanel({ facilityId, facilityName, fetcher, canCreate, canUpdate }: { facilityId: string; facilityName: string; fetcher: (url: string, init?: RequestInit) => Promise<Response>; canCreate: boolean; canUpdate: boolean }) {
  const [theatres, setTheatres] = useState<Theatre[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [showOff, setShowOff] = useState(false);
  const [tick, setTick] = useState(0);

  const call = useCallback(async <T,>(url: string, fallback: string, init?: RequestInit) => readAnswer<T>(await fetcher(url, init).catch((cause) => { throw connectionProblem(cause, fallback); }), fallback), [fetcher]);

  useEffect(() => {
    let live = true;
    call<Theatre[] | { items: Theatre[] }>(`/api/v1/locations?${new URLSearchParams({ facilityId, locationType: 'theatre', page: '1', limit: '100' })}`, 'The theatres could not be loaded.')
      .then((data) => { if (live) { setTheatres((Array.isArray(data) ? data : data.items).filter((t) => !t.locationType || t.locationType === 'theatre').sort((a, b) => a.name.localeCompare(b.name))); setError(''); } })
      .catch((cause) => { if (live) { setTheatres([]); setError(cause instanceof Error ? cause.message : 'The theatres could not be loaded.'); } });
    return () => { live = false; };
  }, [call, facilityId, tick]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const name = draft.name.trim();
    if (name.length < 2) { setFormError('Type the theatre name.'); return; }
    if (theatres?.some((t) => t.id !== draft.id && t.name.trim().toLowerCase() === name.toLowerCase())) { setFormError('A theatre with this name already exists in this facility.'); return; }
    setBusy(true); setFormError(''); setNotice('');
    const fields = { name, code: draft.code.trim() || null, floor: draft.floor.trim() || null, active: draft.active };
    try {
      await call<Theatre>(draft.id ? `/api/v1/locations/${encodeURIComponent(draft.id)}` : '/api/v1/locations', 'The theatre could not be saved.', {
        method: draft.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft.id ? fields : { ...fields, facilityId, locationType: 'theatre' }),
      });
      setNotice(`${name} saved.`); setDraft(null); setTick((n) => n + 1);
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : 'The theatre could not be saved.'); }
    finally { setBusy(false); }
  }

  const shown = (theatres ?? []).filter((t) => showOff || t.active);
  const off = (theatres ?? []).filter((t) => !t.active).length;
  return <section aria-label="Operating theatres" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold text-slate-950">Operating theatres</h2><p className="mt-1 text-sm text-slate-600">{facilityName}. Surgery can only be booked in an active theatre.</p></div>
      {canCreate && <button type="button" onClick={() => { setDraft(blank); setFormError(''); setNotice(''); }} className="min-h-11 rounded-lg px-4 text-sm btn-tone btn-confirm">Add theatre</button>}
    </div>
    {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error} <button type="button" className="font-semibold underline" onClick={() => setTick((n) => n + 1)}>Try again</button></p>}
    {draft && <form aria-label={draft.id ? 'Edit theatre' : 'Add theatre'} noValidate onSubmit={(e) => void save(e)} className="mt-4 grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
      <label className="text-sm font-semibold text-slate-700">Theatre name<input className={`${input} mt-1`} value={draft.name} maxLength={255} autoFocus onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Main theatre 1" /></label>
      <label className="text-sm font-semibold text-slate-700">Code (optional)<input className={`${input} mt-1`} value={draft.code} maxLength={100} onChange={(e) => setDraft({ ...draft, code: e.target.value })} placeholder="e.g. OT-1" /></label>
      <label className="text-sm font-semibold text-slate-700">Floor (optional)<input className={`${input} mt-1`} value={draft.floor} maxLength={255} onChange={(e) => setDraft({ ...draft, floor: e.target.value })} placeholder="e.g. First floor" /></label>
      <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-700 sm:col-span-3"><input type="checkbox" className="h-5 w-5" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> Can be booked (active)</label>
      {formError && <p role="alert" className="text-sm font-semibold text-rose-800 sm:col-span-3">{formError}</p>}
      <div className="flex flex-wrap gap-2 sm:col-span-3"><button type="submit" disabled={busy} className="min-h-11 rounded-lg px-5 text-sm btn-tone btn-confirm">{busy ? 'Saving…' : 'Save theatre'}</button><button type="button" onClick={() => setDraft(null)} className="min-h-11 rounded-lg px-4 text-sm btn-tone btn-secondary">Cancel</button></div>
    </form>}
    {!theatres ? <p role="status" className="mt-4 text-sm text-slate-600">Loading theatres…</p>
      : shown.length === 0 && !error ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">No {showOff ? '' : 'active '}theatre in this facility yet.{canCreate ? ' Press Add theatre.' : ' Ask an administrator.'}</p>
      : <ul className="mt-4 divide-y divide-slate-100">{shown.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0"><p className="text-base font-semibold text-slate-900">{t.name}</p><p className="text-sm text-slate-600">{[t.code, t.floor].filter(Boolean).join(' · ') || 'No code or floor'}</p></div>
        <div className="flex items-center gap-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${t.active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{t.active ? 'Active' : 'Switched off'}</span>
          {canUpdate && <button type="button" aria-label={`Edit ${t.name}`} onClick={() => { setDraft({ id: t.id, name: t.name, code: t.code ?? '', floor: t.floor ?? '', active: t.active }); setFormError(''); setNotice(''); }} className="min-h-10 rounded-lg px-4 text-sm btn-tone btn-secondary">Edit</button>}</div>
      </li>)}</ul>}
    {off > 0 && <label className="mt-3 flex min-h-10 items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" className="h-5 w-5" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show switched off ({off})</label>}
  </section>;
}
