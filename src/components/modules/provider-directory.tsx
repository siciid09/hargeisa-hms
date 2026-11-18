"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import styles from './provider-directory.module.css';
import { humanizeLabel } from '@/lib/labels';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Context = { permissions: string[]; organizationName: string };
type Department = { id: string; name: string; jobTitle: string | null; isPrimary: boolean; facilityId: string; facilityName: string };
type Provider = {
  id: string; employeeNumber: string | null; firstName: string; middleName: string | null; lastName: string | null;
  displayName: string | null; phone: string | null; email: string | null; employmentStatus: string;
  professionalTitle: string | null; licenseNumber: string | null; licenseExpiryDate: string | null;
  departments: Department[]; scheduleCount: number | null; createdAt: string; updatedAt: string;
};
type Schedule = {
  id: string; staffId: string; departmentId: string | null; locationId: string | null; weekday: number | null;
  startsTime: string | null; endsTime: string | null; effectiveFrom: string | null; effectiveTo: string | null;
  slotMinutes: number | null; active: boolean; metadata: Record<string, unknown>;
};
type FilterData = { employmentStatuses: string[]; departments: { id: string; name: string }[]; facilities: { id: string; name: string }[] };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string; details?: unknown }; meta?: { total: number; page: number; limit: number; totalPages: number } };
type ProviderForm = { firstName: string; middleName: string; lastName: string; displayName: string; employeeNumber: string; professionalTitle: string; licenseNumber: string; licenseExpiryDate: string; phone: string; email: string; employmentStatus: string };
type ScheduleForm = { departmentId: string; weekday: string; startsTime: string; endsTime: string; effectiveFrom: string; effectiveTo: string; slotMinutes: string; active: boolean };

const blankProvider: ProviderForm = { firstName: '', middleName: '', lastName: '', displayName: '', employeeNumber: '', professionalTitle: '', licenseNumber: '', licenseExpiryDate: '', phone: '', email: '', employmentStatus: 'active' };
const blankSchedule: ScheduleForm = { departmentId: '', weekday: '', startsTime: '', endsTime: '', effectiveFrom: '', effectiveTo: '', slotMinutes: '', active: true };
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let payload: Envelope<T>;
  try { payload = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !payload.success || payload.data === undefined) {
    const serverMessage = payload.error?.message;
    const error = new Error(response.status === 401 ? 'Your session has expired. Please sign in again.' : response.status === 403 ? (serverMessage || 'You do not have permission to view this information.') : response.status === 404 ? (serverMessage || 'This provider is no longer available in your organization.') : response.status >= 500 ? 'The provider service could not complete the request. Please try again.' : (serverMessage || fallback)) as Error & { details?: unknown };
    error.details = payload.error?.details;
    throw error;
  }
  return payload;
}

function providerName(provider: Provider) {
  return provider.displayName?.trim() || [provider.firstName, provider.middleName, provider.lastName].filter(Boolean).join(' ');
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'P';
}

function prettyStatus(status: string) {
  return humanizeLabel(status, '');
}

function dateLabel(value: string | null) {
  if (!value) return 'No end date';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

export function ProviderDirectory({ token }: { token: string }) {
  const deepLinkProviderId = useRef('');
  const [session, setSession] = useState<Session>(() => {
    if (typeof window === 'undefined') return { accessToken: token };
    try {
      const saved = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
      return { accessToken: token, refreshToken: saved?.refreshToken ?? null };
    } catch { return { accessToken: token }; }
  });
  const [context, setContext] = useState<Context | null>(null);
  const [contextError, setContextError] = useState('');
  const [contextLoading, setContextLoading] = useState(true);
  const [filters, setFilters] = useState<FilterData>({ employmentStatuses: [], departments: [], facilities: [] });
  const [rows, setRows] = useState<Provider[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [facilityId, setFacilityId] = useState('');
  const [employmentStatus, setEmploymentStatus] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<Provider | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [scheduleError, setScheduleError] = useState('');
  const [providerDialog, setProviderDialog] = useState<'create' | 'edit' | null>(null);
  const [providerForm, setProviderForm] = useState<ProviderForm>(blankProvider);
  const [providerSaveError, setProviderSaveError] = useState('');
  const [providerSaving, setProviderSaving] = useState(false);
  const [scheduleDialog, setScheduleDialog] = useState<'create' | 'edit' | null>(null);
  const [scheduleForm, setScheduleForm] = useState<ScheduleForm>(blankSchedule);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [scheduleSaveError, setScheduleSaveError] = useState('');
  const [scheduleSaving, setScheduleSaving] = useState(false);

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${session.accessToken || ''}`);
    let response = await fetch(path, { ...init, headers, cache: 'no-store' });
    if (response.status === 401 && session.refreshToken) {
      const refresh = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }) });
      const refreshed = await readEnvelope<Session>(refresh, 'Your session has expired. Please sign in again.');
      if (!refreshed.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const next = { ...session, ...refreshed.data, refreshToken: refreshed.data.refreshToken || session.refreshToken };
      setSession(next);
      sessionStorage.setItem('hms-session', JSON.stringify(next));
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set('Authorization', `Bearer ${next.accessToken}`);
      response = await fetch(path, { ...init, headers: retryHeaders, cache: 'no-store' });
    }
    return response;
  }, [session]);

  const permissions = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const canRead = ['staff.read', 'staff.department_assignment.read', 'departments.read', 'facilities.read'].every((permission) => permissions.has(permission));
  const canCreate = permissions.has('staff.create');
  const canUpdate = permissions.has('staff.update');
  const canReadSchedules = permissions.has('provider_schedules.read');
  const canCreateSchedules = permissions.has('provider_schedules.create');
  const canUpdateSchedules = permissions.has('provider_schedules.update');

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void apiFetch('/api/v1/auth/context').then((response) => readEnvelope<Context>(response, 'Your account access could not be loaded.')).then((payload) => {
        if (active) { setContext(payload.data ?? null); setContextError(''); }
      }).catch((error: unknown) => { if (active) setContextError(error instanceof Error ? error.message : 'Your account access could not be loaded.'); }).finally(() => { if (active) setContextLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [apiFetch]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchDraft.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  useEffect(() => {
    if (!context || !canRead) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiFetch('/api/v1/providers/filters', { signal: controller.signal }).then((response) => readEnvelope<FilterData>(response, 'Provider filters could not be loaded.')).then((payload) => setFilters(payload.data ?? { employmentStatuses: [], departments: [], facilities: [] })).catch(() => { if (!controller.signal.aborted) setFilters({ employmentStatuses: [], departments: [], facilities: [] }); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canRead, context]);

  useEffect(() => {
    if (!context || !canRead) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '12' });
    if (search) params.set('q', search);
    if (departmentId) params.set('departmentId', departmentId);
    if (facilityId) params.set('facilityId', facilityId);
    if (employmentStatus) params.set('employmentStatus', employmentStatus);
    const timer = window.setTimeout(() => {
      setLoading(true);
      setListError('');
      void apiFetch(`/api/v1/providers?${params}`, { signal: controller.signal }).then((response) => readEnvelope<Provider[]>(response, 'Providers could not be loaded.')).then((payload) => {
        if (!controller.signal.aborted) { setRows(payload.data ?? []); setTotal(payload.meta?.total ?? payload.data?.length ?? 0); setTotalPages(Math.max(1, payload.meta?.totalPages ?? 1)); }
      }).catch((error: unknown) => { if (!controller.signal.aborted) { setRows([]); setTotal(0); setTotalPages(1); setListError(error instanceof Error ? error.message : 'Providers could not be loaded.'); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canRead, context, departmentId, employmentStatus, facilityId, page, reload, search]);

  async function openProvider(provider: Pick<Provider, 'id'>) {
    setSelected(null); setSchedules([]); setScheduleError(''); setDetailError(''); setDetailLoading(true);
    try {
      const response = await apiFetch(`/api/v1/providers/${encodeURIComponent(provider.id)}`);
      const result = await readEnvelope<Provider>(response, 'Provider details could not be loaded.');
      setSelected(result.data!);
      if (canReadSchedules) {
        try {
          const scheduleResponse = await apiFetch(`/api/v1/provider-schedules?staffId=${encodeURIComponent(provider.id)}&limit=100`);
          const scheduleResult = await readEnvelope<Schedule[]>(scheduleResponse, 'Provider schedules could not be loaded.');
          setSchedules(scheduleResult.data ?? []);
        } catch (error) { setScheduleError(error instanceof Error ? error.message : 'Provider schedules could not be loaded.'); }
      }
    } catch (error) { setDetailError(error instanceof Error ? error.message : 'Provider details could not be loaded.'); }
    finally { setDetailLoading(false); }
  }

  useEffect(() => {
    if (!context || !canRead || typeof window === 'undefined') return;
    const providerId = new URLSearchParams(window.location.search).get('providerId');
    if (!providerId || deepLinkProviderId.current === providerId) return;
    deepLinkProviderId.current = providerId;
    void openProvider({ id: providerId });
    // This entry point only reads the providerId once when the Providers module loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRead, context]);

  function beginProviderCreate() { setProviderForm(blankProvider); setProviderSaveError(''); setProviderDialog('create'); }
  function beginProviderEdit() {
    if (!selected) return;
    setProviderForm({ firstName: selected.firstName, middleName: selected.middleName ?? '', lastName: selected.lastName ?? '', displayName: selected.displayName ?? '', employeeNumber: selected.employeeNumber ?? '', professionalTitle: selected.professionalTitle ?? '', licenseNumber: selected.licenseNumber ?? '', licenseExpiryDate: selected.licenseExpiryDate ?? '', phone: selected.phone ?? '', email: selected.email ?? '', employmentStatus: selected.employmentStatus });
    setProviderSaveError(''); setProviderDialog('edit');
  }

  async function saveProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setProviderSaving(true); setProviderSaveError('');
    const blankToNull = (value: string) => value.trim() || null;
    const payload = {
      firstName: providerForm.firstName.trim(), middleName: blankToNull(providerForm.middleName), lastName: blankToNull(providerForm.lastName),
      displayName: blankToNull(providerForm.displayName), employeeNumber: blankToNull(providerForm.employeeNumber),
      professionalTitle: blankToNull(providerForm.professionalTitle), licenseNumber: blankToNull(providerForm.licenseNumber),
      licenseExpiryDate: blankToNull(providerForm.licenseExpiryDate), phone: blankToNull(providerForm.phone),
      email: blankToNull(providerForm.email), employmentStatus: providerForm.employmentStatus.trim(),
    };
    try {
      const isEdit = providerDialog === 'edit' && selected;
      const response = await apiFetch(isEdit ? `/api/v1/providers/${encodeURIComponent(selected.id)}` : '/api/v1/providers', {
        method: isEdit ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await readEnvelope<Provider>(response, 'Provider could not be saved.');
      setProviderDialog(null); setSelected(result.data!); setReload((current) => current + 1);
    } catch (error) { setProviderSaveError(error instanceof Error ? error.message : 'Provider could not be saved.'); }
    finally { setProviderSaving(false); }
  }

  function beginScheduleCreate() {
    setEditingScheduleId(null); setScheduleForm({ ...blankSchedule, departmentId: selected?.departments.find((department) => department.isPrimary)?.id ?? selected?.departments[0]?.id ?? '' });
    setScheduleSaveError(''); setScheduleDialog('create');
  }
  function beginScheduleEdit(schedule: Schedule) {
    setEditingScheduleId(schedule.id);
    setScheduleForm({ departmentId: schedule.departmentId ?? '', weekday: schedule.weekday === null ? '' : String(schedule.weekday), startsTime: schedule.startsTime?.slice(0, 5) ?? '', endsTime: schedule.endsTime?.slice(0, 5) ?? '', effectiveFrom: schedule.effectiveFrom ?? '', effectiveTo: schedule.effectiveTo ?? '', slotMinutes: schedule.slotMinutes === null ? '' : String(schedule.slotMinutes), active: schedule.active });
    setScheduleSaveError(''); setScheduleDialog('edit');
  }

  async function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setScheduleSaving(true); setScheduleSaveError('');
    const payload = {
      ...(scheduleDialog === 'create' ? { staffId: selected.id } : {}),
      departmentId: scheduleForm.departmentId || null,
      weekday: scheduleForm.weekday === '' ? null : Number(scheduleForm.weekday),
      startsTime: scheduleForm.startsTime || null, endsTime: scheduleForm.endsTime || null,
      effectiveFrom: scheduleForm.effectiveFrom || null, effectiveTo: scheduleForm.effectiveTo || null,
      slotMinutes: scheduleForm.slotMinutes ? Number(scheduleForm.slotMinutes) : null,
      active: scheduleForm.active,
    };
    try {
      const editing = scheduleDialog === 'edit' && editingScheduleId;
      const response = await apiFetch(editing ? `/api/v1/provider-schedules/${encodeURIComponent(editingScheduleId)}` : '/api/v1/provider-schedules', {
        method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      await readEnvelope<Schedule>(response, 'Schedule could not be saved.');
      const refresh = await apiFetch(`/api/v1/provider-schedules?staffId=${encodeURIComponent(selected.id)}&limit=100`);
      const schedulesResult = await readEnvelope<Schedule[]>(refresh, 'Provider schedules could not be loaded.');
      setSchedules(schedulesResult.data ?? []); setScheduleDialog(null);
    } catch (error) { setScheduleSaveError(error instanceof Error ? error.message : 'Schedule could not be saved.'); }
    finally { setScheduleSaving(false); }
  }

  function clearFilters() { setSearchDraft(''); setSearch(''); setDepartmentId(''); setFacilityId(''); setEmploymentStatus(''); setPage(1); }

  if (contextLoading) return <section className="module-view"><div className="module-skeleton" aria-label="Loading provider directory"><div className="module-skeleton-row"><i/><i/><i/><i/></div></div></section>;
  if (contextError || !context) return <section className="module-view"><div className="module-message module-error"><div><strong>Provider directory access could not be loaded</strong><span>{contextError || 'Your account context is unavailable.'}</span></div></div></section>;

  const activeFilters = Boolean(search || departmentId || facilityId || employmentStatus);
  const statusTone = (status: string) => {
    const normalized = status.trim().toLowerCase();
    if (normalized === 'active') return styles.statusActive;
    if (/inactive|suspend|terminat|dismiss/.test(normalized)) return styles.statusInactive;
    if (/leave|pending|probation/.test(normalized)) return styles.statusPending;
    return styles.statusNeutral;
  };

  return <section className={`${styles.directory} module-view mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8`} aria-labelledby="providers-title">
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><div className="eyebrow"><span className="live-dot"/> CLINICAL DIRECTORY</div><h1 id="providers-title" className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">Doctors &amp; Providers</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Browse clinical staff profiles and their configured schedules for {context.organizationName || 'your organization'}.</p></div>
      <div className="flex items-center gap-3">{canRead && <span className="rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600">{total.toLocaleString()} {total === 1 ? 'provider' : 'providers'}</span>}{canCreate && <button className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 btn-tone btn-confirm" onClick={beginProviderCreate}><Icon name="plus" size={17}/> Add Provider</button>}</div>
    </div>

    {!canRead ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900"><strong>Access restricted</strong><p className="mt-1 text-amber-800">This directory requires staff, department-assignment, department, and facility read permissions.</p></div> : <>
      <div className="sticky top-3 z-10 mb-6 rounded-2xl border border-slate-200 bg-white/90 p-3 shadow-sm backdrop-blur-md sm:p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-3 rounded-full border border-slate-200 bg-slate-50 px-4 text-slate-400 transition focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20"><Icon name="search" size={18}/><input className="min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400" value={searchDraft} onChange={(event) => { setPage(1); setSearchDraft(event.target.value); }} placeholder="Search providers, titles, departments..." aria-label="Search doctors and providers"/>{searchDraft && <button className="text-slate-400 hover:text-slate-700" onClick={() => { setPage(1); setSearchDraft(''); }} aria-label="Clear search">×</button>}</label>
          <div className="flex flex-wrap items-center gap-2">
            {filters.departments.length > 0 && <select className="h-10 max-w-[190px] rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" value={departmentId} onChange={(event) => { setPage(1); setDepartmentId(event.target.value); }} aria-label="Filter by department"><option value="">All departments</option>{filters.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
            {filters.facilities.length > 0 && <select className="h-10 max-w-[190px] rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" value={facilityId} onChange={(event) => { setPage(1); setFacilityId(event.target.value); }} aria-label="Filter by facility"><option value="">All facilities</option>{filters.facilities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
            {filters.employmentStatuses.length > 0 && <select className="h-10 max-w-[180px] rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" value={employmentStatus} onChange={(event) => { setPage(1); setEmploymentStatus(event.target.value); }} aria-label="Filter by employment status"><option value="">All statuses</option>{filters.employmentStatuses.map((status) => <option key={status} value={status}>{prettyStatus(status)}</option>)}</select>}
            <div className="inline-flex rounded-xl bg-slate-100 p-1" role="group" aria-label="Directory view"><button onClick={() => setView('grid')} aria-pressed={view === 'grid'} className={`flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition ${view === 'grid' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}><Icon name="grid" size={15}/> Grid</button><button onClick={() => setView('list')} aria-pressed={view === 'list'} className={`flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition ${view === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}><Icon name="list" size={15}/> List</button></div>
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500"><span>{context.organizationName} · organization scoped</span><div className="flex items-center gap-3"><span>{total === 0 ? 'No providers' : `Showing ${(page - 1) * 12 + 1}–${Math.min(page * 12, total)} of ${total}`}</span><button className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" onClick={() => setReload((value) => value + 1)} aria-label="Refresh providers"><Icon name="arrow" size={15}/></button></div></div>
      </div>

      {listError ? <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm"><div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-600"><Icon name="shield" size={22}/></div><h2 className="font-semibold text-slate-900">Unable to load providers</h2><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">{listError}</p><button className="mt-5 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-secondary" onClick={() => setReload((value) => value + 1)}>Retry</button></div>
        : loading ? <div className={view === 'grid' ? 'grid gap-4 sm:grid-cols-2 xl:grid-cols-3' : 'space-y-3'} aria-label="Loading providers">{Array.from({ length: view === 'grid' ? 8 : 5 }, (_, index) => <div key={index} className="animate-pulse rounded-2xl border border-slate-200 bg-white p-5"><div className="flex items-center gap-4"><div className="h-20 w-20 rounded-full bg-slate-200"/><div className="flex-1 space-y-3"><div className="h-5 w-3/4 rounded-md bg-slate-200"/><div className="h-4 w-1/2 rounded-md bg-slate-100"/></div></div><div className="mt-5 h-4 w-2/3 rounded bg-slate-100"/></div>)}</div>
        : rows.length === 0 ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white/80 px-6 py-14 text-center"><div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full border-2 border-dashed border-slate-200 bg-slate-50 text-blue-500"><Icon name="doctor" size={25}/></div><h2 className="text-lg font-semibold text-slate-900">{activeFilters ? 'No matching providers' : 'No providers found'}</h2><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">{activeFilters ? 'Try changing your search or filters.' : 'There are currently no provider profiles in this organization.'}</p>{activeFilters ? <button className="mt-4 text-sm font-semibold text-blue-700 hover:text-blue-800" onClick={clearFilters}>Clear filters</button> : canCreate && <button className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 btn-tone btn-confirm" onClick={beginProviderCreate}><Icon name="plus" size={16}/> Add Provider</button>}</div>
        : view === 'grid' ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{rows.map((provider) => <article key={provider.id} className="group rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition duration-300 ease-out hover:-translate-y-1 hover:shadow-lg"><div className="flex items-start justify-between"><div className="grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-blue-50 to-blue-100 text-xl font-semibold text-blue-700 ring-4 ring-slate-50">{initials(providerName(provider))}</div><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${statusTone(provider.employmentStatus)}`}>{prettyStatus(provider.employmentStatus)}</span></div><h2 className="mt-5 truncate text-lg font-semibold tracking-tight text-slate-900">{providerName(provider)}</h2><p className="mt-1 truncate text-sm font-medium text-blue-700">{provider.professionalTitle || 'Provider'}</p><div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-xs text-slate-500">{provider.employeeNumber && <p className="flex justify-between gap-3"><span>Staff ID</span><span className="truncate font-medium text-slate-700">{provider.employeeNumber}</span></p>}<p className="flex justify-between gap-3"><span>Department</span><span className="truncate text-right font-medium text-slate-700">{provider.departments[0]?.name || 'Not assigned'}</span></p><p className="flex justify-between gap-3"><span>Facility</span><span className="truncate text-right font-medium text-slate-700">{provider.departments[0]?.facilityName || 'Not assigned'}</span></p></div><div className="mt-5 flex items-center justify-between gap-2"><button className="inline-flex h-9 items-center gap-2 rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 btn-tone btn-view" onClick={() => void openProvider(provider)}>View profile <Icon name="chevron" size={14}/></button>{canUpdate && <span className="text-[11px] text-slate-400">Edit available in profile</span>}</div></article>)}</div>
        : <><div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:block"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-4 font-semibold">Provider</th><th className="px-4 py-4 font-semibold">Department</th><th className="px-4 py-4 font-semibold">Facility</th><th className="px-4 py-4 font-semibold">Status</th><th className="px-4 py-4 font-semibold">Schedule</th><th className="px-5 py-4 text-right font-semibold">Actions</th></tr></thead><tbody className="divide-y divide-slate-100">{rows.map((provider) => <tr key={provider.id} className="hover:bg-slate-50/70"><td className="px-5 py-4"><div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-blue-50 to-blue-100 text-sm font-semibold text-blue-700">{initials(providerName(provider))}</span><span><strong className="block font-semibold text-slate-900">{providerName(provider)}</strong><small className="text-slate-500">{provider.professionalTitle || 'Provider'}{provider.employeeNumber ? ` · ${provider.employeeNumber}` : ''}</small></span></div></td><td className="px-4 py-4 text-slate-600">{provider.departments[0]?.name || 'Not assigned'}</td><td className="px-4 py-4 text-slate-600">{provider.departments[0]?.facilityName || 'Not assigned'}</td><td className="px-4 py-4"><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusTone(provider.employmentStatus)}`}>{prettyStatus(provider.employmentStatus)}</span></td><td className="px-4 py-4 text-slate-600">{canReadSchedules ? 'Open profile' : 'Restricted'}</td><td className="px-5 py-4 text-right"><button className="text-xs font-semibold text-blue-700 hover:text-blue-900" onClick={() => void openProvider(provider)}>View profile</button></td></tr>)}</tbody></table></div><div className="grid gap-3 lg:hidden">{rows.map((provider) => <article key={provider.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center gap-3"><span className="grid h-12 w-12 place-items-center rounded-full bg-blue-50 font-semibold text-blue-700">{initials(providerName(provider))}</span><div className="min-w-0 flex-1"><h2 className="truncate font-semibold text-slate-900">{providerName(provider)}</h2><p className="truncate text-xs text-blue-700">{provider.professionalTitle || 'Provider'}</p></div><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${statusTone(provider.employmentStatus)}`}>{prettyStatus(provider.employmentStatus)}</span></div><div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>{provider.departments[0]?.name || 'Not assigned'}</span><button className="font-semibold text-blue-700" onClick={() => void openProvider(provider)}>View profile</button></div></article>)}</div></>}

      {!listError && total > 0 && <div className="mt-5 flex flex-col items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500 sm:flex-row"><span>Showing {(page - 1) * 12 + 1}–{Math.min(page * 12, total)} of {total}</span><div className="flex items-center gap-3"><button className="rounded-lg border border-slate-200 px-3 py-2 font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 btn-tone btn-secondary" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button><span>Page {page} of {totalPages}</span><button className="rounded-lg border border-slate-200 px-3 py-2 font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 btn-tone btn-secondary" disabled={page >= totalPages || loading} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>Next</button></div></div>}
    </>}

    {(detailLoading || selected || detailError) && <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 p-3 backdrop-blur-sm" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !detailLoading) { setSelected(null); setDetailError(''); } }}><section className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="provider-detail-title"><header className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-100 bg-white/95 px-5 py-5 backdrop-blur sm:px-7"><div><div className="eyebrow"><span className="live-dot"/> PROVIDER PROFILE</div><h2 id="provider-detail-title" className="mt-2 text-xl font-semibold text-slate-900">{selected ? providerName(selected) : 'Provider profile'}</h2></div><button className="grid h-9 w-9 place-items-center rounded-xl text-slate-500 hover:bg-slate-100" onClick={() => { setSelected(null); setDetailError(''); }} aria-label="Close provider profile">×</button></header>{detailLoading ? <div className="space-y-4 p-7"><div className="h-20 w-20 animate-pulse rounded-full bg-slate-200"/><div className="h-5 w-1/2 animate-pulse rounded bg-slate-200"/><div className="h-24 animate-pulse rounded-2xl bg-slate-100"/></div> : detailError ? <div className="p-7 text-sm text-rose-700">{detailError}</div> : selected && <div className="space-y-7 p-5 sm:p-7"><div className="flex flex-col gap-5 sm:flex-row sm:items-center"><span className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-gradient-to-br from-blue-50 to-blue-100 text-2xl font-semibold text-blue-700 ring-4 ring-slate-50">{initials(providerName(selected))}</span><div className="min-w-0 flex-1"><h3 className="text-2xl font-semibold tracking-tight text-slate-900">{providerName(selected)}</h3><p className="mt-1 text-sm font-medium text-blue-700">{selected.professionalTitle || 'Provider'}</p><div className="mt-3 flex flex-wrap gap-2"><span className={`rounded-full px-3 py-1 text-xs font-medium ${statusTone(selected.employmentStatus)}`}>{prettyStatus(selected.employmentStatus)}</span>{selected.employeeNumber && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">ID {selected.employeeNumber}</span>}</div></div>{context?.permissions.includes('appointments.read') && <a href={`/appointments?providerStaffId=${encodeURIComponent(selected.id)}`} className="rounded-xl border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50">View appointments</a>}{canUpdate && <button className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-view" onClick={beginProviderEdit}>Edit profile</button>}</div>
        <div className="grid gap-3 sm:grid-cols-2">{[['Professional title', selected.professionalTitle], ['License number', selected.licenseNumber], ['License expiry', selected.licenseExpiryDate ? dateLabel(selected.licenseExpiryDate) : null], ['Phone', selected.phone], ['Email', selected.email], ['Employment status', prettyStatus(selected.employmentStatus)]].map(([label, value]) => <div key={label} className="rounded-2xl border border-slate-100 bg-slate-50/70 p-4"><span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</span><strong className="mt-1 block break-words text-sm font-medium text-slate-800">{value || 'Not recorded'}</strong></div>)}</div>
        <section><div className="mb-3 flex items-center justify-between"><div><h3 className="font-semibold text-slate-900">Department &amp; facility</h3><p className="mt-1 text-xs text-slate-500">Assignments from the organization staff directory.</p></div></div>{selected.departments.length ? <div className="grid gap-3 sm:grid-cols-2">{selected.departments.map((department) => <div key={department.id} className="rounded-2xl border border-slate-200 p-4"><strong className="block text-sm text-slate-900">{department.name}</strong><span className="mt-1 block text-xs text-slate-500">{department.facilityName}</span>{department.jobTitle && <span className="mt-2 inline-flex rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">{department.jobTitle}</span>}{department.isPrimary && <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">Primary</span>}</div>)}</div> : <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No department assignment recorded.</p>}</section>
        {canReadSchedules && <section><div className="mb-3 flex items-center justify-between"><div><h3 className="font-semibold text-slate-900">Provider schedule</h3><p className="mt-1 text-xs text-slate-500">Only configured schedule records are shown.</p></div>{canCreateSchedules && <button className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 btn-tone btn-confirm" onClick={beginScheduleCreate}><Icon name="plus" size={14}/> Add schedule</button>}</div>{scheduleError ? <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{scheduleError}</div> : schedules.length ? <div className="space-y-2">{schedules.map((schedule) => <div key={schedule.id} className="flex flex-col gap-2 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><strong className="block text-sm text-slate-800">{schedule.weekday === null ? 'Day not specified' : weekdays[schedule.weekday]}</strong><span className="mt-1 block text-xs text-slate-500">{schedule.startsTime?.slice(0, 5) || 'Time not set'}{schedule.endsTime ? ` – ${schedule.endsTime.slice(0, 5)}` : ''} · {schedule.effectiveFrom ? dateLabel(schedule.effectiveFrom) : 'No start date'} to {dateLabel(schedule.effectiveTo)}</span><span className={`mt-2 inline-flex rounded-full px-2 py-1 text-[10px] font-medium ${schedule.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{schedule.active ? 'Active schedule' : 'Inactive schedule'}</span></div>{canUpdateSchedules && <button className="self-start rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 btn-tone btn-view" onClick={() => beginScheduleEdit(schedule)}>Edit schedule</button>}</div>)}</div> : <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No schedule configured.</p>}</section>}
      </div>}</section></div>}

    {providerDialog && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-3 backdrop-blur-sm"><section className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="provider-form-title"><header className="border-b border-slate-100 px-5 py-5 sm:px-7"><div className="flex items-start justify-between"><div><div className="eyebrow"><span className="live-dot"/> STAFF PROFILE</div><h2 id="provider-form-title" className="mt-2 text-xl font-semibold text-slate-900">{providerDialog === 'create' ? 'Add provider' : 'Edit provider profile'}</h2><p className="mt-1 text-sm text-slate-500">Provider records use the existing organization staff directory.</p></div><button className="rounded-lg px-2 py-1 text-xl text-slate-400 hover:bg-slate-100" onClick={() => setProviderDialog(null)} aria-label="Close provider form">×</button></div></header><form onSubmit={saveProvider} className="space-y-6 p-5 sm:p-7"><div className="grid gap-4 sm:grid-cols-2">{([
      ['firstName', 'First name', 'text', true], ['middleName', 'Middle name', 'text', false], ['lastName', 'Last name', 'text', false], ['displayName', 'Display name', 'text', false], ['professionalTitle', 'Professional title', 'text', false], ['employeeNumber', 'Staff ID', 'text', false], ['licenseNumber', 'License number', 'text', false], ['licenseExpiryDate', 'License expiry', 'date', false], ['phone', 'Phone', 'tel', false], ['email', 'Email', 'email', false], ['employmentStatus', 'Employment status', 'text', true],
      ] as const).map(([key, label, type, required]) => <label key={key} className="grid gap-1.5 text-xs font-medium text-slate-600">{label}{required && <span className="text-rose-500">*</span>}<input required={required} type={type} maxLength={254} className="h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" value={providerForm[key]} onChange={(event) => setProviderForm((current) => ({ ...current, [key]: event.target.value }))}/></label>)}</div><p className="text-xs leading-5 text-slate-500">Enter a professional title or license number so the staff record appears in the provider directory. Specialty and photo are not modeled in the current database.</p>{providerSaveError && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">{providerSaveError}</div>}<footer className="flex flex-col-reverse justify-end gap-2 border-t border-slate-100 pt-4 sm:flex-row"><button type="button" className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-danger" disabled={providerSaving} onClick={() => setProviderDialog(null)}>Cancel</button><button type="submit" disabled={providerSaving} className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 btn-tone btn-confirm">{providerSaving ? 'Saving…' : providerDialog === 'create' ? 'Create provider' : 'Save changes'}</button></footer></form></section></div>}

    {scheduleDialog && selected && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-sm"><section className="w-full max-w-xl rounded-3xl bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="schedule-form-title"><header className="border-b border-slate-100 px-5 py-5"><div className="eyebrow"><span className="live-dot"/> PROVIDER SCHEDULE</div><h2 id="schedule-form-title" className="mt-2 text-xl font-semibold text-slate-900">{scheduleDialog === 'create' ? 'Add schedule' : 'Edit schedule'}</h2></header><form onSubmit={saveSchedule} className="space-y-4 p-5"><div className="grid gap-4 sm:grid-cols-2"><label className="grid gap-1.5 text-xs font-medium text-slate-600">Department<select className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm" value={scheduleForm.departmentId} onChange={(event) => setScheduleForm((current) => ({ ...current, departmentId: event.target.value }))}><option value="">No department</option>{selected.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label><label className="grid gap-1.5 text-xs font-medium text-slate-600">Weekday<select className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm" value={scheduleForm.weekday} onChange={(event) => setScheduleForm((current) => ({ ...current, weekday: event.target.value }))}><option value="">Not specified</option>{weekdays.map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label><label className="grid gap-1.5 text-xs font-medium text-slate-600">Starts<input type="time" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" value={scheduleForm.startsTime} onChange={(event) => setScheduleForm((current) => ({ ...current, startsTime: event.target.value }))}/></label><label className="grid gap-1.5 text-xs font-medium text-slate-600">Ends<input type="time" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" value={scheduleForm.endsTime} onChange={(event) => setScheduleForm((current) => ({ ...current, endsTime: event.target.value }))}/></label><label className="grid gap-1.5 text-xs font-medium text-slate-600">Effective from<input type="date" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" value={scheduleForm.effectiveFrom} onChange={(event) => setScheduleForm((current) => ({ ...current, effectiveFrom: event.target.value }))}/></label><label className="grid gap-1.5 text-xs font-medium text-slate-600">Effective to<input type="date" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" value={scheduleForm.effectiveTo} onChange={(event) => setScheduleForm((current) => ({ ...current, effectiveTo: event.target.value }))}/></label><label className="grid gap-1.5 text-xs font-medium text-slate-600">Appointment slot (minutes)<input type="number" min="1" className="h-11 rounded-xl border border-slate-200 px-3 text-sm" value={scheduleForm.slotMinutes} onChange={(event) => setScheduleForm((current) => ({ ...current, slotMinutes: event.target.value }))}/></label></div>{scheduleSaveError && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">{scheduleSaveError}</div>}<footer className="flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 btn-tone btn-danger" onClick={() => setScheduleDialog(null)} disabled={scheduleSaving}>Cancel</button><button type="submit" className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 btn-tone btn-confirm" disabled={scheduleSaving}>{scheduleSaving ? 'Saving…' : 'Save schedule'}</button></footer></form></section></div>}
  </section>;
}
