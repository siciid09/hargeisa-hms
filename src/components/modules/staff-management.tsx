'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui/icon';
import { humanizeLabel } from '@/lib/labels';

type Session = { accessToken?: string | null; refreshToken?: string | null; email?: string | null; displayName?: string | null; account?: { username?: string | null; displayName?: string | null } | null };
type Context = { user: { username: string | null; email: string | null; displayName: string | null } | null; role: { code: string; name: string }; organizationId: string; organizationName: string; permissions: string[] };
type Staff = {
  id: string; organizationId: string; employeeNumber: string | null; firstName: string; middleName: string | null; lastName: string | null;
  displayName: string | null; phone: string | null; email: string | null; hireDate: string | null; terminationDate: string | null;
  employmentStatus: string; professionalTitle: string | null; createdAt: string; updatedAt: string;
};
type Assignment = { id: string; staff_id: string; department_id: string; job_title: string | null; is_primary: boolean; starts_at: string | null; ends_at: string | null; active: boolean };
type Department = { id: string; facilityId: string; name: string };
type Facility = { id: string; name: string };
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; page: number; limit: number; totalPages: number }; error?: { message?: string; details?: unknown } };
type FormState = { firstName: string; middleName: string; lastName: string; displayName: string; employeeNumber: string; professionalTitle: string; phone: string; email: string; hireDate: string; employmentStatus: string };

const blankForm: FormState = { firstName: '', middleName: '', lastName: '', displayName: '', employeeNumber: '', professionalTitle: '', phone: '', email: '', hireDate: '', employmentStatus: '' };
function initials(staff: Staff) {
  const name = staff.displayName?.trim() || [staff.firstName, staff.middleName, staff.lastName].filter(Boolean).join(' ');
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '—';
}
function displayName(staff: Staff) { return staff.displayName?.trim() || [staff.firstName, staff.middleName, staff.lastName].filter(Boolean).join(' ') || 'Unnamed staff member'; }
function titleCase(value: string) { return humanizeLabel(value, ''); }
function dateLabel(value: string | null) {
  if (!value) return 'Not provided';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.valueOf()) ? 'Not provided' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}
function isCurrent(assignment: Assignment) {
  const now = Date.now();
  return assignment.active && (!assignment.starts_at || Date.parse(assignment.starts_at) <= now) && (!assignment.ends_at || Date.parse(assignment.ends_at) >= now);
}

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let body: Envelope<T>;
  try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !body.success || body.data === undefined) {
    const message = response.status === 401 ? 'Your session has expired. Please sign in again.'
      : response.status === 403 ? (body.error?.message || 'You do not have permission to perform this action.')
        : response.status === 404 ? 'This staff record is no longer available in your organization.'
          : response.status === 409 ? (body.error?.message || 'This change conflicts with an existing staff record.')
            : response.status === 400 || response.status === 422 ? (body.error?.message || 'Review the staff information and try again.')
              : response.status >= 500 ? 'The staff service could not complete the request. Please try again.'
                : (body.error?.message || fallback);
    const error = new Error(message) as Error & { details?: unknown; status?: number };
    error.details = body.error?.details; error.status = response.status; throw error;
  }
  return body;
}

export function StaffManagement({ token }: { token: string }) {
  const router = useRouter();
  const [session, setSession] = useState<Session>({ accessToken: token });
  const [context, setContext] = useState<Context | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState('');
  const [staff, setStaff] = useState<Staff[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [employmentStatus, setEmploymentStatus] = useState('');
  const [statusOptions, setStatusOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [reload, setReload] = useState(0);
  const [summary, setSummary] = useState<{ total: number; active: number } | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [assignments, setAssignments] = useState<Record<string, Assignment[]>>({});
  const [assignmentAccessError, setAssignmentAccessError] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [selected, setSelected] = useState<Staff | null>(null);
  const [selectedAssignments, setSelectedAssignments] = useState<Assignment[]>([]);
  const [detailAssignmentsUnavailable, setDetailAssignmentsUnavailable] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [formStaff, setFormStaff] = useState<Staff | null>(null);
  const [form, setForm] = useState<FormState>(blankForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');
  const [openMenu, setOpenMenu] = useState('');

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
      if (!auth.accessToken) throw new Error('Your session has expired. Please sign in again.');
      response = await send(auth.accessToken);
    }
    return response;
  }, [session, token]);

  const permissions = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const canRead = permissions.has('staff.read');
  const canCreate = permissions.has('staff.create');
  const canUpdate = permissions.has('staff.update');
  const canReadAssignments = permissions.has('staff.department_assignment.read');
  const canReadDepartments = permissions.has('departments.read');
  const canReadFacilities = permissions.has('facilities.read');
  const departmentMap = useMemo(() => new Map(departments.map((department) => [department.id, department])), [departments]);
  const facilityMap = useMemo(() => new Map(facilities.map((facility) => [facility.id, facility])), [facilities]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiFetch('/api/v1/auth/context', { signal: controller.signal })
        .then((response) => readEnvelope<Context>(response, 'Your account access could not be loaded.'))
        .then((result) => { if (active && result.data) { setContext(result.data); setContextError(''); } })
        .catch((error: unknown) => { if (active && !(error instanceof DOMException && error.name === 'AbortError')) setContextError(error instanceof Error ? error.message : 'Your account access could not be loaded.'); })
        .finally(() => { if (active) setContextLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch]);

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(1); setSearch(searchDraft.trim()); }, 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  useEffect(() => {
    if (!context || !canRead) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setListError('');
      const params = new URLSearchParams({ page: String(page), limit: '10' });
      if (search) params.set('q', search);
      if (employmentStatus) params.set('employmentStatus', employmentStatus);
      void apiFetch(`/api/v1/staff?${params}`, { signal: controller.signal })
        .then((response) => readEnvelope<Staff[]>(response, 'Staff records could not be loaded.'))
        .then(async (result) => {
          if (!active) return;
          const pageRows = result.data ?? [];
          setStaff(pageRows); setTotal(result.meta?.total ?? 0); setTotalPages(result.meta?.totalPages ?? 0);
          setStatusOptions((existing) => [...new Set([...existing, ...pageRows.map((person) => person.employmentStatus).filter(Boolean)])]);
          if (canReadAssignments) {
            let assignmentLookupFailed = false;
            const pairs = await Promise.all(pageRows.map(async (person) => {
              try {
                const assignmentResponse = await apiFetch(`/api/v1/staff/${encodeURIComponent(person.id)}/departments`, { signal: controller.signal });
                const assignmentResult = await readEnvelope<Assignment[]>(assignmentResponse, 'Department assignments could not be loaded.');
                return [person.id, assignmentResult.data ?? []] as const;
              } catch (error: unknown) {
                if (error instanceof DOMException && error.name === 'AbortError') throw error;
                assignmentLookupFailed = true;
                return [person.id, []] as const;
              }
            }));
            if (active) { setAssignments(Object.fromEntries(pairs)); setAssignmentAccessError(assignmentLookupFailed); }
          } else { setAssignments({}); setAssignmentAccessError(true); }
        })
        .catch((error: unknown) => {
          if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
          setStaff([]); setAssignments({}); setTotal(0); setTotalPages(0);
          setListError(error instanceof Error ? error.message : 'Staff records could not be loaded.');
        })
        .finally(() => { if (active) setLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canRead, canReadAssignments, context, employmentStatus, page, reload, search]);

  useEffect(() => {
    if (!context || !canRead) return;
    let active = true;
    const controller = new AbortController();
    const loadSummary = async () => {
      try {
        const [totalResponse, activeResponse] = await Promise.all([
          apiFetch('/api/v1/staff?page=1&limit=1', { signal: controller.signal }),
          apiFetch('/api/v1/staff?page=1&limit=1&employmentStatus=active', { signal: controller.signal }),
        ]);
        const [allResult, activeResult] = await Promise.all([
          readEnvelope<Staff[]>(totalResponse, 'Staff totals could not be loaded.'),
          readEnvelope<Staff[]>(activeResponse, 'Active staff totals could not be loaded.'),
        ]);
        if (active) { setSummary({ total: allResult.meta?.total ?? 0, active: activeResult.meta?.total ?? 0 }); setSummaryError(''); }
      } catch (error: unknown) {
        if (active && !(error instanceof DOMException && error.name === 'AbortError')) setSummaryError(error instanceof Error ? error.message : 'Staff totals could not be loaded.');
      }
    };
    void loadSummary();
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canRead, context, reload]);

  useEffect(() => {
    if (!context) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (canReadDepartments) void apiFetch('/api/v1/departments?page=1&limit=100', { signal: controller.signal }).then((response) => readEnvelope<Department[]>(response, 'Departments could not be loaded.')).then((result) => { if (active) setDepartments(result.data ?? []); }).catch(() => { if (active && !controller.signal.aborted) setDepartments([]); });
      if (canReadFacilities) void apiFetch('/api/v1/facilities?page=1&limit=100', { signal: controller.signal }).then((response) => readEnvelope<Facility[]>(response, 'Facilities could not be loaded.')).then((result) => { if (active) setFacilities(result.data ?? []); }).catch(() => { if (active && !controller.signal.aborted) setFacilities([]); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canReadDepartments, canReadFacilities, context]);

  async function openStaff(person: Staff) {
    setSelectedAssignments(assignments[person.id] ?? []);
    setDetailAssignmentsUnavailable(false);
    setDetailLoading(false);
    router.push(`/staff/${encodeURIComponent(person.id)}`);
  }

  function openCreate() { setFormStaff(null); setForm({ ...blankForm }); setFormError(''); setFormOpen(true); setSelected(null); }
  function openEdit(person: Staff) {
    setFormStaff(person); setForm({ firstName: person.firstName, middleName: person.middleName ?? '', lastName: person.lastName ?? '', displayName: person.displayName ?? '', employeeNumber: person.employeeNumber ?? '', professionalTitle: person.professionalTitle ?? '', phone: person.phone ?? '', email: person.email ?? '', hireDate: person.hireDate ?? '', employmentStatus: person.employmentStatus });
    setFormError(''); setFormOpen(true); setSelected(null);
  }
  function formPayload() {
    return {
      firstName: form.firstName.trim(), middleName: form.middleName.trim() || null, lastName: form.lastName.trim() || null,
      displayName: form.displayName.trim() || null, employeeNumber: form.employeeNumber.trim() || null,
      professionalTitle: form.professionalTitle.trim() || null, phone: form.phone.trim() || null, email: form.email.trim() || null,
      hireDate: form.hireDate || null, ...(formStaff ? { employmentStatus: form.employmentStatus } : {}),
    };
  }
  async function saveStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setFormError(''); setSavedMessage('');
    try {
      const response = await apiFetch(formStaff ? `/api/v1/staff/${encodeURIComponent(formStaff.id)}` : '/api/v1/staff', {
        method: formStaff ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(formPayload()),
      });
      const result = await readEnvelope<Staff>(response, 'Staff information could not be saved.');
      setFormOpen(false); setFormStaff(null); setSavedMessage(formStaff ? 'Staff profile updated.' : 'Staff member added.'); setPage(1); setReload((value) => value + 1);
      if (result.data) setSelected(result.data);
    } catch (error: unknown) { setFormError(error instanceof Error ? error.message : 'Staff information could not be saved.'); }
    finally { setSaving(false); }
  }

  const firstRecord = total ? (page - 1) * 10 + 1 : 0;
  const lastRecord = Math.min(page * 10, total);
  const uniqueStatuses = [...new Set(statusOptions)];
  const assignmentsFor = (person: Staff) => (assignments[person.id] ?? []).filter(isCurrent);
  const currentAssignments = (selectedAssignments ?? []).filter(isCurrent);
  const totalLabel = summary ? `${summary.total.toLocaleString()} staff members` : 'Staff directory';

  if (contextLoading) return <StaffLoadingScreen/>;
  if (contextError || !context) return <main className="dashboard"><div className="connection-notice dashboard-error" role="alert"><div className="notice-icon"><Icon name="shield" size={18}/></div><div><strong>Staff access could not be loaded</strong><p>{contextError || 'Your account context is unavailable.'}</p></div><button className="text-action" onClick={() => window.location.reload()}>Retry</button></div></main>;

  return <>
      <main className="dashboard staff-workspace">
        <div className="page-heading"><div><div className="eyebrow"><span className="live-dot"/> MANAGEMENT · PEOPLE</div><h1>Staff Directory</h1><p>Manage hospital employees, employment status, assignments, and staff information.</p></div><div className="heading-meta"><span className="date-pill"><Icon name="users" size={16}/>{totalLabel}</span>{canCreate && <button className="primary-button btn-tone btn-confirm" onClick={openCreate}><Icon name="plus" size={16}/>Add Staff</button>}</div></div>

        {!canRead ? <div className="module-panel module-unavailable"><div className="empty-symbol"><Icon name="shield" size={21}/></div><strong>Staff access is restricted</strong><span>Your role does not include staff.read, so staff records cannot be listed or opened.</span></div> : <>
          <section className="metric-grid staff-metrics" aria-label="Staff summary">
            <Metric label="TOTAL STAFF" value={summary ? summary.total.toLocaleString() : '—'} icon="users" tone="blue" note="Organization directory" loading={!summary && !summaryError}/>
            <Metric label="ACTIVE" value={summary ? summary.active.toLocaleString() : '—'} icon="badge" tone="mint" note="Active employment records" loading={!summary && !summaryError}/>
            <Metric label="OTHER STATUSES" value={summary ? Math.max(0, summary.total - summary.active).toLocaleString() : '—'} icon="clock" tone="amber" note="Non-active status records" loading={!summary && !summaryError}/>
            <Metric label="ORGANIZATION" value="Scoped" icon="building" tone="violet" note={context.organizationName} loading={false}/>
          </section>
          {summaryError && <p className="staff-note" role="status">Staff totals are temporarily unavailable: {summaryError}</p>}

          <section className="staff-panel" aria-label="Staff directory records">
            <div className="staff-toolbar"><label className="staff-search"><span className="sr-only">Search staff</span><Icon name="search" size={17}/><input value={searchDraft} onChange={(event) => { setPage(1); setSearchDraft(event.target.value); }} placeholder="Search by name, employee number or title…" aria-label="Search by name, employee number or title"/>{searchDraft && <button type="button" aria-label="Clear search" onClick={() => { setPage(1); setSearchDraft(''); }}><Icon name="close" size={16}/></button>}</label><div className="staff-toolbar-actions"><span className="scope-label"><Icon name="shield" size={14}/> Organization scoped</span><button className="staff-refresh" onClick={() => setReload((value) => value + 1)} aria-label="Refresh staff directory"><Icon name="arrow" size={15}/></button></div></div>
            <div className="staff-filterbar"><div className="staff-filter-label"><Icon name="list" size={15}/> Employment status</div><div className="staff-filter-tabs"><button className={`staff-filter-tab ${employmentStatus === '' ? 'selected' : ''}`} onClick={() => { setPage(1); setEmploymentStatus(''); }}>All staff</button>{uniqueStatuses.map((status) => <button key={status} className={`staff-filter-tab ${employmentStatus === status ? 'selected' : ''}`} onClick={() => { setPage(1); setEmploymentStatus(status); }}>{titleCase(status)}</button>)}</div></div>

            {listError ? <div className="staff-state staff-error" role="alert"><span className="staff-state-icon"><Icon name="shield" size={20}/></span><strong>Unable to load staff</strong><p>We couldn’t retrieve staff records right now.</p><span className="staff-error-detail">{listError}</span><button className="staff-button-secondary btn-tone btn-secondary" onClick={() => setReload((value) => value + 1)}>Retry</button></div>
              : loading ? <StaffTableSkeleton/>
                : staff.length === 0 ? <div className="staff-state"><span className="staff-state-icon"><Icon name="users" size={20}/></span><strong>{search || employmentStatus ? 'No staff members found' : 'No staff members yet'}</strong><p>{search || employmentStatus ? 'Try adjusting your search or filters.' : 'There are no staff records in this organization.'}</p>{!search && !employmentStatus && canCreate && <button className="staff-button-secondary btn-tone btn-confirm" onClick={openCreate}>Add the first staff member</button>}</div>
                  : <>
                    <div className="staff-table-scroll"><table className="staff-table"><thead><tr><th>EMPLOYEE</th><th>TITLE</th><th>CONTACT</th><th>DEPARTMENT</th><th>FACILITY</th><th>STATUS</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{staff.map((person) => {
                      const current = assignmentsFor(person);
                      const primary = current.find((assignment) => assignment.is_primary) ?? current[0];
                      const department = primary ? departmentMap.get(primary.department_id) : undefined;
                      const facility = department ? facilityMap.get(department.facilityId) : undefined;
                      const name = displayName(person);
                      return <tr key={person.id}>
                        <td><Link className="staff-person" href={`/staff/${encodeURIComponent(person.id)}`}><span className="staff-avatar-wrap"><span className="staff-avatar">{initials(person)}</span><i className={`staff-avatar-status ${person.employmentStatus.toLowerCase() === 'active' ? 'is-active' : ''}`}/></span><span className="staff-person-copy"><strong>{name}</strong><span className="staff-employee-id">{person.employeeNumber || 'Employee number not provided'}</span></span></Link></td>
                        <td><span className="staff-title">{person.professionalTitle || 'Not provided'}</span></td>
                        <td><span className="staff-contact">{person.phone || person.email || 'Not provided'}</span>{person.phone && person.email && <span className="staff-contact-secondary">{person.email}</span>}</td>
                        <td>{!canReadAssignments ? <span className="staff-muted">Restricted</span> : primary ? <span className="staff-assignment-name">{department?.name || 'Assignment recorded'}{current.length > 1 && <small>+{current.length - 1} more</small>}</span> : <span className="staff-muted">Not assigned</span>}</td>
                        <td>{!canReadAssignments ? <span className="staff-muted">Restricted</span> : primary ? <span className="staff-facility-name">{canReadFacilities ? facility?.name || 'Not available' : 'Restricted'}</span> : <span className="staff-muted">Not assigned</span>}</td>
                        <td><span className={`staff-status ${person.employmentStatus.toLowerCase() === 'active' ? 'staff-status-active' : 'staff-status-other'}`}><i/>{titleCase(person.employmentStatus)}</span></td>
                        <td><div className="staff-row-actions"><Link className="staff-view-button" href={`/staff/${encodeURIComponent(person.id)}`}>View</Link><div className="staff-more-wrap"><button className="staff-more" aria-label={`More actions for ${name}`} aria-haspopup="menu" aria-expanded={openMenu === person.id} onClick={() => setOpenMenu((currentMenu) => currentMenu === person.id ? '' : person.id)}><Icon name="more" size={16}/></button>{openMenu === person.id && <div className="staff-row-menu" role="menu"><Link role="menuitem" href={`/staff/${encodeURIComponent(person.id)}`} onClick={() => setOpenMenu('')}>View profile</Link>{canUpdate && <button role="menuitem" onClick={() => { setOpenMenu(''); openEdit(person); }}>Edit staff</button>}</div>}</div></div></td>
                      </tr>;
                    })}</tbody></table></div>
                    <div className="staff-mobile-list">{staff.map((person) => {
                      const current = assignmentsFor(person); const primary = current.find((assignment) => assignment.is_primary) ?? current[0];
                      const department = primary ? departmentMap.get(primary.department_id) : undefined; const facility = department ? facilityMap.get(department.facilityId) : undefined;
                      return <article className="staff-mobile-card" key={person.id}><div className="staff-mobile-top"><Link className="staff-person" href={`/staff/${encodeURIComponent(person.id)}`}><span className="staff-avatar-wrap"><span className="staff-avatar">{initials(person)}</span><i className={`staff-avatar-status ${person.employmentStatus.toLowerCase() === 'active' ? 'is-active' : ''}`}/></span><span className="staff-person-copy"><strong>{displayName(person)}</strong><span className="staff-employee-id">{person.employeeNumber || 'Employee number not provided'}</span></span></Link><span className={`staff-status ${person.employmentStatus.toLowerCase() === 'active' ? 'staff-status-active' : 'staff-status-other'}`}><i/>{titleCase(person.employmentStatus)}</span></div><div className="staff-mobile-details"><span><b>Title</b>{person.professionalTitle || 'Not provided'}</span><span><b>Contact</b>{person.phone || person.email || 'Not provided'}</span><span><b>Department</b>{!canReadAssignments ? 'Restricted' : department?.name || (primary ? 'Assignment recorded' : 'Not assigned')}</span><span><b>Facility</b>{!canReadAssignments || !canReadFacilities ? 'Restricted' : facility?.name || (primary ? 'Not available' : 'Not assigned')}</span></div><div className="staff-mobile-actions"><Link className="staff-view-button" href={`/staff/${encodeURIComponent(person.id)}`} onClick={(event) => { event.preventDefault(); openStaff(person); }}>View profile</Link>{canUpdate && <button className="staff-view-button btn-tone btn-view" onClick={() => openEdit(person)}>Edit</button>}</div></article>;
                    })}</div>
                  </>}
            <footer className="staff-pagination"><span>{total ? `Showing ${firstRecord}–${lastRecord} of ${total}` : 'No staff records'}</span><div><button disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</button>{Array.from({ length: Math.max(totalPages, 1) }, (_, index) => index + 1).slice(Math.max(0, page - 2), page + 1).map((number) => <button key={number} aria-current={number === page ? 'page' : undefined} className={number === page ? 'page-current' : ''} disabled={loading} onClick={() => setPage(number)}>{number}</button>)}<button disabled={page >= totalPages || loading} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>Next</button></div></footer>
          </section>
          {assignmentAccessError && canRead && <p className="sr-only">Department details are hidden because staff.department_assignment.read is not granted.</p>}
        </>}
        <footer className="staff-footer"><span><b><Icon name="shield" size={13}/></b> Hargeisa Group Hospital</span><span>{context.role.name} · Secure organization workspace</span><span>{total.toLocaleString()} staff records</span></footer>
      </main>

    {(detailLoading || selected || detailError) && <div className="staff-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !detailLoading) { setSelected(null); setDetailError(''); } }}><aside className="staff-drawer" role="dialog" aria-modal="true" aria-labelledby="staff-detail-title"><header className="staff-drawer-header"><div><span className="staff-drawer-eyebrow">STAFF PROFILE</span><h2 id="staff-detail-title">{selected ? displayName(selected) : 'Staff details'}</h2><p>{context.organizationName}</p></div><button className="staff-close" onClick={() => { setSelected(null); setDetailError(''); }} aria-label="Close staff profile"><Icon name="close" size={16}/></button></header>{detailLoading ? <StaffTableSkeleton detail/> : detailError ? <div className="staff-state staff-error" role="alert"><strong>Staff details could not be loaded</strong><p>{detailError}</p></div> : selected && <div className="staff-drawer-body"><section className="staff-profile-card"><span className="staff-avatar staff-avatar-large">{initials(selected)}</span><div><h3>{displayName(selected)}</h3><p>{selected.professionalTitle || 'Title not provided'}</p><span className={`staff-status ${selected.employmentStatus.toLowerCase() === 'active' ? 'staff-status-active' : 'staff-status-other'}`}><i/>{titleCase(selected.employmentStatus)}</span></div></section><section className="staff-detail-section"><h3>Personal information</h3><div className="staff-detail-grid"><Detail label="Full name" value={displayName(selected)}/><Detail label="Phone" value={selected.phone || 'Not provided'}/><Detail label="Email" value={selected.email || 'Not provided'}/></div></section><section className="staff-detail-section"><h3>Employment</h3><div className="staff-detail-grid"><Detail label="Employee number" value={selected.employeeNumber || 'Not provided'}/><Detail label="Job title" value={selected.professionalTitle || 'Not provided'}/><Detail label="Hire date" value={dateLabel(selected.hireDate)}/><Detail label="Organization" value={context.organizationName}/></div></section><section className="staff-detail-section"><h3>Department &amp; facility</h3>{!canReadAssignments ? <p className="staff-detail-empty">Your role cannot read department assignments.</p> : detailAssignmentsUnavailable ? <p className="staff-detail-empty">Department assignments could not be loaded. Retry the staff profile to try again.</p> : currentAssignments.length ? currentAssignments.map((assignment) => { const department = departmentMap.get(assignment.department_id); const facility = department ? facilityMap.get(department.facilityId) : undefined; return <div className="staff-assignment-card" key={assignment.id}><strong>{department?.name || 'Department assignment'}</strong><span>{canReadFacilities ? facility?.name || 'Facility not available' : 'Facility access restricted'}</span>{(assignment.job_title || department?.name) && <small>{assignment.job_title || department?.name}{assignment.is_primary ? ' · Primary assignment' : ''}</small>}</div>; }) : <p className="staff-detail-empty">No active department assignment recorded.</p>}</section><section className="staff-detail-section"><h3>Record</h3><div className="staff-detail-grid"><Detail label="Created" value={dateLabel(selected.createdAt)}/><Detail label="Last updated" value={dateLabel(selected.updatedAt)}/></div></section><div className="staff-drawer-actions">{canUpdate && <button className="staff-button-secondary btn-tone btn-view" onClick={() => openEdit(selected)}>Edit staff profile</button>}<button className="staff-button-primary" onClick={() => setSelected(null)}>Done</button></div></div>}</aside></div>}

    {formOpen && <div className="staff-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setFormOpen(false); }}><section className="staff-form-dialog" role="dialog" aria-modal="true" aria-labelledby="staff-form-title"><header className="staff-drawer-header"><div><span className="staff-drawer-eyebrow">STAFF DIRECTORY</span><h2 id="staff-form-title">{formStaff ? 'Edit staff profile' : 'Add staff member'}</h2><p>{context.organizationName}</p></div><button className="staff-close" onClick={() => !saving && setFormOpen(false)} aria-label="Close staff form"><Icon name="close" size={16}/></button></header><form onSubmit={saveStaff} className="staff-form-body"><div className="staff-form-grid"><Field label="First name" required value={form.firstName} onChange={(value) => setForm((current) => ({ ...current, firstName: value }))}/><Field label="Middle name" value={form.middleName} onChange={(value) => setForm((current) => ({ ...current, middleName: value }))}/><Field label="Last name" value={form.lastName} onChange={(value) => setForm((current) => ({ ...current, lastName: value }))}/><Field label="Display name" value={form.displayName} onChange={(value) => setForm((current) => ({ ...current, displayName: value }))}/><Field label="Employee number" value={form.employeeNumber} onChange={(value) => setForm((current) => ({ ...current, employeeNumber: value }))}/><Field label="Professional title" value={form.professionalTitle} onChange={(value) => setForm((current) => ({ ...current, professionalTitle: value }))}/><Field label="Phone" type="tel" value={form.phone} onChange={(value) => setForm((current) => ({ ...current, phone: value }))}/><Field label="Email" type="email" value={form.email} onChange={(value) => setForm((current) => ({ ...current, email: value }))}/><Field label="Hire date" type="date" value={form.hireDate} onChange={(value) => setForm((current) => ({ ...current, hireDate: value }))}/>{formStaff && <label className="staff-field"><span>Employment status</span><select value={form.employmentStatus} onChange={(event) => setForm((current) => ({ ...current, employmentStatus: event.target.value }))}>{[...new Set([form.employmentStatus, ...statusOptions])].filter(Boolean).map((value) => <option key={value} value={value}>{titleCase(value)}</option>)}</select></label>}</div>{formError && <div className="staff-form-error" role="alert">{formError}</div>}<footer className="staff-form-footer"><button type="button" className="staff-button-secondary btn-tone btn-danger" disabled={saving} onClick={() => setFormOpen(false)}>Cancel</button><button type="submit" className="staff-button-primary btn-tone btn-confirm" disabled={saving || !form.firstName.trim()}>{saving ? 'Saving…' : formStaff ? 'Save changes' : 'Add staff member'}</button></footer></form></section></div>}
    {savedMessage && <div className="staff-toast" role="status"><span><Icon name="check" size={15}/></span>{savedMessage}<button onClick={() => setSavedMessage('')} aria-label="Dismiss message"><Icon name="close" size={16}/></button></div>}
  </>;
}

function Detail({ label, value }: { label: string; value: string }) { return <div><span>{label}</span><strong>{value}</strong></div>; }
function Field({ label, value, onChange, type = 'text', required = false }: { label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean }) { return <label className="staff-field"><span>{label}{required && <i>*</i>}</span><input required={required} type={type} value={value} onChange={(event) => onChange(event.target.value)}/></label>; }
function Metric({ label, value, icon, tone, note, loading }: { label: string; value: string; icon: string; tone: string; note: string; loading: boolean }) { return <article className="metric-card staff-metric-card"><div className="metric-top"><span className={`metric-icon ${tone}`}><Icon name={icon} size={17}/></span><span className="metric-menu" aria-hidden="true">·</span></div>{loading ? <span className="staff-metric-skeleton"/> : <div className="metric-value">{value}</div>}<div className="metric-label">{label}</div><div className="metric-note"><i className="note-dot"/>{note}</div></article>; }
function StaffLoadingScreen() { return <main className="dashboard"><div className="staff-panel"><div className="staff-skeleton-title"/><div className="staff-skeleton-toolbar"/> <StaffTableSkeleton/></div></main>; }
function StaffTableSkeleton({ detail = false }: { detail?: boolean }) { return <div className={`staff-skeleton-table ${detail ? 'staff-skeleton-detail' : ''}`} aria-label="Loading staff records">{Array.from({ length: detail ? 3 : 5 }, (_, index) => <div className="staff-skeleton-row" key={index}><i/><span><b/><b/></span><i/><i/><i/></div>)}</div>; }
