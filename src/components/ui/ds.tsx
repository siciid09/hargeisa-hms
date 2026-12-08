'use client';

// Hargeisa Group Hospital design system components (backlog 2026-11-22c item 4). Styles: src/app/ds.css.
// Wrap a page in <DsPage area="…"> and build it from these pieces so every module looks the same.
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { hospitalNavigation } from '@/components/shell/navigation-config';
import { Icon } from '@/components/ui/icon';
import { statusLabel, statusTone } from '@/lib/status-tone';

export type DsArea = 'overview' | 'clinical' | 'finance' | 'operations' | 'people' | 'organization' | 'system';

const SECTION_AREA: Record<string, DsArea> = { OVERVIEW: 'overview', CLINICAL: 'clinical', FINANCE: 'finance', OPERATIONS: 'operations', PEOPLE: 'people', ORGANIZATION: 'organization', SYSTEM: 'system' };
/** The sidebar entry for the current page (longest matching href): its area colour and icon. */
export function useNavPlace(): { area: DsArea; icon: string } {
  const path = usePathname() ?? '';
  let best: { href: string; area: DsArea; icon: string } | null = null;
  for (const section of hospitalNavigation) for (const item of section.items) {
    const href = item.href.split('?')[0];
    if ((path === href || path.startsWith(href + '/')) && (!best || href.length > best.href.length)) best = { href, area: SECTION_AREA[section.label] ?? 'overview', icon: item.icon };
  }
  return best ?? { area: 'overview', icon: 'grid' };
}

/** Page root: sets the area colour and the design-system typeface. area="auto" follows the sidebar. */
export function DsPage({ area, children, label, className = '', ...rest }: HTMLAttributes<HTMLElement> & { area: DsArea | 'auto'; children: ReactNode; label?: string }) {
  const place = useNavPlace();
  return <main {...rest} className={`ds ${className}`.trim()} data-area={area === 'auto' ? place.area : area} aria-label={label ?? rest['aria-label']}>{children}</main>;
}

/** Area header band: the coloured opening of every page. */
export function DsPageHeader({ title, description, icon, mark, actions, meta, titleId, label }: { title: ReactNode; description?: ReactNode; icon?: string; /** Shown in the icon tile instead of an icon, e.g. a person's initials. */ mark?: ReactNode; actions?: ReactNode; meta?: ReactNode; titleId?: string; label?: string }) {
  const place = useNavPlace();
  if (icon === 'auto') icon = place.icon;
  return <section className="ds-band" aria-label={label ?? (typeof title === 'string' ? title : undefined)}>
    <div className="ds-band-title">
      {mark ? <span className="ds-band-icon ds-band-mark" aria-hidden="true">{mark}</span> : icon && <span className="ds-band-icon" aria-hidden="true"><Icon name={icon} size={26} /></span>}
      <div className="min-w-0"><h1 id={titleId}>{title}</h1>{description && <p>{description}</p>}{meta && <div className="ds-band-meta">{meta}</div>}</div>
    </div>
    {actions && <div className="ds-band-actions">{actions}</div>}
  </section>;
}

/** Sub-header: breadcrumbs on the left, filters or tabs on the right. */
export function DsSubHeader({ crumbs, children }: { crumbs?: { label: string; href?: string }[]; children?: ReactNode }) {
  return <div className="ds-subheader">
    {crumbs && <nav aria-label="Breadcrumb"><ol className="ds-crumbs">{crumbs.map((c, i) => <li key={c.label} className="flex items-center gap-1.5">
      {i > 0 && <span aria-hidden="true">/</span>}
      {c.href && i < crumbs.length - 1 ? <Link href={c.href}>{c.label}</Link> : <span aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>}
    </li>)}</ol></nav>}
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </div>;
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'on-band' | 'on-band-outline';
const btnClass = (variant: Variant, size: 'sm' | 'md' | 'lg' = 'md') => `ds-btn ds-btn-${variant}${size === 'md' ? '' : ` ds-btn-${size}`}`;

export function DsButton({ variant = 'primary', size = 'md', icon, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: string }) {
  return <button type="button" {...props} className={`${btnClass(variant, size)} ${className}`}>{icon && <Icon name={icon} size={size === 'sm' ? 15 : 17} />}{children}</button>;
}

export function DsLinkButton({ href, variant = 'primary', size = 'md', icon, children, className = '' }: { href: string; variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: string; children: ReactNode; className?: string }) {
  return <Link href={href} className={`${btnClass(variant, size)} ${className}`}>{icon && <Icon name={icon} size={size === 'sm' ? 15 : 17} />}{children}</Link>;
}

/** The big, obvious search box. Results should update as the person types. */
export function DsSearch({ value, onChange, label, placeholder, hint, onClear, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { value: string; onChange: (value: string) => void; label: string; hint?: string; onClear?: () => void }) {
  return <div>
    <label className="ds-search"><span className="sr-only">{label}</span>
      <Icon name="search" size={22} />
      <input type="search" {...props} value={value} placeholder={placeholder} aria-label={label} onChange={(e) => onChange(e.target.value)} />
      {value && <button type="button" className="ds-search-clear" aria-label="Clear search" onClick={() => (onClear ? onClear() : onChange(''))}><Icon name="close" size={18} /></button>}
    </label>
    {hint && <p className="ds-search-hint">{hint}</p>}
  </div>;
}

export function DsTabs<T extends string>({ tabs, value, onChange, label }: { tabs: { value: T; label: string; count?: number }[]; value: T; onChange: (value: T) => void; label: string }) {
  return <div role="tablist" aria-label={label} className="ds-tabs">{tabs.map((t) => <button key={t.value} role="tab" type="button" aria-selected={value === t.value} onClick={() => onChange(t.value)}>
    {t.label}{t.count !== undefined && <span className="ds-tab-count">{t.count}</span>}
  </button>)}</div>;
}

export function DsChips<T extends string>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (value: T) => void; label: string }) {
  return <div role="group" aria-label={label} className="ds-chips">{options.map((o) => <button key={o.value} type="button" className="ds-chip" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>;
}

export function DsField({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="ds-field"><span>{label}</span>{children}{hint && <small className="font-normal text-[13px] text-[var(--ds-ink-3)]">{hint}</small>}</label>;
}

export function DsPanel({ title, description, actions, children, flush, label }: { title?: string; description?: string; actions?: ReactNode; children: ReactNode; flush?: boolean; label?: string }) {
  return <section className="ds-panel" aria-label={label ?? title}>
    {(title || actions) && <div className="ds-panel-head"><div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</div>}
    {flush ? children : <div className="ds-panel-body">{children}</div>}
  </section>;
}

export type DsTone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';
export function DsBadge({ tone = 'neutral', dot, children }: { tone?: DsTone; dot?: boolean; children: ReactNode }) {
  return <span className={`ds-badge ds-badge-${tone}${dot ? ' ds-badge-dot' : ''}`}>{children}</span>;
}

/** The status badge: the colour follows the status word (A9). */
export function DsStatusBadge({ status, children }: { status: string | null | undefined; children?: ReactNode }) {
  return <DsBadge tone={statusTone(status)}>{children ?? statusLabel(status)}</DsBadge>;
}

export function DsAlert({ tone, title, children }: { tone: 'error' | 'warning' | 'info' | 'success'; title?: string; children?: ReactNode }) {
  return <div role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'} className={`ds-alert ds-alert-${tone}`}><div>{title && <strong>{title}</strong>}{children}</div></div>;
}

export function DsEmpty({ icon = 'list', title, children, action }: { icon?: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="ds-empty"><span className="ds-empty-mark" aria-hidden="true"><Icon name={icon} size={26} /></span><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}

export function DsSkeletonRows({ rows = 5, label = 'Loading' }: { rows?: number; label?: string }) {
  return <div aria-label={label} role="status" className="grid gap-4 p-5">{Array.from({ length: rows }, (_, i) => <div key={i} className="grid grid-cols-[44px_1fr_120px] items-center gap-4">
    <span className="ds-skeleton" style={{ height: 44, borderRadius: 12 }} /><span className="grid gap-2"><span className="ds-skeleton" style={{ width: `${60 - (i % 3) * 12}%` }} /><span className="ds-skeleton" style={{ width: '35%', height: 10 }} /></span><span className="ds-skeleton" style={{ height: 34, borderRadius: 10 }} />
  </div>)}</div>;
}

/** Numbers that matter for the page, in one strip. */
export function DsStats({ items, label }: { items: { label: string; value: ReactNode }[]; label: string }) {
  return <dl className="ds-stats" aria-label={label}>{items.map((s) => <div key={s.label} className="ds-stat"><dt>{s.label}</dt><dd>{s.value}</dd></div>)}</dl>;
}

/** Details over the page from the right (render inside DsPage). Esc or a click outside closes it. */
export function DsDrawer({ title, subtitle, onClose, children, label, footer }: { title: string; subtitle?: ReactNode; onClose: () => void; children: ReactNode; label?: string; /** Action buttons, kept at the bottom. */ footer?: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="ds-drawer-scrim" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <aside className="ds-drawer" role="dialog" aria-modal="true" aria-label={label ?? title}>
      <div className="ds-drawer-head"><div className="min-w-0"><h2>{title}</h2>{subtitle && <div className="mt-1 text-sm text-[var(--ds-ink-3)]">{subtitle}</div>}</div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[var(--ds-line)] hover:bg-[var(--ds-paper)]"><Icon name="close" size={18} /></button></div>
      <div className="ds-drawer-body">{children}</div>
      {footer && <div className="ds-drawer-foot">{footer}</div>}
    </aside>
  </div>;
}

/** Details inside a drawer, in two columns (A8). */
export function DsDetailGrid({ items }: { items: { label: string; value: ReactNode; wide?: boolean }[] }) {
  return <dl className="ds-detail-grid">{items.map((item) => <div key={item.label} data-wide={item.wide ? '' : undefined}><dt>{item.label}</dt><dd>{item.value ?? '—'}</dd></div>)}</dl>;
}

/** Filter card (A4, A5): the search applies 300 ms after typing stops; other filters apply on change. */
export function DsFilterBar({ search, onSearch, searchLabel = 'Search', placeholder, children, count, onClear }: {
  search?: string; onSearch?: (value: string) => void; searchLabel?: string; placeholder?: string; children?: ReactNode; count?: number; onClear: () => void;
}) {
  const [text, setText] = useState(search ?? '');
  const [seen, setSeen] = useState(search ?? '');
  // The page changed the search itself (Clear filters, a tile): show that value.
  if ((search ?? '') !== seen) { setSeen(search ?? ''); setText(search ?? ''); }
  const apply = useRef(onSearch);
  useEffect(() => { apply.current = onSearch; });
  useEffect(() => {
    if (text === (search ?? '')) return;
    const timer = setTimeout(() => apply.current?.(text), 300);
    return () => clearTimeout(timer);
  }, [text, search]);
  return <section className="ds-filterbar" aria-label="Filters">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
      {onSearch && <label className="ds-field sm:col-span-2"><span>{searchLabel}</span><input type="search" className="ds-input" value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} /></label>}
      {children}
    </div>
    <div className="ds-filterbar-foot">
      {count !== undefined && <span role="status">{count} {count === 1 ? 'record' : 'records'}</span>}
      <button type="button" className="ds-filterbar-clear" onClick={() => { setText(''); onClear(); }}>Clear filters</button>
    </div>
  </section>;
}

/** Summary tiles (A6): a click sets the matching filter. */
export function DsKpiTiles({ items, label }: { items: { label: string; value: ReactNode; tone: 'bad' | 'warn' | 'info' | 'good' | 'neutral'; onClick?: () => void; active?: boolean }[]; label: string }) {
  return <section className="ds-kpis" aria-label={label}>{items.map((item) => <button key={item.label} type="button" className="ds-kpi" data-tone={item.tone} aria-pressed={item.onClick ? Boolean(item.active) : undefined} disabled={!item.onClick} onClick={item.onClick}>
    <strong>{item.value}</strong><span>{item.label}</span>
  </button>)}</section>;
}

/** List row (A7): coloured left edge, name and badge, one line of details, main action on the right. */
export function DsListRow({ tone = 'neutral', title, badge, meta = [], action, onOpen }: { tone?: DsRail; title: ReactNode; badge?: ReactNode; meta?: ReactNode[]; action?: ReactNode; onOpen?: () => void }) {
  const details = meta.filter(Boolean);
  return <article className="ds-listrow" data-rail={tone}>
    <div className="min-w-0">
      <div className="ds-listrow-head">{onOpen ? <button type="button" className="ds-listrow-title ds-listrow-open" onClick={onOpen}>{title}</button> : <p className="ds-listrow-title">{title}</p>}{badge}</div>
      {details.length > 0 && <p className="ds-listrow-meta">{details.map((detail, i) => <span key={i}>{i > 0 && ' · '}{detail}</span>)}</p>}
    </div>
    {action && <div className="ds-listrow-action">{action}</div>}
  </article>;
}

export function initialsOf(name: string) {
  return name.split(/\s+/).filter(Boolean).map((p) => p.replace(/^TEST-/i, '')).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
}

/** Day 3 design (notes 113, 135, 119, 122, 144, 147): one case card for every work item. The rail on the left
 *  carries the meaning (red: emergency or overdue, amber: urgent or waiting, green: done, grey: routine). */
export type DsRail = 'bad' | 'warn' | 'good' | 'info' | 'neutral';
export function DsCaseCard({ rail = 'neutral', title, subtitle, badges, meta, children, actions, onOpen, label }: {
  rail?: DsRail; title: ReactNode; subtitle?: ReactNode; badges?: ReactNode; meta?: ReactNode; children?: ReactNode; actions?: ReactNode; onOpen?: () => void; label?: string;
}) {
  return <article className="ds-case" data-rail={rail} aria-label={label}>
    <div className="ds-case-head">
      <div className="min-w-0">
        {onOpen ? <button type="button" className="ds-case-title ds-case-open" onClick={onOpen}>{title}</button> : <p className="ds-case-title">{title}</p>}
        {subtitle && <p className="ds-case-sub">{subtitle}</p>}
      </div>
      {badges && <div className="ds-case-badges">{badges}</div>}
    </div>
    {meta && <p className="ds-case-meta">{meta}</p>}
    {children}
    {actions && <div className="ds-case-actions">{actions}</div>}
  </article>;
}

/** A process shown as steps that can be opened (note 143): each step is a real button with its state. */
export function DsSteps<T extends string>({ steps, value, onChange, label }: { steps: { value: T; title: string; detail: string; state: 'done' | 'next' | 'todo' | 'locked' }[]; value: T; onChange: (value: T) => void; label: string }) {
  return <section aria-label={label} className="ds-steps">{steps.map((s, i) => <button key={s.value} type="button" className="ds-step" data-state={s.state} aria-current={value === s.value ? 'step' : undefined} onClick={() => onChange(s.value)}>
    <span className="ds-step-no" aria-hidden="true">{s.state === 'done' ? '✓' : i + 1}</span>
    <span className="min-w-0"><span className="ds-step-title">{s.title}</span><span className="ds-step-detail">{s.detail}</span>
      <span className="ds-step-state">{s.state === 'done' ? 'Done' : s.state === 'next' ? 'Next step' : s.state === 'locked' ? 'Needs the step before' : 'Not started'}</span></span>
    <span className="ds-step-open" aria-hidden="true">Open ›</span>
  </button>)}</section>;
}

/** Where a piece of work is in its flow (note 113: request → crew → departed → arrived → handed over). */
export function DsFlow({ steps, label }: { steps: { title: string; when?: string | null; done: boolean; current?: boolean }[]; label: string }) {
  return <ol aria-label={label} className="ds-flow">{steps.map((s) => <li key={s.title} data-done={s.done ? '' : undefined} data-current={s.current ? '' : undefined}>
    <span className="ds-flow-dot" aria-hidden="true" /><span className="ds-flow-title">{s.title}</span>{s.when && <span className="ds-flow-when">{s.when}</span>}
  </li>)}</ol>;
}
