'use client';
import { DateField } from '@/components/ui/date-field';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { Icon } from '@/components/ui/icon';
import type { AuditDetail, AuditListItem, AuditRange } from '@/modules/audit/audit.types';
import { humanizeLabel } from '@/lib/labels';

type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type AuditPageData = {
  records: AuditListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  actions: string[];
  entityTypes: string[];
  timeZone: string;
  organization: { name: string };
};

const PAGE_SIZE = 25;

function actionLabel(value: string) {
  return value.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase() || value;
}

function entityLabel(value: string | null) {
  return value ? value.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() : 'Unspecified resource';
}

function dateTime(value: string, timeZone: string, dateStyle: Intl.DateTimeFormatOptions['dateStyle'] = 'medium', timeStyle: Intl.DateTimeFormatOptions['timeStyle'] = 'short') {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value;
  try {
    return new Intl.DateTimeFormat('en-GB', { dateStyle, timeStyle, timeZone }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat('en-GB', { dateStyle, timeStyle, timeZone: 'UTC' }).format(parsed);
  }
}

function actorName(item: AuditListItem) {
  if (!item.actor) return 'No actor recorded';
  return item.actor.name || item.actor.username || item.actor.email || 'Unresolved actor';
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Activity could not be loaded. Please try again.';
}

export function AuditActivity() {
  const shell = useHospitalContext();
  const permissionSet = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canReadAudit = permissionSet.has('audit.read');
  const [query, setQuery] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [range, setRange] = useState<AuditRange>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditPageData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<AuditListItem | null>(null);
  const [actions, setActions] = useState<string[]>([]);
  const [entityTypes, setEntityTypes] = useState<string[]>([]);
  const facetsLoaded = useRef(false);
  const lastTrigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!shell?.token || !canReadAudit) return;
    if (range === 'custom' && (!from || !to)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const load = async () => {
        setBusy(true);
        setError('');
        const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), range });
        const includeFacets = !facetsLoaded.current;
        if (includeFacets) params.set('includeFacets', 'true');
        if (query.trim()) params.set('q', query.trim());
        if (action) params.set('action', action);
        if (entityType) params.set('entityType', entityType);
        if (range === 'custom') {
          params.set('from', from);
          params.set('to', to);
        }
        try {
          const response = await fetch(`/api/v1/audit?${params.toString()}`, {
            headers: { Authorization: `Bearer ${shell.token}` },
            cache: 'no-store',
            signal: controller.signal,
          });
          const envelope = await response.json() as Envelope<AuditPageData>;
          if (response.status === 403) throw new Error('Access to audit activity is restricted for your account.');
          if (!response.ok || !envelope.success || !envelope.data) throw new Error(envelope.error?.message || 'Activity could not be loaded. Please try again.');
          if (includeFacets) {
            setActions(envelope.data.actions);
            setEntityTypes(envelope.data.entityTypes);
            facetsLoaded.current = true;
          }
          setData(envelope.data);
        } catch (cause) {
          if (cause instanceof DOMException && cause.name === 'AbortError') return;
          setError(errorMessage(cause));
          setData(null);
        } finally {
          if (!controller.signal.aborted) setBusy(false);
        }
      };
      void load();
    }, query.trim() ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [shell?.token, canReadAudit, query, action, entityType, range, from, to, page, reload]);

  const resetFilters = useCallback(() => {
    setBusy(true);
    setQuery('');
    setAction('');
    setEntityType('');
    setRange('all');
    setFrom('');
    setTo('');
    setPage(1);
  }, []);
  const handleCloseDetails = useCallback(() => closeDetails(setSelected, lastTrigger), []);

  const setFilter = (change: () => void) => {
    setBusy(true);
    change();
    setPage(1);
  };

  if (!shell) return <section className="module-view audit-page"><div className="module-panel module-skeleton" aria-label="Loading audit activity"><div className="module-skeleton-row"><i/><i/><i/><i/></div></div></section>;

  return <section className="module-view audit-page" aria-labelledby="audit-title">
    <div className="audit-heading">
      <div>
        <div className="eyebrow"><span className="live-dot"/> ORGANIZATION RECORD</div>
        <h1 id="audit-title">Audit Activity</h1>
        <p>Review recorded actions across {shell.context.organizationName}.</p>
      </div>
      {canReadAudit && <button className="audit-refresh" type="button" onClick={() => { facetsLoaded.current = false; setBusy(true); setReload((value) => value + 1); }} disabled={busy} aria-label="Refresh audit activity"><Icon name="clock" size={16}/><span>Refresh</span></button>}
    </div>

    {!canReadAudit ? <div className="module-panel module-unavailable" role="status"><div className="empty-symbol"><Icon name="shield" size={21}/></div><strong>Audit access is restricted</strong><span>Your role does not include audit.read, so organization activity cannot be opened.</span></div> : <>
      <div className="audit-filters" aria-label="Audit activity filters">
        <label className="audit-search"><Icon name="search" size={17}/><span className="sr-only">Search activity</span><input value={query} onChange={(event) => setFilter(() => setQuery(event.target.value))} placeholder="Search actor, action, resource, ID, or reason" maxLength={160}/>{query && <button type="button" onClick={() => setFilter(() => setQuery(''))} aria-label="Clear search">×</button>}</label>
        <label><span>Action</span><select value={action} onChange={(event) => setFilter(() => setAction(event.target.value))}><option value="">All actions</option>{actions.map((item) => <option value={item} key={item}>{actionLabel(item)}</option>)}</select></label>
        <label><span>Resource</span><select value={entityType} onChange={(event) => setFilter(() => setEntityType(event.target.value))}><option value="">All resources</option>{entityTypes.map((item) => <option value={item} key={item}>{entityLabel(item)}</option>)}</select></label>
        <label><span>Date range</span><select value={range} onChange={(event) => setFilter(() => {
          const next = event.target.value as AuditRange;
          setRange(next);
          if (next === 'custom') { setFrom(''); setTo(''); setData(null); setBusy(false); setError(''); }
          else { setFrom(''); setTo(''); }
        })}>
          <option value="all">All time</option><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="last7">Last 7 days</option><option value="last30">Last 30 days</option><option value="custom">Custom range</option>
        </select></label>
        {range === 'custom' && <div className="audit-custom-dates"><label><span>From</span><DateField aria-label="Start date" value={from} onChange={(nextDate) => { const value = nextDate; setFrom(value); setData(null); setError(''); setBusy(Boolean(value && to)); setPage(1); }} /></label><label><span>To</span><DateField aria-label="End date" value={to} min={from || undefined} onChange={(nextDate) => { const value = nextDate; setTo(value); setData(null); setError(''); setBusy(Boolean(from && value)); setPage(1); }} /></label></div>}
        {(query || action || entityType || range !== 'all') && <button className="audit-clear" type="button" onClick={resetFilters}>Clear filters</button>}
      </div>

      {range === 'custom' && (!from || !to) && <p className="audit-filter-hint">Choose a start and end date to apply the custom range.</p>}
      {error ? <div className="module-panel audit-state audit-error" role="alert"><span className="audit-state-icon"><Icon name="shield" size={19}/></span><strong>{error.includes('restricted') ? 'Audit access is restricted' : 'Activity couldn’t be loaded'}</strong><p>{error}</p>{!error.includes('restricted') && <button type="button" className="audit-primary-button btn-tone btn-secondary" onClick={() => { setBusy(true); setReload((value) => value + 1); }}>Try again</button>}</div>
      : busy && !data ? <AuditSkeleton/>
      : range === 'custom' && (!from || !to) ? <div className="module-panel module-empty audit-empty"><div className="empty-symbol"><Icon name="calendar" size={21}/></div><strong>Select a date range</strong><span>Choose both dates to load matching organization activity.</span></div>
      : data && data.total === 0 ? <div className="module-panel module-empty audit-empty"><div className="empty-symbol"><Icon name="clock" size={21}/></div><strong>{hasFilters(query, action, entityType, range) ? 'No matching activity' : 'No activity yet'}</strong><span>{hasFilters(query, action, entityType, range) ? 'Try changing or clearing your filters.' : 'Recorded actions will appear here as work is carried out in this organization.'}</span></div>
      : <>
        <div className="audit-results-line"><span>{data ? `${data.total.toLocaleString()} ${data.total === 1 ? 'event' : 'events'}` : 'Loading activity'}{data?.timeZone ? <small>Times shown in {data.timeZone}</small> : null}</span>{busy && <span className="audit-updating" role="status">Updating…</span>}</div>
        <div className="module-panel audit-panel">
          {busy && data && <div className="audit-progress" aria-label="Updating activity"><i/></div>}
          {data && <>
            <div className="audit-table-wrap"><table className="audit-table"><thead><tr><th scope="col">Date &amp; time</th><th scope="col">Actor</th><th scope="col">Action</th><th scope="col">Resource</th><th scope="col"><span className="sr-only">Details</span></th></tr></thead><tbody>
              {data.records.map((item) => <tr key={item.id}>
                <td><time dateTime={item.occurredAt}>{dateTime(item.occurredAt, data.timeZone, 'medium', 'short')}</time></td>
                <td><strong className="audit-actor">{actorName(item)}</strong>{item.actor?.email && item.actor.name && <span className="audit-secondary">{item.actor.email}</span>}{item.actor?.username && item.actor.username !== item.actor.name && <span className="audit-secondary">@{item.actor.username}</span>}</td>
                <td><span className={`audit-action${actionTone(item.action)}`}>{actionLabel(item.action)}</span><span className="audit-secondary audit-raw-action">{item.action}</span></td>
                <td><strong className="audit-resource">{entityLabel(item.entityType)}</strong><span className="audit-secondary audit-entity-id">{item.entityId ? `ID ${item.entityId}` : 'No entity ID recorded'}</span></td>
                <td className="audit-open-cell"><button type="button" className="audit-open" onClick={(event) => openDetails(item, event.currentTarget, setSelected, lastTrigger)} aria-label={`View details for ${actionLabel(item.action)}`}>View details <Icon name="arrow" size={14}/></button></td>
              </tr>)}
              {!data.records.length && <tr><td colSpan={5} className="audit-no-page-results">No events on this page.</td></tr>}
            </tbody></table></div>
            <div className="audit-mobile-list">{data.records.map((item) => <button key={item.id} type="button" className="audit-mobile-card" onClick={(event) => openDetails(item, event.currentTarget, setSelected, lastTrigger)}>
              <span className="audit-mobile-top"><span className="audit-mobile-actor">{actorName(item)}</span><time dateTime={item.occurredAt}>{dateTime(item.occurredAt, data.timeZone, 'short', 'short')}</time></span>
              <span className="audit-mobile-action">{actionLabel(item.action)} <span>·</span> {entityLabel(item.entityType)}</span>
              {item.entityId && <span className="audit-mobile-id">ID {item.entityId}</span>}
              <span className="audit-mobile-view">View event <Icon name="arrow" size={13}/></span>
            </button>)}</div>
            <div className="audit-pagination"><span>Showing {data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1}–{Math.min(data.page * data.pageSize, data.total)} of {data.total.toLocaleString()}</span><div><button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={busy || data.page <= 1}>Previous</button><span>Page {data.page}{data.totalPages ? ` of ${data.totalPages}` : ''}</span><button type="button" onClick={() => setPage((current) => current + 1)} disabled={busy || data.page >= data.totalPages}>Next</button></div></div>
          </>}
        </div>
      </>}
    </>}
    {selected && <AuditDetailPanel item={selected} token={shell.token} onClose={handleCloseDetails}/>}
  </section>;
}

function openDetails(item: AuditListItem, trigger: HTMLElement, setSelected: (item: AuditListItem) => void, lastTrigger: { current: HTMLElement | null }) {
  lastTrigger.current = trigger;
  setSelected(item);
}

function closeDetails(setSelected: (item: AuditListItem | null) => void, lastTrigger: { current: HTMLElement | null }) {
  setSelected(null);
  window.requestAnimationFrame(() => lastTrigger.current?.focus());
}

function hasFilters(query: string, action: string, entity: string, range: AuditRange) {
  return Boolean(query || action || entity || range !== 'all');
}

function actionTone(action: string) {
  const value = action.toLowerCase();
  if (value.includes('cancel') || value.includes('delete') || value.includes('remove')) return ' is-warning';
  if (value.includes('create') || value.includes('register') || value.includes('assign')) return ' is-positive';
  return '';
}

function AuditSkeleton() {
  return <div className="module-panel audit-loading" aria-label="Loading audit activity" aria-busy="true"><div className="audit-skeleton-head"><i/><i/><i/><i/></div>{Array.from({ length: 8 }, (_, index) => <div className="audit-skeleton-row" key={index}><i/><i/><i/><i/><i/></div>)}</div>;
}

function AuditDetailPanel({ item, token, onClose }: { item: AuditListItem; token: string; onClose: () => void }) {
  const [detail, setDetail] = useState<AuditDetail | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const panel = useRef<HTMLElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setBusy(true);
      setError('');
      try {
        const response = await fetch(`/api/v1/audit/${encodeURIComponent(item.id)}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal });
        const envelope = await response.json() as Envelope<AuditDetail>;
        if (!response.ok || !envelope.success || !envelope.data) throw new Error(envelope.error?.message || 'This event could not be opened.');
        setDetail(envelope.data);
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setError(errorMessage(cause));
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    };
    void load();
    closeButton.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab' && panel.current) {
        const focusable = panel.current.querySelectorAll<HTMLElement>('button:not([disabled]),a[href], [tabindex="0"]');
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      controller.abort();
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [item.id, token, onClose, reload]);

  return <div className="audit-drawer-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={panel} className="audit-drawer" role="dialog" aria-modal="true" aria-labelledby="audit-detail-title" tabIndex={-1}>
      <div className="audit-drawer-header"><div><span className="audit-detail-kicker">AUDIT EVENT</span><h2 id="audit-detail-title">Event details</h2></div><button type="button" className="audit-drawer-close" onClick={onClose} ref={closeButton} aria-label="Close event details">×</button></div>
      {busy ? <div className="audit-detail-loading" aria-label="Loading event details"><i/><i/><i/><i/></div> : error ? <div className="audit-detail-error" role="alert"><strong>Event details couldn’t be loaded</strong><p>{error}</p><button className="audit-primary-button btn-tone btn-secondary" type="button" onClick={() => setReload((value) => value + 1)}>Try again</button></div> : detail && <div className="audit-drawer-content">
        <div className="audit-detail-event"><span className={`audit-action${actionTone(detail.action)}`}>{actionLabel(detail.action)}</span><strong>{entityLabel(detail.entityType)}</strong></div>
        <dl className="audit-detail-grid">
          <DetailField label="Date & time"><time dateTime={detail.occurredAt}>{dateTime(detail.occurredAt, detail.timeZone, 'full', 'long')}</time><small>{detail.timeZone}</small></DetailField>
          <DetailField label="Actor">{actorName(detail)}</DetailField>
          {detail.actor?.username && <DetailField label="Username">@{detail.actor.username}</DetailField>}
          {detail.actor?.email && <DetailField label="Email">{detail.actor.email}</DetailField>}
          <DetailField label="Action"><code>{detail.action}</code></DetailField>
          <DetailField label="Resource">{entityLabel(detail.entityType)}</DetailField>
          {detail.entityId && <DetailField label="Entity ID"><code>{detail.entityId}</code></DetailField>}
          <DetailField label="Organization">{detail.organizationName}</DetailField>
          {detail.patientId && <DetailField label="Patient reference"><code>{detail.patientId}</code></DetailField>}
          {detail.encounterId && <DetailField label="Encounter reference"><code>{detail.encounterId}</code></DetailField>}
          {detail.ipAddress && <DetailField label="IP address"><code>{detail.ipAddress}</code></DetailField>}
          {detail.requestId && <DetailField label="Request ID"><code>{detail.requestId}</code></DetailField>}
          {detail.userAgent && <DetailField label="User agent">{detail.userAgent}</DetailField>}
        </dl>
        {detail.reason && <section className="audit-detail-section"><h3>Reason</h3><p className="audit-reason">{detail.reason}</p></section>}
        {(detail.oldValues !== null || detail.newValues !== null) && <section className="audit-detail-section"><h3>Recorded changes</h3><div className="audit-changes">{detail.oldValues !== null && <div><h4>Before</h4><AuditValue value={detail.oldValues}/></div>}{detail.newValues !== null && <div><h4>After</h4><AuditValue value={detail.newValues}/></div>}</div></section>}
        {detail.href && <Link className="audit-record-link" href={detail.href} onClick={onClose}>Open related record <Icon name="arrow" size={15}/></Link>}
      </div>}
    </section>
  </div>;
}

function DetailField({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="audit-detail-field"><dt>{label}</dt><dd>{children}</dd></div>;
}

function AuditValue({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || value === undefined) return <span className="audit-value-muted">Not recorded</span>;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return <span className={typeof value === 'string' && value === '[REDACTED]' ? 'audit-redacted' : ''}>{String(value)}</span>;
  if (Array.isArray(value)) return value.length ? <ul className="audit-value-list">{value.map((entry, index) => <li key={index}><AuditValue value={entry} depth={depth + 1}/></li>)}</ul> : <span className="audit-value-muted">No values</span>;
  if (typeof value === 'object' && depth < 5) {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length ? <dl className="audit-value-object">{entries.map(([key, entry]) => <div key={key}><dt title={key}>{humanizeLabel(key)}</dt><dd><AuditValue value={entry} depth={depth + 1}/></dd></div>)}</dl> : <span className="audit-value-muted">No values</span>;
  }
  return <span className="audit-value-muted">Structured value</span>;
}
