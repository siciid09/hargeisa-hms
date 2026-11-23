'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { createFacilitySchema } from '@/modules/facilities/facility.validation';
import { humanizeLabel } from '@/lib/labels';

type Session = { accessToken?: string | null; refreshToken?: string | null; email?: string | null; displayName?: string | null; account?: { username?: string | null; displayName?: string | null } | null };
type Context = { user: { username: string | null; email: string | null; displayName: string | null } | null; role: { code: string; name: string }; organizationId: string; organizationName: string; permissions: string[] };
type Facility = {
  id: string; organizationId: string; code: string; name: string; facilityType: string | null; phone: string | null; email: string | null;
  addressLine1: string | null; addressLine2: string | null; city: string | null; region: string | null; countryCode: string | null;
  latitude: number | null; longitude: number | null; active: boolean; metadata: Record<string, unknown>; createdAt: string; updatedAt: string;
};
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; page: number; limit: number; totalPages: number }; error?: { message?: string; details?: unknown } };
type FacilityForm = { code: string; name: string; facilityType: string; phone: string; email: string; addressLine1: string; addressLine2: string; city: string; region: string; countryCode: string; latitude: string; longitude: string; active: boolean };

const blankForm: FacilityForm = { code: '', name: '', facilityType: '', phone: '', email: '', addressLine1: '', addressLine2: '', city: '', region: '', countryCode: '', latitude: '', longitude: '', active: true };

type FacilityFormField = Exclude<keyof FacilityForm, 'active'>;
type FacilityFieldErrors = Partial<Record<FacilityFormField, string>>;

class FacilityApiError extends Error {
  constructor(message: string, public readonly details: unknown) {
    super(message);
    this.name = 'FacilityApiError';
  }
}

function mapFacilityIssues(details: unknown): { fields: FacilityFieldErrors; general: string[] } {
  const fieldNames = new Set<FacilityFormField>([
    'code', 'name', 'facilityType', 'phone', 'email', 'addressLine1', 'addressLine2', 'city', 'region', 'countryCode', 'latitude', 'longitude',
  ]);
  const candidate = Array.isArray(details)
    ? details
    : typeof details === 'object' && details !== null && 'issues' in details && Array.isArray(details.issues)
      ? details.issues
      : [];
  const fields: FacilityFieldErrors = {};
  const general: string[] = [];
  for (const issue of candidate) {
    if (typeof issue !== 'object' || issue === null) continue;
    const item = issue as { path?: unknown; message?: unknown };
    if (typeof item.message !== 'string' || !item.message) continue;
    const firstPath = Array.isArray(item.path) ? item.path[0] : undefined;
    if (typeof firstPath === 'string' && fieldNames.has(firstPath as FacilityFormField)) {
      const field = firstPath as FacilityFormField;
      fields[field] = fields[field] ? `${fields[field]} ${item.message}` : item.message;
    } else {
      general.push(item.message);
    }
  }
  return { fields, general: [...new Set(general)] };
}

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let body: Envelope<T>;
  try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !body.success || body.data === undefined) {
    const message = response.status === 401 ? 'Your session has expired. Please sign in again.'
      : response.status === 403 ? (body.error?.message || 'You do not have permission to perform this action.')
        : response.status === 404 ? 'This facility is no longer available in your organization.'
          : response.status === 409 || response.status === 400 || response.status === 422 ? (body.error?.message || 'Review the facility information and try again.')
            : response.status >= 500 ? 'The facility service could not complete the request. Please try again.'
              : (body.error?.message || fallback);
    throw new FacilityApiError(message, body.error?.details);
  }
  return body;
}

function titleCase(value: string) { return humanizeLabel(value, ''); }
function dateLabel(value: string | null | undefined) {
  if (!value) return 'Not provided';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Not provided' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(date);
}
function facilityIcon(type: string | null) { return type?.toLowerCase().includes('hospital') || type?.toLowerCase().includes('clinic') ? 'hospital' : 'building'; }
function numberOrNull(value: string) { if (!value.trim()) return null; const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null; }

export function FacilitiesManagement({ token }: { token: string }) {
  const [session, setSession] = useState<Session>({ accessToken: token });
  const [context, setContext] = useState<Context | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState('');
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [typeOptions, setTypeOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [reload, setReload] = useState(0);
  const [summary, setSummary] = useState<{ total: number; active: number } | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [selected, setSelected] = useState<Facility | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [formFacility, setFormFacility] = useState<Facility | null>(null);
  const [form, setForm] = useState<FacilityForm>(blankForm);
  const [fieldErrors, setFieldErrors] = useState<FacilityFieldErrors>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const facilityDialogRef = useRef<HTMLElement>(null);
  const dialogReturnFocusRef = useRef<HTMLElement | null>(null);
  const dialogFallbackFocusRef = useRef<HTMLElement | null>(null);
  const addFacilityButtonRef = useRef<HTMLButtonElement>(null);
  const [savedMessage, setSavedMessage] = useState('');

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    let auth = session;
    try {
      const stored = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
      if (stored?.accessToken) auth = stored;
    } catch { /* Keep the token supplied by the authenticated module shell. */ }
    const send = (accessToken: string) => {
      const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${accessToken}`);
      return fetch(path, { ...init, headers, cache: 'no-store' });
    };
    let response = await send(auth.accessToken || token);
    if (response.status === 401 && auth.refreshToken) {
      const refreshResponse = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: auth.refreshToken }), cache: 'no-store' });
      const envelope = await readEnvelope<Session>(refreshResponse, 'Your session has expired. Please sign in again.');
      if (!envelope.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      auth = { ...auth, ...envelope.data, refreshToken: envelope.data.refreshToken || auth.refreshToken };
      sessionStorage.setItem('hms-session', JSON.stringify(auth)); setSession(auth);
      response = await send(envelope.data.accessToken);
    }
    return response;
  }, [session, token]);

  const permissions = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const canRead = permissions.has('facilities.read');
  const canCreate = permissions.has('facilities.create');
  const canUpdate = permissions.has('facilities.update');
  const firstRecord = total ? (page - 1) * 10 + 1 : 0;
  const lastRecord = Math.min(page * 10, total);
  const activeTypes = [...new Set(typeOptions)].sort((a, b) => a.localeCompare(b));

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiFetch('/api/v1/auth/context', { signal: controller.signal })
        .then((response) => readEnvelope<Context>(response, 'Your account access could not be loaded.'))
        .then((result) => { if (current && result.data) { setContext(result.data); setContextError(''); } })
        .catch((error: unknown) => { if (current && !(error instanceof DOMException && error.name === 'AbortError')) setContextError(error instanceof Error ? error.message : 'Your account access could not be loaded.'); })
        .finally(() => { if (current) setContextLoading(false); });
    }, 0);
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch]);

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(1); setSearch(searchDraft.trim()); }, 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  useEffect(() => {
    if (!context || !canRead) return;
    let current = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setListError('');
      const params = new URLSearchParams({ page: String(page), limit: '10' });
      if (search) params.set('q', search);
      if (activeFilter) params.set('active', activeFilter);
      if (typeFilter) params.set('facilityType', typeFilter);
      void apiFetch(`/api/v1/facilities?${params}`, { signal: controller.signal })
        .then((response) => readEnvelope<Facility[]>(response, 'Facility records could not be loaded.'))
        .then((result) => {
          if (!current) return;
          const rows = result.data ?? [];
          setFacilities(rows); setTotal(result.meta?.total ?? 0); setTotalPages(result.meta?.totalPages ?? 0);
          setTypeOptions((existing) => [...new Set([...existing, ...rows.map((facility) => facility.facilityType?.trim()).filter((type): type is string => Boolean(type))])]);
        })
        .catch((error: unknown) => { if (!current || (error instanceof DOMException && error.name === 'AbortError')) return; setFacilities([]); setTotal(0); setTotalPages(0); setListError(error instanceof Error ? error.message : 'Facility records could not be loaded.'); })
        .finally(() => { if (current) setLoading(false); });
    }, 0);
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [activeFilter, apiFetch, canRead, context, page, reload, search, typeFilter]);

  useEffect(() => {
    if (!context || !canRead) return;
    let current = true;
    const controller = new AbortController();
    const loadSummary = async () => {
      try {
        const [allResponse, activeResponse] = await Promise.all([
          apiFetch('/api/v1/facilities?page=1&limit=1', { signal: controller.signal }),
          apiFetch('/api/v1/facilities?page=1&limit=1&active=true', { signal: controller.signal }),
        ]);
        const [allResult, activeResult] = await Promise.all([
          readEnvelope<Facility[]>(allResponse, 'Facility totals could not be loaded.'),
          readEnvelope<Facility[]>(activeResponse, 'Active facility totals could not be loaded.'),
        ]);
        if (current) { setSummary({ total: allResult.meta?.total ?? 0, active: activeResult.meta?.total ?? 0 }); setSummaryError(''); }
      } catch (error: unknown) {
        if (current && !(error instanceof DOMException && error.name === 'AbortError')) setSummaryError(error instanceof Error ? error.message : 'Facility totals could not be loaded.');
      }
    };
    void loadSummary();
    return () => { current = false; controller.abort(); };
  }, [apiFetch, canRead, context, reload]);

  useEffect(() => {
    if (!formOpen) return;
    const dialog = facilityDialogRef.current;
    if (!dialog) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.getAttribute('aria-hidden') !== 'true');
    dialog.querySelector<HTMLInputElement>('#facility-name')?.focus();
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const elements = focusable();
      if (!elements.length) { event.preventDefault(); dialog.focus(); return; }
      const first = elements[0];
      const last = elements[elements.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', trapFocus);
    return () => {
      document.removeEventListener('keydown', trapFocus);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [formOpen]);

  async function openFacility(facility: Facility) {
    setSelected(null); setDetailError(''); setDetailLoading(true);
    try {
      const response = await apiFetch(`/api/v1/facilities/${encodeURIComponent(facility.id)}`);
      const result = await readEnvelope<Facility>(response, 'Facility details could not be loaded.');
      setSelected(result.data ?? facility);
    } catch (error: unknown) { setDetailError(error instanceof Error ? error.message : 'Facility details could not be loaded.'); }
    finally { setDetailLoading(false); }
  }

  function rememberFormFocus(fallbackTarget: HTMLElement | null = null) {
    dialogReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogFallbackFocusRef.current = fallbackTarget;
  }

  function closeFacilityForm() {
    if (savingRef.current) return;
    setFormOpen(false);
    const returnTarget = dialogReturnFocusRef.current;
    const fallbackTarget = dialogFallbackFocusRef.current;
    window.requestAnimationFrame(() => {
      const visibleAndConnected = (element: HTMLElement | null) => Boolean(
        element?.isConnected && element.getClientRects().length > 0
        && !('disabled' in element && element.disabled),
      );
      if (visibleAndConnected(returnTarget)) returnTarget?.focus();
      else if (visibleAndConnected(fallbackTarget)) fallbackTarget?.focus();
    });
  }

  function openCreate() { rememberFormFocus(addFacilityButtonRef.current); setFormFacility(null); setForm({ ...blankForm }); setFieldErrors({}); setFormError(''); setFormOpen(true); setSelected(null); }
  function openEdit(facility: Facility) {
    const rowEditButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-facility-edit-id]')];
    const visibleRowEditButton = rowEditButtons.find((button) => button.dataset.facilityEditId === facility.id && button.getClientRects().length > 0) ?? null;
    rememberFormFocus(visibleRowEditButton ?? addFacilityButtonRef.current);
    setFormFacility(facility);
    setForm({ code: facility.code, name: facility.name, facilityType: facility.facilityType ?? '', phone: facility.phone ?? '', email: facility.email ?? '', addressLine1: facility.addressLine1 ?? '', addressLine2: facility.addressLine2 ?? '', city: facility.city ?? '', region: facility.region ?? '', countryCode: facility.countryCode ?? '', latitude: facility.latitude === null ? '' : String(facility.latitude), longitude: facility.longitude === null ? '' : String(facility.longitude), active: facility.active });
    setFieldErrors({}); setFormError(''); setFormOpen(true); setSelected(null);
  }

  function updateFormField(field: FacilityFormField, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setFormError('');
  }

  function focusFirstInvalid(fields: FacilityFieldErrors) {
    const fieldOrder: FacilityFormField[] = ['name', 'code', 'facilityType', 'phone', 'email', 'addressLine1', 'addressLine2', 'city', 'region', 'countryCode', 'latitude', 'longitude'];
    const firstField = fieldOrder.find((field) => Boolean(fields[field]));
    if (!firstField) return;
    window.requestAnimationFrame(() => facilityDialogRef.current?.querySelector<HTMLInputElement>(`#facility-${firstField}`)?.focus());
  }

  async function saveFacility(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;
    setFormError(''); setFieldErrors({}); setSavedMessage('');
    const payload = {
      code: form.code.trim(), name: form.name.trim(), facilityType: form.facilityType.trim() || null,
      phone: form.phone.trim() || null, email: form.email.trim() || null,
      addressLine1: form.addressLine1.trim() || null, addressLine2: form.addressLine2.trim() || null,
      city: form.city.trim() || null, region: form.region.trim() || null, countryCode: form.countryCode.trim() || null,
      latitude: numberOrNull(form.latitude), longitude: numberOrNull(form.longitude), active: form.active,
    };
    const validation = createFacilitySchema.safeParse(payload);
    if (!validation.success) {
      const mapped = mapFacilityIssues(validation.error.issues);
      setFieldErrors(mapped.fields);
      if (mapped.general.length) setFormError(mapped.general.join(' '));
      focusFirstInvalid(mapped.fields);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const response = await apiFetch(formFacility ? `/api/v1/facilities/${encodeURIComponent(formFacility.id)}` : '/api/v1/facilities', {
        method: formFacility ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await readEnvelope<Facility>(response, 'Facility information could not be saved.');
      setFormOpen(false); setFormFacility(null); setSavedMessage(formFacility ? 'Facility information updated.' : 'Facility added.'); setPage(1); setReload((value) => value + 1);
      if (result.data) setSelected(result.data);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Facility information could not be saved.';
      if (error instanceof FacilityApiError) {
        const mapped = mapFacilityIssues(error.details);
        setFieldErrors(mapped.fields);
        if (mapped.general.length) setFormError(mapped.general.join(' '));
        else if (!Object.keys(mapped.fields).length) setFormError(message);
        focusFirstInvalid(mapped.fields);
      } else {
        setFormError(message);
      }
    } finally { savingRef.current = false; setSaving(false); }
  }

  if (contextLoading) return <FacilitiesLoadingScreen/>;
  if (contextError || !context) return <DsPage area="auto" className="dashboard"><div className="connection-notice dashboard-error" role="alert"><div className="notice-icon"><Icon name="shield" size={18}/></div><div><strong>Facility access could not be loaded</strong><p>{contextError || 'Your account context is unavailable.'}</p></div><button className="text-action" onClick={() => window.location.reload()}>Retry</button></div></DsPage>;

  return <>
      <DsPage area="organization" className="dashboard staff-workspace facilities-workspace facility-workspace">
        <DsPageHeader title="Facilities" description="Manage hospitals, clinics, branches, and other facilities within your organization." icon="building" actions={<><div className="heading-meta"><span className="date-pill"><Icon name="building" size={16}/>{(summary?.total ?? total).toLocaleString()} {(summary?.total ?? total) === 1 ? 'Facility' : 'Facilities'}</span>{canCreate && <button ref={addFacilityButtonRef} className="primary-button btn-tone btn-confirm" onClick={openCreate}><Icon name="plus" size={16}/>Add Facility</button>}</div></>} />
        {!canRead ? <div className="module-panel module-unavailable"><div className="empty-symbol"><Icon name="shield" size={21}/></div><strong>Facility access is restricted</strong><span>Your role does not include facilities.read, so facility records cannot be listed or opened.</span></div> : <>
          <section className="metric-grid staff-metrics facility-metrics" aria-label="Facility summary">
            <Metric label="TOTAL FACILITIES" value={summary ? summary.total.toLocaleString() : '—'} icon="building" tone="blue" note="Organization directory" loading={!summary && !summaryError}/>
            <Metric label="ACTIVE" value={summary ? summary.active.toLocaleString() : '—'} icon="hospital" tone="mint" note="Operational facilities" loading={!summary && !summaryError}/>
            <Metric label="INACTIVE" value={summary ? Math.max(0, summary.total - summary.active).toLocaleString() : '—'} icon="clock" tone="amber" note="Not currently operational" loading={!summary && !summaryError}/>
          </section>
          {summaryError && <p className="staff-note" role="status">Facility totals are temporarily unavailable: {summaryError}</p>}
          <section className="staff-panel facility-panel" aria-label="Facilities directory">
            <div className="staff-toolbar facility-toolbar"><label className="staff-search"><span className="sr-only">Search facilities</span><Icon name="search" size={17}/><input value={searchDraft} onChange={(event) => { setPage(1); setSearchDraft(event.target.value); }} placeholder="Search by facility name, code or type…" aria-label="Search by facility name, code or type"/>{searchDraft && <button type="button" aria-label="Clear search" onClick={() => { setPage(1); setSearchDraft(''); }}>×</button>}</label><div className="staff-toolbar-actions"><span className="scope-label"><Icon name="shield" size={14}/> Organization scoped</span><button className="staff-refresh" onClick={() => setReload((value) => value + 1)} aria-label="Refresh facilities"><Icon name="arrow" size={15}/></button></div></div>
            <div className="facility-filters"><label><span>Status</span><select value={activeFilter} onChange={(event) => { setPage(1); setActiveFilter(event.target.value); }} aria-label="Filter facilities by status"><option value="">All statuses</option><option value="true">Active</option><option value="false">Inactive</option></select></label><label><span>Facility type</span><input list="facility-type-options" value={typeFilter} onChange={(event) => { setPage(1); setTypeFilter(event.target.value); }} placeholder="All types" aria-label="Filter by exact facility type"/><datalist id="facility-type-options">{activeTypes.map((type) => <option key={type} value={type}/>)}</datalist></label>{(search || activeFilter || typeFilter) && <button className="facility-clear-filters" onClick={() => { setPage(1); setSearch(''); setSearchDraft(''); setActiveFilter(''); setTypeFilter(''); }}>Clear filters</button>}</div>
            {listError ? <div className="staff-state staff-error" role="alert"><span className="staff-state-icon"><Icon name="shield" size={20}/></span><strong>Unable to load facilities</strong><p>We couldn’t retrieve facility records right now.</p><button className="staff-button-secondary btn-tone btn-secondary" onClick={() => setReload((value) => value + 1)}>Retry</button></div>
              : loading ? <FacilitiesSkeleton/>
                : facilities.length === 0 ? <div className="staff-state"><span className="staff-state-icon"><Icon name="building" size={20}/></span><strong>{search || activeFilter || typeFilter ? 'No facilities found' : 'No facilities have been registered yet'}</strong><p>{search || activeFilter || typeFilter ? 'No facilities match your current search or filters.' : 'There are no facility records in this organization.'}</p>{!search && !activeFilter && !typeFilter && canCreate && <button className="staff-button-secondary btn-tone btn-confirm" onClick={openCreate}>Add the first facility</button>}</div>
                  : <>
                    <div className="staff-table-scroll facility-table-scroll"><table className="staff-table facility-table"><thead><tr><th>FACILITY</th><th>CODE</th><th>TYPE</th><th>LOCATION</th><th>CONTACT</th><th>STATUS</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{facilities.map((facility) => <tr key={facility.id}>
                      <td><button className="facility-name-button" onClick={() => void openFacility(facility)}><span className="facility-avatar"><Icon name={facilityIcon(facility.facilityType)} size={19}/></span><span><strong>{facility.name}</strong><small>{facility.region || facility.countryCode || context.organizationName}</small></span></button></td>
                      <td><code className="facility-code">{facility.code}</code></td>
                      <td><span className="facility-type-pill">{facility.facilityType ? titleCase(facility.facilityType) : 'Not provided'}</span></td>
                      <td><span className="facility-location">{facility.city || facility.region || '—'}</span></td>
                      <td><span className="facility-contact">{facility.phone || facility.email || '—'}</span>{facility.phone && facility.email && <small className="facility-contact-secondary">{facility.email}</small>}</td>
                      <td><span className={`staff-status ${facility.active ? 'staff-status-active' : 'staff-status-other'}`}><i/>{facility.active ? 'Active' : 'Inactive'}</span></td>
                      <td><div className="facility-row-actions"><button className="staff-view-button btn-tone btn-view" onClick={() => void openFacility(facility)}>View</button>{canUpdate && <button data-facility-edit-id={facility.id} className="staff-view-button btn-tone btn-view" onClick={() => openEdit(facility)}>Edit</button>}</div></td>
                    </tr>)}</tbody></table></div>
                    <div className="facility-mobile-list">{facilities.map((facility) => <article className="facility-mobile-card" key={facility.id}><div className="facility-mobile-top"><button className="facility-name-button" onClick={() => void openFacility(facility)}><span className="facility-avatar"><Icon name={facilityIcon(facility.facilityType)} size={19}/></span><span><strong>{facility.name}</strong><small>{facility.code}</small></span></button><span className={`staff-status ${facility.active ? 'staff-status-active' : 'staff-status-other'}`}><i/>{facility.active ? 'Active' : 'Inactive'}</span></div><div className="facility-mobile-details"><span><b>Type</b>{facility.facilityType ? titleCase(facility.facilityType) : 'Not provided'}</span><span><b>Location</b>{facility.city || facility.region || '—'}</span><span><b>Contact</b>{facility.phone || facility.email || '—'}</span></div><div className="facility-mobile-actions"><button className="staff-view-button btn-tone btn-view" onClick={() => void openFacility(facility)}>View profile</button>{canUpdate && <button data-facility-edit-id={facility.id} className="staff-view-button btn-tone btn-view" onClick={() => openEdit(facility)}>Edit</button>}</div></article>)}</div>
                  </>}
            <footer className="staff-pagination"><span>{total ? `Showing ${firstRecord}–${lastRecord} of ${total}` : 'No facilities'}</span><div><button disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</button>{Array.from({ length: Math.max(totalPages, 1) }, (_, index) => index + 1).slice(Math.max(0, page - 2), page + 1).map((number) => <button key={number} aria-current={number === page ? 'page' : undefined} className={number === page ? 'page-current' : ''} disabled={loading} onClick={() => setPage(number)}>{number}</button>)}<button disabled={page >= totalPages || loading} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>Next</button></div></footer>
          </section>
        </>}
        <footer className="staff-footer"><span><b><Icon name="shield" size={13}/></b> Hargeisa Group Hospital</span><span>{context.role.name} · Secure organization workspace</span><span>{total.toLocaleString()} facilities</span></footer>
      </DsPage>

    {(detailLoading || selected || detailError) && <div className="staff-overlay facility-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !detailLoading) { setSelected(null); setDetailError(''); } }}><aside className="staff-drawer facility-drawer" role="dialog" aria-modal="true" aria-labelledby="facility-detail-title"><header className="staff-drawer-header"><div><span className="staff-drawer-eyebrow">FACILITY PROFILE</span><h2 id="facility-detail-title">{selected?.name || 'Facility details'}</h2><p>{context.organizationName}</p></div><button className="staff-close" onClick={() => { setSelected(null); setDetailError(''); }} aria-label="Close facility profile">×</button></header>{detailLoading ? <FacilitiesSkeleton detail/> : detailError ? <div className="staff-state staff-error" role="alert"><strong>Facility details could not be loaded</strong><p>{detailError}</p></div> : selected && <div className="staff-drawer-body"><section className="facility-profile-card"><span className="facility-avatar facility-avatar-large"><Icon name={facilityIcon(selected.facilityType)} size={24}/></span><div><h3>{selected.name}</h3><code className="facility-code">{selected.code}</code><span className={`staff-status ${selected.active ? 'staff-status-active' : 'staff-status-other'}`}><i/>{selected.active ? 'Active' : 'Inactive'}</span></div></section><DetailSection title="Facility information"><Detail label="Name" value={selected.name}/><Detail label="Code" value={selected.code}/><Detail label="Type" value={selected.facilityType ? titleCase(selected.facilityType) : 'Not provided'}/><Detail label="Status" value={selected.active ? 'Active' : 'Inactive'}/></DetailSection><DetailSection title="Location"><Detail label="City" value={selected.city || 'Not provided'}/><Detail label="Region" value={selected.region || 'Not provided'}/><Detail label="Country code" value={selected.countryCode || 'Not provided'}/><Detail label="Address" value={[selected.addressLine1, selected.addressLine2].filter(Boolean).join(', ') || 'Not provided'}/><Detail label="Coordinates" value={selected.latitude !== null && selected.longitude !== null ? `${selected.latitude}, ${selected.longitude}` : 'Not provided'}/></DetailSection><DetailSection title="Contact"><Detail label="Phone" value={selected.phone || 'Not provided'}/><Detail label="Email" value={selected.email || 'Not provided'}/></DetailSection><DetailSection title="Organization"><Detail label="Organization" value={context.organizationName}/></DetailSection><DetailSection title="Record"><Detail label="Created" value={dateLabel(selected.createdAt)}/><Detail label="Last updated" value={dateLabel(selected.updatedAt)}/></DetailSection><div className="staff-drawer-actions">{canUpdate && <button className="staff-button-secondary btn-tone btn-view" onClick={() => openEdit(selected)}>Edit facility</button>}<button className="staff-button-primary" onClick={() => setSelected(null)}>Done</button></div></div>}</aside></div>}

    {formOpen && <div className="staff-overlay facility-overlay facility-form-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeFacilityForm(); }}>
      <section ref={facilityDialogRef} className="staff-form-dialog facility-form-dialog" role="dialog" aria-modal="true" aria-labelledby="facility-form-title" aria-describedby="facility-form-organization" tabIndex={-1}>
        <header className="staff-drawer-header">
          <div>
            <span className="staff-drawer-eyebrow">FACILITIES MANAGEMENT</span>
            <h2 id="facility-form-title">{formFacility ? 'Edit facility' : 'Add facility'}</h2>
            <p id="facility-form-organization">{context.organizationName}</p>
          </div>
          <button type="button" className="staff-close facility-close" onClick={closeFacilityForm} aria-label="Close facility form"><Icon name="close" size={18}/></button>
        </header>
        <form onSubmit={saveFacility} className="staff-form-body facility-form-body" noValidate aria-busy={saving}>
          <div className="facility-form-scroll">
            <div className="staff-form-grid facility-form-grid">
              <Field name="name" label="Facility name" autoComplete="organization" required value={form.name} error={fieldErrors.name} onChange={(value) => updateFormField('name', value)}/>
              <Field name="code" label="Facility code" required value={form.code} error={fieldErrors.code} onChange={(value) => updateFormField('code', value)}/>
              <Field name="facilityType" label="Facility type" value={form.facilityType} error={fieldErrors.facilityType} onChange={(value) => updateFormField('facilityType', value)}/>
              <Field name="phone" label="Phone" type="tel" autoComplete="tel" value={form.phone} error={fieldErrors.phone} onChange={(value) => updateFormField('phone', value)}/>
              <Field name="email" label="Email" type="email" autoComplete="email" value={form.email} error={fieldErrors.email} onChange={(value) => updateFormField('email', value)}/>
              <Field name="addressLine1" label="Address line 1" autoComplete="address-line1" value={form.addressLine1} error={fieldErrors.addressLine1} onChange={(value) => updateFormField('addressLine1', value)}/>
              <Field name="addressLine2" label="Address line 2" autoComplete="address-line2" value={form.addressLine2} error={fieldErrors.addressLine2} onChange={(value) => updateFormField('addressLine2', value)}/>
              <Field name="city" label="City" autoComplete="address-level2" value={form.city} error={fieldErrors.city} onChange={(value) => updateFormField('city', value)}/>
              <Field name="region" label="Region" autoComplete="address-level1" value={form.region} error={fieldErrors.region} onChange={(value) => updateFormField('region', value)}/>
              <Field name="countryCode" label="Country code" autoComplete="country" maxLength={2} value={form.countryCode} error={fieldErrors.countryCode} onChange={(value) => updateFormField('countryCode', value.toUpperCase())}/>
              <Field name="latitude" label="Latitude" type="number" min="-90" max="90" step="any" value={form.latitude} error={fieldErrors.latitude} onChange={(value) => updateFormField('latitude', value)}/>
              <Field name="longitude" label="Longitude" type="number" min="-180" max="180" step="any" value={form.longitude} error={fieldErrors.longitude} onChange={(value) => updateFormField('longitude', value)}/>
              <label className="facility-active-field" htmlFor="facility-active">
                <input id="facility-active" name="active" type="checkbox" checked={form.active} onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked }))}/>
                <span>Facility is active</span>
              </label>
            </div>
            {formError && <div className="staff-form-error facility-form-error" role="alert">{formError}</div>}
          </div>
          <footer className="staff-form-footer facility-form-footer">
            <button type="button" className="staff-button-secondary btn-tone btn-danger" disabled={saving} onClick={closeFacilityForm}>Cancel</button>
            <button type="submit" className="staff-button-primary btn-tone btn-confirm" disabled={saving}>{saving ? 'Saving...' : formFacility ? 'Save changes' : 'Add facility'}</button>
          </footer>
        </form>
      </section>
    </div>}    {savedMessage && <div className="staff-toast" role="status"><span>✓</span>{savedMessage}<button onClick={() => setSavedMessage('')} aria-label="Dismiss message">×</button></div>}
  </>;
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) { return <section className="staff-detail-section"><h3>{title}</h3><div className="staff-detail-grid">{children}</div></section>; }
function Detail({ label, value }: { label: string; value: string }) { return <div><span>{label}</span><strong>{value}</strong></div>; }
function Field({ name, label, value, onChange, type = 'text', required = false, min, max, step, maxLength, autoComplete, error }: { name: FacilityFormField; label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean; min?: string; max?: string; step?: string; maxLength?: number; autoComplete?: string; error?: string }) {
  const inputId = `facility-${name}`;
  const errorId = `${inputId}-error`;
  return <label className="staff-field facility-field" htmlFor={inputId}>
    <span>{label}{required && <i aria-hidden="true">*</i>}</span>
    <input id={inputId} name={name} required={required} type={type} min={min} max={max} step={step} maxLength={maxLength} autoComplete={autoComplete ?? 'off'} value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}/>
    {error && <span className="facility-field-error" id={errorId} role="alert">{error}</span>}
  </label>;
}
function Metric({ label, value, icon, tone, note, loading }: { label: string; value: string; icon: string; tone: string; note: string; loading: boolean }) { return <article className="metric-card staff-metric-card"><div className="metric-top"><span className={`metric-icon ${tone}`}><Icon name={icon} size={17}/></span><span className="metric-menu" aria-hidden="true">·</span></div>{loading ? <span className="staff-metric-skeleton"/> : <div className="metric-value">{value}</div>}<div className="metric-label">{label}</div><div className="metric-note"><i className="note-dot"/>{note}</div></article>; }
function FacilitiesLoadingScreen() { return <DsPage area="auto" aria-busy="true" className="dashboard"><div className="staff-panel"><div className="staff-skeleton-title"/><div className="staff-skeleton-toolbar"/> <FacilitiesSkeleton/></div></DsPage>; }
function FacilitiesSkeleton({ detail = false }: { detail?: boolean }) { return <div className={`staff-skeleton-table facility-skeleton ${detail ? 'facility-skeleton-detail' : ''}`} aria-label="Loading facility records">{Array.from({ length: detail ? 4 : 5 }, (_, index) => <div className="staff-skeleton-row" key={index}><i/><span><b/><b/></span><i/><i/><i/></div>)}</div>; }
