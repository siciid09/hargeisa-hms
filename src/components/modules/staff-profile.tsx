'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { StaffLoginOnboarding } from '@/components/modules/staff-login-onboarding';
import { humanizeLabel } from '@/lib/labels';

type Staff = {
  id: string; userId: string | null; employeeNumber: string | null; firstName: string; middleName: string | null; lastName: string | null; displayName: string | null;
  sexAtBirth: string | null; dateOfBirth: string | null; phone: string | null; email: string | null; nationalId: string | null; passportNumber: string | null;
  hireDate: string | null; terminationDate: string | null; employmentStatus: string; professionalTitle: string | null; licenseNumber: string | null; licenseExpiryDate: string | null; createdAt: string; updatedAt: string;
};
type Assignment = { id: string; department_id: string; job_title: string | null; is_primary: boolean; starts_at: string | null; ends_at: string | null; active: boolean };
type Department = { id: string; name: string; facilityId: string };
type Facility = { id: string; name: string };
type User = { id: string; username: string | null; email: string | null; phone: string | null; status: string };
type UserRole = { roleId: string; name: string; code: string; facilityId: string | null; departmentId: string | null };
type Activity = { id: string; action: string; createdAt: string };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type LoadError = Error & { status?: number };

function nameOf(s: Staff) { return s.displayName?.trim() || [s.firstName, s.middleName, s.lastName].filter(Boolean).join(' ') || 'Unnamed staff member'; }
function initials(s: Staff) { return nameOf(s).split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?'; }
function title(value: string) { return humanizeLabel(value, ''); }
function dateLabel(value: string | null | undefined) { if (!value) return 'Not provided'; const date = new Date(`${value.slice(0, 10)}T00:00:00`); return Number.isNaN(date.valueOf()) ? 'Not provided' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date); }
function Info({ label, value }: { label: string; value: string | null | undefined }) { return <div className="min-w-0"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-1 break-words text-sm font-semibold text-slate-800">{value?.trim() || 'Not provided'}</dd></div>; }

export function StaffProfile({ staffId }: { staffId: string }) {
  const shell = useHospitalContext();
  const token = shell?.token || '';
  const [staff, setStaff] = useState<Staff | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [roles, setRoles] = useState<UserRole[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [assignmentError, setAssignmentError] = useState(false);
  const [accountError, setAccountError] = useState(false);
  const [roleError, setRoleError] = useState(false);
  const [activityError, setActivityError] = useState(false);
  const [busy, setBusy] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [error, setError] = useState<LoadError | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});
  const permissionSet = useMemo(() => new Set(shell?.context?.permissions || []), [shell?.context?.permissions]);
  const canOnboard = permissionSet.has('users.create') && permissionSet.has('staff.user_link.manage') && permissionSet.has('users.role.manage');

  const api = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers }, cache: 'no-store' });
    let body: Envelope<T>;
    try { body = await response.json() as Envelope<T>; } catch { throw Object.assign(new Error('The staff service returned an invalid response.'), { status: response.status }); }
    if (!response.ok || !body.success || body.data === undefined) throw Object.assign(new Error(response.status === 401 ? 'Your session has expired. Sign in again to view this record.' : response.status === 403 ? 'You do not have permission to view this staff record.' : response.status === 404 ? 'This staff record was not found in your organization.' : body.error?.message || 'The staff service is temporarily unavailable.'), { status: response.status });
    return body.data;
  }, [token]);

  const load = useCallback(async () => {
    if (!token) return;
    setBusy(true); setError(null);
    try {
      const person = await api<Staff>(`/api/v1/staff/${encodeURIComponent(staffId)}`);
      setStaff(person);
      setCurrentTime(Date.now());
      const optional: Promise<void>[] = [];
      setAssignmentError(false); setAccountError(false); setRoleError(false); setActivityError(false);
      if (permissionSet.has('staff.department_assignment.read')) optional.push(api<Assignment[]>(`/api/v1/staff/${encodeURIComponent(staffId)}/departments`).then(setAssignments).catch(() => { setAssignments([]); setAssignmentError(true); }));
      if (permissionSet.has('departments.read')) optional.push(api<Department[]>('/api/v1/departments?page=1&limit=100').then(setDepartments));
      if (permissionSet.has('facilities.read')) optional.push(api<Facility[]>('/api/v1/facilities?page=1&limit=100').then(setFacilities));
      if (permissionSet.has('staff.user_link.read')) optional.push(api<User | null>(`/api/v1/staff/${encodeURIComponent(staffId)}/user`).then(async (linked) => {
        setUser(linked);
        if (linked && permissionSet.has('users.role.read')) {
          try { const assigned = await api<UserRole[]>(`/api/v1/staff/${encodeURIComponent(staffId)}/roles`); setRoles(assigned); }
          catch { setRoles([]); setRoleError(true); }
        }
      }).catch(() => { setUser(null); setAccountError(true); }));
      optional.push(api<Activity[]>(`/api/v1/staff/${encodeURIComponent(staffId)}/activity`).then(setActivity).catch(() => { setActivity([]); setActivityError(true); }));
      await Promise.allSettled(optional);
    } catch (cause) { setError(cause as LoadError); }
    finally { setBusy(false); }
  }, [api, permissionSet, staffId, token]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const departmentMap = useMemo(() => new Map(departments.map((item) => [item.id, item])), [departments]);
  const facilityMap = useMemo(() => new Map(facilities.map((item) => [item.id, item])), [facilities]);
  const currentAssignments = assignments.filter((item) => item.active && (!item.starts_at || Date.parse(item.starts_at) <= currentTime) && (!item.ends_at || Date.parse(item.ends_at) >= currentTime));
  const provider = Boolean(staff?.professionalTitle?.trim() || staff?.licenseNumber?.trim());
  const statusClass = staff?.employmentStatus.toLowerCase() === 'active' ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-slate-100 text-slate-700 ring-slate-200';
  function openEdit() {
    if (!staff) return;
    setForm({ firstName: staff.firstName, middleName: staff.middleName || '', lastName: staff.lastName || '', displayName: staff.displayName || '', employeeNumber: staff.employeeNumber || '', sexAtBirth: staff.sexAtBirth || '', dateOfBirth: staff.dateOfBirth || '', phone: staff.phone || '', email: staff.email || '', nationalId: staff.nationalId || '', passportNumber: staff.passportNumber || '', hireDate: staff.hireDate || '', terminationDate: staff.terminationDate || '', employmentStatus: staff.employmentStatus, professionalTitle: staff.professionalTitle || '', licenseNumber: staff.licenseNumber || '', licenseExpiryDate: staff.licenseExpiryDate || '' });
    setSaveError(''); setEditOpen(true);
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!staff) return; setSaving(true); setSaveError('');
    try {
      await api<Staff>(`/api/v1/staff/${encodeURIComponent(staff.id)}`, { method: 'PATCH', body: JSON.stringify(Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value || null]))) });
      setEditOpen(false); await load();
    } catch (cause) { setSaveError((cause as Error).message); }
    finally { setSaving(false); }
  }

  if (busy) return <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><div className="mb-5 h-4 w-28 animate-pulse rounded bg-slate-200"/><div className="h-36 animate-pulse rounded-2xl border border-slate-200 bg-white"/><div className="mt-5 grid gap-4 md:grid-cols-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-48 animate-pulse rounded-2xl border border-slate-200 bg-white"/>)}</div></main>;
  if (error || !staff) return <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6"><Link href="/staff" className="text-sm font-semibold text-blue-700 hover:underline">Back to Staff</Link><section className="mt-6 rounded-2xl border border-slate-200 bg-white p-8" role="alert"><h1 className="text-xl font-semibold text-slate-900">{error?.status === 404 ? 'Staff record not found' : error?.status === 403 ? 'Staff access restricted' : 'Unable to load staff profile'}</h1><p className="mt-2 text-sm text-slate-600">{error?.message || 'This staff record is unavailable.'}</p><button onClick={() => void load()} className="mt-5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white btn-tone btn-secondary">Try again</button></section></main>;

  const section = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
  const heading = 'text-base font-semibold tracking-tight text-slate-900';
  const grid = 'mt-5 grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2';
  return <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
    <Link href="/staff" className="inline-flex min-h-9 items-center text-sm font-semibold text-blue-700 hover:text-blue-900 hover:underline">Back to Staff</Link>
    <header className="mt-4 flex flex-col gap-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-7">
      <div className="flex min-w-0 items-center gap-4"><div aria-hidden="true" className="grid size-16 shrink-0 place-items-center rounded-full bg-blue-50 text-lg font-bold text-blue-800 ring-1 ring-blue-100">{initials(staff)}</div><div className="min-w-0"><div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Staff profile</div><h1 className="mt-1 truncate text-2xl font-bold tracking-tight text-slate-950">{nameOf(staff)}</h1><p className="mt-1 text-sm text-slate-600">{staff.employeeNumber || 'Employee number not provided'}{staff.professionalTitle ? ` - ${staff.professionalTitle}` : ''}</p><span className={`mt-3 inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${statusClass}`} aria-label={`Employment status: ${title(staff.employmentStatus)}`}>{title(staff.employmentStatus)}</span></div></div>
      {permissionSet.has('staff.update') && <button onClick={openEdit} className="min-h-10 shrink-0 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 btn-tone btn-view">Edit Staff</button>}
    </header>

    <div className="mt-5 grid gap-4 lg:grid-cols-2">
      <section className={section}><h2 className={heading}>Personal information</h2><dl className={grid}><Info label="First name" value={staff.firstName}/><Info label="Middle name" value={staff.middleName}/><Info label="Last name" value={staff.lastName}/><Info label="Display name" value={staff.displayName}/><Info label="Date of birth" value={dateLabel(staff.dateOfBirth)}/><Info label="Sex at birth" value={staff.sexAtBirth}/><Info label="National ID" value={staff.nationalId}/><Info label="Passport number" value={staff.passportNumber}/></dl></section>
      <section className={section}><h2 className={heading}>Employment information</h2><dl className={grid}><Info label="Employee number" value={staff.employeeNumber}/><Info label="Professional title" value={staff.professionalTitle}/><Info label="Employment status" value={title(staff.employmentStatus)}/><Info label="Hire date" value={dateLabel(staff.hireDate)}/><Info label="Termination date" value={dateLabel(staff.terminationDate)}/><Info label="License number" value={staff.licenseNumber}/><Info label="License expiry" value={dateLabel(staff.licenseExpiryDate)}/></dl></section>
      <section className={section}><h2 className={heading}>Department &amp; facility</h2>{!permissionSet.has('staff.department_assignment.read') ? <p className="mt-4 text-sm text-slate-500">Assignment details are restricted for your account.</p> : assignmentError ? <p className="mt-4 text-sm text-amber-800">Department assignments could not be loaded. Retry the profile.</p> : currentAssignments.length ? <ul className="mt-4 divide-y divide-slate-100">{currentAssignments.map((assignment) => { const department = departmentMap.get(assignment.department_id); const facility = department ? facilityMap.get(department.facilityId) : undefined; return <li key={assignment.id} className="py-3 first:pt-0 last:pb-0"><div className="font-semibold text-slate-800">{department?.name || 'Department details unavailable'}{assignment.is_primary && <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-800">Primary</span>}</div><p className="mt-1 text-sm text-slate-600">{department ? (facility?.name || (permissionSet.has('facilities.read') ? 'Facility details unavailable' : 'Facility access restricted')) : 'Facility details unavailable'}{assignment.job_title ? ` - ${assignment.job_title}` : ''}</p></li>; })}</ul> : <p className="mt-4 text-sm text-slate-500">No department assigned.</p>}</section>
      <section className={section}><h2 className={heading}>Provider relationship</h2>{provider ? <dl className={grid}><Info label="Provider registration" value="Registered as a provider"/><Info label="Professional title" value={staff.professionalTitle}/><Info label="License number" value={staff.licenseNumber}/><Info label="License expiry" value={dateLabel(staff.licenseExpiryDate)}/><Info label="Provider status" value={title(staff.employmentStatus)}/><div className="sm:col-span-2"><Link href="/doctors-providers" className="text-sm font-semibold text-blue-700 hover:underline">View Providers directory</Link></div></dl> : <p className="mt-4 text-sm text-slate-500">Not registered as a provider.</p>}</section>
      <section className={section}><h2 className={heading}>Application role</h2>{!permissionSet.has('staff.user_link.read') ? <p className="mt-4 text-sm text-slate-500">Account relationship details are restricted for your account.</p> : accountError ? <p className="mt-4 text-sm text-amber-800">The linked account could not be checked.</p> : !user ? <><p className="mt-4 text-sm text-slate-500">No application account linked.</p>{canOnboard && staff.employmentStatus?.trim().toLowerCase() === 'active' && <StaffLoginOnboarding staffId={staffId} defaultEmail={staff.email} token={token} onCreated={() => void load()} />}</> : <><p className="mt-2 text-sm text-slate-600">{user.username || user.email || 'Linked application account'}</p>{permissionSet.has('users.role.read') ? roleError ? <p className="mt-4 text-sm text-amber-800">Assigned roles could not be loaded.</p> : roles.length ? <ul className="mt-4 flex flex-wrap gap-2">{roles.map((item) => <li key={`${item.roleId}-${item.facilityId || ''}-${item.departmentId || ''}`} className="rounded-full bg-blue-50 px-3 py-1 text-sm font-semibold text-blue-800">{item.name || item.code}</li>)}</ul> : <p className="mt-4 text-sm text-slate-500">No active roles assigned.</p> : <p className="mt-3 text-sm text-slate-500">Assigned roles are restricted for your account.</p>}<Link href="/users-access" className="mt-4 inline-flex text-sm font-semibold text-blue-700 hover:underline">Manage Access</Link></>}</section>
      <section className={section}><h2 className={heading}>Contact</h2><dl className={grid}><Info label="Email" value={staff.email}/><Info label="Phone" value={staff.phone}/></dl>{!staff.email && !staff.phone && <p className="mt-4 text-sm text-slate-500">No contact information recorded.</p>}</section>
    </div>
    <section className={`${section} mt-4`}><div className="flex items-center justify-between gap-3"><div><h2 className={heading}>Activity</h2><p className="mt-1 text-xs text-slate-500">Recorded changes to this staff record</p></div><span className="text-xs text-slate-500">{activity.length} {activity.length === 1 ? 'event' : 'events'}</span></div>{activityError ? <p role="status" className="mt-5 text-sm text-amber-800">Activity could not be loaded.</p> : activity.length ? <ol className="mt-5 divide-y divide-slate-100">{activity.map((item) => <li key={item.id} className="flex flex-col justify-between gap-1 py-3 sm:flex-row sm:items-center"><span className="text-sm font-medium text-slate-800">{title(item.action)}</span><time className="text-xs text-slate-500">{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.createdAt))}</time></li>)}</ol> : <p className="mt-5 text-sm text-slate-500">No activity recorded.</p>}</section>
    {editOpen && <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/40 p-4"><section role="dialog" aria-modal="true" aria-labelledby="edit-staff-title" className="my-auto max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl sm:p-7"><div className="flex items-start justify-between"><div><h2 id="edit-staff-title" className="text-xl font-bold text-slate-950">Edit staff profile</h2><p className="mt-1 text-sm text-slate-500">Changes save to the staff record.</p></div><button type="button" onClick={() => setEditOpen(false)} className="rounded-md px-2 py-1 text-xl text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700 btn-tone btn-secondary" aria-label="Close edit form">Close</button></div><form onSubmit={save} className="mt-5"><div className="grid gap-4 sm:grid-cols-2">{[
      ['firstName','First name','text'],['middleName','Middle name','text'],['lastName','Last name','text'],['displayName','Display name','text'],['employeeNumber','Employee number','text'],['professionalTitle','Professional title','text'],['dateOfBirth','Date of birth','date'],['sexAtBirth','Sex at birth','text'],['nationalId','National ID','text'],['passportNumber','Passport number','text'],['phone','Phone','tel'],['email','Email','email'],['hireDate','Hire date','date'],['terminationDate','Termination date','date'],['licenseNumber','License number','text'],['licenseExpiryDate','License expiry','date'],
    ].map(([key,label,type]) => <label key={key} className="text-sm font-medium text-slate-700">{label}<input type={type} value={form[key] || ''} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/></label>)}<label className="text-sm font-medium text-slate-700">Employment status<select value={form.employmentStatus} onChange={(event) => setForm((current) => ({ ...current, employmentStatus: event.target.value }))} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-blue-600"><option value={staff.employmentStatus}>{title(staff.employmentStatus)}</option></select></label></div>{saveError && <p role="alert" className="mt-4 text-sm text-red-700">{saveError}</p>}<footer className="mt-6 flex justify-end gap-3"><button type="button" onClick={() => setEditOpen(false)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 btn-tone btn-danger">Cancel</button><button disabled={saving} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{saving ? 'Saving...' : 'Save changes'}</button></footer></form></section></div>}
  </main>;
}
