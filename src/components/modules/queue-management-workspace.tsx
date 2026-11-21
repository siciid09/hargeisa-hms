'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { QueueBoard } from '@/components/modules/queue-board';
import { RevealMarker } from '@/components/ui/use-reveal';
import { QUEUE_SERVICE_POINTS, SERVICE_POINT_LABELS, type QueueServicePoint } from '@/modules/queue-entries/queue-entry.workflow';

type Envelope<T> = {
  success: boolean;
  data?: T;
  error?: { message?: string };
  meta?: { total?: number; page?: number; limit?: number; totalPages?: number };
};
type Queue = {
  id: string;
  facilityId: string;
  departmentId: string | null;
  locationId: string | null;
  name: string;
  active: boolean;
  servicePoint: string | null;
};
type Facility = { id: string; code: string; name: string; active: boolean };
type Department = { id: string; facilityId: string; code: string; name: string; active: boolean };
type QueueEntry = {
  id: string;
  queueId: string;
  patientId: string;
  appointmentId: string | null;
  encounterId: string | null;
  ticketNumber: string | null;
  priority: string | null;
  status: string;
  joinedAt: string;
  calledAt: string | null;
  serviceStartedAt: string | null;
  completedAt: string | null;
};
type Session = { accessToken?: string | null; refreshToken?: string | null };
type QueuePage = { total: number; page: number; totalPages: number };

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T> & { data: T }> {
  let payload: Envelope<T>;
  try {
    payload = await response.json() as Envelope<T>;
  } catch {
    throw new Error(fallback);
  }
  if (!response.ok || !payload.success || payload.data === undefined) {
    if (response.status === 401) throw new Error('Your session has expired. Please sign in again.');
    throw new Error(payload.error?.message || fallback);
  }
  return payload as Envelope<T> & { data: T };
}

function servicePointLabel(value: string | null | undefined) {
  return value && value in SERVICE_POINT_LABELS ? SERVICE_POINT_LABELS[value as QueueServicePoint] : 'Not set';
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? 'Date unavailable'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function QueueManagementWorkspace() {
  const shell = useHospitalContext();
  const sessionRef = useRef<Session>({ accessToken: shell?.token, refreshToken: shell?.session.refreshToken });
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const organizationWidePermissions = useMemo(() => new Set(shell?.context.organizationWidePermissions ?? []), [shell?.context.organizationWidePermissions]);
  const canReadQueues = organizationWidePermissions.has('queues.read');
  const canReadEntries = organizationWidePermissions.has('queue_entries.read');
  const canReadPatients = permissions.has('patients.read');
  const canCreateQueues = permissions.has('queues.create') && organizationWidePermissions.has('facilities.read');
  const canRenameQueues = organizationWidePermissions.has('queues.update');
  const [queues, setQueues] = useState<Queue[]>([]);
  const [queuePage, setQueuePage] = useState<QueuePage>({ total: 0, page: 1, totalPages: 1 });
  const [queuePageNumber, setQueuePageNumber] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [loadedQueueRequestKey, setLoadedQueueRequestKey] = useState('');
  const [queuesError, setQueuesError] = useState('');
  const [reloadQueues, setReloadQueues] = useState(0);
  const [selectedQueueId, setSelectedQueueId] = useState('');
  const [queueDetails, setQueueDetails] = useState<Queue | null>(null);
  const [loadedDetailsRequestKey, setLoadedDetailsRequestKey] = useState('');
  const [detailsError, setDetailsError] = useState('');
  const [entries, setEntries] = useState<QueueEntry[]>([]);
  const [entriesPage, setEntriesPage] = useState<QueuePage>({ total: 0, page: 1, totalPages: 1 });
  const [entriesPageNumber, setEntriesPageNumber] = useState(1);
  const [loadedEntriesRequestKey, setLoadedEntriesRequestKey] = useState('');
  const [entriesError, setEntriesError] = useState('');
  const [reloadDetails, setReloadDetails] = useState(0);
  const [queueFormOpen, setQueueFormOpen] = useState(false);
  const [queueFormName, setQueueFormName] = useState('');
  const [queueFormFacilityId, setQueueFormFacilityId] = useState('');
  const [queueFormDepartmentId, setQueueFormDepartmentId] = useState('');
  const [queueFormError, setQueueFormError] = useState('');
  const [queueFormSaving, setQueueFormSaving] = useState(false);
  const queueCreateInFlight = useRef(false);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilitiesLoading, setFacilitiesLoading] = useState(false);
  const [facilitiesError, setFacilitiesError] = useState('');
  const [reloadFacilities, setReloadFacilities] = useState(0);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(false);
  const [departmentsError, setDepartmentsError] = useState('');
  const [reloadDepartments, setReloadDepartments] = useState(0);
  const [queueFormServicePoint, setQueueFormServicePoint] = useState('');
  const [servicePointSaving, setServicePointSaving] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);
  const renameInFlight = useRef(false);
  const [queueNotice, setQueueNotice] = useState('');
  const queueRequestKey = `${queuePageNumber}|${search}|${activeFilter}|${reloadQueues}`;
  const detailsRequestKey = `${selectedQueueId}|${reloadDetails}`;
  const entriesRequestKey = `${selectedQueueId}|${entriesPageNumber}|${reloadDetails}`;
  const queuesLoading = canReadQueues && loadedQueueRequestKey !== queueRequestKey;
  const detailsLoading = Boolean(selectedQueueId && canReadQueues && loadedDetailsRequestKey !== detailsRequestKey);
  const entriesLoading = Boolean(selectedQueueId && canReadEntries && loadedEntriesRequestKey !== entriesRequestKey);

  const apiFetch = useCallback(async (url: string, signal?: AbortSignal, init: RequestInit = {}) => {
    const currentSession = sessionRef.current;
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${currentSession.accessToken ?? ''}`);
    let response = await fetch(url, { ...init, headers, cache: 'no-store', signal });
    if (response.status === 401 && currentSession.refreshToken) {
      const refreshResponse = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: currentSession.refreshToken }),
        cache: 'no-store',
        signal,
      });
      const refreshed = await readEnvelope<Session>(refreshResponse, 'Your session has expired. Please sign in again.');
      if (!refreshed.data.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const nextSession = { ...currentSession, ...refreshed.data, refreshToken: refreshed.data.refreshToken || currentSession.refreshToken };
      sessionRef.current = nextSession;
      try {
        const saved = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
        sessionStorage.setItem('hms-session', JSON.stringify({ ...saved, ...nextSession }));
      } catch { /* Keep the refreshed token in memory if storage is unavailable. */ }
      headers.set('Authorization', `Bearer ${nextSession.accessToken}`);
      response = await fetch(url, {
        ...init,
        headers,
        cache: 'no-store',
        signal,
      });
    }
    return response;
  }, []);

  useEffect(() => {
    sessionRef.current = { ...sessionRef.current, accessToken: shell?.token, refreshToken: shell?.session.refreshToken };
  }, [shell?.session.refreshToken, shell?.token]);

  useEffect(() => {
    if (!queueFormOpen || !canCreateQueues) return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ active: 'true', page: '1', limit: '100' });
    void apiFetch(`/api/v1/facilities?${params}`, controller.signal)
      .then((response) => readEnvelope<Facility[]>(response, 'Facilities could not be loaded.'))
      .then((result) => {
        if (!active) return;
        setFacilities(result.data);
        setFacilitiesError('');
      })
      .catch((cause: unknown) => {
        if (!active || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setFacilities([]);
        setFacilitiesError(cause instanceof Error ? cause.message : 'Facilities could not be loaded.');
      })
      .finally(() => { if (active) setFacilitiesLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canCreateQueues, queueFormOpen, reloadFacilities]);

  useEffect(() => {
    if (!queueFormOpen || !queueFormFacilityId || !permissions.has('departments.read')) return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ facilityId: queueFormFacilityId, active: 'true', page: '1', limit: '100' });
    void apiFetch(`/api/v1/departments?${params}`, controller.signal)
      .then((response) => readEnvelope<Department[]>(response, 'Departments could not be loaded.'))
      .then((result) => {
        if (!active) return;
        setDepartments(result.data.filter((department) => department.facilityId === queueFormFacilityId));
      })
      .catch((cause: unknown) => {
        if (!active || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setDepartments([]);
        setDepartmentsError(cause instanceof Error ? cause.message : 'Departments could not be loaded.');
      })
      .finally(() => { if (active) setDepartmentsLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, permissions, queueFormFacilityId, queueFormOpen, reloadDepartments]);

  useEffect(() => {
    if (!shell) return;
    if (!canReadQueues) return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(queuePageNumber), limit: '50' });
    if (search) params.set('q', search);
    if (activeFilter) params.set('active', activeFilter);
    void apiFetch(`/api/v1/queues?${params}`, controller.signal)
      .then((response) => readEnvelope<Queue[]>(response, 'Queue list could not be read.'))
      .then((result) => {
        if (!active) return;
        const resultMeta = result.meta;
        const resultQueues = result.data;
        setQueues(resultQueues);
        setQueuePage({
          total: resultMeta?.total ?? resultQueues.length,
          page: resultMeta?.page ?? queuePageNumber,
          totalPages: Math.max(1, resultMeta?.totalPages ?? 1),
        });
        setQueuesError('');
        setLoadedQueueRequestKey(queueRequestKey);
      })
      .catch((cause: unknown) => {
        if (!active || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setQueues([]);
        setQueuePage({ total: 0, page: queuePageNumber, totalPages: 1 });
        setQueuesError(cause instanceof Error ? cause.message : 'Queue list could not be read.');
        setLoadedQueueRequestKey(queueRequestKey);
      })
    return () => { active = false; controller.abort(); };
  }, [activeFilter, apiFetch, canReadQueues, queuePageNumber, queueRequestKey, reloadQueues, search, shell]);

  useEffect(() => {
    if (!selectedQueueId || !canReadQueues) return;
    let active = true;
    const controller = new AbortController();
    void apiFetch(`/api/v1/queues/${encodeURIComponent(selectedQueueId)}`, controller.signal)
      .then((response) => readEnvelope<Queue>(response, 'Queue details could not be read.'))
      .then((result) => {
        if (!active) return;
        setQueueDetails(result.data);
        setDetailsError('');
        setLoadedDetailsRequestKey(detailsRequestKey);
      })
      .catch((cause: unknown) => {
        if (!active || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setDetailsError(cause instanceof Error ? cause.message : 'Queue details could not be read.');
        setLoadedDetailsRequestKey(detailsRequestKey);
      })
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canReadQueues, detailsRequestKey, reloadDetails, selectedQueueId]);

  useEffect(() => {
    if (!selectedQueueId || !canReadEntries) return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(entriesPageNumber), limit: '50' });
    void apiFetch(`/api/v1/queues/${encodeURIComponent(selectedQueueId)}/entries?${params}`, controller.signal)
      .then((response) => readEnvelope<QueueEntry[]>(response, 'Queue entries could not be read.'))
      .then((result) => {
        if (!active) return;
        const resultMeta = result.meta;
        const resultEntries = result.data;
        setEntries(resultEntries);
        setEntriesPage({
          total: resultMeta?.total ?? resultEntries.length,
          page: resultMeta?.page ?? entriesPageNumber,
          totalPages: Math.max(1, resultMeta?.totalPages ?? 1),
        });
        setEntriesError('');
        setLoadedEntriesRequestKey(entriesRequestKey);
      })
      .catch((cause: unknown) => {
        if (!active || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setEntries([]);
        setEntriesPage({ total: 0, page: entriesPageNumber, totalPages: 1 });
        setEntriesError(cause instanceof Error ? cause.message : 'Queue entries could not be read.');
        setLoadedEntriesRequestKey(entriesRequestKey);
      })
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canReadEntries, entriesPageNumber, entriesRequestKey, reloadDetails, selectedQueueId]);

  async function createQueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (queueCreateInFlight.current) return;
    const name = queueFormName.trim();
    if (!name || !queueFormFacilityId) {
      setQueueFormError('Enter a queue name and select a facility.');
      return;
    }
    queueCreateInFlight.current = true;
    setQueueFormSaving(true);
    setQueueFormError('');
    setQueueNotice('');
    try {
      const response = await apiFetch('/api/v1/queues', undefined, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          facilityId: queueFormFacilityId,
          departmentId: queueFormDepartmentId || null,
          servicePoint: queueFormServicePoint || null,
        }),
      });
      const result = await readEnvelope<Queue>(response, 'Queue could not be created.');
      setQueueFormOpen(false);
      setQueueFormName('');
      setQueueFormFacilityId('');
      setQueueFormDepartmentId('');
      setQueueFormServicePoint('');
      setSearch('');
      setSearchDraft('');
      setActiveFilter('');
      setQueuePageNumber(1);
      setSelectedQueueId(result.data.id);
      setQueueDetails(result.data);
      setReloadQueues((value) => value + 1);
      setReloadDetails((value) => value + 1);
      setQueueNotice('Queue created.');
    } catch (cause) {
      setQueueFormError(cause instanceof Error ? cause.message : 'Queue could not be created.');
    } finally {
      queueCreateInFlight.current = false;
      setQueueFormSaving(false);
    }
  }

  async function changeServicePoint(value: string) {
    if (!queueDetails || servicePointSaving) return;
    setServicePointSaving(true);
    setRenameError('');
    setQueueNotice('');
    try {
      const response = await apiFetch(`/api/v1/queues/${encodeURIComponent(queueDetails.id)}`, undefined, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ servicePoint: value || null }),
      });
      const result = await readEnvelope<Queue>(response, 'The queue type could not be updated.');
      setQueueDetails(result.data);
      setReloadQueues((current) => current + 1);
      setQueueNotice('Queue type updated.');
    } catch (cause) {
      setRenameError(cause instanceof Error ? cause.message : 'The queue type could not be updated.');
    } finally {
      setServicePointSaving(false);
    }
  }

  async function renameQueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (renameInFlight.current) return;
    if (!queueDetails) return;
    const name = renameValue.trim();
    if (!name) {
      setRenameError('Enter a queue name.');
      return;
    }
    renameInFlight.current = true;
    setRenameSaving(true);
    setRenameError('');
    setQueueNotice('');
    try {
      const response = await apiFetch(`/api/v1/queues/${encodeURIComponent(queueDetails.id)}`, undefined, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const result = await readEnvelope<Queue>(response, 'Queue name could not be updated.');
      setQueueDetails(result.data);
      setRenameOpen(false);
      setReloadQueues((value) => value + 1);
      setQueueNotice('Queue name updated.');
    } catch (cause) {
      setRenameError(cause instanceof Error ? cause.message : 'Queue name could not be updated.');
    } finally {
      renameInFlight.current = false;
      setRenameSaving(false);
    }
  }

  if (!shell) return <main className="p-6" role="status">Loading your queue workspace…</main>;

  return <main className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
    <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <p className="text-xs font-semibold uppercase tracking-[.13em] text-blue-700">{shell.context.organizationName}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Queue Management</h1>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Set up queues and see each live line. Mark every queue with what it is for (OPD clinic, pharmacy, laboratory, radiology, ward) so a doctor&rsquo;s consult outcome sends the patient to the right queue automatically. Doctors and department staff work their line on the <Link href="/queues/work" className="font-semibold text-blue-700 underline">My queue</Link> screen.</p>
    </header>

    {!canReadQueues ? <section role="alert" className="rounded-xl border border-amber-200 bg-white p-5 text-sm text-amber-900">
      This unfiltered queue list requires an organization-wide <code>queues.read</code> grant. A facility- or department-scoped grant does not authorize this request; the API continues to enforce its own scope checks.
    </section> : <div className="grid gap-5 xl:grid-cols-[minmax(18rem,0.8fr)_minmax(0,1.5fr)]">
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm" aria-label="Queue list">
        <div className="border-b border-slate-100 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <div><h2 className="font-semibold text-slate-900">Queues</h2><p className="mt-1 text-xs text-slate-500">{queuePage.total} matching</p></div>
            <div className="flex gap-2">
              {canCreateQueues && <button type="button" disabled={queueFormSaving} className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 btn-tone btn-confirm" onClick={() => { const opening = !queueFormOpen; setQueueNotice(''); setQueueFormError(''); if (opening) { setFacilitiesLoading(true); setFacilitiesError(''); setDepartmentsLoading(Boolean(queueFormFacilityId && permissions.has('departments.read'))); setDepartmentsError(''); } setQueueFormOpen(opening); }}>{queueFormOpen ? 'Close form' : 'New queue'}</button>}
              {permissions.has('queues.create') && !organizationWidePermissions.has('facilities.read') && <span className="self-center text-xs text-slate-500">Queue setup needs organization-wide facilities.read to choose a facility.</span>}
              <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 btn-tone btn-secondary" onClick={() => setReloadQueues((value) => value + 1)} disabled={queuesLoading}>Refresh</button>
            </div>
          </div>
          {queueNotice && <p className="mt-3 text-sm text-emerald-800" role="status">{queueNotice}</p>}
          {queueFormOpen && <form className="mt-4 space-y-3 rounded-xl border border-blue-100 bg-blue-50/50 p-4" onSubmit={(event) => void createQueue(event)} aria-label="Create queue form">
            <h3 className="font-semibold text-slate-900">Create queue</h3>
            <label className="block text-sm font-medium text-slate-700" htmlFor="new-queue-name">Queue name</label>
            <input id="new-queue-name" required maxLength={255} disabled={queueFormSaving} value={queueFormName} onChange={(event) => setQueueFormName(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100" />
            <label className="block text-sm font-medium text-slate-700" htmlFor="new-queue-facility">Facility</label>
            <select id="new-queue-facility" required value={queueFormFacilityId} onChange={(event) => { setQueueFormFacilityId(event.target.value); setQueueFormDepartmentId(''); setDepartments([]); setDepartmentsError(''); setDepartmentsLoading(Boolean(event.target.value && permissions.has('departments.read'))); }} disabled={queueFormSaving || facilitiesLoading || Boolean(facilitiesError)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100">
              <option value="">Select facility</option>{facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name} ({facility.code})</option>)}
            </select>
            {facilitiesLoading && <p role="status" className="text-xs text-slate-500">Loading facilities…</p>}
            {facilitiesError && <div role="alert" className="text-sm text-red-800">{facilitiesError} <button type="button" className="font-semibold underline" onClick={() => { setFacilitiesLoading(true); setFacilitiesError(''); setReloadFacilities((value) => value + 1); }}>Retry</button></div>}
            {!facilitiesLoading && !facilitiesError && facilities.length === 0 && <p className="text-sm text-slate-600">No active facilities are available for queue setup.</p>}
            {permissions.has('departments.read') && <><label className="block text-sm font-medium text-slate-700" htmlFor="new-queue-department">Department (optional)</label><select id="new-queue-department" value={queueFormDepartmentId} onChange={(event) => setQueueFormDepartmentId(event.target.value)} disabled={queueFormSaving || !queueFormFacilityId || departmentsLoading || Boolean(departmentsError)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"><option value="">No department</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name} ({department.code})</option>)}</select>{departmentsLoading && <p role="status" className="text-xs text-slate-500">Loading departments…</p>}{departmentsError && <p role="alert" className="text-xs text-amber-800">Departments could not be loaded; a facility-wide queue can still be created. {departmentsError} <button type="button" className="font-semibold underline" onClick={() => { setDepartmentsLoading(true); setDepartmentsError(''); setReloadDepartments((value) => value + 1); }}>Retry departments</button></p>}</>}
            <label className="block text-sm font-medium text-slate-700" htmlFor="new-queue-service-point">What is this queue for?</label>
            <select id="new-queue-service-point" value={queueFormServicePoint} onChange={(event) => setQueueFormServicePoint(event.target.value)} disabled={queueFormSaving} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100">
              <option value="">Choose…</option>{QUEUE_SERVICE_POINTS.map((point) => <option key={point} value={point}>{SERVICE_POINT_LABELS[point]}</option>)}
            </select>
            <p className="text-xs text-slate-500">Doctors send patients to pharmacy, laboratory, radiology and ward queues by this type.</p>
            {queueFormError && <p role="alert" className="text-sm text-red-800">{queueFormError}</p>}
            <button type="submit" disabled={queueFormSaving || facilitiesLoading || Boolean(facilitiesError) || facilities.length === 0} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 btn-tone btn-confirm">{queueFormSaving ? 'Creating…' : 'Create queue'}</button>
          </form>}
          <form className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto]" onSubmit={(event) => { event.preventDefault(); setQueuePageNumber(1); setSearch(searchDraft.trim()); }}>
            <label className="sr-only" htmlFor="queue-search">Search queues</label>
            <input id="queue-search" value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} placeholder="Search queue names" className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <button className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-view" type="submit">Search</button>
            <label className="sr-only" htmlFor="queue-active-filter">Queue status</label>
            <select id="queue-active-filter" value={activeFilter} onChange={(event) => { setQueuePageNumber(1); setActiveFilter(event.target.value); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm sm:col-span-2">
              <option value="">All queues</option><option value="true">Active queues</option><option value="false">Inactive queues</option>
            </select>
          </form>
        </div>
        {queuesLoading ? <div className="p-5" role="status">Loading queues…</div>
          : queuesError ? <div className="p-5" role="alert"><p className="text-sm text-red-800">{queuesError}</p><button className="mt-3 text-sm font-semibold text-blue-700" type="button" onClick={() => setReloadQueues((value) => value + 1)}>Retry</button></div>
            : queues.length === 0 ? <p className="p-5 text-sm text-slate-600">No queues match these filters.</p>
              : <ul className="divide-y divide-slate-100">
                {queues.map((queue) => <li key={queue.id}>
                  <button type="button" aria-pressed={selectedQueueId === queue.id} onClick={() => { setSelectedQueueId(queue.id); setEntriesPageNumber(1); }} className={`w-full px-4 py-4 text-left hover:bg-slate-50 sm:px-5 ${selectedQueueId === queue.id ? 'bg-blue-50' : ''}`}>
                    <span className="flex items-center justify-between gap-2"><span className="font-medium text-slate-900">{queue.name}</span><span className={`rounded-full px-2 py-1 text-xs font-medium ${queue.active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{queue.active ? 'Active' : 'Inactive'}</span></span>
                    <span className="mt-1 block text-xs text-slate-500">{servicePointLabel(queue.servicePoint)}</span>
                  </button>
                </li>)}
              </ul>}
        {!queuesLoading && !queuesError && queuePage.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 p-4 text-sm">
          <button type="button" disabled={queuePageNumber <= 1} onClick={() => setQueuePageNumber((value) => Math.max(1, value - 1))} className="font-medium text-blue-700 disabled:text-slate-400">Previous</button>
          <span aria-live="polite">Page {queuePage.page} of {queuePage.totalPages}</span>
          <button type="button" disabled={queuePageNumber >= queuePage.totalPages} onClick={() => setQueuePageNumber((value) => Math.min(queuePage.totalPages, value + 1))} className="font-medium text-blue-700 disabled:text-slate-400">Next</button>
        </div>}
      </section>

      <section className="min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm" aria-label="Queue details">
        <RevealMarker openKey={selectedQueueId}/>{!selectedQueueId ? <div className="p-6"><h2 className="font-semibold text-slate-900">Queue details</h2><p className="mt-2 text-sm text-slate-600">Select a queue to view its details.</p></div>
          : detailsLoading ? <div className="p-6" role="status">Loading queue details…</div>
            : detailsError ? <div className="p-6" role="alert"><p className="text-sm text-red-800">{detailsError}</p><button type="button" className="mt-3 text-sm font-semibold text-blue-700" onClick={() => setReloadDetails((value) => value + 1)}>Retry</button></div>
              : queueDetails ? <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 p-5">
                  <div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Queue details</p>{renameOpen ? <form className="mt-2 flex flex-wrap gap-2" onSubmit={(event) => void renameQueue(event)} aria-label="Rename queue form"><label className="sr-only" htmlFor="rename-queue-name">Queue name</label><input id="rename-queue-name" required maxLength={255} disabled={renameSaving} value={renameValue} onChange={(event) => setRenameValue(event.target.value)} className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"/><button type="submit" disabled={renameSaving} className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{renameSaving ? 'Saving…' : 'Save name'}</button><button type="button" disabled={renameSaving} onClick={() => { setRenameOpen(false); setRenameError(''); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm btn-tone btn-danger">Cancel</button></form> : <><h2 className="mt-1 text-xl font-semibold text-slate-950">{queueDetails.name}</h2>{canRenameQueues && <button type="button" onClick={() => { setRenameValue(queueDetails.name); setRenameError(''); setRenameOpen(true); }} className="mt-2 text-sm font-semibold text-blue-700 hover:underline">Rename queue</button>}</>}<p className="mt-1 text-sm text-slate-600">{queueDetails.active ? 'Active' : 'Inactive'}</p>{renameError && <p role="alert" className="mt-2 text-sm text-red-800">{renameError}</p>}</div>
                  <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 btn-tone btn-secondary" onClick={() => setReloadDetails((value) => value + 1)}>Refresh details</button>
                </div>
                <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4 text-sm">
                  <label htmlFor="queue-service-point" className="font-medium text-slate-700">What this queue is for</label>
                  {canRenameQueues ? <select id="queue-service-point" value={queueDetails.servicePoint ?? ''} disabled={servicePointSaving} onChange={(event) => void changeServicePoint(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-100">
                    <option value="">Not set</option>{QUEUE_SERVICE_POINTS.map((point) => <option key={point} value={point}>{SERVICE_POINT_LABELS[point]}</option>)}
                  </select> : <span id="queue-service-point" className="font-semibold text-slate-900">{servicePointLabel(queueDetails.servicePoint)}</span>}
                  <Link href={`/queues/work?queue=${encodeURIComponent(queueDetails.id)}`} className="ml-auto rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white btn-tone btn-view">Open work screen</Link>
                </div>
                <dl className="grid gap-3 border-b border-slate-100 p-5 text-sm sm:grid-cols-3">
                  <div><dt className="text-xs text-slate-500">Facility reference</dt><dd className="mt-1 break-all text-slate-800">{queueDetails.facilityId}</dd></div>
                  <div><dt className="text-xs text-slate-500">Department reference</dt><dd className="mt-1 break-all text-slate-800">{queueDetails.departmentId || 'Not assigned'}</dd></div>
                  <div><dt className="text-xs text-slate-500">Location reference</dt><dd className="mt-1 break-all text-slate-800">{queueDetails.locationId || 'Not assigned'}</dd></div>
                </dl>
                <div className="p-5">
                  <h3 className="font-semibold text-slate-900">Live queue</h3>
                  <QueueBoard key={queueDetails.id} queueId={queueDetails.id} />
                  <h3 className="mt-8 font-semibold text-slate-900">Entry history</h3>
                  {!canReadEntries ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This unfiltered entry list requires an organization-wide <code>queue_entries.read</code> grant. The API continues to enforce its own scope checks.</p>
                    : entriesLoading ? <p className="mt-3 text-sm text-slate-600" role="status">Loading queue entries…</p>
                      : entriesError ? <div className="mt-3" role="alert"><p className="text-sm text-red-800">{entriesError}</p><button type="button" className="mt-2 text-sm font-semibold text-blue-700" onClick={() => setReloadDetails((value) => value + 1)}>Retry</button></div>
                        : entries.length === 0 ? <p className="mt-3 text-sm text-slate-600">No entries are recorded for this queue.</p>
                          : <>
                            <p className="mt-1 text-xs text-slate-500">{entriesPage.total} matching entries</p>
                            <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[42rem] text-left text-sm"><thead><tr className="border-b border-slate-200 text-xs text-slate-500"><th className="p-2 font-medium">Ticket</th><th className="p-2 font-medium">Status</th><th className="p-2 font-medium">Priority</th><th className="p-2 font-medium">Joined</th><th className="p-2 font-medium">Patient</th></tr></thead>
                              <tbody className="divide-y divide-slate-100">{entries.map((entry) => <tr key={entry.id}><td className="p-2 text-slate-800">{entry.ticketNumber || entry.id}</td><td className="p-2 text-slate-800">{entry.status}</td><td className="p-2 text-slate-700">{entry.priority || 'Not set'}</td><td className="p-2 text-slate-700">{formatDate(entry.joinedAt)}</td><td className="p-2">{canReadPatients ? <Link className="font-medium text-blue-700 hover:underline" href={`/patients/${encodeURIComponent(entry.patientId)}`}>Open patient record</Link> : <span className="text-slate-500">Restricted</span>}</td></tr>)}</tbody>
                            </table></div>
                            {entriesPage.totalPages > 1 && <div className="mt-4 flex items-center justify-between text-sm"><button type="button" disabled={entriesPageNumber <= 1} onClick={() => setEntriesPageNumber((value) => Math.max(1, value - 1))} className="font-medium text-blue-700 disabled:text-slate-400">Previous</button><span aria-live="polite">Page {entriesPage.page} of {entriesPage.totalPages}</span><button type="button" disabled={entriesPageNumber >= entriesPage.totalPages} onClick={() => setEntriesPageNumber((value) => Math.min(entriesPage.totalPages, value + 1))} className="font-medium text-blue-700 disabled:text-slate-400">Next</button></div>}
                          </>}
                </div>
              </> : <p className="p-6 text-sm text-slate-600">Select a queue to view its details.</p>}
      </section>
    </div>}
  </main>;
}
