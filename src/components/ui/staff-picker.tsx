'use client';

// One staff picker for the whole HMS (hand test note 84). Built for thousands of staff: the server searches
// as you type (name, title or department), so nothing is loaded in advance. Each person shows their role and
// department. People chosen recently on this computer come first (kept in this browser only; the list is a
// convenience, the server still checks every choice). Optional role filter, e.g. roles={['surgeon']}.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useFloating } from '@/components/ui/use-floating';

export type PickedStaff = { id: string; name: string; detail: string };
type Found = PickedStaff & { onDuty?: boolean };

const RECENT_MAX = 6;
const recentKey = (key: string) => `hms-recent-staff:${key}`;
function readRecent(key: string): Found[] {
  try { const v = JSON.parse(localStorage.getItem(recentKey(key)) ?? '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string').slice(0, RECENT_MAX) : []; } catch { return []; }
}
function remember(key: string, person: Found) {
  try { localStorage.setItem(recentKey(key), JSON.stringify([person, ...readRecent(key).filter((x) => x.id !== person.id)].slice(0, RECENT_MAX))); } catch { /* storage may be blocked */ }
}

export function StaffPicker({ token, label, name, value, onChange, roles, recent = 'any', required = false, emptyLabel = 'Type a name, title or department', error, id: idProp, departmentId }: {
  token: string; label: string; name?: string; value: PickedStaff | null; onChange: (person: PickedStaff | null) => void;
  /** Role codes; only people with one of these roles are offered. */
  roles?: string[]; /** Separate recent lists per job, e.g. 'surgeon', 'anaesthetist'. */ recent?: string;
  required?: boolean; emptyLabel?: string; error?: string; id?: string;
  /** Only staff assigned to this department (e.g. a clinic queue's doctors). */ departmentId?: string | null;
}) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [at, setAt] = useState(0);
  const [found, setFound] = useState<{ q: string; rows: Found[]; error: string } | null>(null);
  const [recentList, setRecentList] = useState<Found[]>([]);
  const roleParam = roles?.join(',') ?? '';
  const close = useCallback(() => { setOpen(false); setTerm(''); }, []);
  const floating = useFloating(box, open, close, 320, 'left', true);

  useEffect(() => {
    if (!open) return;
    const q = term.trim();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ limit: '20', ...(q ? { q } : {}), ...(roleParam ? { roles: roleParam } : {}), ...(departmentId ? { departmentId } : {}) });
      fetch(`/api/v1/staff-directory?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
        .then((r) => r.json())
        .then((body: { success?: boolean; data?: Array<{ id: string; name: string; title: string | null; roles?: string[]; departments?: Array<{ name: string }>; onDuty?: boolean }>; error?: { message?: string } }) => {
          if (!body.success || !Array.isArray(body.data)) throw new Error(body.error?.message || 'Staff could not be searched.');
          setFound({ q, error: '', rows: body.data.map((s) => ({ id: s.id, name: s.name, onDuty: s.onDuty, detail: [s.title || s.roles?.[0], s.departments?.[0]?.name].filter(Boolean).join(' · ') })) });
        })
        .catch((cause) => { if (!controller.signal.aborted) setFound({ q, rows: [], error: cause instanceof Error ? cause.message : 'Staff could not be searched.' }); });
    }, q ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, roleParam, term, token, departmentId]);

  const q = term.trim();
  const list = useMemo(() => {
    const rows = found && found.q === q ? found.rows : [];
    if (q) return rows;
    // Nothing typed: recently chosen people first (if they still fit the role filter), then the others.
    const allowed = new Set(rows.map((r) => r.id));
    const recentHere = roles ? recentList.filter((r) => allowed.has(r.id)) : recentList;
    return [...recentHere.map((r) => ({ ...r, recent: true })), ...rows.filter((r) => !recentHere.some((x) => x.id === r.id))];
  }, [found, q, recentList, roles]);
  const active = Math.min(at, Math.max(list.length - 1, 0));
  const searching = open && (!found || found.q !== q);

  function show() { setRecentList(readRecent(recent)); setOpen(true); setTerm(''); setAt(0); }
  function pick(person?: Found) { if (!person) return; remember(recent, person); onChange({ id: person.id, name: person.name, detail: person.detail }); close(); }

  return <div ref={box} className="relative min-w-0">
    <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-slate-800">{label}{required ? '' : <span className="font-normal text-slate-600"> (optional)</span>}</label>
    {name && <input type="hidden" name={name} value={value?.id ?? ''} />}
    <div className="relative">
      <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-invalid={Boolean(error)} aria-activedescendant={open && list.length ? `${id}-${active}` : undefined} autoComplete="off"
        className={`min-h-12 w-full rounded-xl border bg-white py-2 pl-3 pr-16 text-base text-slate-950 outline-none focus:ring-2 focus:ring-emerald-100 ${error ? 'border-rose-600' : 'border-slate-300 focus:border-emerald-700'}`}
        value={open ? term : value ? `${value.name}${value.detail ? ` · ${value.detail}` : ''}` : ''} placeholder={open ? (value?.name ?? emptyLabel) : emptyLabel}
        onFocus={show} onClick={() => { if (!open) show(); }} onChange={(e) => { setTerm(e.target.value); setAt(0); if (!open) setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (open) setAt(Math.min(active + 1, list.length - 1)); else show(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(active - 1, 0)); }
          else if (e.key === 'Enter' && open) { e.preventDefault(); pick(list[active]); }
          else if (e.key === 'Escape' && open) { e.stopPropagation(); close(); }
          else if (e.key === 'Tab') close();
        }} />
      {value && !open && <button type="button" onClick={() => onChange(null)} aria-label={`Clear ${label}`} className="absolute inset-y-0 right-2 my-auto h-8 rounded-lg px-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">Clear</button>}
    </div>
    {error && <p role="alert" className="mt-1 text-sm font-semibold text-rose-800">{error}</p>}
    {open && <ul id={`${id}-list`} role="listbox" aria-label={label} data-floating-panel="" style={floating} className="overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
      {searching && list.length === 0 ? <li className="px-3 py-2.5 text-sm text-slate-600">Searching…</li>
        : found?.error ? <li role="alert" className="px-3 py-2.5 text-sm text-rose-800">{found.error}</li>
        : list.length === 0 ? <li className="px-3 py-2.5 text-sm text-slate-600">{q ? 'Nobody found. Check the spelling, or search by title or department.' : 'Type a name to search.'}</li>
        : list.map((person, index) => <li key={person.id} id={`${id}-${index}`} role="option" aria-selected={person.id === value?.id} onMouseDown={(e) => { e.preventDefault(); pick(person); }} onMouseEnter={() => setAt(index)}
          className={`cursor-pointer px-3 py-2.5 ${index === active ? 'bg-emerald-50' : ''}`}>
          <span className="flex items-center justify-between gap-2"><span className={`text-base text-slate-950 ${person.id === value?.id ? 'font-bold' : 'font-semibold'}`}>{person.name}</span>
            {'recent' in person ? <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">Recent</span> : person.onDuty ? <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">On duty</span> : null}</span>
          {person.detail && <span className="block text-sm text-slate-600">{person.detail}</span>}
        </li>)}
    </ul>}
  </div>;
}
