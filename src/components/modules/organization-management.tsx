'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/ui/icon';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { CURRENCIES } from '@/lib/form-options';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Context = { permissions: string[]; organizationName: string };
type Organization = {
  id: string;
  parentOrganizationId: string | null;
  name: string;
  legalName: string | null;
  organizationType: string;
  registrationNumber: string | null;
  taxNumber: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  timezone: string;
  defaultCurrency: string;
  active: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string; details?: unknown } };
type OrganizationForm = {
  name: string;
  legalName: string;
  registrationNumber: string;
  taxNumber: string;
  phone: string;
  email: string;
  website: string;
  timezone: string;
  defaultCurrency: string;
};

const formFields: { key: keyof OrganizationForm; label: string; type?: string }[] = [
  { key: 'name', label: 'Organization name' },
  { key: 'legalName', label: 'Legal name' },
  { key: 'registrationNumber', label: 'Registration number' },
  { key: 'taxNumber', label: 'Tax number' },
  { key: 'phone', label: 'Phone', type: 'tel' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'website', label: 'Website', type: 'url' },
  { key: 'timezone', label: 'Time zone' },
  { key: 'defaultCurrency', label: 'Default currency' },
];

function formFromOrganization(org: Organization): OrganizationForm {
  return {
    name: org.name,
    legalName: org.legalName ?? '',
    registrationNumber: org.registrationNumber ?? '',
    taxNumber: org.taxNumber ?? '',
    phone: org.phone ?? '',
    email: org.email ?? '',
    website: org.website ?? '',
    timezone: org.timezone,
    defaultCurrency: org.defaultCurrency.trim(),
  };
}

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let payload: Envelope<T>;
  try {
    payload = await response.json() as Envelope<T>;
  } catch {
    throw new Error(fallback);
  }
  if (!response.ok || !payload.success || payload.data === undefined) {
    const serverMessage = payload.error?.message;
    const message = response.status === 401
      ? 'Your session has expired. Please sign in again.'
      : response.status === 403
        ? (serverMessage || 'Your account does not have permission to perform this action.')
        : response.status === 404
          ? (serverMessage || 'Your organization could not be found.')
          : response.status === 400 || response.status === 422
            ? (serverMessage || 'Review the organization details and try again.')
            : response.status >= 500
              ? 'The organization service could not complete the request. Please try again.'
              : (serverMessage || fallback);
    const error = new Error(message) as Error & { details?: unknown };
    error.details = payload.error?.details;
    throw error;
  }
  return payload;
}

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? 'Not available'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function fieldValue(value: string | null) {
  return value?.trim() || 'Not provided';
}

function websiteHref(value: string | null) {
  return value && /^https?:\/\//i.test(value) ? value : undefined;
}

function Detail({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-4 border-b border-slate-100 py-3 last:border-0">
      <span className="shrink-0 text-sm text-slate-500">{label}</span>
      {href && value !== 'Not provided'
        ? <a className="break-all text-right text-sm font-medium text-blue-700 hover:underline" href={href}>{value}</a>
        : <span className="break-all text-right text-sm font-medium text-slate-800">{value}</span>}
    </div>
  );
}

export function OrganizationManagement({ token }: { token: string }) {
  const [context, setContext] = useState<Context | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [form, setForm] = useState<OrganizationForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [success, setSuccess] = useState('');
  const [reload, setReload] = useState(0);

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    let session: Session = { accessToken: token };
    try {
      const stored = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
      if (stored?.accessToken) session = stored;
    } catch {
      // Continue with the access token provided by the authenticated module shell.
    }

    const send = (accessToken: string) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${accessToken}`);
      return fetch(path, { ...init, headers, cache: 'no-store' });
    };

    let response = await send(session.accessToken || token);
    if (response.status === 401 && session.refreshToken) {
      const refreshedResponse = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
        cache: 'no-store',
      });
      const refreshed = await readEnvelope<Session>(refreshedResponse, 'Your session has expired. Please sign in again.');
      const refreshedSession = refreshed.data;
      if (!refreshedSession?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const nextSession = {
        ...session,
        ...refreshedSession,
        refreshToken: refreshedSession.refreshToken || session.refreshToken,
      };
      sessionStorage.setItem('hms-session', JSON.stringify(nextSession));
      response = await send(refreshedSession.accessToken);
    }
    return response;
  }, [token]);

  const permissionSet = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const canRead = permissionSet.has('organizations.read');
  const canUpdate = permissionSet.has('organizations.update');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError('');
      void (async () => {
        const contextResponse = await apiFetch('/api/v1/auth/context', { signal: controller.signal });
        const contextPayload = await readEnvelope<Context>(contextResponse, 'Your organization access could not be loaded.');
        if (!active) return;
        const accessContext = contextPayload.data;
        if (!accessContext) throw new Error('Your organization access could not be loaded.');
        setContext(accessContext);
        if (!accessContext.permissions.includes('organizations.read')) {
          setOrganization(null);
          return;
        }
        const organizationResponse = await apiFetch('/api/v1/organizations/current', { signal: controller.signal });
        const organizationPayload = await readEnvelope<Organization>(organizationResponse, 'Your organization profile could not be loaded.');
        if (active && organizationPayload.data) setOrganization(organizationPayload.data);
      })().catch((loadError: unknown) => {
        if (!active || (loadError instanceof DOMException && loadError.name === 'AbortError')) return;
        setError(loadError instanceof Error ? loadError.message : 'Your organization profile could not be loaded.');
      }).finally(() => {
        if (active) setLoading(false);
      });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [apiFetch, reload]);

  const currentForm = organization ? formFromOrganization(organization) : null;
  const hasUnsavedChanges = !!form && !!currentForm && formFields.some(({ key }) => form[key] !== currentForm[key]);

  useEffect(() => {
    if (!editing || !hasUnsavedChanges) return;
    const warnBeforeLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeave);
    return () => window.removeEventListener('beforeunload', warnBeforeLeave);
  }, [editing, hasUnsavedChanges]);

  function startEditing() {
    if (!organization) return;
    setForm(formFromOrganization(organization));
    setEditing(true);
    setSaveError('');
    setSuccess('');
  }

  function cancelEditing() {
    if (organization) setForm(formFromOrganization(organization));
    setEditing(false);
    setSaveError('');
    setSuccess('');
  }

  async function saveOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || !hasUnsavedChanges) return;
    setSaving(true);
    setSaveError('');
    setSuccess('');
    const body = {
      name: form.name.trim(),
      legalName: form.legalName.trim() || null,
      registrationNumber: form.registrationNumber.trim() || null,
      taxNumber: form.taxNumber.trim() || null,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      website: form.website.trim() || null,
      timezone: form.timezone.trim(),
      defaultCurrency: form.defaultCurrency.trim().toUpperCase(),
    };
    try {
      const response = await apiFetch('/api/v1/organizations/current', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await readEnvelope<Organization>(response, 'Organization changes could not be saved.');
      if (!payload.data) throw new Error('The organization service returned no saved profile.');
      setOrganization(payload.data);

      try {
        const verifyResponse = await apiFetch('/api/v1/organizations/current');
        const verified = await readEnvelope<Organization>(verifyResponse, 'The saved profile could not be reloaded.');
        if (verified.data) setOrganization(verified.data);
      } catch {
        setForm(formFromOrganization(payload.data));
        setEditing(false);
        setSaveError('The update was saved, but the profile could not be reloaded for confirmation. Refresh the page to confirm it.');
        return;
      }

      setEditing(false);
      setSuccess('Changes saved successfully.');
    } catch (saveFailure: unknown) {
      setSaveError(saveFailure instanceof Error ? saveFailure.message : 'Organization changes could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto max-w-7xl space-y-6 p-4 sm:p-7" aria-labelledby="organization-title">
      <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[10px] font-bold tracking-[.16em] text-blue-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500 ring-4 ring-emerald-100" /> ADMINISTRATION · ORGANIZATION
          </div>
          <h1 id="organization-title" className="text-3xl font-bold tracking-tight text-slate-900">Organization</h1>
          <p className="mt-2 text-sm text-slate-500">Manage your organization’s profile, contact information, and operational settings.</p>
        </div>
        {organization && canUpdate && !editing && (
          <button onClick={startEditing} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 btn-tone btn-view">
            <Icon name="settings" size={16} /> Edit organization
          </button>
        )}
      </header>

      {loading ? (
        <div className="grid gap-5 lg:grid-cols-[1.35fr_.85fr]" aria-label="Loading organization profile">
          {[0, 1].map((item) => <div key={item} className="h-72 animate-pulse rounded-2xl border border-slate-200 bg-white p-6"><div className="h-4 w-36 rounded bg-slate-100" /><div className="mt-6 h-10 w-3/4 rounded bg-slate-100" /><div className="mt-8 space-y-4">{[0, 1, 2, 3].map((line) => <div key={line} className="h-4 rounded bg-slate-100" />)}</div></div>)}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-6 shadow-sm" role="alert">
          <div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-600"><Icon name="shield" size={19} /></span><div><h2 className="font-semibold text-slate-900">Organization profile could not be loaded</h2><p className="mt-1 text-sm text-slate-600">{error}</p><button onClick={() => setReload((value) => value + 1)} className="mt-4 text-sm font-semibold text-blue-700 hover:text-blue-800">Try again</button></div></div>
        </div>
      ) : !canRead ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900" role="status"><strong>Organization access is restricted</strong><p className="mt-1">Your account needs the organizations.read permission to view this organization.</p></div>
      ) : !organization ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">No organization profile is available for the authenticated account.</div>
      ) : (
        <>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-col gap-5 border-b border-slate-100 bg-gradient-to-r from-white via-white to-blue-50/60 p-5 sm:flex-row sm:items-center sm:p-7">
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-blue-50 text-blue-700 ring-1 ring-blue-100"><Icon name="building" size={25} /></span>
              <div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Current organization</p><h2 className="mt-1 truncate text-2xl font-bold tracking-tight text-slate-900">{organization.name}</h2><p className="mt-1 text-sm capitalize text-slate-500">{organization.organizationType.replaceAll('_', ' ')}</p></div>
              <span className={`inline-flex items-center gap-2 self-start rounded-full px-3 py-1.5 text-xs font-semibold sm:self-center ${organization.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}><span className={`h-1.5 w-1.5 rounded-full ${organization.active ? 'bg-emerald-500' : 'bg-slate-400'}`} />{organization.active ? 'Active' : 'Inactive'}</span>
            </div>

            <div className="grid gap-0 lg:grid-cols-[1.2fr_.8fr]">
              <section className="p-5 sm:p-7" aria-labelledby="organization-overview-title">
                <div className="mb-3 flex items-center justify-between"><div><h3 id="organization-overview-title" className="font-semibold text-slate-900">Organization overview</h3><p className="mt-1 text-xs text-slate-500">Profile details stored for this organization.</p></div><Icon name="hospital" size={18} /></div>
                {editing && form ? (
                  <form onSubmit={saveOrganization} className="mt-5">
                    <div className="grid gap-4 sm:grid-cols-2">
                      {formFields.map(({ key, label, type }) => (
                        <label key={key} className="block min-w-0 text-sm font-medium text-slate-700">
                          <span>{label}{key === 'name' ? <span className="text-rose-600"> *</span> : null}</span>
                          {key === 'defaultCurrency' ? <ChoiceSelect required className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" options={CURRENCIES} value={form[key]} onChange={(next) => setForm((value) => value ? { ...value, [key]: next } : value)} /> : <input
                            required={key === 'name' || key === 'timezone'}
                            type={type ?? 'text'}
                            maxLength={key === 'website' ? 500 : key === 'timezone' ? 100 : 255}
                            minLength={key === 'name' ? 1 : undefined}
                            value={form[key]}
                            onChange={(event) => setForm((value) => value ? { ...value, [key]: event.target.value } : value)}
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"
                          />}
                        </label>
                      ))}
                    </div>
                    {saveError && <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800" role="alert">{saveError}</p>}
                    <div className="mt-5 flex flex-col-reverse gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-xs text-slate-500">Organization identity, status, and system metadata are server-controlled.</span>
                      <div className="flex justify-end gap-2"><button type="button" onClick={cancelEditing} disabled={saving} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 btn-tone btn-danger">Cancel</button><button type="submit" disabled={saving || !hasUnsavedChanges} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 btn-tone btn-confirm">{saving ? 'Saving…' : 'Save changes'}</button></div>
                    </div>
                  </form>
                ) : (
                  <div className="mt-4">
                    <Detail label="Organization name" value={organization.name} />
                    <Detail label="Legal name" value={fieldValue(organization.legalName)} />
                    <Detail label="Organization type" value={organization.organizationType.replaceAll('_', ' ')} />
                    {organization.registrationNumber && <Detail label="Registration number" value={organization.registrationNumber} />}
                    {organization.taxNumber && <Detail label="Tax number" value={organization.taxNumber} />}
                    <Detail label="Created" value={displayDate(organization.createdAt)} />
                    <Detail label="Last updated" value={displayDate(organization.updatedAt)} />
                    {success && <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-medium text-emerald-800" role="status">{success}</p>}
                    {saveError && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" role="status">{saveError}</p>}
                  </div>
                )}
              </section>

              <section className="border-t border-slate-100 bg-slate-50/50 p-5 sm:p-7 lg:border-l lg:border-t-0" aria-labelledby="organization-contact-title">
                <div className="mb-3 flex items-center justify-between"><div><h3 id="organization-contact-title" className="font-semibold text-slate-900">Contact information</h3><p className="mt-1 text-xs text-slate-500">Organization contact channels.</p></div><Icon name="badge" size={18} /></div>
                <div className="mt-4">
                  <Detail label="Phone" value={fieldValue(organization.phone)} href={organization.phone ? `tel:${organization.phone}` : undefined} />
                  <Detail label="Email" value={fieldValue(organization.email)} href={organization.email ? `mailto:${organization.email}` : undefined} />
                  <Detail label="Website" value={fieldValue(organization.website)} href={websiteHref(organization.website)} />
                </div>
                <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400"><Icon name="settings" size={15} /> Operational settings</div><div className="mt-3"><Detail label="Time zone" value={organization.timezone} /><Detail label="Default currency" value={organization.defaultCurrency.trim()} /></div></div>
              </section>
            </div>
          </section>

          {(permissionSet.has('facilities.read') || permissionSet.has('departments.read')) && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="organization-operations-title">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div><h3 id="organization-operations-title" className="font-semibold text-slate-900">Organization operations</h3><p className="mt-1 text-sm text-slate-500">Manage facilities and departments in their existing workspaces.</p></div><div className="flex flex-wrap gap-2">{permissionSet.has('facilities.read') && <Link href="/facilities" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Facilities <Icon name="arrow" size={14} /></Link>}{permissionSet.has('departments.read') && <Link href="/departments" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Departments <Icon name="arrow" size={14} /></Link>}</div></div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
