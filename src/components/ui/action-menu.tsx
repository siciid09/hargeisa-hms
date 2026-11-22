'use client';

// Shared dropdown for "⋯" / Actions / account menus (backlog 2026-11-22 item 9).
// - Opens in a portal with fixed positioning, so no container can clip it; it flips above the
//   button when there is no room below and is kept 8px inside the screen edges.
// - Closes on an outside click, Esc (focus returns to the button), scrolling the page, or choosing.
// - Arrow keys / Home / End move between items; each item has an icon and a label.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Icon } from '@/components/ui/icon';

export type ActionMenuItem = {
  label: string;
  icon?: string;
  href?: string;
  onSelect?: () => void;
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger';
  hidden?: boolean;
  disabled?: boolean;
};

const TONES: Record<NonNullable<ActionMenuItem['tone']>, { text: string; chip: string }> = {
  default: { text: 'text-slate-800', chip: 'bg-slate-100 text-slate-600' },
  primary: { text: 'text-blue-800', chip: 'bg-blue-50 text-blue-700' },
  success: { text: 'text-emerald-800', chip: 'bg-emerald-50 text-emerald-700' },
  warning: { text: 'text-amber-900', chip: 'bg-amber-50 text-amber-700' },
  danger: { text: 'text-rose-700', chip: 'bg-rose-50 text-rose-600' },
};
const GAP = 6;
const EDGE = 8;

export function ActionMenu({ label, items, trigger, triggerClassName, menuLabel, align = 'end' }: {
  /** Accessible name of the button, e.g. "More actions for Amina Ahmed". */
  label: string;
  items: ActionMenuItem[];
  /** Button content; defaults to a three-dots icon. */
  trigger?: ReactNode;
  triggerClassName?: string;
  menuLabel?: string;
  align?: 'start' | 'end';
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const visible = items.filter((item) => !item.hidden);

  const close = useCallback((focusButton = false) => {
    setOpen(false); setPosition(null);
    if (focusButton) buttonRef.current?.focus();
  }, []);

  // Place the menu next to the button, inside the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const button = buttonRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!button || !menu) return;
      const { offsetWidth: width, offsetHeight: height } = menu;
      const below = button.bottom + GAP;
      const top = below + height > window.innerHeight - EDGE && button.top - GAP - height >= EDGE ? button.top - GAP - height : Math.min(below, Math.max(EDGE, window.innerHeight - EDGE - height));
      const preferred = align === 'end' ? button.right - width : button.left;
      const left = Math.min(Math.max(EDGE, preferred), window.innerWidth - EDGE - width);
      setPosition({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [align, open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close(true); } };
    const onScroll = (event: Event) => { if (!menuRef.current?.contains(event.target as Node)) close(); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [close, open]);

  // Focus the first item once placed.
  useEffect(() => {
    if (open && position) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [open, position]);

  function onMenuKey(event: React.KeyboardEvent<HTMLDivElement>) {
    const entries = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    if (!entries.length) return;
    const index = entries.indexOf(document.activeElement as HTMLElement);
    const go = (next: number) => { event.preventDefault(); entries[(next + entries.length) % entries.length].focus(); };
    if (event.key === 'ArrowDown') go(index + 1);
    else if (event.key === 'ArrowUp') go(index - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(entries.length - 1);
    else if (event.key === 'Tab') close();
  }

  if (!visible.length) return null;
  const itemClass = 'flex w-full min-h-11 items-center gap-3 rounded-lg px-2.5 text-left text-sm font-semibold outline-none transition hover:bg-slate-50 focus-visible:bg-slate-100';
  return <>
    <button ref={buttonRef} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open}
      onClick={() => (open ? close() : setOpen(true))}
      className={triggerClassName ?? 'grid h-9 w-9 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600'}>
      {trigger ?? <Icon name="more" size={18} />}
    </button>
    {open && createPortal(<div ref={menuRef} role="menu" aria-label={menuLabel ?? label} onKeyDown={onMenuKey}
      style={{ position: 'fixed', top: position?.top ?? -9999, left: position?.left ?? -9999, visibility: position ? 'visible' : 'hidden' }}
      className="action-menu z-[200] grid min-w-56 max-w-[min(20rem,calc(100vw-16px))] gap-0.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ring-1 ring-slate-900/5">
      {visible.map((item) => {
        const tone = TONES[item.tone ?? 'default'];
        const content = <><span aria-hidden="true" className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${tone.chip}`}><Icon name={item.icon ?? 'arrow'} size={16} /></span><span className="min-w-0 flex-1 truncate">{item.label}</span></>;
        if (item.href && !item.disabled) return <Link key={item.label} role="menuitem" href={item.href} onClick={() => close()} className={`${itemClass} ${tone.text}`}>{content}</Link>;
        return <button key={item.label} type="button" role="menuitem" aria-disabled={item.disabled || undefined} disabled={item.disabled}
          onClick={() => { close(true); item.onSelect?.(); }} className={`${itemClass} ${tone.text} disabled:cursor-not-allowed disabled:opacity-50`}>{content}</button>;
      })}
    </div>, document.body)}
  </>;
}
