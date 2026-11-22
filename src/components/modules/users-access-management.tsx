'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { describeUserRoleAssignmentScope } from '@/modules/users/user-access-scope';
import { RoleDatesEditor, UserAccountPanel } from './user-account-panel';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Context = { permissions: string[]; organizationName: string; organizationId: string };
type Role = { id: string; organizationId: string | null; code: string; name: string; description: string | null; active: boolean };
type UserRole = { id: string; userId: string; roleId: string; facilityId: string | null; departmentId: string | null; startsAt: string | null; endsAt: string | null; active: boolean };
type UserRoleSummary = { assignmentId: string; assignmentCount?: number; roleId: string; roleOrganizationId?: string | null; facilityId?: string | null; departmentId?: string | null; code: string; name: string; description: string | null; active: boolean; startsAt: string | null; endsAt: string | null; timing?: 'current' | 'scheduled' | 'ended' };
type User = {
  id: string;
  displayName: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  staff: { id: string; employeeNumber: string | null; employmentStatus: string };
  roles?: UserRoleSummary[];
  effectivePermissions?: string[];
};
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string; details?: unknown }; meta?: { total: number; page: number; limit: number; totalPages: number; statuses?: string[] } };

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

function uniqueRoleSummaries(roles: UserRoleSummary[] | undefined) {
  const unique = new Map<string, UserRoleSummary>();
  for (const role of roles ?? []) {
    const existing = unique.get(role.roleId);
    if (existing) existing.assignmentCount = (existing.assignmentCount ?? 1) + 1;
    else unique.set(role.roleId, { ...role, assignmentCount: 1 });
  }
  return [...unique.values()];
}

function formatDate(value: string | null) {
  if (!value) return 'Never';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Not recorded' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let payload: Envelope<T>;
  try { payload = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !payload.success || payload.data === undefined) {
    const serverMessage = payload.error?.message;
    const message = response.status === 401 ? 'Your session has expired. Please sign in again.'
      : response.status === 403 ? (serverMessage || 'Your account does not have permission to perform this action.')
        : response.status === 404 ? (serverMessage || 'This user is no longer available in your organization.')
          : response.status === 409 || response.status === 400 ? (serverMessage || 'Review the request and try again.')
            : response.status >= 500 ? 'The user service could not complete the request. Please try again.'
              : (serverMessage || fallback);
    throw new Error(message);
  }
  return payload;
}

function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const style = normalized === 'active' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
    : normalized === 'suspended' ? 'bg-amber-50 text-amber-800 ring-amber-200'
      : 'bg-slate-100 text-slate-600 ring-slate-200';
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ring-1 ring-inset ${style}`}>{status.replaceAll('_', ' ')}</span>;
}

function UserAvatar({ name, small = false }: { name: string; small?: boolean }) {
  return <span className={`grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-blue-50 to-blue-100 font-bold text-blue-700 ring-1 ring-blue-100 ${small ? 'h-9 w-9 text-xs' : 'h-11 w-11 text-sm'}`}>{initials(name)}</span>;
}

function SkeletonUsers() {
  return <div className="divide-y divide-slate-100" aria-label="Loading users">{Array.from({ length: 5 }, (_, index) => <div key={index} className="flex animate-pulse items-center gap-4 px-5 py-4"><i className="h-11 w-11 rounded-full bg-slate-100"/><div className="flex-1"><i className="block h-3 w-40 rounded bg-slate-100"/><i className="mt-2 block h-3 w-56 rounded bg-slate-100"/></div><i className="hidden h-6 w-24 rounded-full bg-slate-100 md:block"/><i className="hidden h-6 w-16 rounded-full bg-slate-100 sm:block"/></div>)}</div>;
}

export function UsersAccessManagement({ token }: { token: string }) {
  const [context, setContext] = useState<Context | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState('');
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [roleId, setRoleId] = useState('');
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [rolesError, setRolesError] = useState('');
  const [detail, setDetail] = useState<User | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState('');
  const [roleSuccess, setRoleSuccess] = useState('');
  const [confirmRemoval, setConfirmRemoval] = useState<UserRoleSummary | null>(null);
  const [reload, setReload] = useState(0);

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    let session: Session = { accessToken: token };
    try {
      const stored = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
      if (stored?.accessToken) session = stored;
    } catch { /* Use the token from the authenticated module shell. */ }
    const send = (accessToken: string) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${accessToken}`);
      return fetch(path, { ...init, headers, cache: 'no-store' });
    };
    let response = await send(session.accessToken || token);
    if (response.status === 401 && session.refreshToken) {
      const refreshResponse = await fetch('/api/v1/auth/refresh', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken }), cache: 'no-store',
      });
      const refreshed = await readEnvelope<Session>(refreshResponse, 'Your session has expired. Please sign in again.');
      if (!refreshed.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const next = { ...session, ...refreshed.data, refreshToken: refreshed.data.refreshToken || session.refreshToken };
      sessionStorage.setItem('hms-session', JSON.stringify(next));
      response = await send(refreshed.data.accessToken);
    }
    return response;
  }, [token]);

  const permissionSet = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const canRead = permissionSet.has('users.read');
  const canReadRoles = permissionSet.has('users.role.read');
  const canManageRoles = permissionSet.has('users.role.manage');
  const canReadRoleCatalog = permissionSet.has('roles.read');
  const canReadEffectivePermissions = permissionSet.has('roles.permission.read');
  const canUpdateUsers = permissionSet.has('users.update');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiFetch('/api/v1/auth/context', { signal: controller.signal })
        .then((response) => readEnvelope<Context>(response, 'Your access context could not be loaded.'))
        .then((payload) => { if (active && payload.data) { setContext(payload.data); setContextError(''); } })
        .catch((error: unknown) => {
          if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
          setContextError(error instanceof Error ? error.message : 'Your access context could not be loaded.');
        })
        .finally(() => { if (active) setContextLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch]);

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(1); setSearch(searchDraft.trim()); }, 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  useEffect(() => {
    if (!context || !canReadRoleCatalog) return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ active: 'true', page: '1', limit: '100' });
    void apiFetch(`/api/v1/roles?${params}`, { signal: controller.signal })
      .then((response) => readEnvelope<Role[]>(response, 'The organization role list could not be loaded.'))
      .then((payload) => { if (active) { setRoles(payload.data ?? []); setRolesError(''); } })
      .catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
        setRolesError(error instanceof Error ? error.message : 'The organization role list could not be loaded.');
      });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canReadRoleCatalog, context]);

  useEffect(() => {
    if (!context || !canRead) return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '10' });
    if (search) params.set('q', search);
    if (status) params.set('status', status);
    if (roleId) params.set('roleId', roleId);
    const timer = window.setTimeout(() => {
      setLoading(true);
      setListError('');
      void apiFetch(`/api/v1/users?${params}`, { signal: controller.signal })
        .then((response) => readEnvelope<User[]>(response, 'Users could not be loaded.'))
        .then((payload) => {
          if (!active) return;
          setUsers(payload.data ?? []);
          setTotal(payload.meta?.total ?? 0);
          setTotalPages(payload.meta?.totalPages ?? 0);
          setStatuses(payload.meta?.statuses ?? []);
        })
        .catch((error: unknown) => {
          if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
          setUsers([]); setTotal(0); setTotalPages(0);
          setListError(error instanceof Error ? error.message : 'Users could not be loaded.');
        })
        .finally(() => { if (active) setLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canRead, context, page, reload, roleId, search, status]);

  /** keep: refresh the open drawer in place (after an account change) instead of reloading it. */
  async function openUser(userId: string, keep = false) {
    if (!keep) { setDetail(null); setRoleError(''); setRoleSuccess(''); setDetailLoading(true); }
    setDetailError('');
    try {
      const response = await apiFetch(`/api/v1/users/${encodeURIComponent(userId)}`);
      const payload = await readEnvelope<User>(response, 'User details could not be loaded.');
      setDetail(payload.data ?? null);
      if (canReadRoles) {
        const roleResponse = await apiFetch(`/api/v1/users/${encodeURIComponent(userId)}/roles`);
        const assignmentPayload = await readEnvelope<UserRole[]>(roleResponse, 'User role assignments could not be loaded.');
        const activeAssignments = (assignmentPayload.data ?? []).filter((assignment) => assignment.active);
        const summaries: UserRoleSummary[] = activeAssignments.flatMap((assignment) => {
          const role = roles.find((item) => item.id === assignment.roleId);
          return [{
            assignmentId: assignment.id,
            roleId: assignment.roleId,
            roleOrganizationId: role?.organizationId,
            facilityId: assignment.facilityId,
            departmentId: assignment.departmentId,
            code: role?.code ?? 'role details unavailable',
            name: role?.name ?? 'Role details unavailable',
            description: role?.description ?? null,
            active: assignment.active,
            startsAt: assignment.startsAt,
            endsAt: assignment.endsAt,
            timing: assignment.startsAt && Date.parse(assignment.startsAt) > Date.now() ? 'scheduled' : assignment.endsAt && Date.parse(assignment.endsAt) < Date.now() ? 'ended' : 'current',
          }];
        });
        setDetail((current) => current ? { ...current, roles: summaries } : current);
      }
    } catch (error: unknown) {
      setDetailError(error instanceof Error ? error.message : 'User details could not be loaded.');
    } finally { setDetailLoading(false); }
  }

  async function assignRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || !selectedRoleId) return;
    setRoleBusy(true); setRoleError(''); setRoleSuccess('');
    try {
      const response = await apiFetch(`/api/v1/users/${encodeURIComponent(detail.id)}/roles`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleId: selectedRoleId, active: true }),
      });
      await readEnvelope<UserRole>(response, 'The role could not be assigned.');
      await openUser(detail.id);
      setRoleSuccess('Role assigned successfully.');
      setSelectedRoleId('');
      setReload((value) => value + 1);
    } catch (error: unknown) { setRoleError(error instanceof Error ? error.message : 'The role could not be assigned.'); }
    finally { setRoleBusy(false); }
  }

  async function removeRole() {
    if (!detail || !confirmRemoval) return;
    setRoleBusy(true); setRoleError(''); setRoleSuccess('');
    try {
      const response = await apiFetch(`/api/v1/users/${encodeURIComponent(detail.id)}/roles/${encodeURIComponent(confirmRemoval.assignmentId)}`, { method: 'DELETE' });
      await readEnvelope<null>(response, 'The role could not be removed.');
      const userId = detail.id;
      setConfirmRemoval(null);
      await openUser(userId);
      setRoleSuccess(`${confirmRemoval.name} role removed.`);
      setReload((value) => value + 1);
    } catch (error: unknown) { setRoleError(error instanceof Error ? error.message : 'The role could not be removed.'); }
    finally { setRoleBusy(false); }
  }

  const first = total === 0 ? 0 : (page - 1) * 10 + 1;
  const last = Math.min(page * 10, total);

  if (contextLoading) return <section className="mx-auto max-w-7xl p-6" aria-label="Loading access context"><div className="h-36 animate-pulse rounded-2xl bg-white"/><div className="mt-5 rounded-2xl border border-slate-200 bg-white"><SkeletonUsers/></div></section>;
  if (contextError) return <section className="mx-auto max-w-7xl p-6"><div className="rounded-2xl border border-rose-200 bg-white p-6" role="alert"><strong className="text-slate-900">Your access context could not be loaded</strong><p className="mt-2 text-sm text-slate-600">{contextError}</p><button onClick={() => window.location.reload()} className="mt-4 text-sm font-semibold text-blue-700">Try again</button></div></section>;

  return (
    <section className="mx-auto max-w-7xl space-y-6 p-4 sm:p-7" aria-labelledby="users-access-title">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div><div className="mb-2 flex items-center gap-2 text-xs font-bold tracking-[.16em] text-blue-700"><span className="h-2 w-2 rounded-full bg-emerald-500 ring-4 ring-emerald-100"/> ADMINISTRATION · {context?.organizationName.toUpperCase()}</div><h1 id="users-access-title" className="text-3xl font-bold tracking-tight text-slate-900">Users &amp; Access</h1><p className="mt-2 text-sm text-slate-500">Manage users, roles, and access for your organization.</p></div>
        {canRead && <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm"><span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-700"><Icon name="users" size={20}/></span><div><p className="text-2xl font-bold leading-none text-slate-900 tabular-nums">{loading ? '…' : total}</p><p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{search || status || roleId ? 'Matching users' : 'Users'}</p></div></div>}
      </header>

      {!canRead ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900" role="status"><strong>User access is restricted</strong><p className="mt-1">Your account needs users.read to view this organization’s users.</p></div> : <>
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 bg-slate-50/60 px-5 py-4 sm:px-6"><div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <label className="relative min-w-0 flex-1"><span className="sr-only">Search users</span><span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500"><Icon name="search" size={18}/></span><input type="search" value={searchDraft} onChange={(event) => { setPage(1); setSearchDraft(event.target.value); }} placeholder="Search users by name, email, username or phone…" className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-11 pr-3 text-base outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" /></label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="user-status-filter">Filter by status</label><select id="user-status-filter" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }} className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-700 outline-none focus:border-blue-500"><option value="">All statuses</option>{statuses.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select>
              {canReadRoles && canReadRoleCatalog && <><label className="sr-only" htmlFor="user-role-filter">Filter by role</label><select id="user-role-filter" value={roleId} onChange={(event) => { setPage(1); setRoleId(event.target.value); }} className="h-11 max-w-56 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-700 outline-none focus:border-blue-500"><option value="">All roles</option>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></>}
              {(searchDraft || status || roleId) && <button type="button" onClick={() => { setPage(1); setSearchDraft(''); setStatus(''); setRoleId(''); }} className="h-11 rounded-xl px-3 text-sm font-semibold btn-tone btn-secondary">Clear filters</button>}<button type="button" onClick={() => setReload((value) => value + 1)} className="h-11 rounded-xl px-3 text-sm font-semibold btn-tone btn-secondary" aria-label="Refresh users">Refresh</button>
            </div>
          </div></div>

          {rolesError && canReadRoleCatalog && <p className="mx-5 mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800 sm:mx-6">Role filters are unavailable: {rolesError}</p>}
          {listError ? <div className="px-6 py-12 text-center" role="alert"><div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-600"><Icon name="shield" size={21}/></div><h2 className="mt-4 font-semibold text-slate-900">Unable to load users</h2><p className="mt-1 text-sm text-slate-500">We couldn’t retrieve users for your organization right now.</p><p className="mt-2 text-xs text-rose-700">{listError}</p><button onClick={() => setReload((value) => value + 1)} className="mt-4 text-sm font-semibold text-blue-700">Retry</button></div>
            : loading ? <SkeletonUsers />
              : users.length === 0 ? <div className="px-6 py-14 text-center"><div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-slate-50 text-blue-600"><Icon name="users" size={23}/></div><h2 className="mt-4 font-semibold text-slate-900">{search || status || roleId ? 'No matching users' : 'No users found'}</h2><p className="mt-1 text-sm text-slate-500">{search || status || roleId ? 'Try changing your search or filters.' : 'There are no users matching your current organization and filters.'}</p></div>
                : <>
                  <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[760px] text-left"><thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500"><tr><th className="px-6 py-3">User</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Last activity</th><th className="px-6 py-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-slate-100">{users.map((user) => { const userRoles = uniqueRoleSummaries(user.roles); return <tr key={user.id} className="transition hover:bg-slate-50/80"><td className="px-6 py-4"><div className="flex items-center gap-3"><UserAvatar name={user.displayName} small/><div className="min-w-0"><strong className="block truncate text-sm text-slate-900">{user.displayName}</strong><span className="block truncate text-xs text-slate-500">{user.username ? `@${user.username}` : user.email || 'No username'}{user.email && user.username ? ` · ${user.email}` : ''}</span></div></div></td><td className="px-4 py-4">{canReadRoles ? userRoles.length ? <div className="flex max-w-72 flex-wrap gap-1.5">{userRoles.slice(0, 2).map((role) => <span key={role.roleId} title={role.description || role.code} className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">{role.name}{(role.assignmentCount ?? 1) > 1 ? ` ×${role.assignmentCount}` : ''}</span>)}{userRoles.length > 2 && <span className="rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-600">+{userRoles.length - 2}</span>}</div> : <span className="text-xs text-slate-400">No active roles</span> : <span className="text-xs text-slate-400">Restricted</span>}</td><td className="px-4 py-4"><StatusBadge status={user.status}/></td><td className="px-4 py-4 text-xs tabular-nums text-slate-500">{formatDate(user.lastLoginAt)}</td><td className="px-6 py-4 text-right"><button onClick={() => void openUser(user.id)} className="rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 btn-tone btn-view">View</button></td></tr>; })}</tbody></table></div>
                  <div className="divide-y divide-slate-100 md:hidden">{users.map((user) => { const userRoles = uniqueRoleSummaries(user.roles); return <article key={user.id} className="p-4"><div className="flex items-start gap-3"><UserAvatar name={user.displayName}/><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><strong className="block truncate text-sm text-slate-900">{user.displayName}</strong><span className="mt-0.5 block truncate text-xs text-slate-500">{user.username ? `@${user.username}` : user.email || 'No username'}</span>{user.email && user.username && <span className="mt-0.5 block truncate text-xs text-slate-500">{user.email}</span>}</div><StatusBadge status={user.status}/></div><div className="mt-3 flex flex-wrap gap-1.5">{canReadRoles ? userRoles.length ? userRoles.slice(0, 3).map((role) => <span key={role.roleId} className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">{role.name}{(role.assignmentCount ?? 1) > 1 ? ` ×${role.assignmentCount}` : ''}</span>) : <span className="text-xs text-slate-400">No active roles</span> : <span className="text-xs text-slate-400">Roles restricted</span>}</div><div className="mt-3 flex items-center justify-between"><span className="text-xs text-slate-500">Last activity · {formatDate(user.lastLoginAt)}</span><button onClick={() => void openUser(user.id)} className="min-h-9 rounded-lg px-4 text-sm btn-tone btn-view">View</button></div></div></div></article>; })}</div>
                  <footer className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"><span className="text-xs text-slate-500">Showing {first}–{last} of {total} · {context?.organizationName}</span><div className="flex items-center gap-2"><button disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 btn-tone btn-secondary">Previous</button><span className="px-2 text-xs tabular-nums text-slate-500">{page} / {Math.max(1, totalPages)}</span><button disabled={page >= totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 btn-tone btn-secondary">Next</button></div></footer>
                </>}
        </section>
      </>}

      {detail && <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/30 backdrop-blur-[1px]" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetail(null); }}><aside className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="user-detail-title"><header className="flex items-start justify-between border-b border-slate-100 p-5 sm:p-6"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-blue-700">Organization account</p><h2 id="user-detail-title" className="mt-1 text-xl font-bold text-slate-900">User details</h2><p className="mt-1 text-xs text-slate-500">{context?.organizationName}</p></div><button onClick={() => { setDetail(null); setConfirmRemoval(null); }} className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 text-xl text-slate-500 hover:bg-slate-50" aria-label="Close user details">×</button></header>
        <div className="flex-1 overflow-y-auto p-5 sm:p-6">{detailLoading ? <div className="animate-pulse space-y-4"><div className="h-20 rounded-2xl bg-slate-100"/><div className="h-40 rounded-2xl bg-slate-100"/></div> : detailError ? <div className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800" role="alert">{detailError}</div> : <>
          <section className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/60 p-4"><UserAvatar name={detail.displayName}/><div className="min-w-0 flex-1"><h3 className="truncate font-semibold text-slate-900">{detail.displayName}</h3><p className="mt-0.5 truncate text-sm text-slate-500">{detail.username ? `@${detail.username}` : 'Username not set'}</p></div><StatusBadge status={detail.status}/></section>
          <section className="mt-5"><h3 className="text-sm font-semibold text-slate-900">Account</h3><div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 px-4"><Detail label="Email" value={detail.email || 'Not provided'}/><Detail label="Phone" value={detail.phone || 'Not provided'}/><Detail label="Last activity" value={formatDate(detail.lastLoginAt)}/><Detail label="Created" value={formatDate(detail.createdAt)}/><Detail label="Updated" value={formatDate(detail.updatedAt)}/></div></section>
          <section className="mt-5"><div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold text-slate-900">Staff relationship</h3><p className="mt-0.5 text-xs text-slate-500">This account is linked through the organization’s staff record.</p></div><Icon name="badge" size={17}/></div><div className="mt-2 rounded-xl border border-slate-200 px-4"><Detail label="Employee number" value={detail.staff.employeeNumber || 'Not recorded'}/><Detail label="Employment status" value={detail.staff.employmentStatus.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())}/></div></section>
          <section className="mt-5"><div className="flex items-end justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">Role assignments</h3><p className="mt-0.5 text-xs text-slate-500">Each assignment has its own organization, facility, and department scope.</p></div>{detail.roles && <span className="text-xs text-slate-400">{detail.roles.filter((r) => r.timing === 'current').length} in effect</span>}</div>{!canReadRoles ? <p className="mt-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Your account does not have permission to view role assignments.</p> : <div className="mt-2 space-y-2">{detail.roles?.length ? detail.roles.map((role) => { const scope = describeUserRoleAssignmentScope({ roleOrganizationId: role.roleOrganizationId, activeOrganizationId: context?.organizationId ?? '', activeOrganizationName: context?.organizationName ?? 'active organization', facilityId: role.facilityId ?? null, departmentId: role.departmentId ?? null }); return <div key={role.assignmentId} className="flex items-start gap-3 rounded-xl border border-slate-200 p-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><Icon name="shield" size={16}/></span><div className="min-w-0 flex-1"><strong className="block text-sm text-slate-900">{role.name}{role.timing === 'scheduled' && <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-800">Starts later</span>}{role.timing === 'ended' && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700">Ended</span>}</strong><span className="block text-xs text-slate-500">{role.code}{role.description ? ` · ${role.description}` : ''}</span><dl className="mt-2 grid gap-1 text-xs text-slate-600"><div><dt className="inline font-semibold">Organization: </dt><dd className="inline">{scope.organization}</dd></div><div><dt className="inline font-semibold">Facility: </dt><dd className="inline">{scope.facility}</dd></div><div><dt className="inline font-semibold">Department: </dt><dd className="inline">{scope.department}</dd></div><div><dt className="inline font-semibold">Assignment dates: </dt><dd className="inline">{role.startsAt ? formatDate(role.startsAt) : 'No start date'} – {role.endsAt ? formatDate(role.endsAt) : 'No end date'}</dd></div></dl>{canManageRoles && <div className="mt-2"><RoleDatesEditor key={`${role.assignmentId}:${role.startsAt}:${role.endsAt}`} apiFetch={apiFetch} userId={detail.id} assignmentId={role.assignmentId} startsAt={role.startsAt} endsAt={role.endsAt} onSaved={() => { setRoleSuccess(`${role.name} dates saved.`); void openUser(detail.id, true); }} /></div>}</div>{canManageRoles && <button disabled={roleBusy} onClick={() => { setRoleError(''); setConfirmRemoval(role); }} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 btn-tone btn-danger">Remove</button>}</div>; }) : <p className="rounded-xl border border-dashed border-slate-200 p-4 text-sm text-slate-500">No active roles assigned.</p>}</div>}
            {canManageRoles && canReadRoleCatalog && <form onSubmit={assignRole} className="mt-3 flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:flex-row"><label className="sr-only" htmlFor="assign-user-role">Assign role</label><select id="assign-user-role" value={selectedRoleId} onChange={(event) => setSelectedRoleId(event.target.value)} className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500"><option value="">Assign a role…</option>{roles.filter((role) => !detail.roles?.some((assigned) => assigned.roleId === role.id)).map((role) => <option key={role.id} value={role.id}>{role.name}{role.description ? ` · ${role.description}` : ''}</option>)}</select><button disabled={!selectedRoleId || roleBusy} className="h-10 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 btn-tone btn-confirm">{roleBusy ? 'Saving…' : 'Assign role'}</button></form>}
            {roleError && <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{roleError}</p>}{roleSuccess && <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{roleSuccess}</p>}
          </section>
          <section className="mt-5"><h3 className="text-sm font-semibold text-slate-900">Permissions on active assignments</h3><p className="mt-0.5 text-xs text-slate-500">Combined permission codes from active assignments. Actual access depends on the scope shown for each assignment above.</p>{!canReadRoles || !canReadEffectivePermissions ? <p className="mt-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Your account does not have permission to view effective permissions.</p> : detail.effectivePermissions?.length ? <details className="mt-2 rounded-xl border border-slate-200"><summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-blue-800 hover:bg-slate-50">Show {detail.effectivePermissions.length} permission codes</summary><div className="flex flex-wrap gap-1.5 border-t border-slate-100 p-3">{detail.effectivePermissions.map((permission) => <span key={permission} className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-700">{permission}</span>)}</div></details> : <p className="mt-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No permission codes are available.</p>}</section>
          <UserAccountPanel key={detail.id} apiFetch={apiFetch} userId={detail.id} canUpdate={canUpdateUsers} onChanged={() => { void openUser(detail.id, true); setReload((value) => value + 1); }} />
        </>}</div>
      </aside></div>}

      {confirmRemoval && detail && <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/40 p-4" role="presentation"><section className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl sm:p-6" role="alertdialog" aria-modal="true" aria-labelledby="remove-role-title" aria-describedby="remove-role-description"><div className="grid h-11 w-11 place-items-center rounded-xl bg-amber-50 text-amber-700"><Icon name="shield" size={19}/></div><h2 id="remove-role-title" className="mt-4 text-lg font-bold text-slate-900">Remove {confirmRemoval.name} role?</h2><p id="remove-role-description" className="mt-2 text-sm leading-6 text-slate-600">{detail.displayName} may lose access to administrative functions granted by this role. The change will be recorded in the audit log.</p>{roleError && <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800" role="alert">{roleError}</p>}<div className="mt-6 flex justify-end gap-2"><button onClick={() => setConfirmRemoval(null)} disabled={roleBusy} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-secondary">Cancel</button><button onClick={() => void removeRole()} disabled={roleBusy} className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50 btn-tone btn-danger">{roleBusy ? 'Removing…' : 'Remove role'}</button></div></section></div>}
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="flex items-start justify-between gap-4 py-3"><span className="shrink-0 text-sm text-slate-500">{label}</span><span className="break-all text-right text-sm font-medium text-slate-800">{value}</span></div>;
}
