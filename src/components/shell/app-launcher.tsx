'use client';

// App menu (backlog 2026-11-22 item 11): a top-bar button that opens colourful module cards.
// It shows exactly the modules the sidebar shows for this role (same filtered list is passed in),
// has an X close button (Esc and a click outside also close it) and a Log out button.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Icon } from '@/components/ui/icon';
import type { HospitalNavigationSection } from './navigation-config';

// Card colours per section, so related modules share a colour family.
const SECTION_TONES: Record<string, { card: string; icon: string }> = {
  OVERVIEW: { card: 'from-blue-50 to-white border-blue-200 hover:border-blue-400', icon: 'bg-blue-600 text-white' },
  CLINICAL: { card: 'from-emerald-50 to-white border-emerald-200 hover:border-emerald-400', icon: 'bg-emerald-600 text-white' },
  FINANCE: { card: 'from-amber-50 to-white border-amber-200 hover:border-amber-400', icon: 'bg-amber-500 text-white' },
  OPERATIONS: { card: 'from-violet-50 to-white border-violet-200 hover:border-violet-400', icon: 'bg-violet-600 text-white' },
  PEOPLE: { card: 'from-sky-50 to-white border-sky-200 hover:border-sky-400', icon: 'bg-sky-600 text-white' },
  ORGANIZATION: { card: 'from-teal-50 to-white border-teal-200 hover:border-teal-400', icon: 'bg-teal-600 text-white' },
  SYSTEM: { card: 'from-slate-100 to-white border-slate-200 hover:border-slate-400', icon: 'bg-slate-700 text-white' },
};
const DEFAULT_TONE = SECTION_TONES.SYSTEM;
const title = (label: string) => label.charAt(0) + label.slice(1).toLowerCase();

export function AppLauncher({ sections, onSignOut }: { sections: HospitalNavigationSection[]; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const close = () => { setOpen(false); setFilter(''); buttonRef.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); setFilter(''); buttonRef.current?.focus(); } };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = previousOverflow; window.clearTimeout(timer); };
  }, [open]);

  const shown = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return sections
      .map((section) => ({ ...section, items: section.items.filter((item) => words.every((word) => `${item.label} ${section.label}`.toLowerCase().includes(word))) }))
      .filter((section) => section.items.length > 0);
  }, [filter, sections]);
  const total = sections.reduce((sum, section) => sum + section.items.length, 0);

  return <>
    <button ref={buttonRef} type="button" className="hospital-app-launcher" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <Icon name="grid" size={17} /><span>Apps</span>
    </button>
    {open && createPortal(<div className="fixed inset-0 z-[1000] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-3 backdrop-blur-sm sm:p-8" role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="app-launcher-title" className="w-full max-w-5xl rounded-3xl bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-slate-100 p-5 sm:p-6">
          <div><h2 id="app-launcher-title" className="text-2xl font-bold text-slate-950">Your modules</h2><p className="mt-0.5 text-sm text-slate-500">{total} modules you can open with your role.</p></div>
          <button type="button" onClick={close} aria-label="Close app menu" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><Icon name="close" size={20} /></button>
        </header>
        <div className="p-5 sm:p-6">
          <label className="relative block"><span className="sr-only">Find a module</span>
            <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500"><Icon name="search" size={18} /></span>
            <input ref={searchRef} type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Find a module…" className="h-12 w-full rounded-xl border border-slate-300 bg-white pl-11 pr-3 text-base outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" />
          </label>
          <div className="mt-5 space-y-6">
            {shown.map((section) => { const tone = SECTION_TONES[section.label] ?? DEFAULT_TONE; return <section key={section.label} aria-label={title(section.label)}>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-[.14em] text-slate-500">{title(section.label)}</h3>
              <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">{section.items.map((item) => <li key={item.href}>
                <Link href={item.href} onClick={() => { setOpen(false); setFilter(''); }} className={`flex h-full min-h-20 items-center gap-3 rounded-2xl border bg-gradient-to-br p-3 transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 ${tone.card}`}>
                  <span aria-hidden="true" className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl shadow-sm ${tone.icon}`}><Icon name={item.icon} size={20} /></span>
                  <span className="min-w-0 text-sm font-bold leading-snug text-slate-900">{item.label}</span>
                </Link></li>)}</ul>
            </section>; })}
            {shown.length === 0 && <p className="rounded-xl bg-slate-50 p-6 text-center text-base text-slate-600">No module matches &ldquo;{filter}&rdquo;.</p>}
          </div>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 p-5 sm:px-6">
          <button type="button" onClick={close} className="min-h-11 rounded-xl px-4 text-sm font-semibold btn-tone btn-secondary">Close</button>
          <button type="button" onClick={() => { setOpen(false); onSignOut(); }} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold btn-tone btn-danger"><Icon name="logout" size={17} />Log out</button>
        </footer>
      </section>
    </div>, document.body)}
  </>;
}
