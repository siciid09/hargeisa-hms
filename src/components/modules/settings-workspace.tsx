'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { AddressListsAdmin } from './address-lists-admin';
import { PublicSignupSetting } from './public-signup-setting';
import { AuthenticatorSetting } from './authenticator-setting';
import { DataImportPanel } from './data-import-panel';
import { Icon } from '@/components/ui/icon';
import { PasswordInput } from '@/components/ui/password-input';
import { PASSWORD_RULE_TEXT, passwordRuleProblem } from '@/lib/password-rule';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { CURRENCIES } from '@/lib/form-options';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Organization = {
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
};
type OrganizationForm = Omit<Organization, 'organizationType' | 'active'> & {
  legalName: string;
  registrationNumber: string;
  taxNumber: string;
  phone: string;
  email: string;
  website: string;
};
type Account = {
  username: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  locale: string | null;
  displayName: string | null;
};
export type SettingsSection = 'general' | 'organization' | 'lists' | 'account' | 'security' | 'appearance' | 'notifications' | 'access' | 'import';

const sections: { id: SettingsSection; label: string; description: string; icon: string }[] = [
  { id: 'general', label: 'General', description: 'Workspace overview', icon: 'grid' },
  { id: 'organization', label: 'Organization', description: 'Organization profile', icon: 'building' },
  { id: 'lists', label: 'Address lists', description: 'Regions and districts', icon: 'map' },
  { id: 'account', label: 'Account', description: 'Your account details', icon: 'user' },
  { id: 'security', label: 'Security', description: 'Password and sign-in', icon: 'lock' },
  { id: 'appearance', label: 'Appearance', description: 'Display preferences', icon: 'settings' },
  { id: 'notifications', label: 'Notifications', description: 'Notification preferences', icon: 'bell' },
  { id: 'access', label: 'Access', description: 'Role and permissions', icon: 'shield' },
  { id: 'import', label: 'Import data', description: 'Excel template and import', icon: 'folder' },
];

const organizationFields: { key: keyof OrganizationForm; label: string; type?: string; required?: boolean; maxLength: number }[] = [
  { key: 'name', label: 'Organization name', required: true, maxLength: 255 },
  { key: 'legalName', label: 'Legal name', maxLength: 255 },
  { key: 'registrationNumber', label: 'Registration number', maxLength: 255 },
  { key: 'taxNumber', label: 'Tax number', maxLength: 255 },
  { key: 'phone', label: 'Phone', type: 'tel', maxLength: 255 },
  { key: 'email', label: 'Email', type: 'email', maxLength: 320 },
  { key: 'website', label: 'Website', type: 'url', maxLength: 500 },
  { key: 'timezone', label: 'Time zone', required: true, maxLength: 100 },
  { key: 'defaultCurrency', label: 'Default currency', required: true, maxLength: 3 },
];

const emptyForm: OrganizationForm = {
  name: '', legalName: '', registrationNumber: '', taxNumber: '', phone: '', email: '', website: '', timezone: '', defaultCurrency: '',
};

function organizationForm(value: Organization): OrganizationForm {
  return {
    name: value.name,
    legalName: value.legalName ?? '',
    registrationNumber: value.registrationNumber ?? '',
    taxNumber: value.taxNumber ?? '',
    phone: value.phone ?? '',
    email: value.email ?? '',
    website: value.website ?? '',
    timezone: value.timezone,
    defaultCurrency: value.defaultCurrency.trim(),
  };
}

function cleanValue(value: string | null | undefined) {
  return value?.trim() || 'Not provided';
}

async function parseResponse<T>(response: Response, fallback: string): Promise<T> {
  let envelope: Envelope<T>;
  try {
    envelope = await response.json() as Envelope<T>;
  } catch {
    throw new Error(fallback);
  }
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    const message = response.status === 401
      ? 'Your session has expired. Please sign in again.'
      : response.status === 403
        ? (envelope.error?.message || 'Your account does not have permission to perform this action.')
        : response.status === 400 || response.status === 422
          ? (envelope.error?.message || 'Review the information and try again.')
          : response.status >= 500
            ? fallback
            : (envelope.error?.message || fallback);
    throw new Error(message);
  }
  return envelope.data;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="flex min-w-0 flex-col gap-1 border-b border-slate-100 py-3 last:border-0 sm:flex-row sm:items-center sm:justify-between sm:gap-5"><dt className="text-sm text-slate-500">{label}</dt><dd className="break-all text-sm font-medium text-slate-800 sm:text-right">{value}</dd></div>;
}

function SectionTitle({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[.16em] text-blue-700">{eyebrow}</p><h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">{title}</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">{description}</p></div>;
}

function Notice({ kind = 'info', title, children }: { kind?: 'info' | 'error' | 'success'; title: string; children: React.ReactNode }) {
  const tone = kind === 'error' ? 'border-rose-200 bg-rose-50 text-rose-900' : kind === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-blue-100 bg-blue-50/70 text-slate-700';
  return <div className={`rounded-xl border p-4 ${tone}`} role={kind === 'error' ? 'alert' : 'status'}><p className="text-sm font-semibold">{title}</p><div className="mt-1 text-sm leading-6">{children}</div></div>;
}

export function SettingsWorkspace({ token, initialSection = 'general' }: { token: string; initialSection?: SettingsSection }) {
  const shell = useHospitalContext();
  const context = shell?.context;
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [form, setForm] = useState<OrganizationForm>(emptyForm);
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');
  const [reload, setReload] = useState(0);
  const [password, setPassword] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    let session: Session = { accessToken: token };
    try {
      const stored = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
      if (stored?.accessToken) session = stored;
    } catch {
      // The authenticated shell token remains the fallback.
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
      const refreshed = await parseResponse<Session>(refreshedResponse, 'Your session has expired. Please sign in again.');
      if (!refreshed.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const nextSession = { ...session, ...refreshed, refreshToken: refreshed.refreshToken || session.refreshToken };
      sessionStorage.setItem('hms-session', JSON.stringify(nextSession));
      response = await send(refreshed.accessToken);
    }
    return response;
  }, [token]);

  const canReadOrganization = context?.permissions.includes('organizations.read') ?? false;
  const canUpdateOrganization = context?.permissions.includes('organizations.update') ?? false;
  const organizationIsDirty = useMemo(() => !!organization && organizationFields.some(({ key }) => form[key] !== organizationForm(organization)[key]), [form, organization]);

  useEffect(() => {
    if (!organizationIsDirty) return;
    const warnBeforeLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeave);
    return () => window.removeEventListener('beforeunload', warnBeforeLeave);
  }, [organizationIsDirty]);

  useEffect(() => {
    if (section !== 'general' && section !== 'organization' && section !== 'account') return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setLoadError('');
      void (async () => {
        if (section === 'account') {
          const response = await apiFetch('/api/v1/profile', { signal: controller.signal });
          const result = await parseResponse<{ account: Account }>(response, 'Your account details could not be loaded.');
          if (active) setAccount(result.account);
          return;
        }
        if (!canReadOrganization) {
          if (active) setOrganization(null);
          return;
        }
        const response = await apiFetch('/api/v1/organizations/current', { signal: controller.signal });
        const result = await parseResponse<Organization>(response, 'Your organization details could not be loaded.');
        if (active) {
          setOrganization(result);
          setForm(organizationForm(result));
        }
      })().catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
        setLoadError(error instanceof Error ? error.message : 'Settings could not be loaded.');
      }).finally(() => {
        if (active) setLoading(false);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canReadOrganization, reload, section]);

  function selectSection(next: SettingsSection) {
    if (next === section) return;
    if (section === 'organization' && organizationIsDirty && !window.confirm('Discard your unsaved organization changes?')) return;
    setSection(next);
    setSaveError('');
    setSaveSuccess('');
  }

  async function saveOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organization || !organizationIsDirty || !canUpdateOrganization) return;
    setSaving(true);
    setSaveError('');
    setSaveSuccess('');
    const payload = {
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
        body: JSON.stringify(payload),
      });
      const saved = await parseResponse<Organization>(response, 'Organization changes could not be saved.');
      setOrganization(saved);
      setForm(organizationForm(saved));
      setSaveSuccess('Organization settings saved.');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Organization changes could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');
    const ruleProblem = passwordRuleProblem(password.newPassword);
    if (ruleProblem) {
      setPasswordError(ruleProblem);
      return;
    }
    if (password.newPassword !== password.confirmPassword) {
      setPasswordError('The new password and confirmation do not match.');
      return;
    }
    if (password.currentPassword === password.newPassword) {
      setPasswordError('The new password must be different from the current password.');
      return;
    }
    setPasswordBusy(true);
    try {
      const response = await apiFetch('/api/v1/profile/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(password),
      });
      const result = await parseResponse<{ changed: true; session?: { accessToken: string; refreshToken: string } }>(response, 'The password could not be changed.');
      setPassword({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPasswordSuccess('Your password has been changed.');
      // Signed in more than 24 hours ago: the change used a new session (the old one is now signed
      // out), so keep the new one and reload the page with it.
      if (result?.session) {
        try {
          const saved = JSON.parse(sessionStorage.getItem('hms-session') || '{}') as Record<string, unknown>;
          sessionStorage.setItem('hms-session', JSON.stringify({ ...saved, ...result.session }));
        } catch { /* the reload then asks the user to sign in again */ }
        window.setTimeout(() => window.location.reload(), 1500);
      }
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : 'The password could not be changed.');
    } finally {
      setPasswordBusy(false);
    }
  }

  const shownSections = sections.filter((item) => item.id !== 'import' || canUpdateOrganization);
  const currentSection = shownSections.find((item) => item.id === section) ?? shownSections[0];

  return (
    <DsPage area="system" className="mx-auto w-full max-w-[1440px] p-4 sm:p-6 lg:p-8" aria-labelledby="settings-title">
      <DsPageHeader title="Settings" description="Manage your organization profile, account security, and access details." icon="settings" titleId="settings-title" meta={<span><Icon name="building" size={15} />Current workspace · {context?.organizationName || 'Organization'}</span>} />

      <div className="grid min-w-0 gap-6 lg:grid-cols-[240px_minmax(0,1fr)] lg:items-start">
        <nav aria-label="Settings sections" className="min-w-0 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
          <div className="hidden space-y-1 lg:block">
            {shownSections.map((item) => <button key={item.id} type="button" onClick={() => selectSection(item.id)} aria-current={section === item.id ? 'page' : undefined} className={`flex w-full min-w-0 items-center gap-3 rounded-xl px-3 py-3 text-left transition ${section === item.id ? 'bg-blue-50 text-blue-800' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${section === item.id ? 'bg-white text-blue-700 shadow-sm' : 'bg-slate-100 text-slate-500'}`}><Icon name={item.icon} size={17} /></span><span className="min-w-0"><span className="block truncate text-sm font-semibold">{item.label}</span><span className={`mt-0.5 block truncate text-xs ${section === item.id ? 'text-blue-800' : 'text-slate-600'}`}>{item.description}</span></span></button>)}
          </div>
          <label className="block lg:hidden"><span className="sr-only">Settings section</span><select value={section} onChange={(event) => selectSection(event.target.value as SettingsSection)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10">{shownSections.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        </nav>

        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="settings-section-title">
          <h2 id="settings-section-title" className="sr-only">{currentSection.label}</h2>
          {section === 'general' && <>
            <SectionTitle eyebrow="Workspace" title="General" description="A quick view of the organization and signed-in account for this workspace." />
            {loading ? <LoadingPanel /> : loadError ? <LoadFailure message={loadError} onRetry={() => setReload((value) => value + 1)} /> : !canReadOrganization ? <Notice title="Organization overview is restricted">Your account does not have permission to read organization details.</Notice> : organization ? <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <SummaryCard icon="building" label="Organization" value={organization.name} detail={organization.organizationType.replaceAll('_', ' ')} />
              <SummaryCard icon="user" label="Signed in as" value={context?.user?.displayName || context?.user?.username || 'Authenticated user'} detail={context?.user?.email || 'Account email not available'} />
              <SummaryCard icon="clock" label="Time zone" value={organization.timezone} detail="Organization setting" />
              <SummaryCard icon="shield" label="Your access" value={context?.role.name || 'Role unavailable'} detail={`${context?.permissions.length ?? 0} effective permissions`} />
            </div> : <Notice title="Organization details unavailable">No organization profile was returned for this authenticated workspace.</Notice>}
            <div className="mt-6 border-t border-slate-100 pt-5"><p className="text-xs leading-5 text-slate-500">Settings are loaded for your current authenticated workspace. Organization changes require the matching server-side permission.</p></div>
          </>}

          {section === 'lists' && <>
            <SectionTitle eyebrow="Registration" title="Address lists" description="Regions and districts offered when registering a patient." />
            <AddressListsAdmin apiFetch={apiFetch} canEdit={canUpdateOrganization} />
          </>}

          {section === 'organization' && <>
            <SectionTitle eyebrow="Workspace profile" title="Organization" description="Review or update the profile and operational defaults for your current organization." />
            {loading ? <LoadingPanel /> : loadError ? <LoadFailure message={loadError} onRetry={() => setReload((value) => value + 1)} /> : !canReadOrganization ? <Notice title="Organization access is restricted">Your account needs organizations.read to view this organization.</Notice> : !organization ? <Notice title="Organization profile unavailable">No profile was returned for the authenticated organization.</Notice> : <>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{organization.name}</p><p className="mt-1 text-xs capitalize text-slate-500">{organization.organizationType.replaceAll('_', ' ')}</p></div><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${organization.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>{organization.active ? 'Active' : 'Inactive'}</span></div>
              {canUpdateOrganization ? <form onSubmit={saveOrganization}>
                <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                  {organizationFields.map(({ key, label, type, required, maxLength }) => <label className="block min-w-0 text-sm font-medium text-slate-700" key={key}><span>{label}{required && <span className="text-rose-600"> *</span>}</span>{key === 'defaultCurrency' ? <ChoiceSelect required className="mt-1.5 h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" options={CURRENCIES} value={form[key]} onChange={(next) => setForm((value) => ({ ...value, [key]: next }))} /> : <input type={type ?? 'text'} required={required} maxLength={maxLength} minLength={key === 'name' ? 1 : undefined} value={form[key]} onChange={(event) => setForm((value) => ({ ...value, [key]: event.target.value }))} className="mt-1.5 h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" />}</label>)}
                </div>
                {saveError && <div className="mt-4"><Notice kind="error" title="Changes were not saved">{saveError}</Notice></div>}
                {saveSuccess && <div className="mt-4"><Notice kind="success" title="Saved">{saveSuccess}</Notice></div>}
                <div className="mt-6 flex flex-col-reverse justify-between gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:items-center"><p className="text-xs leading-5 text-slate-500">Saved changes are recorded through the organization update workflow.</p><button type="submit" disabled={saving || !organizationIsDirty} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300 btn-tone btn-confirm">{saving ? 'Saving…' : 'Save changes'}</button></div>
              </form> : <>
                <dl className="divide-y divide-slate-100">{organizationFields.map(({ key, label }) => <Detail key={key} label={label} value={cleanValue(organizationForm(organization)[key])} />)}</dl>
                <div className="mt-4"><Notice title="Read-only access">Your role can view organization details but does not have organizations.update.</Notice></div>
              </>}
            </>}
          </>}

          {section === 'account' && <>
            <SectionTitle eyebrow="Personal account" title="Account" description="Account details associated with your authenticated sign-in. Profile editing is not enabled here because the available profile update workflow is patient-oriented." />
            {loading ? <LoadingPanel /> : loadError ? <LoadFailure message={loadError} onRetry={() => setReload((value) => value + 1)} /> : account ? <>
              <div className="mb-5 flex min-w-0 items-center gap-4 rounded-xl bg-slate-50 p-4"><span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-blue-700 shadow-sm"><Icon name="user" size={21} /></span><div className="min-w-0"><p className="truncate font-semibold text-slate-900">{account.displayName || account.username || 'Account'}</p><p className="truncate text-sm text-slate-500">{cleanValue(account.email)}</p></div><span className={`ml-auto shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${account.status.toLowerCase() === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>{account.status}</span></div>
              <dl className="divide-y divide-slate-100"><Detail label="Display name" value={cleanValue(account.displayName)} /><Detail label="Username" value={cleanValue(account.username)} /><Detail label="Email" value={cleanValue(account.email)} /><Detail label="Phone" value={cleanValue(account.phone)} /><Detail label="Locale" value={cleanValue(account.locale)} /><Detail label="Role" value={context?.role.name || 'Not available'} /><Detail label="Organization" value={context?.organizationName || 'Not available'} /></dl>
              <div className="mt-5"><Notice title="Need to update account details?">Contact your system administrator. The existing profile edit endpoint also updates patient records and is not suitable for manager account editing.</Notice></div>
            </> : <LoadFailure message="Your account details could not be loaded." onRetry={() => setReload((value) => value + 1)} />}
          </>}

          {section === 'security' && <>
            <SectionTitle eyebrow="Sign-in protection" title="Security" description="Change the password used to authenticate this account. Your current password is verified before the new one is saved." />
            <div className="mb-5"><Notice title="Password requirements">{PASSWORD_RULE_TEXT} Your new password must differ from the current password, and both new-password fields must match.</Notice></div>
            <form onSubmit={changePassword} className="max-w-xl space-y-4">
              {[['currentPassword', 'Current password', 'Enter your current password'], ['newPassword', 'New password', 'At least 10 characters, letters and digits'], ['confirmPassword', 'Confirm new password', 'Enter the new password again']].map(([key, label, placeholder]) => <label key={key} className="block text-sm font-medium text-slate-700">{label}<PasswordInput label={label} wrapperClassName="mt-1.5" autoComplete={key === 'currentPassword' ? 'current-password' : 'new-password'} required minLength={key === 'currentPassword' ? 1 : 10} maxLength={key === 'currentPassword' ? 200 : 72} value={password[key as keyof typeof password]} onChange={(event) => setPassword((value) => ({ ...value, [key]: event.target.value }))} placeholder={placeholder} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" /></label>)}
              {passwordError && <Notice kind="error" title="Password was not changed">{passwordError}</Notice>}
              {passwordSuccess && <Notice kind="success" title="Password updated">{passwordSuccess}</Notice>}
              <button type="submit" disabled={passwordBusy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300 btn-tone btn-confirm"><Icon name="lock" size={16} />{passwordBusy ? 'Updating password…' : 'Update password'}</button>
            </form>
            <AuthenticatorSetting token={token} />
            <PublicSignupSetting token={token} canRead={canReadOrganization} canUpdate={canUpdateOrganization} />
            <p className="mt-6 border-t border-slate-100 pt-5 text-xs leading-5 text-slate-500">Passwords are handled by the existing authentication provider. This screen never displays or stores the saved password.</p>
          </>}

          {section === 'appearance' && <>
            <SectionTitle eyebrow="Display preferences" title="Appearance" description="Display preferences are shown here only when the application has a supported setting to save." />
            <UnavailablePanel title="Appearance preferences are not configured" detail="This application does not currently provide a persisted theme or display-preference setting, so there are no controls to change." />
          </>}

          {section === 'notifications' && <>
            <SectionTitle eyebrow="Updates" title="Notifications" description="Notification preferences and delivery channels for your account." />
            <UnavailablePanel title="Notification preferences are unavailable" detail="No account notification-preferences workflow is currently connected. No notification settings have been changed." />
          </>}

          {section === 'import' && canUpdateOrganization && <>
            <SectionTitle eyebrow="Data" title="Import data" description="Load departments, wards and beds, staff and roles, prices, medicines with stock and lab tests from the Excel template." />
            <DataImportPanel token={token} />
          </>}
          {section === 'access' && <>
            <SectionTitle eyebrow="Authorization" title="Access & permissions" description="What your role lets you do. Roles are changed in Users & Access." />
            <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4"><dl className="divide-y divide-slate-200"><Detail label="Role" value={context?.role.name || 'Not available'} /><Detail label="Role code" value={context?.role.code || 'Not available'} /><Detail label="Organization" value={context?.organizationName || 'Not available'} /><Detail label="Effective permissions" value={String(context?.permissions.length ?? 0)} /></dl></div>
            <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-slate-900">Permission codes</h3><span className="text-xs text-slate-500">Loaded from your authenticated access context</span></div>
            {context?.permissions.length ? <ul className="grid min-w-0 gap-2 sm:grid-cols-2">{context.permissions.slice().sort((a, b) => a.localeCompare(b)).map((permission) => <li key={permission} className="min-w-0 break-all rounded-lg border border-slate-200 px-3 py-2.5 font-mono text-xs text-slate-700">{permission}</li>)}</ul> : <Notice title="No effective permissions were returned">Your access list could not be loaded. Refresh the page.</Notice>}
            <p className="mt-5 text-xs leading-5 text-slate-500">This page does not change role assignments or permissions for your account.</p>
          </>}
        </section>
      </div>
    </DsPage>
  );
}

function SummaryCard({ icon, label, value, detail }: { icon: string; label: string; value: string; detail: string }) {
  return <article className="min-w-0 rounded-xl border border-slate-200 p-4"><div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400"><Icon name={icon} size={15} />{label}</div><p className="mt-3 truncate text-lg font-semibold capitalize text-slate-900">{value}</p><p className="mt-1 truncate text-sm text-slate-500">{detail}</p></article>;
}

function LoadingPanel() {
  return <div className="space-y-3" role="status" aria-label="Loading settings">{[0, 1, 2, 3].map((item) => <div key={item} className="h-[68px] animate-pulse rounded-xl bg-slate-100" />)}</div>;
}

function LoadFailure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <Notice kind="error" title="Settings could not be loaded"><p>{message}</p><button type="button" onClick={onRetry} className="mt-3 font-semibold underline underline-offset-2">Try again</button></Notice>;
}

function UnavailablePanel({ title, detail }: { title: string; detail: string }) {
  return <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center"><span className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-white text-slate-500 shadow-sm"><Icon name="settings" size={19} /></span><h3 className="mt-3 text-sm font-semibold text-slate-800">{title}</h3><p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-500">{detail}</p></div>;
}
