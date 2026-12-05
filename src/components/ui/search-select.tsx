'use client';

// A dropdown you can type in to search (hand test note 43). Only a listed choice can be picked; an
// empty choice clears it. Arrow keys, Enter and Escape work like in a normal dropdown.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useFloating } from '@/components/ui/use-floating';

export type SearchOption = { value: string; label: string; hint?: string };

export function SearchSelect({ label, options, value, onChange, emptyLabel = 'All', loading, error, disabled }: { label: string; options: SearchOption[]; value: string; onChange: (value: string) => void; emptyLabel?: string; loading?: boolean; error?: string; disabled?: boolean }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [at, setAt] = useState(0);
  const chosen = options.find((o) => o.value === value)?.label ?? value;
  const words = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = options.filter((o) => words.every((w) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(w)));
  const list: SearchOption[] = words.length ? found : [{ value: '', label: emptyLabel }, ...found];
  const active = Math.min(at, Math.max(list.length - 1, 0));
  const closeList = useCallback(() => { setOpen(false); setTerm(''); }, []);
  const floating = useFloating(box, open, closeList, 280, 'left', true);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) { setOpen(false); setTerm(''); } };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  useEffect(() => { if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, id, open]);

  const show = () => { if (!disabled) { setOpen(true); setTerm(''); setAt(0); } };
  const pick = (option?: SearchOption) => { if (!option) return; onChange(option.value); setOpen(false); setTerm(''); };

  return <div ref={box} className="relative min-w-0">
    <label htmlFor={id} className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600">{label}</label>
    <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && list.length ? `${id}-${active}` : undefined} autoComplete="off" disabled={disabled}
      className="min-h-11 w-full rounded-xl border border-slate-300 bg-white py-2 pl-3 pr-9 text-sm text-slate-900 shadow-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100"
      value={open ? term : chosen} placeholder={open ? (chosen || 'Type to search') : emptyLabel}
      onFocus={show} onClick={() => { if (!open) show(); }} onChange={(event) => { setTerm(event.target.value); setAt(0); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') { event.preventDefault(); if (open) setAt(Math.min(active + 1, list.length - 1)); else show(); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); setAt(Math.max(active - 1, 0)); }
        else if (event.key === 'Enter' && open) { event.preventDefault(); pick(list[active]); }
        else if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); setTerm(''); }
        else if (event.key === 'Tab') { setOpen(false); setTerm(''); }
      }} />
    <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 text-xs text-slate-600">▾</span>
    {open && <ul id={`${id}-list`} role="listbox" aria-label={label} data-floating-panel="" style={{ ...floating, maxHeight: Math.min(Number(floating.maxHeight) || 256, 256) }} className="overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
      {loading ? <li className="px-3 py-2 text-sm text-slate-600">Loading…</li>
        : error ? <li role="alert" className="px-3 py-2 text-sm text-rose-800">{error}</li>
        : list.length === 0 ? <li className="px-3 py-2 text-sm text-slate-600">Nothing found.</li>
        : list.map((option, index) => <li key={option.value || 'empty'} id={`${id}-${index}`} role="option" aria-selected={option.value === value} onMouseDown={(event) => { event.preventDefault(); pick(option); }} onMouseEnter={() => setAt(index)}
          className={`cursor-pointer px-3 py-2 text-sm ${index === active ? 'bg-emerald-50' : ''} ${option.value === value ? 'font-bold' : ''} text-slate-900`}>{option.label}{option.hint && <span className="block text-xs font-normal text-slate-600">{option.hint}</span>}</li>)}
    </ul>}
  </div>;
}
