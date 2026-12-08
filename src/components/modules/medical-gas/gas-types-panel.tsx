'use client';

// FIX-LIST 2 (owner 2026-12-07): administrators add, rename and switch off the gases the hospital uses
// (before, only buttons for a few common gases existed). Gas types are for the whole organization.
import { useState, type FormEvent } from 'react';
import { DsBadge, DsButton } from '@/components/ui/ds';

type Row = Record<string, unknown>;
type Mutate = (path: string, payload: Row, method?: 'POST' | 'PATCH', success?: string) => Promise<Row | undefined>;
const input = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900';

const btn = 'inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-bold btn-tone';
const CODE = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;

export function GasTypesPanel({ all, canCreate, canUpdate, busy, mutate }: { all: Row[]; canCreate: boolean; canUpdate: boolean; busy: boolean; mutate: Mutate }) {
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [showOff, setShowOff] = useState(false);
  const sorted = [...all].sort((a, b) => Number(b.active) - Number(a.active) || String(a.name).localeCompare(String(b.name)));
  const offCount = sorted.filter((g) => !g.active).length;
  const shown = showOff ? sorted : sorted.filter((g) => g.active);

  function check(name: string, code: string | null, unit: string) {
    if (name.length < 2 || !/[A-Za-z]/.test(name)) return 'Write the gas name, for example Oxygen.';
    if (code !== null && !CODE.test(code)) return 'Code: capital letters, numbers, - or _, for example O2 or N2O (at most 40).';
    if (!unit) return 'Write the unit the gas is counted in, for example L (litres) or kg.';
    return '';
  }
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget; const f = new FormData(form);
    const name = String(f.get('name') ?? '').trim(); const code = String(f.get('code') ?? '').trim().toUpperCase(); const unit = String(f.get('unit') ?? '').trim();
    const issue = check(name, code, unit); setError(issue); if (issue) return;
    if (all.some((g) => String(g.code).toUpperCase() === code)) { setError(`The code ${code} is already used.`); return; }
    void mutate('/api/v1/gas-types', { name, code, unit, active: true }, 'POST', `${name} added.`).then((r) => { if (r) form.reset(); });
  }
  function save(event: FormEvent<HTMLFormElement>, gas: Row) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const name = String(f.get('name') ?? '').trim(); const unit = String(f.get('unit') ?? '').trim();
    const issue = check(name, null, unit); setError(issue); if (issue) return;
    void mutate(`/api/v1/gas-types/${encodeURIComponent(String(gas.id))}`, { name, unit }, 'PATCH', `${name} saved.`).then((r) => { if (r) setEditing(null); });
  }

  return <section aria-labelledby="gas-types-title" className="rounded-xl border border-slate-200 p-4">
    <h3 id="gas-types-title" className="text-base font-bold text-slate-900">Gas types (whole hospital)</h3>
    <p className="mt-1 text-sm text-slate-600">The gases the hospital uses. A gas that is switched off cannot be chosen for new services or cylinders; what was recorded before stays.</p>
    {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">{error}</p>}
    <ul className="mt-3 divide-y divide-slate-100" aria-label="Gas types">
      {shown.length === 0 && <li className="py-2 text-base text-slate-600">{offCount ? 'Every gas type is switched off.' : 'No gas types yet.'}</li>}
      {shown.map((g) => <li key={String(g.id)} className="py-1.5">
        {editing === g.id ? <form onSubmit={(e) => save(e, g)} className="flex flex-wrap items-end gap-2" aria-label={`Edit ${String(g.name)}`}>
          <label className="grid gap-1 text-sm font-semibold text-slate-800">Name<input name="name" defaultValue={String(g.name ?? '')} maxLength={200} className={input} /></label>
          <label className="grid w-28 gap-1 text-sm font-semibold text-slate-800">Unit<input name="unit" defaultValue={String(g.unit ?? '')} maxLength={50} className={input} /></label>
          <button disabled={busy} className={`${btn} btn-primary`}>Save</button>
          <button type="button" onClick={() => { setEditing(null); setError(''); }} className={`${btn} btn-secondary`}>Go back</button>
        </form> : <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-600"><strong className={`text-base ${g.active ? 'text-slate-900' : 'text-slate-500'}`}>{String(g.name)}</strong> · {String(g.code)} · {String(g.unit)}</span>
          {!g.active && <DsBadge tone="neutral">Switched off</DsBadge>}
          {canUpdate && <span className="ml-auto flex gap-2">
            <DsButton size="sm" variant="secondary" disabled={busy} onClick={() => { setEditing(String(g.id)); setError(''); }}>Edit</DsButton>
            <DsButton size="sm" variant="secondary" disabled={busy} onClick={() => void mutate(`/api/v1/gas-types/${encodeURIComponent(String(g.id))}`, { active: !g.active }, 'PATCH', g.active ? `${String(g.name)} switched off.` : `${String(g.name)} switched on.`)}>{g.active ? 'Switch off' : 'Switch on'}</DsButton>
          </span>}
        </div>}
      </li>)}
    </ul>
    {offCount > 0 && <button type="button" aria-pressed={showOff} onClick={() => setShowOff((value) => !value)} className="mt-2 text-sm font-semibold text-blue-700 hover:underline">{showOff ? 'Hide switched off' : `Show switched off (${offCount})`}</button>}
    {canCreate && <form onSubmit={add} aria-label="Add gas type" className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
      <label className="grid gap-1 text-sm font-semibold text-slate-800">Name<input name="name" maxLength={200} placeholder="e.g. Oxygen" className={input} /></label>
      <label className="grid w-32 gap-1 text-sm font-semibold text-slate-800">Code<input name="code" maxLength={40} placeholder="e.g. O2" className={`${input} uppercase`} /></label>
      <label className="grid w-28 gap-1 text-sm font-semibold text-slate-800">Unit<input name="unit" maxLength={50} placeholder="L" className={input} /></label>
      <button disabled={busy} className={`${btn} btn-primary`}>Add gas type</button>
    </form>}
  </section>;
}
