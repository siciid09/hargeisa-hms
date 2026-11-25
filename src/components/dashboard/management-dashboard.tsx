'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui/icon';
import { MetricCard } from './dashboard-widgets';
import { humanizeLabel } from '@/lib/labels';

type Session = {
  accessToken?: string | null;
  refreshToken?: string | null;
  expiresAt?: number | null;
  displayName?: string | null;
  email?: string | null;
  account?: { username?: string | null; displayName?: string | null } | null;
};
type Section<T> = { status: 'success' | 'error' | 'restricted'; data: T | null };
type Appointment = {
  id: string;
  patientId: string | null;
  medicalRecordNumber: string | null;
  patientName: string | null;
  providerName: string | null;
  departmentName: string | null;
  appointmentType: string | null;
  scheduledStart: string;
  scheduledEnd: string | null;
  status: string;
};
type Patient = {
  id: string;
  medicalRecordNumber: string;
  displayName: string;
  status: string;
  registeredAt: string;
};
type Activity = {
  id: string;
  action: string;
  entityType: string | null;
  actorName: string | null;
  occurredAt: string;
  href: string | null;
};
type Summary = {
  organization: { id: string; name: string; timeZone: string };
  metrics: {
    todayAppointments: number | null;
    activePatients: number | null;
    activeStaff: number | null;
    providers: number | null;
    departments: number | null;
    facilities: number | null;
  };
  metricsStatus: 'success' | 'error';
  activity: {
    todaySchedule: Section<Appointment[]>;
    upcomingAppointments: Section<Appointment[]>;
    recentPatients: Section<Patient[]>;
    recentActivity: Section<Activity[]>;
  };
  asOf: string;
};
type Context = {
  user: { username: string | null; email: string | null; displayName: string | null } | null;
  role: { code: string; name: string };
  organizationId: string;
  organizationName: string;
  roles: { code: string; name: string }[];
  permissions: string[];
};
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };

const DASHBOARD_TIMEOUT_MS = 20_000;
const isTimeout = (cause: unknown) => cause instanceof DOMException && (cause.name === 'TimeoutError' || cause.name === 'AbortError');

async function readResponse<T>(response: Response, fallback: string): Promise<T> {
  const envelope = await response.json() as Envelope<T>;
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    throw new Error(envelope.error?.message || fallback);
  }
  return envelope.data;
}

function formatDate(value: string | Date, timeZone: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(new Date(value));
}

function nice(value: string) {
  return humanizeLabel(value, '');
}

function greeting(now: Date, timeZone: string) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(now));
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

function firstName(value: string | null | undefined) {
  return value?.trim().split(/\s+/)[0] || '';
}

function initials(value: string) {
  return value.split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('');
}

function roleLabel(code: string, roles: Context['roles']) {
  return roles.find((role) => role.code === code)?.name
    || humanizeLabel(code, '');
}

export function ManagementDashboard() {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [context, setContext] = useState<Context | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const raw = sessionStorage.getItem('hms-session');
    if (!raw) {
      router.replace('/');
      return;
    }
    try {
      const saved = JSON.parse(raw) as Session;
      if (!saved.accessToken) {
        sessionStorage.removeItem('hms-session');
        router.replace('/');
        return;
      }
      const frame = window.requestAnimationFrame(() => setSession(saved));
      return () => window.cancelAnimationFrame(frame);
    } catch {
      sessionStorage.removeItem('hms-session');
      router.replace('/');
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const fetchData = useCallback(async (auth: Session, outer: AbortSignal) => {
    // Fix notes 2026-11-24 E17: never wait forever. A request that takes over 20 s is stopped,
    // retried once, and then the page says so with a Retry button.
    const signal = AbortSignal.any([outer, AbortSignal.timeout(DASHBOARD_TIMEOUT_MS)]);
    const headers = { Authorization: `Bearer ${auth.accessToken || ''}` };
    let [summaryResponse, contextResponse] = await Promise.all([
      fetch('/api/v1/dashboard/summary', { headers, cache: 'no-store', signal }),
      fetch('/api/v1/auth/context', { headers, cache: 'no-store', signal }),
    ]);
    let nextAuth = auth;

    if ((summaryResponse.status === 401 || contextResponse.status === 401) && auth.refreshToken) {
      const refreshed = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: auth.refreshToken }),
        signal,
      }).then((response) => readResponse<Session>(response, 'Your session has expired. Please sign in again.'));
      if (!refreshed.accessToken) throw new Error('Your session has expired. Please sign in again.');
      nextAuth = { ...auth, ...refreshed, refreshToken: refreshed.refreshToken || auth.refreshToken };
      sessionStorage.setItem('hms-session', JSON.stringify(nextAuth));
      const refreshedHeaders = { Authorization: `Bearer ${nextAuth.accessToken}` };
      [summaryResponse, contextResponse] = await Promise.all([
        fetch('/api/v1/dashboard/summary', { headers: refreshedHeaders, cache: 'no-store', signal }),
        fetch('/api/v1/auth/context', { headers: refreshedHeaders, cache: 'no-store', signal }),
      ]);
    }

    const nextContext = await readResponse<Context>(contextResponse, 'Your account access could not be loaded.');
    try {
      const nextSummary = await readResponse<Summary>(summaryResponse, 'Dashboard data could not be loaded.');
      return { auth: nextAuth, summary: nextSummary, context: nextContext, error: '' };
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Dashboard data could not be loaded.';
      return { auth: nextAuth, summary: null, context: nextContext, error: message };
    }
  }, []);

  useEffect(() => {
    if (!session?.accessToken) return;
    const controller = new AbortController();
    const attempt = () => fetchData(session, controller.signal).catch(async (cause: unknown) => {
      if (controller.signal.aborted || !isTimeout(cause)) throw cause;
      await new Promise((done) => setTimeout(done, 2000));
      return fetchData(session, controller.signal);
    });
    attempt().then((result) => {
      setSession(result.auth);
      setSummary(result.summary);
      setContext(result.context);
      setError(result.error);
      if (result.auth !== session) sessionStorage.setItem('hms-session', JSON.stringify(result.auth));
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setError(isTimeout(cause) ? 'The server is taking too long to answer. Check the connection, then press Retry.' : cause instanceof Error ? cause.message : 'Dashboard data could not be loaded.');
      if (/session has expired/i.test(cause instanceof Error ? cause.message : '')) {
        sessionStorage.removeItem('hms-session');
        router.replace('/');
      }
    }).finally(() => setLoading(false));
    return () => controller.abort();
  }, [session, retry, fetchData, router]);

  const permissionSet = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const displayName = context?.user?.displayName || context?.user?.username || context?.user?.email
    || session?.displayName || session?.account?.displayName || session?.account?.username || session?.email || null;
  const timeZone = summary?.organization.timeZone;

  function retryDashboard() {
    setLoading(true);
    setError('');
    setRetry((value) => value + 1);
  }

  const role = context?.role?.code || '';
  const roleName = context?.role?.name || roleLabel(role, context?.roles ?? []);
  const isAdmin = role.toLowerCase().includes('admin');
  const isDoctor = role.toLowerCase().includes('doctor');
  const isNurse = role.toLowerCase().includes('nurse');
  const isReception = role.toLowerCase().includes('reception');
  const dashboardTitle = isReception ? 'Front desk' : isDoctor ? 'Clinical workspace'
    : isNurse ? 'Nursing workspace'
      : isAdmin ? 'Administrator overview'
        : 'Management overview';

  const metricCards: {
    key: keyof Summary['metrics'];
    label: string;
    icon: string;
    tone: string;
    note: string;
    permissions: string[];
  }[] = [
    { key: 'todayAppointments', label: "Today's appointments", icon: 'calendar', tone: 'amber', note: 'Scheduled today, excluding cancelled', permissions: ['appointments.read'] },
    { key: 'activePatients', label: 'Active patients', icon: 'users', tone: 'blue', note: 'Active patient records', permissions: ['patients.read'] },
    { key: 'activeStaff', label: 'Active staff', icon: 'badge', tone: 'violet', note: 'Currently employed staff', permissions: ['staff.read'] },
    { key: 'providers', label: 'Providers', icon: 'doctor', tone: 'mint', note: 'Provider directory records', permissions: ['staff.read', 'staff.department_assignment.read', 'departments.read', 'facilities.read'] },
    { key: 'departments', label: 'Departments', icon: 'building', tone: 'blue', note: 'Active departments', permissions: ['departments.read'] },
    { key: 'facilities', label: 'Facilities', icon: 'map', tone: 'violet', note: 'Active facilities', permissions: ['facilities.read'] },
  ];

  // The everyday work areas first; a role sees the ones it can open (fix notes 2026-11-24 F3).
  const quickLinks = [
    { label: 'My Queue', note: 'Call the next patient', href: '/queues/work', icon: 'queue', permission: 'queue_entries.read' },
    { label: 'Patients', note: 'Find or register', href: '/patients', icon: 'users', permission: 'patients.read' },
    { label: 'Emergency', note: 'Arrivals and triage', href: '/emergency', icon: 'siren', permission: 'emergency_events.read' },
    { label: 'Appointments', note: 'Book and reschedule', href: '/appointments', icon: 'calendar', permission: 'appointments.read' },
    { label: 'Laboratory', note: 'Orders and results', href: '/laboratory', icon: 'flask', permission: 'lab_orders.read' },
    { label: 'Radiology', note: 'Imaging orders', href: '/radiology', icon: 'scan', permission: 'imaging_orders.read' },
    { label: 'Pharmacy', note: 'Prescriptions', href: '/pharmacy', icon: 'medication', permission: 'medication_requests.read' },
    { label: 'Admissions', note: 'Wards and beds', href: '/admissions', icon: 'bed', permission: 'admissions.read' },
    { label: 'Billing', note: 'Bills and payments', href: '/billing', icon: 'wallet', permission: 'billing.invoices.read' },
    { label: 'Staff', note: 'People and roles', href: '/staff', icon: 'badge', permission: 'staff.read' },
  ];

  const quickAccess = <div key="quick-access" className="panel dashboard-data-panel">
        <div className="panel-heading"><div><h2>Quick access</h2><p>Your everyday work areas</p></div></div>
        <div className="quick-access-grid">
          {quickLinks.filter((item) => permissionSet.has(item.permission)).slice(0, 6).map((item) => <Link href={item.href} className="quick-access-item" key={item.href}>
            <span className="quick-access-icon"><Icon name={item.icon} size={19}/></span><span className="quick-access-text"><strong>{item.label}</strong><small>{item.note}</small></span>
          </Link>)}
        </div>
      </div>;

  if (!session || !context) {
    return <DsPage area="overview" className="dashboard" aria-busy={!error}>
      <DsPageHeader title="Dashboard" description={error || 'Loading your organization overview…'} icon="grid" />
      {error ? <div role="alert" className="connection-notice dashboard-error"><div className="notice-icon"><Icon name="shield" size={18}/></div><div><strong>Account context could not be loaded</strong><p>{error}</p></div><button className="text-action" onClick={retryDashboard}>Retry</button></div> : <>
        <div className="metric-grid dashboard-metrics">{metricCards.map((card) => <MetricCard key={card.key} icon={card.icon} tone={card.tone} label={card.label} value={null} note={card.note} loading/>)}</div>
        <div className="dashboard-content-grid"><SectionSkeleton title="Today's schedule"/><SectionSkeleton title="Upcoming appointments"/></div>
        <div className="dashboard-bottom-grid"><SectionSkeleton title="Recent patients"/><SectionSkeleton title="Recent activity"/></div>
      </>}
    </DsPage>;
  }

  const cards = metricCards.filter((card) => card.permissions.every((permission) => permissionSet.has(permission)));
  const canReadPatients = permissionSet.has('patients.read');
  const canReadAppointments = permissionSet.has('appointments.read');
  const canReadActivity = permissionSet.has('audit.read');
  const updatedAt = summary ? formatDate(summary.asOf, summary.organization.timeZone, { hour: 'numeric', minute: '2-digit' }) : null;
  const greetingName = firstName(displayName);

  return <DsPage area="overview" className="dashboard">
    <DsPageHeader title={dashboardTitle} description={timeZone
          ? `${formatDate(now, timeZone, { dateStyle: 'full' })}${greetingName ? ` · ${greeting(now, timeZone)}, ${greetingName}` : ''}`
          : 'Loading organization time…'} icon="grid" actions={<><div className="heading-meta">
        <span className="date-pill"><Icon name="shield" size={16}/>{summary?.organization.name || context.organizationName}</span>
        <button type="button" className="text-action dashboard-refresh" onClick={retryDashboard} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div></>} />

    {error && <div role="alert" className="connection-notice dashboard-error"><div className="notice-icon"><Icon name="shield" size={18}/></div><div><strong>Dashboard data could not be loaded</strong><p>{error}</p></div><button className="text-action" onClick={retryDashboard}>Retry</button></div>}

    <section className="section-header">
      <div><h2>{isAdmin ? 'System snapshot' : isDoctor ? "Today's clinical overview" : isNurse ? "Today's care overview" : 'Hospital snapshot'}</h2><p>Current totals available to your account</p></div>
      <span className="data-updated">{updatedAt ? `Updated ${updatedAt}` : 'Waiting for data'}</span>
    </section>
    <section className="metric-grid dashboard-metrics" aria-label="Hospital summary">
      {cards.map((card) => <MetricCard
        key={card.key}
        icon={card.icon}
        tone={card.tone}
        label={card.label}
        value={summary?.metrics[card.key] ?? null}
        note={error || summary?.metricsStatus === 'error' ? 'Data unavailable' : card.note}
        loading={loading && !summary}
      />)}
      {!cards.length && <div className="module-panel module-unavailable"><div className="empty-symbol"><Icon name="shield" size={21}/></div><strong>No overview metrics are available</strong><span>Your role cannot see these totals.</span></div>}
    </section>

    <section className="dashboard-content-grid">
      <DashboardSection
        title="Today's schedule"
        subtitle={summary?.metrics.todayAppointments == null ? 'Appointments scheduled for today' : `${summary.metrics.todayAppointments.toLocaleString('en')} appointments in your organization today`}
        icon="calendar"
        section={summary?.activity.todaySchedule ?? null}
        loading={loading && !summary}
        permission={canReadAppointments}
        errorText="Unable to load today's schedule."
        emptyText="No appointments scheduled for today."
        onRetry={retryDashboard}
        action={canReadAppointments ? <Link href="/appointments" className="inline-link">View appointments <Icon name="arrow" size={14}/></Link> : null}
      >
        {(items) => items.map((item) => <AppointmentRow key={item.id} item={item} timeZone={timeZone || 'UTC'} showDate={false} canReadPatients={canReadPatients}/>) }
      </DashboardSection>
      <DashboardSection
        title="Upcoming appointments"
        subtitle="Next scheduled visits"
        icon="calendar"
        section={summary?.activity.upcomingAppointments ?? null}
        loading={loading && !summary}
        permission={canReadAppointments}
        errorText="Unable to load upcoming appointments."
        emptyText="No upcoming appointments."
        onRetry={retryDashboard}
        action={canReadAppointments ? <Link href="/appointments" className="inline-link">View all <Icon name="arrow" size={14}/></Link> : null}
      >
        {(items) => items.map((item) => <AppointmentRow key={item.id} item={item} timeZone={timeZone || 'UTC'} showDate canReadPatients={canReadPatients}/>) }
      </DashboardSection>
    </section>

    <section className="dashboard-bottom-grid">
      <DashboardSection
        title="Recent patients"
        subtitle="Recently registered patient records"
        icon="users"
        section={summary?.activity.recentPatients ?? null}
        loading={loading && !summary}
        permission={canReadPatients}
        errorText="Unable to load recent patients."
        emptyText="No patients have been registered recently."
        onRetry={retryDashboard}
        action={canReadPatients ? <Link href="/patients" className="inline-link">View patients <Icon name="arrow" size={14}/></Link> : null}
      >
        {(items) => items.map((patient) => <Link href={`/patients/${encodeURIComponent(patient.id)}`} className="patient-row dashboard-clickable-row" key={patient.id}>
          <div className="avatar patient-avatar">{initials(patient.displayName)}</div>
          <div className="patient-main"><strong>{patient.displayName}</strong><span>{patient.medicalRecordNumber}</span></div>
          <span className={`status-pill ${patient.status.toLowerCase() === 'active' ? 'status-good' : 'status-neutral'}`}>{nice(patient.status)}</span>
          <time className="patient-registered" dateTime={patient.registeredAt}>{formatDate(patient.registeredAt, timeZone || 'UTC', { dateStyle: 'medium' })}</time>
        </Link>)}
      </DashboardSection>
      {!canReadActivity ? quickAccess : <DashboardSection
        title="Recent activity"
        subtitle="Latest recorded audit events"
        icon="shield"
        section={summary?.activity.recentActivity ?? null}
        loading={loading && !summary}
        permission={canReadActivity}
        errorText="Unable to load recent activity."
        emptyText="No recent activity."
        restrictedText="Only administrators see recent activity."
        onRetry={retryDashboard}
      >
        {(items) => items.map((item) => <ActivityRow key={item.id} item={item} timeZone={timeZone || 'UTC'}/>) }
      </DashboardSection>}
    </section>

    <section className="dashboard-bottom-grid dashboard-utility-grid">
      <div className="panel dashboard-data-panel">
        <div className="panel-heading"><div><h2>Your access</h2><p>What you are signed in as</p></div><Icon name="shield" size={18}/></div>
        <dl className="access-details">
          <div><dt>Role</dt><dd>{roleName}</dd></div>
          <div><dt>Hospital</dt><dd>{context.organizationName}</dd></div>
          <div><dt>Signed in as</dt><dd>{displayName || '—'}</dd></div>
        </dl>
        <p className="access-note">Need another area? Ask an administrator to change your role.</p>
      </div>
      {canReadActivity && quickAccess}
    </section>

    <footer className="page-footer"><span>{context.organizationName}</span><span>{roleName}</span><span>{updatedAt ? `Updated ${updatedAt}` : 'Updated from live hospital records'}</span></footer>
  </DsPage>;
}

function DashboardSection<T>({
  title,
  subtitle,
  icon,
  section,
  loading,
  permission,
  errorText,
  emptyText,
  restrictedText = 'Your permissions do not allow access to this section.',
  onRetry,
  action,
  children,
}: {
  title: string;
  subtitle: string;
  icon: string;
  section: Section<T[]> | null;
  loading: boolean;
  permission: boolean;
  errorText: string;
  emptyText: string;
  restrictedText?: string;
  onRetry: () => void;
  action?: ReactNode;
  children: (items: T[]) => ReactNode;
}) {
  if (loading) return <SectionSkeleton title={title} subtitle={subtitle}/>;
  const status = section?.status || 'error';
  return <section className="panel dashboard-data-panel">
    <div className="panel-heading"><div><h2>{title}</h2><p>{subtitle}</p></div>{action}</div>
    {!permission || status === 'restricted' ? <div className="dashboard-empty"><div className="empty-symbol"><Icon name="shield" size={21}/></div><strong>Access restricted</strong><span>{restrictedText}</span></div>
      : status === 'error' ? <div role="alert" className="dashboard-empty dashboard-section-error"><div><strong>{errorText}</strong><button type="button" className="text-action" onClick={onRetry}>Retry</button></div></div>
      : section?.data?.length ? <div className="schedule-list dashboard-record-list">{children(section.data)}</div>
      : <div className="dashboard-empty"><div className="empty-symbol"><Icon name={icon} size={21}/></div><strong>{emptyText}</strong></div>}
  </section>;
}

function SectionSkeleton({ title, subtitle }: { title: string; subtitle?: string }) {
  return <section className="panel dashboard-data-panel" aria-label={`Loading ${title.toLowerCase()}`}>
    <div className="panel-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div></div>
    <div className="dashboard-skeleton-list">{[0, 1, 2, 3].map((item) => <div className="dashboard-skeleton-row" key={item}><i/><span><b/><b/></span><i/></div>)}</div>
  </section>;
}

function AppointmentRow({ item, timeZone, showDate, canReadPatients }: { item: Appointment; timeZone: string; showDate: boolean; canReadPatients: boolean }) {
  const when = showDate
    ? formatDate(item.scheduledStart, timeZone, { month: 'short', day: 'numeric' })
    : formatDate(item.scheduledStart, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const details = [
    canReadPatients ? item.medicalRecordNumber : null,
    item.providerName,
    item.departmentName || (item.appointmentType ? nice(item.appointmentType) : null),
  ].filter(Boolean).join(' · ');
  const patientLabel = item.patientName || (canReadPatients ? 'Patient not recorded' : 'Patient details restricted');
  const isGoodStatus = ['booked', 'rescheduled', 'confirmed', 'arrived', 'completed'].includes(item.status.toLowerCase());
  return <Link href={`/appointments?appointmentId=${encodeURIComponent(item.id)}`} className="schedule-row dashboard-clickable-row">
    <span className="schedule-time">{when}{showDate && <small>{formatDate(item.scheduledStart, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</small>}</span>
    <span className="schedule-main"><strong>{patientLabel}</strong><span>{details}</span></span>
    <span className={`status-pill ${isGoodStatus ? 'status-good' : 'status-neutral'}`}>{nice(item.status)}</span>
  </Link>;
}

function ActivityRow({ item, timeZone }: { item: Activity; timeZone: string }) {
  const content = <>
    <span className="activity-mark"><Icon name="shield" size={15}/></span>
    <span className="activity-main"><strong>{item.actorName || 'Actor not recorded'}</strong><span>{nice(item.action)}{item.entityType && !nice(item.action).toLowerCase().startsWith(nice(item.entityType).toLowerCase()) ? ` · ${nice(item.entityType)}` : ''}</span></span>
    <time dateTime={item.occurredAt}>{formatDate(item.occurredAt, timeZone, { hour: 'numeric', minute: '2-digit' })}</time>
  </>;
  return item.href
    ? <Link href={item.href} className="activity-row dashboard-clickable-row">{content}</Link>
    : <div className="activity-row">{content}</div>;
}
