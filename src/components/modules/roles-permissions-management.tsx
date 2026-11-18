'use client';

import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { humanizeLabel } from '@/lib/labels';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Meta = { total: number; page: number; limit: number; totalPages: number };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string }; meta?: Meta };
type Role = {
  id: string;
  organizationId: string | null;
  code: string;
  name: string;
  description: string | null;
  isSystemRole: boolean;
  active: boolean;
  assignedUserCount?: number;
  permissionCount?: number;
};
type Permission = { id: string; code: string; name: string; module: string; description: string | null };
type OrganizationUser = { displayName: string; username: string | null; email: string | null; status: string };
type RoleForm = { code: string; name: string; description: string; active: boolean };
type DetailTab = 'permissions' | 'users';

const emptyRoleForm: RoleForm = { code: '', name: '', description: '', active: true };

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let payload: Envelope<T>;
  try { payload = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !payload.success || payload.data === undefined) {
    const message = response.status === 401 ? 'Your session has expired. Please sign in again.'
      : response.status === 403 ? (payload.error?.message || 'Your account does not have permission to perform this action.')
        : response.status === 404 ? (payload.error?.message || 'This record is no longer available in your organization.')
          : response.status === 400 || response.status === 409 || response.status === 422 ? (payload.error?.message || 'Review the request and try again.')
            : response.status >= 500 ? fallback : (payload.error?.message || fallback);
    throw new Error(message);
  }
  return payload;
}

function permissionGroup(permission: Permission) {
  const prefix = permission.code.split('.', 1)[0]?.trim();
  return prefix || permission.module || 'other';
}

function groupLabel(value: string) {
  return humanizeLabel(value, '');
}

function roleScope(role: Role) {
  return role.isSystemRole || role.organizationId === null ? 'System role' : 'Organization role';
}

function Status({ active }: { active: boolean }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}><span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-500' : 'bg-slate-400'}`} />{active ? 'Active' : 'Inactive'}</span>;
}

function Count({ value, label }: { value: number | undefined; label: string }) {
  return <span className="text-xs text-slate-500"><strong className="font-semibold text-slate-700">{value ?? '—'}</strong> {label}</span>;
}

export function RolesPermissionsManagement({ token }: { token: string }) {
  const shell = useHospitalContext();
  const context = shell?.context;
  const permissions = context?.permissions ?? [];
  const canReadRoles = permissions.includes('roles.read');
  const canCreateRoles = permissions.includes('roles.create');
  const canUpdateRoles = permissions.includes('roles.update');
  const canReadCatalog = permissions.includes('permissions.read');
  const canReadRolePermissions = permissions.includes('roles.permission.read');
  const canManageRolePermissions = permissions.includes('roles.permission.manage');
  const canReadUsers = permissions.includes('users.read') && permissions.includes('users.role.read');

  const [roles, setRoles] = useState<Role[]>([]);
  const [selectedRole, setSelectedRole] = useState<Role | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [roleSearchInput, setRoleSearchInput] = useState('');
  const [roleSearch, setRoleSearch] = useState('');
  const [roleStatus, setRoleStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [rolePage, setRolePage] = useState(1);
  const [roleMeta, setRoleMeta] = useState<Meta | null>(null);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [rolesError, setRolesError] = useState('');
  const [roleReload, setRoleReload] = useState(0);
  const [showMobileDetail, setShowMobileDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('permissions');

  const [catalog, setCatalog] = useState<Permission[]>([]);
  const [assigned, setAssigned] = useState<Permission[]>([]);
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [permissionsError, setPermissionsError] = useState('');
  const [permissionSearchInput, setPermissionSearchInput] = useState('');
  const [permissionSearch, setPermissionSearch] = useState('');
  const [permissionReload, setPermissionReload] = useState(0);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');
  const [confirmPermissionSave, setConfirmPermissionSave] = useState(false);

  const [users, setUsers] = useState<OrganizationUser[]>([]);
  const [usersMeta, setUsersMeta] = useState<Meta | null>(null);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [usersPage, setUsersPage] = useState(1);

  const [roleDialog, setRoleDialog] = useState<'create' | 'edit' | null>(null);
  const [roleForm, setRoleForm] = useState<RoleForm>(emptyRoleForm);
  const [roleSaveBusy, setRoleSaveBusy] = useState(false);
  const [roleSaveError, setRoleSaveError] = useState('');
  const [roleSaveSuccess, setRoleSaveSuccess] = useState('');

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    let session: Session = { accessToken: token };
    try {
      const stored = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
      if (stored?.accessToken) session = stored;
    } catch { /* Fall back to the authenticated shell token. */ }
    const send = (accessToken: string) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${accessToken}`);
      return fetch(path, { ...init, headers, cache: 'no-store' });
    };
    let response = await send(session.accessToken || token);
    if (response.status === 401 && session.refreshToken) {
      const refreshedResponse = await fetch('/api/v1/auth/refresh', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken }), cache: 'no-store',
      });
      const refreshed = await readEnvelope<Session>(refreshedResponse, 'Your session has expired. Please sign in again.');
      if (!refreshed.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const nextSession = { ...session, ...refreshed.data, refreshToken: refreshed.data.refreshToken || session.refreshToken };
      sessionStorage.setItem('hms-session', JSON.stringify(nextSession));
      response = await send(refreshed.data.accessToken);
    }
    return response;
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => setRoleSearch(roleSearchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [roleSearchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => setPermissionSearch(permissionSearchInput.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [permissionSearchInput]);

  useEffect(() => {
    if (!canReadRoles) return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(rolePage), limit: '20' });
    if (roleSearch) params.set('q', roleSearch);
    if (roleStatus !== 'all') params.set('active', String(roleStatus === 'active'));
    const timer = window.setTimeout(() => {
      setRolesLoading(true);
      setRolesError('');
      void apiFetch(`/api/v1/roles?${params}`, { signal: controller.signal })
        .then((response) => readEnvelope<Role[]>(response, 'Roles could not be loaded.'))
        .then((payload) => {
          if (!active) return;
          const result = payload.data ?? [];
          setRoles(result);
          setRoleMeta(payload.meta ?? null);
          setRolesError('');
        })
        .catch((error: unknown) => {
          if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
          setRolesError(error instanceof Error ? error.message : 'Roles could not be loaded.');
        })
        .finally(() => { if (active) setRolesLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canReadRoles, rolePage, roleReload, roleSearch, roleStatus]);

  useEffect(() => {
    if (selectedRoleId || !roles[0]) return;
    const timer = window.setTimeout(() => {
      setSelectedRoleId(roles[0].id);
      setSelectedRole(roles[0]);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [roles, selectedRoleId]);

  useEffect(() => {
    if (!selectedRoleId || !canReadRolePermissions) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setPermissionsLoading(true);
      setPermissionsError('');
      setSaveError('');
      setSaveSuccess('');
      void apiFetch(`/api/v1/roles/${selectedRoleId}/permissions`, { signal: controller.signal })
        .then((response) => readEnvelope<Permission[]>(response, 'Role permissions could not be loaded.'))
        .then((payload) => {
          if (!active) return;
          const actual = payload.data ?? [];
          setAssigned(actual);
          setDraftIds(actual.map((permission) => permission.id));
          setSelectedRole((current) => current?.id === selectedRoleId ? { ...current, permissionCount: actual.length } : current);
          setPermissionsError('');
        })
        .catch((error: unknown) => {
          if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
          setPermissionsError(error instanceof Error ? error.message : 'Role permissions could not be loaded.');
        })
        .finally(() => { if (active) setPermissionsLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canReadRolePermissions, permissionReload, selectedRoleId]);

  useEffect(() => {
    if (!canReadCatalog || detailTab !== 'permissions' || !selectedRoleId) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setPermissionsLoading(true);
      setPermissionsError('');
      void (async () => {
        const firstParams = new URLSearchParams({ page: '1', limit: '100' });
        if (permissionSearch) firstParams.set('q', permissionSearch);
        const firstResponse = await apiFetch(`/api/v1/permissions?${firstParams}`, { signal: controller.signal });
        const first = await readEnvelope<Permission[]>(firstResponse, 'The permission catalog could not be loaded.');
        const firstPage = first.data ?? [];
        const totalPages = Math.max(first.meta?.totalPages ?? 1, 1);
        const remaining = await Promise.all(Array.from({ length: Math.max(totalPages - 1, 0) }, async (_, index) => {
          const params = new URLSearchParams({ page: String(index + 2), limit: '100' });
          if (permissionSearch) params.set('q', permissionSearch);
          const response = await apiFetch(`/api/v1/permissions?${params}`, { signal: controller.signal });
          const payload = await readEnvelope<Permission[]>(response, 'The permission catalog could not be loaded.');
          return payload.data ?? [];
        }));
        if (active) setCatalog([...firstPage, ...remaining.flat()]);
      })().catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
        setPermissionsError(error instanceof Error ? error.message : 'The permission catalog could not be loaded.');
      }).finally(() => { if (active) setPermissionsLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canReadCatalog, detailTab, permissionReload, permissionSearch, selectedRoleId]);

  useEffect(() => {
    if (!selectedRoleId || !canReadUsers || detailTab !== 'users') return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ roleId: selectedRoleId, page: String(usersPage), limit: '20' });
    const timer = window.setTimeout(() => {
      setUsersLoading(true);
      setUsersError('');
      void apiFetch(`/api/v1/users?${params}`, { signal: controller.signal })
        .then((response) => readEnvelope<OrganizationUser[]>(response, 'Users assigned to this role could not be loaded.'))
        .then((payload) => { if (active) { setUsers(payload.data ?? []); setUsersMeta(payload.meta ?? null); } })
        .catch((error: unknown) => {
          if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
          setUsersError(error instanceof Error ? error.message : 'Users assigned to this role could not be loaded.');
        })
        .finally(() => { if (active) setUsersLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canReadUsers, detailTab, selectedRoleId, usersPage]);

  const isMutableRole = !!selectedRole && selectedRole.organizationId !== null && !selectedRole.isSystemRole;
  const assignedIds = useMemo(() => new Set(assigned.map((permission) => permission.id)), [assigned]);
  const draftSet = useMemo(() => new Set(draftIds), [draftIds]);
  const draftIsDirty = useMemo(() => {
    const original = [...assignedIds].sort();
    const current = [...draftSet].sort();
    return original.length !== current.length || original.some((id, index) => id !== current[index]);
  }, [assignedIds, draftSet]);
  const pendingPermissionChanges = useMemo(() => {
    let changes = 0;
    for (const id of assignedIds) if (!draftSet.has(id)) changes += 1;
    for (const id of draftSet) if (!assignedIds.has(id)) changes += 1;
    return changes;
  }, [assignedIds, draftSet]);
  const groupedCatalog = useMemo(() => {
    const groups = new Map<string, Permission[]>();
    for (const permission of catalog) {
      const key = permissionGroup(permission);
      groups.set(key, [...(groups.get(key) ?? []), permission]);
    }
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right));
  }, [catalog]);

  useEffect(() => {
    if (!draftIsDirty) return;
    const warnBeforeLeave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warnBeforeLeave);
    return () => window.removeEventListener('beforeunload', warnBeforeLeave);
  }, [draftIsDirty]);

  function selectRole(role: Role) {
    if (role.id === selectedRoleId) { setShowMobileDetail(true); return; }
    if (draftIsDirty && !window.confirm('Discard the unsaved permission changes for this role?')) return;
    setSelectedRole(role);
    setSelectedRoleId(role.id);
    setAssigned([]);
    setDraftIds([]);
    setCatalog([]);
    setUsers([]);
    setUsersMeta(null);
    setDetailTab('permissions');
    setUsersPage(1);
    setPermissionSearchInput('');
    setShowMobileDetail(true);
  }

  function togglePermission(permissionId: string) {
    setDraftIds((current) => current.includes(permissionId) ? current.filter((id) => id !== permissionId) : [...current, permissionId]);
    setSaveError('');
    setSaveSuccess('');
  }

  function setGroupPermissions(groupPermissions: Permission[], shouldAssign: boolean) {
    setDraftIds((current) => {
      const next = new Set(current);
      for (const permission of groupPermissions) {
        if (shouldAssign) next.add(permission.id);
        else next.delete(permission.id);
      }
      return [...next];
    });
    setSaveError('');
    setSaveSuccess('');
  }

  function cancelPermissionChanges() {
    setDraftIds(assigned.map((permission) => permission.id));
    setSaveError('');
    setSaveSuccess('');
  }

  async function savePermissionChanges() {
    if (!selectedRole || !isMutableRole || !canManageRolePermissions || !draftIsDirty) return;
    setSaveBusy(true);
    setSaveError('');
    setSaveSuccess('');
    try {
      const response = await apiFetch(`/api/v1/roles/${selectedRole.id}/permissions`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissionIds: [...draftSet].sort() }),
      });
      const payload = await readEnvelope<Permission[]>(response, 'Permission changes could not be saved.');
      const nextPermissions = payload.data ?? [];
      setAssigned(nextPermissions);
      setDraftIds(nextPermissions.map((permission) => permission.id));
      setSelectedRole((current) => current ? { ...current, permissionCount: nextPermissions.length } : current);
      setRoleReload((current) => current + 1);
      setSaveSuccess('Role permissions updated.');
      setConfirmPermissionSave(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Permission changes could not be saved.');
      setConfirmPermissionSave(false);
    } finally {
      setSaveBusy(false);
    }
  }

  function openCreateRole() {
    setRoleForm(emptyRoleForm);
    setRoleSaveError('');
    setRoleDialog('create');
  }

  function openEditRole() {
    if (!selectedRole || !isMutableRole) return;
    setRoleForm({ code: selectedRole.code, name: selectedRole.name, description: selectedRole.description ?? '', active: selectedRole.active });
    setRoleSaveError('');
    setRoleDialog('edit');
  }

  async function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!roleDialog) return;
    setRoleSaveBusy(true);
    setRoleSaveError('');
    setRoleSaveSuccess('');
    const body = { code: roleForm.code.trim(), name: roleForm.name.trim(), description: roleForm.description.trim() || null, active: roleForm.active };
    const editing = roleDialog === 'edit';
    const targetId = selectedRole?.id;
    try {
      const response = await apiFetch(editing && targetId ? `/api/v1/roles/${targetId}` : '/api/v1/roles', {
        method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const payload = await readEnvelope<Role>(response, editing ? 'Role changes could not be saved.' : 'The role could not be created.');
      const savedRole = payload.data;
      if (!savedRole) throw new Error('The roles service returned no saved role.');
      const savedRoleWithCounts: Role = {
        ...savedRole,
        assignedUserCount: savedRole.assignedUserCount ?? selectedRole?.assignedUserCount ?? 0,
        permissionCount: savedRole.permissionCount ?? (editing ? selectedRole?.permissionCount : 0) ?? 0,
      };
      setSelectedRole(savedRoleWithCounts);
      setSelectedRoleId(savedRoleWithCounts.id);
      setRoles((current) => editing
        ? current.map((role) => role.id === savedRoleWithCounts.id ? savedRoleWithCounts : role)
        : [savedRoleWithCounts, ...current]);
      setRoleDialog(null);
      setRoleSearchInput('');
      setRoleSearch('');
      setRolePage(1);
      setRoleStatus('all');
      setRoleReload((current) => current + 1);
      setRoleSaveSuccess(editing ? 'Role details updated.' : 'Role created.');
      setShowMobileDetail(true);
    } catch (error) {
      setRoleSaveError(error instanceof Error ? error.message : 'Role changes could not be saved.');
    } finally {
      setRoleSaveBusy(false);
    }
  }

  const selectedRolePermissionCount = draftIsDirty ? draftIds.length : (selectedRole?.permissionCount ?? assigned.length);

  if (!canReadRoles) {
    return <main className="mx-auto max-w-5xl p-4 sm:p-7"><RestrictedState title="Roles access is restricted" detail="Your account needs roles.read to open the Roles & Permissions workspace." /></main>;
  }

  return (
    <main className="mx-auto w-full max-w-[1500px] p-4 sm:p-6 lg:p-8" aria-labelledby="roles-title">
      <header className="mb-6 flex min-w-0 flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0"><p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.16em] text-blue-700"><span className="h-2 w-2 rounded-full bg-blue-600" />Administration</p><h1 id="roles-title" className="text-3xl font-bold tracking-tight text-slate-950">Roles &amp; Permissions</h1><p className="mt-2 text-sm leading-6 text-slate-500">Manage roles and control access to hospital resources.</p></div>
        <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-sm"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-700"><Icon name="building" size={18} /></span><span className="min-w-0"><span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">Organization scope</span><span className="block truncate text-sm font-semibold text-slate-800">{context?.organizationName || 'Current organization'}</span></span></div>
      </header>

      {roleSaveSuccess && !roleDialog && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800" role="status">{roleSaveSuccess}</div>}
      <div className="grid min-w-0 gap-5 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[370px_minmax(0,1fr)]">
        <aside className={`${showMobileDetail ? 'hidden lg:block' : 'block'} min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm`} aria-label="Role directory">
          <div className="border-b border-slate-100 p-4 sm:p-5"><div className="flex items-center justify-between gap-3"><div><h2 className="text-sm font-bold uppercase tracking-wider text-slate-800">Role directory</h2><p className="mt-1 text-xs text-slate-500">{roleMeta ? `${roleMeta.total} roles in scope` : 'Organization and system roles'}</p></div>{canCreateRoles && <button type="button" onClick={openCreateRole} className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15} />New role</button>}</div>
            <label className="relative mt-4 block"><span className="sr-only">Search roles</span><span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"><Icon name="search" size={16} /></span><input value={roleSearchInput} onChange={(event) => { setRoleSearchInput(event.target.value); setRolePage(1); }} placeholder="Search roles" className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" /></label>
            <label className="mt-3 block"><span className="sr-only">Filter roles by status</span><select value={roleStatus} onChange={(event) => { setRoleStatus(event.target.value as 'all' | 'active' | 'inactive'); setRolePage(1); }} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-blue-500"><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          </div>
          {rolesError && <div className="p-4"><InlineError title="Unable to load roles" message={rolesError} onRetry={() => setRoleReload((current) => current + 1)} /></div>}
          {rolesLoading && !roles.length ? <div className="space-y-2 p-3" role="status" aria-label="Loading roles">{[0, 1, 2, 3].map((index) => <div key={index} className="h-28 animate-pulse rounded-xl bg-slate-100" />)}</div> : !rolesError && !roles.length ? <div className="p-8 text-center"><span className="mx-auto grid h-10 w-10 place-items-center rounded-xl bg-slate-100 text-slate-500"><Icon name="shield" size={18} /></span><p className="mt-3 text-sm font-semibold text-slate-800">No matching roles</p><p className="mt-1 text-xs leading-5 text-slate-500">Adjust the search or status filter.</p></div> : <>
            <ul className="max-h-[calc(100vh-390px)] min-h-40 space-y-1 overflow-y-auto p-2">
              {roles.map((role) => <li key={role.id}><button type="button" onClick={() => selectRole(role)} aria-current={selectedRoleId === role.id ? 'true' : undefined} className={`w-full min-w-0 rounded-xl border p-3.5 text-left transition ${selectedRoleId === role.id ? 'border-blue-200 bg-blue-50/70' : 'border-transparent hover:border-slate-200 hover:bg-slate-50'}`}>
                <span className="flex min-w-0 items-start justify-between gap-2"><span className="min-w-0"><strong className="block truncate text-sm font-semibold text-slate-900">{role.name}</strong><span className="mt-1 block truncate font-mono text-xs text-slate-500">{role.code}</span></span><span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${role.active ? 'bg-emerald-500' : 'bg-slate-300'}`} aria-label={role.active ? 'Active role' : 'Inactive role'} /></span>
                {role.description && <span className="mt-2 block line-clamp-2 text-xs leading-5 text-slate-500">{role.description}</span>}
                <span className="mt-3 flex flex-wrap gap-x-4 gap-y-1"><Count value={role.assignedUserCount} label="users" /><Count value={role.permissionCount} label="permissions" /></span>
              </button></li>)}
            </ul>
            {roleMeta && roleMeta.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3"><span className="text-xs text-slate-500">Page {roleMeta.page} of {roleMeta.totalPages}</span><div className="flex gap-2"><button type="button" disabled={rolePage <= 1 || rolesLoading} onClick={() => setRolePage((page) => page - 1)} className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Previous</button><button type="button" disabled={rolePage >= roleMeta.totalPages || rolesLoading} onClick={() => setRolePage((page) => page + 1)} className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Next</button></div></div>}
          </>}
        </aside>

        <section className={`${showMobileDetail ? 'block' : 'hidden lg:block'} min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm`} aria-label="Selected role details">
          {!selectedRole ? <div className="grid min-h-80 place-items-center p-8 text-center"><div><span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-slate-100 text-slate-500"><Icon name="shield" size={20} /></span><h2 className="mt-4 font-semibold text-slate-900">Select a role</h2><p className="mt-1 text-sm text-slate-500">Choose a role to review its users and permissions.</p></div></div> : <>
            <div className="border-b border-slate-100 p-4 sm:p-6"><button type="button" onClick={() => setShowMobileDetail(false)} className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-blue-700 lg:hidden"><Icon name="chevron" size={15} />Back to roles</button>
              <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><div className="flex min-w-0 items-start gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><Icon name="shield" size={20} /></span><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="break-words text-xl font-bold tracking-tight text-slate-950 sm:text-2xl">{selectedRole.name}</h2><Status active={selectedRole.active} /></div><p className="mt-1 font-mono text-xs text-slate-500">{selectedRole.code} <span className="font-sans">· {roleScope(selectedRole)}</span></p>{selectedRole.description && <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">{selectedRole.description}</p>}</div></div>
                {canUpdateRoles && isMutableRole && <button type="button" onClick={openEditRole} className="inline-flex min-h-10 items-center justify-center gap-2 self-start rounded-lg border border-slate-200 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-view"><Icon name="settings" size={15} />Edit role</button>}
              </div>
              <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2"><div className="flex items-center gap-2"><Icon name="users" size={16} /><Count value={selectedRole.assignedUserCount} label="active users" /></div><div className="flex items-center gap-2"><Icon name="lock" size={15} /><Count value={selectedRolePermissionCount} label="permissions" /></div></div>
            </div>
            <div className="flex gap-1 border-b border-slate-100 px-4 sm:px-6" role="tablist" aria-label="Role details"><button type="button" role="tab" aria-selected={detailTab === 'permissions'} onClick={() => setDetailTab('permissions')} className={`min-h-12 border-b-2 px-3 text-sm font-semibold ${detailTab === 'permissions' ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>Permissions</button><button type="button" role="tab" aria-selected={detailTab === 'users'} onClick={() => { setDetailTab('users'); setUsersPage(1); }} className={`min-h-12 border-b-2 px-3 text-sm font-semibold ${detailTab === 'users' ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>Assigned users</button></div>

            {detailTab === 'permissions' && <div className="min-w-0 p-4 sm:p-6">
              <div className="mb-5 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h3 className="font-semibold text-slate-900">Effective permissions</h3><p className="mt-1 text-xs leading-5 text-slate-500">These permissions are granted through this role. Users with multiple active roles receive the union of those roles’ permissions.</p></div>{canManageRolePermissions && isMutableRole && canReadRolePermissions && canReadCatalog && <span className={`self-start rounded-full px-2.5 py-1 text-xs font-semibold ${draftIsDirty ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>{draftIsDirty ? `${pendingPermissionChanges} changes pending` : `${assigned.length} assigned`}</span>}</div>
              {!canReadRolePermissions ? <RestrictedState title="Role permission details are restricted" detail="Your account needs roles.permission.read to view permissions assigned to this role." /> : canReadCatalog && permissionsLoading && !catalog.length ? <GroupSkeleton /> : permissionsError ? <InlineError title="Unable to load permissions" message={permissionsError} onRetry={() => setPermissionReload((value) => value + 1)} /> : <>
                {canReadCatalog ? <>
                  <label className="relative mb-4 block"><span className="sr-only">Search permission catalog</span><span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"><Icon name="search" size={16} /></span><input value={permissionSearchInput} onChange={(event) => setPermissionSearchInput(event.target.value)} placeholder="Search code, name, or description" className="h-11 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" /></label>
                  {!isMutableRole && <div className="mb-4"><InfoNotice title="System roles are read-only">System and global roles can be viewed here but cannot be changed from this organization.</InfoNotice></div>}
                  {!canManageRolePermissions && <div className="mb-4"><InfoNotice title="Read-only permissions">Your account can inspect this role but does not have roles.permission.manage.</InfoNotice></div>}
                  {!groupedCatalog.length && !permissionsLoading ? <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">No catalog permissions match this search.</div> : <div className="space-y-4">
                    {groupedCatalog.map(([group, groupPermissions]) => {
                      const inGroupAssigned = groupPermissions.filter((permission) => draftSet.has(permission.id)).length;
                      return <section key={group} className="min-w-0 overflow-hidden rounded-xl border border-slate-200" aria-label={`${groupLabel(group)} permissions`}>
                        <header className="flex flex-col gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="flex min-w-0 items-center gap-2"><h4 className="truncate text-sm font-semibold text-slate-900">{groupLabel(group)}</h4><span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-slate-200">{inGroupAssigned}/{groupPermissions.length}</span></div>{canManageRolePermissions && isMutableRole && !permissionSearch && <div className="flex gap-3 self-start"><button type="button" onClick={() => setGroupPermissions(groupPermissions, true)} className="text-xs font-semibold text-blue-700 hover:underline">Select all</button><button type="button" onClick={() => setGroupPermissions(groupPermissions, false)} className="text-xs font-semibold text-slate-500 hover:underline">Clear all</button></div>}</header>
                        <ul className="divide-y divide-slate-100">{groupPermissions.map((permission) => <li key={permission.id} className="flex min-w-0 items-start gap-3 px-4 py-3"><label className={`mt-0.5 flex shrink-0 items-center ${canManageRolePermissions && isMutableRole ? 'cursor-pointer' : 'cursor-default'}`}><input type="checkbox" checked={draftSet.has(permission.id)} disabled={!canManageRolePermissions || !isMutableRole || permissionsLoading} onChange={() => togglePermission(permission.id)} aria-label={`${permission.name} (${permission.code})`} className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 disabled:opacity-60" /></label><span className="min-w-0 flex-1"><span className="block break-words text-sm font-medium text-slate-800">{permission.name || permission.code}</span><span className="mt-0.5 block break-all font-mono text-[11px] text-slate-400">{permission.code}</span>{permission.description && <span className="mt-1 block break-words text-xs leading-5 text-slate-500">{permission.description}</span>}</span><span className={`mt-0.5 shrink-0 text-[10px] font-semibold uppercase tracking-wide ${draftSet.has(permission.id) ? 'text-emerald-700' : 'text-slate-400'}`}>{draftSet.has(permission.id) ? 'Assigned' : 'Not assigned'}</span></li>)}</ul>
                      </section>;
                    })}
                  </div>}
                  {permissionsLoading && catalog.length > 0 && <p className="mt-3 text-xs text-slate-500" role="status">Updating catalog…</p>}
                  {canManageRolePermissions && isMutableRole && draftIsDirty && <div className="sticky bottom-2 z-10 mt-5 flex flex-col gap-3 rounded-xl border border-amber-200 bg-white p-3 shadow-lg sm:flex-row sm:items-center sm:justify-between sm:px-4"><div className="min-w-0"><p className="text-sm font-semibold text-amber-900">Unsaved permission changes</p><p className="mt-0.5 text-xs text-amber-800">{pendingPermissionChanges} changes pending · {draftIds.length} selected</p></div><div className="flex gap-2"><button type="button" onClick={cancelPermissionChanges} disabled={saveBusy} className="min-h-10 flex-1 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:flex-none btn-tone btn-danger">Cancel</button><button type="button" onClick={() => { setSaveError(''); setConfirmPermissionSave(true); }} disabled={saveBusy} className="min-h-10 flex-1 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 sm:flex-none btn-tone btn-confirm">Save changes</button></div></div>}
                  {saveError && <div className="mt-4"><InlineError title="Unable to save permission changes" message={saveError} onRetry={() => setConfirmPermissionSave(true)} /></div>}
                  {saveSuccess && <div className="mt-4"><SuccessNotice message={saveSuccess} /></div>}
                  <p className="mt-5 text-xs leading-5 text-slate-400">Role permission changes are saved transactionally and recorded in the organization audit log.</p>
                </> : <>
                  <InfoNotice title="Permission catalog access is restricted">Your account needs permissions.read to browse the permission catalog. Assigned permissions are shown below.</InfoNotice>
                  <div className="mt-4 flex flex-wrap gap-2">{assigned.map((permission) => <span key={permission.id} className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs text-slate-700" title={permission.description ?? undefined}>{permission.code}</span>)}</div>
                </>}
              </>}
            </div>}

            {detailTab === 'users' && <div className="min-w-0 p-4 sm:p-6"><div className="mb-4"><h3 className="font-semibold text-slate-900">Assigned users</h3><p className="mt-1 text-xs leading-5 text-slate-500">Accounts in {context?.organizationName || 'this organization'} with a current active assignment to this role. Duplicate assignment rows are grouped as one user.</p></div>
              {!canReadUsers ? <RestrictedState title="Assigned users are restricted" detail="Your account needs both users.read and users.role.read to view organization users assigned to a role." /> : usersLoading && !users.length ? <UserSkeleton /> : usersError ? <InlineError title="Unable to load assigned users" message={usersError} onRetry={() => setRoleReload((value) => value + 1)} /> : !users.length ? <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center"><Icon name="users" size={20} /><p className="mt-2 text-sm font-semibold text-slate-800">No active users assigned</p><p className="mt-1 text-xs text-slate-500">No matching accounts were returned for this organization and role.</p></div> : <>
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{users.map((user, index) => <li key={`${user.username ?? user.email ?? 'user'}-${index}`} className="flex min-w-0 items-center gap-3 p-3.5"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">{user.displayName.trim().split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('') || '?'}</span><span className="min-w-0 flex-1"><strong className="block truncate text-sm font-semibold text-slate-900">{user.displayName}</strong><span className="mt-0.5 block truncate text-xs text-slate-500">{user.username ? `@${user.username}` : user.email || 'Account details unavailable'}</span><span className="mt-0.5 block truncate text-xs text-slate-400">{user.email || 'Email not provided'}</span></span><Status active={user.status.toLowerCase() === 'active'} /></li>)}</ul>
                {usersMeta && usersMeta.totalPages > 1 && <div className="mt-3 flex items-center justify-between"><span className="text-xs text-slate-500">{usersMeta.total} users · page {usersMeta.page} of {usersMeta.totalPages}</span><div className="flex gap-2"><button type="button" disabled={usersPage <= 1 || usersLoading} onClick={() => setUsersPage((page) => page - 1)} className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold disabled:opacity-40 btn-tone btn-secondary">Previous</button><button type="button" disabled={usersPage >= usersMeta.totalPages || usersLoading} onClick={() => setUsersPage((page) => page + 1)} className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold disabled:opacity-40 btn-tone btn-secondary">Next</button></div></div>}
              </>}
            </div>}
          </>}
        </section>
      </div>

      {confirmPermissionSave && selectedRole && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/35 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saveBusy) setConfirmPermissionSave(false); }}><section role="alertdialog" aria-modal="true" aria-labelledby="permission-confirm-title" aria-describedby="permission-confirm-description" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"><p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Confirm access update</p><h2 id="permission-confirm-title" className="mt-2 text-lg font-bold text-slate-950">Update {selectedRole.name} permissions?</h2><p id="permission-confirm-description" className="mt-2 text-sm leading-6 text-slate-600">This replaces the role’s full assigned permission set and affects users assigned to this role. The update will be validated and saved as one transaction.</p>{saveError && <p className="mt-3 text-sm text-rose-700" role="alert">{saveError}</p>}<div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" disabled={saveBusy} onClick={() => setConfirmPermissionSave(false)} className="min-h-10 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-danger">Cancel</button><button type="button" disabled={saveBusy} onClick={() => void savePermissionChanges()} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{saveBusy ? 'Saving…' : 'Confirm and save'}</button></div></section></div>}

      {roleDialog && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/35 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !roleSaveBusy) setRoleDialog(null); }}><section role="dialog" aria-modal="true" aria-labelledby="role-dialog-title" className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"><div className="flex items-start justify-between gap-4"><div><p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">{roleDialog === 'create' ? 'New organization role' : 'Role details'}</p><h2 id="role-dialog-title" className="mt-1 text-xl font-bold text-slate-950">{roleDialog === 'create' ? 'Create role' : 'Edit role'}</h2></div><button type="button" disabled={roleSaveBusy} onClick={() => setRoleDialog(null)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-slate-200 text-xl text-slate-500 hover:bg-slate-50" aria-label="Close role form">×</button></div><form onSubmit={saveRole} className="mt-5 space-y-4"><label className="block text-sm font-medium text-slate-700">Role name<input required value={roleForm.name} onChange={(event) => setRoleForm((value) => ({ ...value, name: event.target.value }))} className="mt-1.5 h-11 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" /></label><label className="block text-sm font-medium text-slate-700">Role code<input required value={roleForm.code} onChange={(event) => setRoleForm((value) => ({ ...value, code: event.target.value }))} className="mt-1.5 h-11 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" /><span className="mt-1 block text-xs text-slate-500">The organization enforces code uniqueness.</span></label><label className="block text-sm font-medium text-slate-700">Description <span className="font-normal text-slate-400">(optional)</span><textarea rows={3} value={roleForm.description} onChange={(event) => setRoleForm((value) => ({ ...value, description: event.target.value }))} className="mt-1.5 w-full resize-y rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" /></label><label className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-700"><input type="checkbox" checked={roleForm.active} onChange={(event) => setRoleForm((value) => ({ ...value, active: event.target.checked }))} className="h-4 w-4 rounded border-slate-300 text-blue-700" /><span><strong className="block font-semibold">Active role</strong><span className="text-xs text-slate-500">Inactive roles do not grant effective access.</span></span></label>{roleSaveError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{roleSaveError}</div>}<div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" disabled={roleSaveBusy} onClick={() => setRoleDialog(null)} className="min-h-10 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 btn-tone btn-danger">Cancel</button><button type="submit" disabled={roleSaveBusy} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{roleSaveBusy ? 'Saving…' : roleDialog === 'create' ? 'Create role' : 'Save role'}</button></div></form></section></div>}
    </main>
  );
}

function RestrictedState({ title, detail }: { title: string; detail: string }) {
  return <div className="rounded-xl border border-amber-200 bg-amber-50 p-5" role="status"><div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white text-amber-700"><Icon name="shield" size={17} /></span><div><h3 className="text-sm font-semibold text-amber-950">{title}</h3><p className="mt-1 text-sm leading-6 text-amber-900/80">{detail}</p></div></div></div>;
}

function InfoNotice({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-4" role="status"><p className="text-sm font-semibold text-slate-800">{title}</p><div className="mt-1 text-sm leading-6 text-slate-600">{children}</div></div>;
}

function SuccessNotice({ message }: { message: string }) {
  return <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800" role="status">{message}</div>;
}

function InlineError({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return <div className="rounded-xl border border-rose-200 bg-rose-50 p-4" role="alert"><p className="text-sm font-semibold text-rose-900">{title}</p><p className="mt-1 break-words text-sm leading-6 text-rose-800">{message}</p><button type="button" onClick={onRetry} className="mt-3 text-sm font-semibold text-rose-800 underline underline-offset-2">Try again</button></div>;
}

function GroupSkeleton() {
  return <div className="space-y-4" role="status" aria-label="Loading permission groups">{[0, 1, 2].map((group) => <div key={group} className="overflow-hidden rounded-xl border border-slate-200"><div className="h-12 animate-pulse bg-slate-100" />{[0, 1, 2].map((row) => <div key={row} className="m-4 h-10 animate-pulse rounded-lg bg-slate-50" />)}</div>)}</div>;
}

function UserSkeleton() {
  return <div className="space-y-2" role="status" aria-label="Loading assigned users">{[0, 1, 2].map((item) => <div key={item} className="h-16 animate-pulse rounded-xl bg-slate-100" />)}</div>;
}
