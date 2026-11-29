'use client';

import Image from 'next/image';
import { ConnectionBanner } from './connection-banner';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/action-menu';
import { AppLauncher } from './app-launcher';
import { hospitalNavigation, navigationItemForPath, navigationSectionForPath } from './navigation-config';

type Session = { accessToken?: string | null; refreshToken?: string | null; expiresAt?: number | null; displayName?: string | null; email?: string | null; account?: { username?: string | null; displayName?: string | null } | null };
type UserContext = { user: { username: string | null; email: string | null; displayName: string | null } | null; role: { code: string; name: string }; organizationId: string; organizationName: string; roles?: { code: string; name: string }[]; permissions: string[]; organizationWidePermissions: string[] };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type ShellContextValue = { session: Session; context: UserContext; token: string };

const HospitalContext = createContext<ShellContextValue | null>(null);
export function useHospitalContext() { return useContext(HospitalContext); }

class PasswordChangeRequired extends Error {}
class MfaRequired extends Error {}

async function readContext(response: Response): Promise<UserContext> {
  let envelope: Envelope<UserContext>;
  try { envelope = await response.json() as Envelope<UserContext>; } catch { throw new Error('Your account context could not be read.'); }
  if (response.status === 403 && (envelope.error as { code?: string } | undefined)?.code === 'PasswordChangeRequiredError') throw new PasswordChangeRequired();
  if (response.status === 403 && (envelope.error as { code?: string } | undefined)?.code === 'MfaRequiredError') throw new MfaRequired();
  if (!response.ok || !envelope.success || !envelope.data) throw new Error(response.status === 401 ? 'Your session has expired. Please sign in again.' : envelope.error?.message || 'Your account context could not be loaded.');
  return envelope.data;
}

function userInitials(value: string) { return value.split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'HM'; }

export function HospitalShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [context, setContext] = useState<UserContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tooltip, setTooltip] = useState<{ label: string; top: number; left: number } | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mobileToggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // Fix notes 2026-11-24 E17: each sign-in check has a 20 s limit and one retry, then a clear
      // message with Retry, never an endless "Loading…".
      const limited = () => AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const bootstrap = async (attempt = 0): Promise<void> => {
        try {
          const raw = sessionStorage.getItem('hms-session');
          if (!raw) { router.replace('/'); return; }
          const saved = JSON.parse(raw) as Session;
          if (!saved.accessToken) { sessionStorage.removeItem('hms-session'); router.replace('/'); return; }
          let auth = saved;
          let response = await fetch('/api/v1/auth/context', { headers: { Authorization: `Bearer ${auth.accessToken}` }, cache: 'no-store', signal: limited() });
          if (response.status === 401 && auth.refreshToken) {
            const refreshResponse = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: auth.refreshToken }), cache: 'no-store', signal: limited() });
            const refreshEnvelope = await refreshResponse.json() as Envelope<Session>;
            if (!refreshResponse.ok || !refreshEnvelope.success || !refreshEnvelope.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
            auth = { ...auth, ...refreshEnvelope.data, refreshToken: refreshEnvelope.data.refreshToken || auth.refreshToken };
            sessionStorage.setItem('hms-session', JSON.stringify(auth));
            response = await fetch('/api/v1/auth/context', { headers: { Authorization: `Bearer ${auth.accessToken}` }, cache: 'no-store', signal: limited() });
          }
          const accountContext = await readContext(response);
          if (current) { setSession(auth); setContext(accountContext); setError(''); setLoading(false); }
        } catch (cause) {
          if (!current || controller.signal.aborted) return;
          if (cause instanceof DOMException && cause.name === 'TimeoutError') {
            if (attempt === 0) { await bootstrap(1); return; }
            setError('The server is taking too long to answer. Check the connection, then press Retry.'); setLoading(false); return;
          }
          if (cause instanceof PasswordChangeRequired) { router.replace('/change-password'); return; }
          if (cause instanceof MfaRequired) { router.replace('/mfa'); return; }
          const message = cause instanceof Error ? cause.message : 'Your account context could not be loaded.';
          if (/session has expired/i.test(message)) { sessionStorage.removeItem('hms-session'); router.replace('/'); return; }
          setError(message); setLoading(false);
        }
      };
      void bootstrap();
    }, 0);
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [retry, router]);

  // Fix notes 2026-11-24 G7: pressing Enter in a field never saves a form; only the Save button does.
  useEffect(() => {
    document.addEventListener('keydown', blockEnterSubmit, true);
    return () => document.removeEventListener('keydown', blockEnterSubmit, true);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { setCollapsed(localStorage.getItem('hms-shell-collapsed') === 'true'); } catch { /* Keep the expanded default if storage is unavailable. */ }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!mobileOpen || !window.matchMedia('(max-width: 850px)').matches) return;
    const sidebar = sidebarRef.current;
    const mobileToggle = mobileToggleRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusableElements = () => Array.from(sidebar?.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
    ) ?? []).filter((element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden');

    sidebar?.querySelector<HTMLButtonElement>('.hospital-sidebar-close')?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !sidebar) return;

      const focusable = focusableElements();
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        sidebar.focus();
      } else if (event.shiftKey && (document.activeElement === first || !sidebar.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !sidebar.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (window.matchMedia('(max-width: 850px)').matches && mobileToggle?.isConnected) mobileToggle.focus();
    };
  }, [mobileOpen]);

  useEffect(() => {
    const viewport = window.matchMedia('(max-width: 850px)');
    const closeOnDesktop = () => { if (!viewport.matches) setMobileOpen(false); };
    viewport.addEventListener('change', closeOnDesktop);
    return () => viewport.removeEventListener('change', closeOnDesktop);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setMobileOpen(false), 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  const permissionSet = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const visibleNavigation = useMemo(() => hospitalNavigation.map((section) => ({ ...section, items: section.items.filter((item) => (!item.requiredPermissions || item.requiredPermissions.every((permission) => permissionSet.has(permission))) && (!item.requiredAnyPermissions || item.requiredAnyPermissions.some((permission) => permissionSet.has(permission)))) })).filter((section) => section.items.length > 0), [permissionSet]);
  const userName = context?.user?.displayName || context?.user?.username || context?.user?.email || session?.account?.displayName || session?.displayName || session?.email || 'Hospital team';
  const sectionName = navigationSectionForPath(pathname);
  const activeNavigationItem = navigationItemForPath(pathname);
  const currentItem = visibleNavigation.flatMap((section) => section.items).find((item) => item.href === activeNavigationItem?.href);
  const isCompactNavigation = () => collapsed;

  const toggleCollapsed = useCallback(() => {
    setCollapsed((value) => {
      const next = !value;
      try { localStorage.setItem('hms-shell-collapsed', String(next)); } catch { /* The sidebar still works without persistence. */ }
      return next;
    });
  }, []);

  const signOut = useCallback(async () => {
    try { if (session?.accessToken) await fetch('/api/v1/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${session.accessToken}` }, cache: 'no-store' }); } catch { /* Clear the local session even if server sign-out fails. */ }
    sessionStorage.removeItem('hms-session');
    router.replace('/');
  }, [router, session]);

  if (loading) return <ShellStatus message="Opening your workspace…"/>;
  if (error || !session || !context) return <ShellStatus message={error || 'Your account context is unavailable.'} error onRetry={() => { setLoading(true); setError(''); setRetry((value) => value + 1); }}/>;

  const value = { session, context, token: session.accessToken || '' };
  const accountItems: ActionMenuItem[] = [
    { label: 'My Schedule', icon: 'calendar', href: '/my-schedule', tone: 'primary' },
    { label: 'Account settings', icon: 'settings', href: '/settings' },
    { label: 'Sign out', icon: 'logout', tone: 'danger', onSelect: () => void signOut() },
  ];
  return <HospitalContext.Provider value={value}>
    <div className={`hospital-shell${collapsed ? ' hospital-shell-collapsed' : ''}`} onMouseLeave={() => setTooltip(null)}>
      {mobileOpen && <button className="hospital-scrim" type="button" aria-label="Close navigation" onClick={() => setMobileOpen(false)}/>}
      <aside id="hospital-sidebar" ref={sidebarRef} className={`hospital-sidebar${mobileOpen ? ' hospital-sidebar-open' : ''}`} aria-label="Hospital navigation" role={mobileOpen ? 'dialog' : undefined} aria-modal={mobileOpen || undefined} tabIndex={mobileOpen ? -1 : undefined}>
        <div className="hospital-brand-row"><Link className="hospital-brand" href="/dashboard" aria-label="Hargeisa Group Hospital dashboard"><Image src="/logo.png" alt="" width={40} height={40} priority/><span className="hospital-brand-copy"><strong>Hargeisa Group</strong><small>HOSPITAL MANAGEMENT</small></span></Link><button className="hospital-collapse-button" type="button" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} title={collapsed ? 'Expand navigation' : 'Collapse navigation'}><Icon name="chevron" size={16}/></button><button className="hospital-sidebar-close" type="button" aria-label="Close navigation" onClick={() => setMobileOpen(false)}>×</button></div>
        <div className="hospital-organization" title={isCompactNavigation() ? undefined : context.organizationName} aria-label={`Organization: ${context.organizationName}`} tabIndex={0} onMouseEnter={(event) => { const element = event.currentTarget; setTooltip(isCompactNavigation() ? { label: context.organizationName, top: element.getBoundingClientRect().top + element.offsetHeight / 2, left: element.getBoundingClientRect().right + 9 } : null); }} onFocus={(event) => { const element = event.currentTarget; setTooltip(isCompactNavigation() ? { label: context.organizationName, top: element.getBoundingClientRect().top + element.offsetHeight / 2, left: element.getBoundingClientRect().right + 9 } : null); }} onBlur={() => setTooltip(null)}><span className="hospital-organization-icon"><Icon name="building" size={18}/></span><span className="hospital-organization-copy"><small>ORGANIZATION</small><strong>{context.organizationName}</strong></span><Icon name="chevron" size={14}/></div>
        <nav className="hospital-navigation" aria-label="Main navigation">
          {visibleNavigation.map((section) => <section className="hospital-nav-section" key={section.label}><h2>{section.label}</h2>{section.items.map((item) => { const active = currentItem === item; const showTooltip = (element: HTMLAnchorElement) => setTooltip(isCompactNavigation() ? { label: item.label, top: element.getBoundingClientRect().top + element.offsetHeight / 2, left: element.getBoundingClientRect().right + 9 } : null); return <Link className={`hospital-nav-item${active ? ' is-active' : ''}`} key={item.label} href={item.href} aria-label={item.label} aria-current={active ? 'page' : undefined} onMouseEnter={(event) => showTooltip(event.currentTarget)} onFocus={(event) => showTooltip(event.currentTarget)} onBlur={() => setTooltip(null)} onClick={() => { setMobileOpen(false); setTooltip(null); }}><Icon name={item.icon} size={19}/><span>{item.label}</span></Link>; })}</section>)}
        </nav>
        <div className="hospital-sidebar-footer">
          <div className="hospital-user">
            <ActionMenu label="Open account menu" menuLabel="Account" align="start" triggerClassName="hospital-user-menu-trigger" items={accountItems} trigger={<>
              <span className="hospital-user-avatar-wrap"><span className="hospital-user-avatar">{userInitials(userName)}</span><i aria-hidden="true"/></span>
              <span className="hospital-user-copy"><strong>{userName}</strong><small className="hospital-user-role">{context.role.name}</small><small>{context.user?.email || 'Authenticated account'}</small></span>
              <svg className="hospital-user-menu-indicator" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/></svg>
            </>} />
          </div>
        </div>
      </aside>
      <div className="hospital-frame">
        <header className="hospital-topbar">
          <div className="hospital-topbar-left">
            <button ref={mobileToggleRef} className="hospital-mobile-toggle" type="button" aria-label="Open navigation" aria-controls="hospital-sidebar" aria-haspopup="dialog" aria-expanded={mobileOpen} onClick={() => setMobileOpen(true)}>
              <Icon name="menu" size={19}/>
            </button>
            <nav className="hospital-breadcrumb" aria-label="Breadcrumb">
              <Link href="/dashboard">Hospital Management</Link>
              <Icon name="chevron" size={14}/>
              <span>{sectionName}</span>
              <Icon name="chevron" size={14}/>
              <strong>{(currentItem ?? activeNavigationItem)?.label || 'Dashboard'}</strong>
            </nav>
          </div>
          <div className="hospital-topbar-right">
            <AppLauncher sections={visibleNavigation} onSignOut={() => void signOut()} />
            <span className="hospital-scope-pill" role="group" title={context.organizationName} aria-label={`Organization: ${context.organizationName}`}><Icon name="shield" size={16}/><span>{context.organizationName}</span></span>
            <span className="hospital-user-separator"/>
            <div className="hospital-header-user">
              <span className="hospital-header-avatar">{userInitials(userName).slice(0, 1)}</span>
              <span className="hospital-header-user-copy"><strong>{userName}</strong><small>{context.role.name}</small></span>
              <ActionMenu label="Open account menu" menuLabel="Account" items={accountItems} triggerClassName="hospital-header-menu-trigger" trigger={<span className="inline-block rotate-90"><Icon name="chevron" size={16} /></span>} />
            </div>
          </div>
        </header>
        <div className="hospital-content">
          <ConnectionBanner />
          <div className="hms-page-container">{children}</div>
        </div>
      </div>
    </div>
    {collapsed && tooltip && <div className="hospital-nav-tooltip" role="tooltip" style={{ top: tooltip.top, left: tooltip.left }}>{tooltip.label}</div>}
  </HospitalContext.Provider>;
}

function ShellStatus({ message, error = false, onRetry }: { message: string; error?: boolean; onRetry?: () => void }) {
  return <main className="hospital-bootstrap" role={error ? 'alert' : 'status'}><div className="hospital-bootstrap-card"><Image src="/logo.png" alt="Hargeisa Group Hospital" width={68} height={68} priority/><div className="hospital-bootstrap-brand"><strong>Hargeisa Group Hospital</strong><span>Hospital Management System</span></div>{!error && <i aria-hidden="true"/>}<p>{message}</p>{error && <div className="hospital-bootstrap-actions"><button onClick={onRetry}>Retry</button><Link href="/">Sign in</Link></div>}</div></main>;
}

/**
 * Enter in a one-line field would submit its form (browser default). Staff press Enter to move on,
 * so block that, except in search boxes (Enter = search) and pickers that use Enter to choose.
 * Text areas keep Enter for new lines; buttons keep Enter to press them.
 */
export function blockEnterSubmit(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing) return;
  const target = event.target as HTMLElement | null;
  if (!(target instanceof HTMLInputElement) || !target.form) return;
  const type = (target.type || 'text').toLowerCase();
  if (['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image'].includes(type)) return;
  if (type === 'search' || target.getAttribute('role') === 'combobox' || target.getAttribute('aria-autocomplete')) return;
  if (target.form.getAttribute('role') === 'search' || target.form.dataset.enterSubmits === 'true') return;
  event.preventDefault();
}
