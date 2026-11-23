'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import type { FormEvent, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { humanizeLabel } from '@/lib/labels';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { DEPARTMENT_TYPES, knownDepartmentType, suggestDepartmentCode } from '@/lib/department-types';

const DEPARTMENT_TYPE_CHOICES = DEPARTMENT_TYPES.map((type) => ({ value: type.name, label: type.name }));

type Session = { accessToken?: string | null; refreshToken?: string | null; email?: string | null; displayName?: string | null; account?: { username?: string | null; displayName?: string | null } | null };
type Context = { user: { username: string | null; email: string | null; displayName: string | null } | null; role: { code: string; name: string }; organizationId: string; organizationName: string; permissions: string[] };
type Department = { id: string; facilityId: string; parentDepartmentId: string | null; code: string; name: string; departmentType: string | null; description: string | null; active: boolean; metadata: Record<string, unknown>; createdAt: string; updatedAt: string };
type Facility = { id: string; name: string; code: string; active: boolean };
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; page: number; limit: number; totalPages: number }; error?: { message?: string } };
type DepartmentForm = { facilityId: string; code: string; name: string; departmentType: string; description: string; active: boolean };

const blankForm: DepartmentForm = { facilityId: '', code: '', name: '', departmentType: '', description: '', active: true };
async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let body: Envelope<T>;
  try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !body.success || body.data === undefined) {
    const message = response.status === 401 ? 'Your session has expired. Please sign in again.'
      : response.status === 403 ? (body.error?.message || 'You do not have permission to perform this action.')
        : response.status === 404 ? 'This department or facility is no longer available in your organization.'
          : response.status === 409 || response.status === 400 || response.status === 422 ? (body.error?.message || 'Review the department information and try again.')
            : response.status >= 500 ? 'The department service could not complete the request. Please try again.'
              : (body.error?.message || fallback);
    throw new Error(message);
  }
  return body;
}

function titleCase(value: string) { return humanizeLabel(value, ''); }
function dateLabel(value: string | null | undefined) { if (!value) return 'Not provided'; const date = new Date(value); return Number.isNaN(date.valueOf()) ? 'Not provided' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(date); }

export function DepartmentManagement({ token }: { token: string }) {
  const [session, setSession] = useState<Session>({ accessToken: token });
  const [context, setContext] = useState<Context | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState('');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilitiesLoading, setFacilitiesLoading] = useState(false);
  const [facilityLoadError, setFacilityLoadError] = useState('');
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [facilityFilter, setFacilityFilter] = useState('');
  const [typeOptions, setTypeOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [reload, setReload] = useState(0);
  const [summary, setSummary] = useState<{ total: number; active: number } | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [selected, setSelected] = useState<Department | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  // Code suggestion (backlog 2026-11-21 item 7): follows the type/name until the user edits the code.
  const [codeTouched, setCodeTouched] = useState(false);
  const [facilityCodes, setFacilityCodes] = useState<string[]>([]);
  const [formDepartment, setFormDepartment] = useState<Department | null>(null);
  const [form, setForm] = useState<DepartmentForm>(blankForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    let auth = session;
    try { const stored = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null; if (stored?.accessToken) auth = stored; } catch { /* Keep the token supplied by the authenticated module shell. */ }
    const send = (accessToken: string) => { const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${accessToken}`); return fetch(path, { ...init, headers, cache: 'no-store' }); };
    let response = await send(auth.accessToken || token);
    if (response.status === 401 && auth.refreshToken) {
      const refreshResponse = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: auth.refreshToken }), cache: 'no-store' });
      const envelope = await readEnvelope<Session>(refreshResponse, 'Your session has expired. Please sign in again.');
      if (!envelope.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      auth = { ...auth, ...envelope.data, refreshToken: envelope.data.refreshToken || auth.refreshToken };
      sessionStorage.setItem('hms-session', JSON.stringify(auth)); setSession(auth); response = await send(envelope.data.accessToken);
    }
    return response;
  }, [session, token]);

  const permissions = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const canRead = permissions.has('departments.read');
  const canCreate = permissions.has('departments.create');
  const canUpdate = permissions.has('departments.update');
  const canReadFacilities = permissions.has('facilities.read');
  const facilityMap = useMemo(() => new Map(facilities.map((facility) => [facility.id, facility])), [facilities]);
  const firstRecord = total ? (page - 1) * 10 + 1 : 0;
  const lastRecord = Math.min(page * 10, total);
  const activeTypes = [...new Set(typeOptions)].sort((a, b) => a.localeCompare(b));
  const canAddDepartment = canCreate && canReadFacilities && facilities.length > 0;

  useEffect(() => {
    let current = true; const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiFetch('/api/v1/auth/context', { signal: controller.signal }).then((response) => readEnvelope<Context>(response, 'Your account access could not be loaded.'))
        .then((result) => { if (current && result.data) { setContext(result.data); setContextError(''); } })
        .catch((error: unknown) => { if (current && !(error instanceof DOMException && error.name === 'AbortError')) setContextError(error instanceof Error ? error.message : 'Your account access could not be loaded.'); })
        .finally(() => { if (current) setContextLoading(false); });
    }, 0);
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch]);

  useEffect(() => { const timer = window.setTimeout(() => { setPage(1); setSearch(searchDraft.trim()); }, 250); return () => window.clearTimeout(timer); }, [searchDraft]);

  useEffect(() => {
    if (!context || !canReadFacilities) return;
    let current = true; const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setFacilitiesLoading(true);
      const loadFacilities = async () => {
        try {
          const response = await apiFetch('/api/v1/facilities?page=1&limit=100', { signal: controller.signal });
          const result = await readEnvelope<Facility[]>(response, 'Facilities could not be loaded.');
          const pages = result.meta?.totalPages ?? 1;
          const remaining = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, index) => apiFetch(`/api/v1/facilities?page=${index + 2}&limit=100`, { signal: controller.signal }).then((pageResponse) => readEnvelope<Facility[]>(pageResponse, 'Facilities could not be loaded.'))));
          if (current) { setFacilities([...(result.data ?? []), ...remaining.flatMap((pageResult) => pageResult.data ?? [])]); setFacilityLoadError(''); }
        } catch (error: unknown) { if (current && !(error instanceof DOMException && error.name === 'AbortError')) { setFacilities([]); setFacilityLoadError(error instanceof Error ? error.message : 'Facilities could not be loaded.'); } }
        finally { if (current) setFacilitiesLoading(false); }
      };
      void loadFacilities();
    }, 0);
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canReadFacilities, context]);

  useEffect(() => {
    if (!context || !canRead) return;
    let current = true; const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setListError('');
      const params = new URLSearchParams({ page: String(page), limit: '10' });
      if (search) params.set('q', search);
      if (activeFilter) params.set('active', activeFilter);
      if (typeFilter) params.set('departmentType', typeFilter);
      if (facilityFilter) params.set('facilityId', facilityFilter);
      void apiFetch(`/api/v1/departments?${params}`, { signal: controller.signal }).then((response) => readEnvelope<Department[]>(response, 'Department records could not be loaded.'))
        .then((result) => { if (!current) return; const rows = result.data ?? []; setDepartments(rows); setTotal(result.meta?.total ?? 0); setTotalPages(result.meta?.totalPages ?? 0); setTypeOptions((existing) => [...new Set([...existing, ...rows.map((department) => department.departmentType?.trim()).filter((type): type is string => Boolean(type))])]); })
        .catch((error: unknown) => { if (!current || (error instanceof DOMException && error.name === 'AbortError')) return; setDepartments([]); setTotal(0); setTotalPages(0); setListError(error instanceof Error ? error.message : 'Department records could not be loaded.'); })
        .finally(() => { if (current) setLoading(false); });
    }, 0);
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [activeFilter, apiFetch, canRead, context, facilityFilter, page, reload, search, typeFilter]);

  useEffect(() => {
    if (!context || !canRead) return;
    let current = true; const controller = new AbortController();
    const loadSummary = async () => {
      try {
        const [allResponse, activeResponse] = await Promise.all([apiFetch('/api/v1/departments?page=1&limit=1', { signal: controller.signal }), apiFetch('/api/v1/departments?page=1&limit=1&active=true', { signal: controller.signal })]);
        const [allResult, activeResult] = await Promise.all([readEnvelope<Department[]>(allResponse, 'Department totals could not be loaded.'), readEnvelope<Department[]>(activeResponse, 'Active department totals could not be loaded.')]);
        if (current) { setSummary({ total: allResult.meta?.total ?? 0, active: activeResult.meta?.total ?? 0 }); setSummaryError(''); }
      } catch (error: unknown) { if (current && !(error instanceof DOMException && error.name === 'AbortError')) setSummaryError(error instanceof Error ? error.message : 'Department totals could not be loaded.'); }
    };
    void loadSummary(); return () => { current = false; controller.abort(); };
  }, [apiFetch, canRead, context, reload]);

  async function openDepartment(department: Department) {
    setSelected(null); setDetailError(''); setDetailLoading(true);
    try { const response = await apiFetch(`/api/v1/departments/${encodeURIComponent(department.id)}`); const result = await readEnvelope<Department>(response, 'Department details could not be loaded.'); setSelected(result.data ?? department); }
    catch (error: unknown) { setDetailError(error instanceof Error ? error.message : 'Department details could not be loaded.'); }
    finally { setDetailLoading(false); }
  }
  function openCreate() { if (!canAddDepartment) return; setFormDepartment(null); setCodeTouched(false); setForm({ ...blankForm, facilityId: facilities.find((facility) => facility.active)?.id ?? facilities[0]?.id ?? '' }); setFormError(''); setFormOpen(true); setSelected(null); }

  // Existing codes in the chosen facility, so the suggested code is unique there.
  useEffect(() => {
    if (!formOpen || formDepartment || !form.facilityId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiFetch(`/api/v1/departments?facilityId=${encodeURIComponent(form.facilityId)}&page=1&limit=100`, { signal: controller.signal })
        .then((response) => response.json() as Promise<{ data?: Department[] }>)
        .then((body) => {
          const codes = (body.data ?? []).map((department) => department.code);
          setFacilityCodes(codes);
          // Codes may arrive after a type was chosen: refresh an untouched suggestion so it stays unique.
          if (!codeTouched) setForm((current) => (current.code ? { ...current, code: suggestDepartmentCode(current.departmentType, current.name, codes) } : current));
        })
        .catch(() => { /* suggestion only */ });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [formOpen, formDepartment, form.facilityId, apiFetch, codeTouched]);

  function updateForm(patch: Partial<DepartmentForm>) {
    setForm((current) => {
      const next = { ...current, ...patch };
      // Choosing a type fills an empty name with it.
      if (patch.departmentType && !current.name.trim()) next.name = patch.departmentType.replace(/\s*\(.*\)$/, '');
      if (!formDepartment && !codeTouched && (patch.departmentType !== undefined || patch.name !== undefined)) next.code = suggestDepartmentCode(next.departmentType, next.name, facilityCodes);
      return next;
    });
  }
  function openEdit(department: Department) { setFormDepartment(department); setCodeTouched(true); setForm({ facilityId: department.facilityId, code: department.code, name: department.name, departmentType: knownDepartmentType(department.departmentType) ?? department.departmentType ?? '', description: department.description ?? '', active: department.active }); setFormError(''); setFormOpen(true); setSelected(null); }
  async function saveDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setFormError(''); setSavedMessage('');
    // An untouched suggestion is checked against the facility's codes at save time: the codes load
    // a moment after the form opens, so a quick save could otherwise reuse an existing code.
    let code = form.code.trim();
    if (!formDepartment && !codeTouched && form.facilityId) {
      try {
        const fresh = await apiFetch(`/api/v1/departments?facilityId=${encodeURIComponent(form.facilityId)}&page=1&limit=100`);
        const codes = ((await fresh.json()) as { data?: Department[] }).data?.map((department) => department.code) ?? [];
        setFacilityCodes(codes); code = suggestDepartmentCode(form.departmentType, form.name, codes); setForm((current) => ({ ...current, code }));
      } catch { /* keep the shown suggestion; the server still refuses a duplicate */ }
    }
    const payload = { ...(formDepartment ? {} : { facilityId: form.facilityId }), code, name: form.name.trim(), departmentType: form.departmentType.trim() || null, description: form.description.trim() || null, active: form.active };
    try {
      const response = await apiFetch(formDepartment ? `/api/v1/departments/${encodeURIComponent(formDepartment.id)}` : '/api/v1/departments', { method: formDepartment ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await readEnvelope<Department>(response, 'Department information could not be saved.');
      setFormOpen(false); setFormDepartment(null); setSavedMessage(formDepartment ? 'Department information updated.' : 'Department added.'); setPage(1); setReload((value) => value + 1); if (result.data) setSelected(result.data);
    } catch (error: unknown) { setFormError(error instanceof Error ? error.message : 'Department information could not be saved.'); }
    finally { setSaving(false); }
  }
  if (contextLoading) return <DepartmentLoadingScreen/>;
  if (contextError || !context) return <DsPage area="auto" className="dashboard"><div className="connection-notice dashboard-error" role="alert"><div className="notice-icon"><Icon name="shield" size={18}/></div><div><strong>Department access could not be loaded</strong><p>{contextError || 'Your account context is unavailable.'}</p></div><button className="text-action" onClick={() => window.location.reload()}>Retry</button></div></DsPage>;

  return <>
      <DsPage area="organization" className="dashboard staff-workspace department-workspace">
        <DsPageHeader title="Departments" description="Manage hospital departments, services, and organizational units." icon="sitemap" actions={<><div className="heading-meta"><span className="date-pill"><Icon name="building" size={16}/>{(summary?.total ?? total).toLocaleString()} {(summary?.total ?? total) === 1 ? 'Department' : 'Departments'}</span>{canAddDepartment && <button className="primary-button btn-tone btn-confirm" onClick={openCreate}><Icon name="plus" size={16}/>Add Department</button>}</div></>} />
        {!canRead ? <div className="module-panel module-unavailable"><div className="empty-symbol"><Icon name="shield" size={21}/></div><strong>Department access is restricted</strong><span>Your role does not include departments.read, so department records cannot be listed or opened.</span></div> : <>
          <section className="metric-grid staff-metrics department-metrics" aria-label="Department summary"><Metric label="TOTAL DEPARTMENTS" value={summary ? summary.total.toLocaleString() : '—'} icon="building" tone="blue" note="Organization directory" loading={!summary && !summaryError}/><Metric label="ACTIVE" value={summary ? summary.active.toLocaleString() : '—'} icon="hospital" tone="mint" note="Operational departments" loading={!summary && !summaryError}/><Metric label="INACTIVE" value={summary ? Math.max(0, summary.total - summary.active).toLocaleString() : '—'} icon="clock" tone="amber" note="Not currently operational" loading={!summary && !summaryError}/></section>
          {summaryError && <p className="staff-note" role="status">Department totals are temporarily unavailable: {summaryError}</p>}
          <section className="staff-panel department-panel" aria-label="Department directory records">
            <div className="staff-toolbar department-toolbar"><label className="staff-search"><span className="sr-only">Search departments</span><Icon name="search" size={17}/><input value={searchDraft} onChange={(event) => { setPage(1); setSearchDraft(event.target.value); }} placeholder="Search by department name, code or type…" aria-label="Search by department name, code or type"/>{searchDraft && <button type="button" aria-label="Clear search" onClick={() => { setPage(1); setSearchDraft(''); }}>×</button>}</label><div className="staff-toolbar-actions"><span className="scope-label"><Icon name="shield" size={14}/> Organization scoped</span><button className="staff-refresh" onClick={() => setReload((value) => value + 1)} aria-label="Refresh departments"><Icon name="arrow" size={15}/></button></div></div>
            <div className="department-filters"><label><span>Status</span><select value={activeFilter} onChange={(event) => { setPage(1); setActiveFilter(event.target.value); }} aria-label="Filter departments by status"><option value="">All statuses</option><option value="true">Active</option><option value="false">Inactive</option></select></label><label><span>Department type</span><input list="department-type-options" value={typeFilter} onChange={(event) => { setPage(1); setTypeFilter(event.target.value); }} placeholder="All types" aria-label="Filter by exact department type"/><datalist id="department-type-options">{activeTypes.map((type) => <option key={type} value={type}/>)}</datalist></label>{canReadFacilities && <label><span>Facility</span><select value={facilityFilter} onChange={(event) => { setPage(1); setFacilityFilter(event.target.value); }} aria-label="Filter by facility"><option value="">All facilities</option>{facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name}</option>)}</select></label>}{(search || activeFilter || typeFilter || facilityFilter) && <button className="department-clear-filters" onClick={() => { setPage(1); setSearch(''); setSearchDraft(''); setActiveFilter(''); setTypeFilter(''); setFacilityFilter(''); }}>Clear filters</button>}</div>
            {listError ? <div className="staff-state staff-error" role="alert"><span className="staff-state-icon"><Icon name="shield" size={20}/></span><strong>Unable to load departments</strong><p>We couldn’t retrieve department records right now.</p><button className="staff-button-secondary btn-tone btn-secondary" onClick={() => setReload((value) => value + 1)}>Retry</button></div>
              : loading ? <DepartmentSkeleton/>
                : departments.length === 0 ? <div className="staff-state"><span className="staff-state-icon"><Icon name="building" size={20}/></span><strong>{search || activeFilter || typeFilter || facilityFilter ? 'No departments found' : 'No departments have been registered yet'}</strong><p>{search || activeFilter || typeFilter || facilityFilter ? 'Try adjusting your search or filters.' : 'There are no department records in this organization.'}</p>{!search && !activeFilter && !typeFilter && !facilityFilter && canAddDepartment && <button className="staff-button-secondary btn-tone btn-confirm" onClick={openCreate}>Add the first department</button>}</div>
                  : <><div className="staff-table-scroll department-table-scroll"><table className="staff-table department-table"><thead><tr><th>DEPARTMENT</th><th>CODE</th><th>TYPE</th>{canReadFacilities && <th>FACILITY</th>}<th>DESCRIPTION</th><th>STATUS</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{departments.map((department) => { const facility = facilityMap.get(department.facilityId); return <tr key={department.id}><td><button className="department-name-button" onClick={() => void openDepartment(department)}><span className="department-avatar"><Icon name="building" size={19}/></span><span><strong>{department.name}</strong><small>{department.parentDepartmentId ? 'Sub-department' : 'Department'}</small></span></button></td><td><code className="department-code">{department.code}</code></td><td><span className="department-type-pill">{department.departmentType ? titleCase(department.departmentType) : 'Not provided'}</span></td>{canReadFacilities && <td><span className="department-facility-name">{facility?.name || (facilitiesLoading ? 'Loading…' : facilityLoadError ? 'Unavailable' : 'Not available')}</span></td>}<td><span className="department-description" title={department.description || undefined}>{department.description || 'Not provided'}</span></td><td><span className={`staff-status ${department.active ? 'staff-status-active' : 'staff-status-other'}`}><i/>{department.active ? 'Active' : 'Inactive'}</span></td><td><div className="department-row-actions"><button className="staff-view-button btn-tone btn-view" onClick={() => void openDepartment(department)}>View</button>{canUpdate && <button className="staff-view-button btn-tone btn-view" onClick={() => openEdit(department)}>Edit</button>}</div></td></tr>; })}</tbody></table></div>
                    <div className="department-mobile-list">{departments.map((department) => { const facility = facilityMap.get(department.facilityId); return <article className="department-mobile-card" key={department.id}><div className="department-mobile-top"><button className="department-name-button" onClick={() => void openDepartment(department)}><span className="department-avatar"><Icon name="building" size={19}/></span><span><strong>{department.name}</strong><small>{department.code}</small></span></button><span className={`staff-status ${department.active ? 'staff-status-active' : 'staff-status-other'}`}><i/>{department.active ? 'Active' : 'Inactive'}</span></div><div className="department-mobile-details"><span><b>Type</b>{department.departmentType ? titleCase(department.departmentType) : 'Not provided'}</span>{canReadFacilities && <span><b>Facility</b>{facility?.name || (facilitiesLoading ? 'Loading…' : facilityLoadError ? 'Unavailable' : 'Not available')}</span>}<span className="department-mobile-description"><b>Description</b>{department.description || 'Not provided'}</span></div><div className="department-mobile-actions"><button className="staff-view-button btn-tone btn-view" onClick={() => void openDepartment(department)}>View profile</button>{canUpdate && <button className="staff-view-button btn-tone btn-view" onClick={() => openEdit(department)}>Edit</button>}</div></article>; })}</div></>}
            <footer className="staff-pagination"><span>{total ? `Showing ${firstRecord}–${lastRecord} of ${total}` : 'No departments'}</span><div><button disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</button>{Array.from({ length: Math.max(totalPages, 1) }, (_, index) => index + 1).slice(Math.max(0, page - 2), page + 1).map((number) => <button key={number} aria-current={number === page ? 'page' : undefined} className={number === page ? 'page-current' : ''} disabled={loading} onClick={() => setPage(number)}>{number}</button>)}<button disabled={page >= totalPages || loading} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>Next</button></div></footer>
          </section>
          {canCreate && !canReadFacilities && <p className="staff-note" role="status">Department creation requires facility access so a department can be assigned to an existing facility.</p>}
          {canCreate && canReadFacilities && facilityLoadError && <p className="staff-note" role="status">Facility choices could not be loaded. Department creation is unavailable until facilities can be retrieved.</p>}
          {canCreate && canReadFacilities && !facilitiesLoading && !facilityLoadError && facilities.length === 0 && <p className="staff-note" role="status">No facilities are available yet. Register a facility before creating a department.</p>}
        </>}
        <footer className="staff-footer"><span><b><Icon name="shield" size={13}/></b> Hargeisa Group Hospital</span><span>{context.role.name} · Secure organization workspace</span><span>{total.toLocaleString()} departments</span></footer>
      </DsPage>

    {(detailLoading || selected || detailError) && <div className="staff-overlay department-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !detailLoading) { setSelected(null); setDetailError(''); } }}><aside className="staff-drawer department-drawer" role="dialog" aria-modal="true" aria-labelledby="department-detail-title"><header className="staff-drawer-header"><div><span className="staff-drawer-eyebrow">DEPARTMENT PROFILE</span><h2 id="department-detail-title">{selected?.name || 'Department details'}</h2><p>{context.organizationName}</p></div><button className="staff-close" onClick={() => { setSelected(null); setDetailError(''); }} aria-label="Close department profile">×</button></header>{detailLoading ? <DepartmentSkeleton detail/> : detailError ? <div className="staff-state staff-error" role="alert"><strong>Department details could not be loaded</strong><p>{detailError}</p></div> : selected && <div className="staff-drawer-body"><section className="department-profile-card"><span className="department-avatar department-avatar-large"><Icon name="building" size={24}/></span><div><h3>{selected.name}</h3><code className="department-code">{selected.code}</code><span className={`staff-status ${selected.active ? 'staff-status-active' : 'staff-status-other'}`}><i/>{selected.active ? 'Active' : 'Inactive'}</span></div></section><DetailSection title="Department information"><Detail label="Name" value={selected.name}/><Detail label="Code" value={selected.code}/><Detail label="Type" value={selected.departmentType ? titleCase(selected.departmentType) : 'Not provided'}/><Detail label="Status" value={selected.active ? 'Active' : 'Inactive'}/><Detail label="Parent department" value={selected.parentDepartmentId ? 'Parent department assigned' : 'None'}/></DetailSection>{canReadFacilities && <DetailSection title="Facility"><Detail label="Facility" value={facilityMap.get(selected.facilityId)?.name || 'Not available'}/></DetailSection>}<DetailSection title="Description"><Detail label="Description" value={selected.description || 'Not provided'}/></DetailSection><DetailSection title="Organization"><Detail label="Organization" value={context.organizationName}/></DetailSection><DetailSection title="Record"><Detail label="Created" value={dateLabel(selected.createdAt)}/><Detail label="Last updated" value={dateLabel(selected.updatedAt)}/></DetailSection><div className="staff-drawer-actions">{canUpdate && <button className="staff-button-secondary btn-tone btn-view" onClick={() => openEdit(selected)}>Edit department</button>}<button className="staff-button-primary" onClick={() => setSelected(null)}>Done</button></div></div>}</aside></div>}

    {formOpen && <div className="staff-overlay department-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setFormOpen(false); }}><section className="staff-form-dialog department-form-dialog" role="dialog" aria-modal="true" aria-labelledby="department-form-title"><header className="staff-drawer-header"><div><span className="staff-drawer-eyebrow">DEPARTMENT DIRECTORY</span><h2 id="department-form-title">{formDepartment ? 'Edit department' : 'Add department'}</h2><p>{context.organizationName}</p></div><button className="staff-close" onClick={() => !saving && setFormOpen(false)} aria-label="Close department form">×</button></header><form onSubmit={saveDepartment} className="staff-form-body"><div className="staff-form-grid department-form-grid">{!formDepartment && <label className="staff-field"><span>Facility<i>*</i></span><select required value={form.facilityId} onChange={(event) => setForm((current) => ({ ...current, facilityId: event.target.value }))}><option value="">Choose a facility</option>{facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name} · {facility.code}{facility.active ? '' : ' · Inactive'}</option>)}</select></label>}<label className="staff-field"><span>Department type</span><ChoiceSelect allowOther aria-label="Department type" otherPlaceholder="Type the department type" emptyLabel="Choose a type…" options={DEPARTMENT_TYPE_CHOICES} value={form.departmentType} onChange={(value) => updateForm({ departmentType: value })} /></label><Field label="Department name" required placeholder="e.g. Paediatrics Ward A" value={form.name} onChange={(value) => updateForm({ name: value })}/><Field label="Department code" required placeholder="e.g. PAED" hint={!formDepartment && !codeTouched && form.code ? 'Suggested from the type. You can change it.' : 'Short and unique in this facility.'} value={form.code} onChange={(value) => { setCodeTouched(true); setForm((current) => ({ ...current, code: value.toUpperCase() })); }}/><label className="staff-field department-description-field"><span>Description</span><textarea maxLength={255} placeholder="What this department does, where it is, opening hours…" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}/></label>{formDepartment && <label className="department-active-field"><input type="checkbox" checked={form.active} onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked }))}/><span>Department is active</span></label>}</div>{formError && <div className="staff-form-error" role="alert">{formError}</div>}<footer className="staff-form-footer"><button type="button" className="staff-button-secondary btn-tone btn-danger" disabled={saving} onClick={() => setFormOpen(false)}>Cancel</button><button type="submit" className="staff-button-primary btn-tone btn-confirm" disabled={saving || !form.name.trim() || !form.code.trim() || (!formDepartment && !form.facilityId)}>{saving ? 'Saving…' : formDepartment ? 'Save changes' : 'Add department'}</button></footer></form></section></div>}
    {savedMessage && <div className="staff-toast" role="status"><span>✓</span>{savedMessage}<button onClick={() => setSavedMessage('')} aria-label="Dismiss message">×</button></div>}
  </>;
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) { return <section className="staff-detail-section"><h3>{title}</h3><div className="staff-detail-grid">{children}</div></section>; }
function Detail({ label, value }: { label: string; value: string }) { return <div><span>{label}</span><strong>{value}</strong></div>; }
function Field({ label, value, onChange, required = false, placeholder, hint }: { label: string; value: string; onChange: (value: string) => void; required?: boolean; placeholder?: string; hint?: string }) { return <label className="staff-field"><span>{label}{required && <i>*</i>}</span><input required={required} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)}/>{hint && <small className="staff-field-hint">{hint}</small>}</label>; }
function Metric({ label, value, icon, tone, note, loading }: { label: string; value: string; icon: string; tone: string; note: string; loading: boolean }) { return <article className="metric-card staff-metric-card"><div className="metric-top"><span className={`metric-icon ${tone}`}><Icon name={icon} size={17}/></span><span className="metric-menu" aria-hidden="true">·</span></div>{loading ? <span className="staff-metric-skeleton"/> : <div className="metric-value">{value}</div>}<div className="metric-label">{label}</div><div className="metric-note"><i className="note-dot"/>{note}</div></article>; }
function DepartmentLoadingScreen() { return <DsPage area="auto" aria-busy="true" className="dashboard"><div className="staff-panel"><div className="staff-skeleton-title"/><div className="staff-skeleton-toolbar"/> <DepartmentSkeleton/></div></DsPage>; }
function DepartmentSkeleton({ detail = false }: { detail?: boolean }) { return <div className={`staff-skeleton-table department-skeleton ${detail ? 'department-skeleton-detail' : ''}`} aria-label="Loading department records">{Array.from({ length: detail ? 4 : 5 }, (_, index) => <div className="staff-skeleton-row" key={index}><i/><span><b/><b/></span><i/><i/><i/></div>)}</div>; }
