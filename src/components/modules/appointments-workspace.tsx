"use client";
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { BookAppointmentPanel, type BookingPatient, type RescheduleTarget } from './book-appointment-panel';
import { DateField } from '@/components/ui/date-field';

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Icon } from '@/components/ui/icon';
import { ActionMenu } from '@/components/ui/action-menu';
import Link from 'next/link';
import { humanizeLabel } from '@/lib/labels';
import { APPOINTMENT_TYPES, APPOINTMENT_TYPE_LABELS } from '@/lib/appointment-types';
import { ClinicalFormDialog } from '@/components/modules/clinical-form-dialog';
import { WaitingAppRequests } from '@/components/modules/waiting-app-requests';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string; details?: unknown }; meta?: { total: number; page: number; limit: number; totalPages: number } };
type UserContext = { permissions: string[]; organizationName: string; organizationId: string };
type Appointment = {
  id: string; facilityId: string; patientId: string; departmentId: string | null; providerStaffId: string | null;
  locationId: string | null; appointmentType: string | null; serviceCode: string | null; reason: string | null;
  status: string; priority: string | null; scheduledStart: string; scheduledEnd: string | null;
  arrivedAt: string | null; checkedInAt: string | null; cancelledAt: string | null; cancellationReason: string | null;
  createdAt: string; updatedAt: string; patientName?: string | null; patientMedicalRecordNumber?: string | null;
  providerName?: string | null; departmentName?: string | null; facilityName?: string | null; locationName?: string | null;
  appointmentReference?: string | null; patientPhone?: string | null; patientEmail?: string | null; providerProfessionalTitle?: string | null;
};
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Department = { id: string; name: string; facilityId: string; facilityName: string; active?: boolean };
type Facility = { id: string; name: string; code: string; active: boolean };
type ProviderDepartment = { id: string; name: string; facilityId: string; facilityName: string };
type Provider = { id: string; firstName: string; middleName: string | null; lastName: string | null; displayName: string | null; employmentStatus: string; professionalTitle: string | null; departments: ProviderDepartment[] };
type Availability = { scheduleConfigured: boolean; slots: { start: string; end: string; locationId: string | null; locationName: string | null }[] };
type Filters = { statuses: string[]; appointmentTypes: string[]; timezone: string; todayCount: number | null; todayStatusCounts: { status: string; count: number }[] };
type AppointmentHistory = { id: string; action: string; oldValues: Record<string, unknown> | null; newValues: Record<string, unknown> | null; actorName: string | null; createdAt: string };
type Preset = 'today' | 'tomorrow' | 'week' | 'custom';
type RangeView = 'calendar' | 'list';

const weekdaysShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hourStart = 6;
const hourEnd = 22;
const hourHeight = 60;

function dateKeyInZone(value: Date | string, timeZone: string) {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '00';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function dateKeyNow(timeZone: string) { return dateKeyInZone(new Date(), timeZone); }

function changeDateKey(dateKey: string, days: number) {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekStart(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  return changeDateKey(dateKey, -date.getUTCDay());
}

function dateKeyToUtc(dateKey: string, timeZone: string, time = '00:00') {
  const target = Date.parse(`${dateKey}T${time}:00Z`);
  let guess = target;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  for (let index = 0; index < 3; index++) {
    const parts = formatter.formatToParts(new Date(guess));
    const value = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
    const represented = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'));
    guess += target - represented;
  }
  return new Date(guess);
}

function formatDateKey(dateKey: string, options: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat('en-GB', options).format(new Date(`${dateKey}T12:00:00Z`));
}

function formatDateTime(value: string | null | undefined, timeZone: string, options?: Intl.DateTimeFormatOptions) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return 'Not recorded';
  const dateTimeOptions: Intl.DateTimeFormatOptions = { timeZone, ...options };
  return new Intl.DateTimeFormat('en-GB', dateTimeOptions).format(date);
}

function minuteOfDay(value: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

function patientName(patient: Patient) {
  return patient.preferred_name?.trim() || [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' ');
}

function providerName(provider: Provider) {
  return provider.displayName?.trim() || [provider.professionalTitle, provider.firstName, provider.lastName].filter(Boolean).join(' ');
}

function initials(value: string) {
  return value.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '—';
}

function statusLabel(value: string) {
  return humanizeLabel(value, '');
}

function auditActionLabel(action: string) {
  const labels: Record<string, string> = {
    APPOINTMENT_CREATED: 'Appointment created',
    APPOINTMENT_UPDATED: 'Appointment updated',
    APPOINTMENT_RESCHEDULED: 'Appointment rescheduled',
    APPOINTMENT_CANCELLED: 'Appointment cancelled',
    APPOINTMENT_CONFIRMED: 'Appointment confirmed',
    APPOINTMENT_COMPLETED: 'Appointment completed',
    APPOINTMENT_NO_SHOW: 'Appointment marked no-show',
  };
  return labels[action] || statusLabel(action);
}

function getErrorMessage(status: number, serverMessage: string | undefined, fallback: string) {
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return serverMessage || 'You do not have permission to perform this action.';
  if (status === 404) return serverMessage || 'This record is no longer available in your organization.';
  if (status === 409) return serverMessage || 'This time slot is no longer available. Choose another time.';
  if (status >= 500) return 'The appointment service could not complete the request. Please try again.';
  return serverMessage || fallback;
}

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let payload: Envelope<T>;
  try { payload = await response.json() as Envelope<T>; }
  catch { throw new Error(fallback); }
  if (!response.ok || !payload.success || payload.data === undefined) {
    throw new Error(getErrorMessage(response.status, payload.error?.message, fallback));
  }
  return payload;
}

function assignLanes(items: Appointment[], dateKey: string, timeZone: string) {
  const events = items.filter((item) => dateKeyInZone(item.scheduledStart, timeZone) === dateKey)
    .map((item) => {
      const start = minuteOfDay(item.scheduledStart, timeZone);
      const end = item.scheduledEnd ? minuteOfDay(item.scheduledEnd, timeZone) : start + 30;
      return { item, start, end: Math.max(start + 15, end), lane: 0 };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const laneEnds: number[] = [];
  for (const event of events) {
    let lane = laneEnds.findIndex((end) => end <= event.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = event.end;
    event.lane = lane;
  }
  const width = Math.max(1, laneEnds.length);
  return events.map((event) => ({ ...event, laneCount: width }));
}

function StatusBadge({ status }: { status: string }) {
  const tone = status.toLowerCase() === 'cancelled'
    ? 'border-slate-200 bg-slate-100 text-slate-600'
    : status.toLowerCase() === 'completed'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : status.toLowerCase() === 'no_show'
        ? 'border-amber-200 bg-amber-50 text-amber-900'
    : status.toLowerCase() === 'rescheduled'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : status.toLowerCase() === 'confirmed'
        ? 'border-blue-200 bg-blue-50 text-blue-800'
        : 'border-slate-200 bg-slate-50 text-slate-700';
  return <span aria-label={`Appointment status: ${statusLabel(status)}`} className={`inline-flex w-fit items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${tone}`}>{statusLabel(status)}</span>;
}

function Skeleton({ rows = 5 }: { rows?: number }) {
  return <div className="animate-pulse space-y-3 p-5" aria-label="Loading appointments">
    {Array.from({ length: rows }, (_, index) => <div className="flex gap-3" key={index}>
      <div className="h-4 w-12 rounded bg-slate-100"/><div className="h-14 flex-1 rounded-xl bg-slate-100"/>
    </div>)}
  </div>;
}

export function AppointmentsWorkspace({ token }: { token: string }) {
  const sessionRef = useRef<Session>({ accessToken: token });
  const filtersLoaded = useRef(false);
  const deepLinkProviderFilter = useRef('');
  const deepLinkAppointmentId = useRef('');
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const bookingReturnFocusRef = useRef<HTMLElement | null>(null);
  const detailDialogRef = useRef<HTMLElement | null>(null);
  const bookingDialogRef = useRef<HTMLElement | null>(null);
  const [context, setContext] = useState<UserContext | null>(null);
  const [contextError, setContextError] = useState('');
  const [filters, setFilters] = useState<Filters>({ statuses: [], appointmentTypes: [], timezone: 'UTC', todayCount: null, todayStatusCounts: [] });
  const [filtersReady, setFiltersReady] = useState(false);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [summaryReload, setSummaryReload] = useState(0);
  const [filtersError, setFiltersError] = useState('');
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [facilityFilter, setFacilityFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [dateRange, setDateRange] = useState<Preset>('week');
  const [selectedDate, setSelectedDate] = useState(() => dateKeyNow('UTC'));
  const [month, setMonth] = useState(() => `${selectedDate.slice(0, 7)}-01`);
  const [view, setView] = useState<RangeView>('calendar');
  const [now, setNow] = useState(() => new Date());
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [lookupError, setLookupError] = useState('');
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailOpen, setDetailOpen] = useState(false);
  const [appointmentHistory, setAppointmentHistory] = useState<AppointmentHistory[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [patientAppointments, setPatientAppointments] = useState<Appointment[]>([]);
  const [patientAppointmentsLoading, setPatientAppointmentsLoading] = useState(false);
  const [patientAppointmentsError, setPatientAppointmentsError] = useState('');
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingStep, setBookingStep] = useState(1);
  const [bookingError, setBookingError] = useState('');
  const [bookingLoading, setBookingLoading] = useState(false);
  const [patientSearch, setPatientSearch] = useState('');
  const [patientResults, setPatientResults] = useState<Patient[]>([]);
  const [patientLoading, setPatientLoading] = useState(false);
  const [bookingPatient, setBookingPatient] = useState<Patient | null>(null);
  const [bookingFacility, setBookingFacility] = useState('');
  const [bookingDepartment, setBookingDepartment] = useState('');
  const [bookingProvider, setBookingProvider] = useState('');
  const [providerSearch, setProviderSearch] = useState('');
  const [bookingDate, setBookingDate] = useState(() => dateKeyNow('UTC'));
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<Availability['slots'][number] | null>(null);
  const [appointmentType, setAppointmentType] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');
  // Reschedule (drag) and cancel ask for a reason first.
  const [askReason, setAskReason] = useState<{ title: string; label: string; submit: string; keep?: string; run: (reason: string) => Promise<void>; cancel?: () => void } | null>(null);
  const [reason, setReason] = useState('');
  const [rescheduleTarget, setRescheduleTarget] = useState<Appointment | null>(null);
  // The booking panel (patient page style): New appointment after the patient is chosen, and Reschedule.
  const [panel, setPanel] = useState<{ patient: BookingPatient; reschedule: RescheduleTarget | null } | null>(null);
  const [bookingSuccess, setBookingSuccess] = useState<Appointment | null>(null);
  const [draggingId, setDraggingId] = useState('');
  const [dropTarget, setDropTarget] = useState<{ date: string; minute: number } | null>(null);
  const [dragError, setDragError] = useState('');

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    const currentSession = sessionRef.current;
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${currentSession.accessToken || ''}`);
    let response = await fetch(path, { ...init, headers, cache: 'no-store' });
    let refreshToken = currentSession.refreshToken;
    if (!refreshToken) {
      try {
        const saved = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
        refreshToken = saved?.refreshToken ?? null;
      } catch { /* the access token remains usable without a refresh token */ }
    }
    if (response.status === 401 && refreshToken) {
      const refreshResponse = await fetch('/api/v1/auth/refresh', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      const refresh = await readEnvelope<Session>(refreshResponse, 'Your session has expired. Please sign in again.');
      if (!refresh.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const nextSession = { ...currentSession, ...refresh.data, refreshToken: refresh.data.refreshToken || refreshToken };
      sessionRef.current = nextSession;
      sessionStorage.setItem('hms-session', JSON.stringify(nextSession));
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set('Authorization', `Bearer ${nextSession.accessToken}`);
      response = await fetch(path, { ...init, headers: retryHeaders, cache: 'no-store' });
    }
    return response;
  }, []);

  const canRead = context?.permissions.includes('appointments.read') ?? false;
  const canCreate = context?.permissions.includes('appointments.create') ?? false;
  const canUpdate = context?.permissions.includes('appointments.update') ?? false;
  const timeZone = filters.timezone || 'UTC';
  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, index) => changeDateKey(weekStart(selectedDate), index)), [selectedDate]);
  const visibleFrom = dateRange === 'week' ? weekDates[0] : selectedDate;
  const visibleTo = dateRange === 'week' ? weekDates[6] : selectedDate;
  const showingFrom = total === 0 ? 0 : (page - 1) * 100 + 1;
  const showingTo = Math.min(page * 100, total);
  const miniCalendarDays = useMemo(() => {
    const first = new Date(`${month}T12:00:00.000Z`);
    const gridStart = changeDateKey(month, -first.getUTCDay());
    return Array.from({ length: 42 }, (_, index) => changeDateKey(gridStart, index));
  }, [month]);

  useEffect(() => {
    sessionRef.current = { ...sessionRef.current, accessToken: token };
  }, [token]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void apiFetch('/api/v1/auth/context').then((response) => readEnvelope<UserContext>(response, 'Your access context could not be loaded.'))
      .then((result) => {
        if (!active || !result.data) return;
        setContext(result.data);
      }).catch((cause: unknown) => {
        if (active) setContextError(cause instanceof Error ? cause.message : 'Your access context could not be loaded.');
      });
    return () => { active = false; };
  }, [apiFetch, token]);

  useEffect(() => {
    if (!context || !canRead) return;
    let active = true;
    void apiFetch('/api/v1/appointments/filters').then((response) => readEnvelope<Filters>(response, 'Appointment filters could not be loaded.'))
      .then((result) => {
        if (active && result.data) {
          setFilters(result.data);
          setFiltersError('');
          setFiltersReady(true);
          if (!filtersLoaded.current) {
            const today = dateKeyNow(result.data.timezone || 'UTC');
            setSelectedDate(today);
            setBookingDate(today);
            setMonth(`${today.slice(0, 7)}-01`);
            filtersLoaded.current = true;
          }
        }
      })
      .catch((cause: unknown) => { if (active) setFiltersError(cause instanceof Error ? cause.message : 'Appointment organization settings could not be loaded.'); });
    return () => { active = false; };
  }, [apiFetch, canRead, context, summaryReload]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchDraft.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  useEffect(() => {
    if (!context || !canRead || !filtersReady) return;
    let active = true;
    const params = new URLSearchParams({ page: String(page), limit: '100' });
    params.set('scheduledFrom', dateKeyToUtc(visibleFrom, timeZone).toISOString());
    const endExclusive = dateKeyToUtc(changeDateKey(visibleTo, 1), timeZone).getTime();
    params.set('scheduledTo', new Date(endExclusive - 1).toISOString());
    if (search) params.set('q', search);
    if (statusFilter) params.set('status', statusFilter);
    if (typeFilter) params.set('appointmentType', typeFilter);
    if (facilityFilter) params.set('facilityId', facilityFilter);
    if (departmentFilter) params.set('departmentId', departmentFilter);
    if (providerFilter) params.set('providerStaffId', providerFilter);

    // This effect starts a network request; update its pending state before awaiting the response.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true); setError('');
    void apiFetch(`/api/v1/appointments?${params}`).then((response) => readEnvelope<Appointment[]>(response, 'Unable to load appointments.'))
      .then((result) => {
        if (!active) return;
        setAppointments(result.data ?? []);
        setTotal(result.meta?.total ?? result.data?.length ?? 0);
        setTotalPages(Math.max(1, result.meta?.totalPages ?? 1));
      }).catch((cause: unknown) => {
        if (!active) return;
        setAppointments([]); setTotal(0); setTotalPages(1);
        setError(cause instanceof Error ? cause.message : 'Unable to load appointments.');
      }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [apiFetch, canRead, context, dateRange, departmentFilter, facilityFilter, filtersReady, page, providerFilter, reload, search, statusFilter, timeZone, typeFilter, visibleFrom, visibleTo]);

  useEffect(() => {
    if (!context || !filtersReady || typeof window === 'undefined') return;
    const providerStaffId = new URLSearchParams(window.location.search).get('providerStaffId');
    if (!providerStaffId || deepLinkProviderFilter.current === providerStaffId) return;
    deepLinkProviderFilter.current = providerStaffId;
    setProviderFilter(providerStaffId);
    setPage(1);
  }, [context, filtersReady]);

  useEffect(() => {
    if (!context) return;
    let active = true;
    const requests: Promise<void>[] = [];
    let lookupFailed = false;
    if (context.permissions.includes('facilities.read')) requests.push((async () => {
      try {
        const result = await readEnvelope<Facility[]>(await apiFetch('/api/v1/facilities?page=1&limit=100'), 'Facilities could not be loaded.');
        if (active) setFacilities(result.data ?? []);
      } catch { lookupFailed = true; if (active) setFacilities([]); }
    })());
    if (context.permissions.includes('departments.read')) requests.push((async () => {
      try {
        const result = await readEnvelope<Department[]>(await apiFetch('/api/v1/departments?page=1&limit=100&active=true'), 'Departments could not be loaded.');
        if (active) setDepartments(result.data ?? []);
      } catch { lookupFailed = true; if (active) setDepartments([]); }
    })());
    if (context.permissions.includes('staff.read') && context.permissions.includes('staff.department_assignment.read')) requests.push((async () => {
      try {
        const result = await readEnvelope<Provider[]>(await apiFetch('/api/v1/providers?page=1&limit=100&employmentStatus=active'), 'Providers could not be loaded.');
        if (active) setProviders(result.data ?? []);
      } catch { lookupFailed = true; if (active) setProviders([]); }
    })());
    if (context.permissions.includes('facilities.read')) {
      // The facility picker is required before a slot can be requested.
    } else lookupFailed = true;
    if (!context.permissions.includes('departments.read') || !context.permissions.includes('staff.read') || !context.permissions.includes('staff.department_assignment.read')) lookupFailed = true;
    if (!context.permissions.includes('patients.read')) lookupFailed = true;
    void Promise.all(requests).then(() => {
    if (active) setLookupError(lookupFailed ? 'Booking needs patient, facility, department, and provider directory read access. Contact an administrator if these options are unavailable.' : '');
    });
    return () => { active = false; };
    // Lookup APIs are organization-scoped and loaded once after the context is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiFetch, context?.organizationId]);

  useEffect(() => {
    if (!bookingOpen || rescheduleTarget || bookingPatient || bookingStep !== 1 || patientSearch.trim().length < 2) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setPatientLoading(true);
      void apiFetch(`/api/v1/patients?q=${encodeURIComponent(patientSearch.trim())}&page=1&limit=12`)
        .then((response) => readEnvelope<Patient[]>(response, 'Patients could not be searched.'))
        .then((result) => { if (active) setPatientResults(result.data ?? []); })
        .catch((cause: unknown) => { if (active) setBookingError(cause instanceof Error ? cause.message : 'Patients could not be searched.'); })
        .finally(() => { if (active) setPatientLoading(false); });
    }, 220);
    return () => { active = false; window.clearTimeout(timer); };
  }, [apiFetch, bookingOpen, bookingPatient, bookingStep, patientSearch, rescheduleTarget]);

  useEffect(() => {
    if (!bookingOpen || bookingStep < 3 || !bookingProvider || !bookingFacility || !bookingDepartment) {
      return;
    }
    let active = true;
    const params = new URLSearchParams({ providerStaffId: bookingProvider, facilityId: bookingFacility, departmentId: bookingDepartment, date: bookingDate });
    if (rescheduleTarget) params.set('excludeAppointmentId', rescheduleTarget.id);
    void apiFetch(`/api/v1/appointments/availability?${params}`)
      .then((response) => readEnvelope<Availability>(response, 'Provider availability could not be loaded.'))
      .then((result) => { if (active) setAvailability(result.data ?? null); })
      .catch((cause: unknown) => { if (active) setBookingError(cause instanceof Error ? cause.message : 'Provider availability could not be loaded.'); })
      .finally(() => { if (active) setAvailabilityLoading(false); });
    return () => { active = false; };
  }, [apiFetch, bookingDate, bookingDepartment, bookingFacility, bookingOpen, bookingProvider, bookingStep, rescheduleTarget]);

  const filteredProviders = useMemo(() => {
    const phrase = providerSearch.trim().toLowerCase();
    return providers.filter((provider) => {
      const departmentMatches = !bookingDepartment || provider.departments.some((department) => department.id === bookingDepartment);
      const facilityMatches = !bookingFacility || provider.departments.some((department) => department.facilityId === bookingFacility);
      const text = providerName(provider).toLowerCase();
      return departmentMatches && facilityMatches && (!phrase || text.includes(phrase));
    });
  }, [bookingDepartment, bookingFacility, providerSearch, providers]);

  const visibleDepartments = useMemo(() => departments.filter((department) => !bookingFacility || department.facilityId === bookingFacility), [bookingFacility, departments]);
  const calendarCaption = dateRange === 'today' ? 'Today' : dateRange === 'tomorrow' ? 'Tomorrow' : dateRange === 'custom' ? formatDateKey(selectedDate, { dateStyle: 'full' }) : `${formatDateKey(weekDates[0], { month: 'short', day: 'numeric' })} – ${formatDateKey(weekDates[6], { month: 'short', day: 'numeric', year: 'numeric' })}`;

  function setDatePreset(preset: Preset) {
    setDateRange(preset); setPage(1);
    if (preset === 'today') setSelectedDate(dateKeyNow(timeZone));
    if (preset === 'tomorrow') setSelectedDate(changeDateKey(dateKeyNow(timeZone), 1));
  }

  const openAppointment = useCallback(async (item: Appointment) => {
    if (!detailOpen && document.activeElement instanceof HTMLElement) returnFocusRef.current = document.activeElement;
    setSelected(item); setDetailOpen(true); setDetailLoading(true); setDetailError('');
    setAppointmentHistory([]); setHistoryError(''); setHistoryLoading(true);
    setPatientAppointments([]); setPatientAppointmentsError(''); setPatientAppointmentsLoading(true);
    try {
      const response = await apiFetch(`/api/v1/appointments/${encodeURIComponent(item.id)}`);
      const result = await readEnvelope<Appointment>(response, 'Appointment details could not be loaded.');
      const appointment = result.data ?? item;
      setSelected(appointment);
      const related = await Promise.allSettled([
        apiFetch(`/api/v1/appointments/${encodeURIComponent(item.id)}/history`).then((historyResponse) => readEnvelope<AppointmentHistory[]>(historyResponse, 'Appointment history could not be loaded.')),
        apiFetch(`/api/v1/appointments?patientId=${encodeURIComponent(appointment.patientId)}&page=1&limit=6&scheduledOrder=desc`).then((historyResponse) => readEnvelope<Appointment[]>(historyResponse, 'Patient appointments could not be loaded.')),
      ]);
      if (related[0].status === 'fulfilled') setAppointmentHistory(related[0].value.data ?? []);
      else setHistoryError(related[0].reason instanceof Error ? related[0].reason.message : 'Appointment history could not be loaded.');
      if (related[1].status === 'fulfilled') setPatientAppointments((related[1].value.data ?? []).filter((entry) => entry.id !== appointment.id).slice(0, 5));
      else setPatientAppointmentsError(related[1].reason instanceof Error ? related[1].reason.message : 'Patient appointments could not be loaded.');
    } catch (cause) { setDetailError(cause instanceof Error ? cause.message : 'Appointment details could not be loaded.'); }
    finally { setDetailLoading(false); setHistoryLoading(false); setPatientAppointmentsLoading(false); }
  }, [apiFetch, detailOpen]);

  // A link to one appointment (/appointments?open=<id>) opens its details.
  const openedFromLink = useRef('');
  useEffect(() => {
    if (!context) return;
    const id = new URLSearchParams(window.location.search).get('open');
    if (!id || !/^[0-9a-f-]{36}$/i.test(id) || openedFromLink.current === id) return;
    openedFromLink.current = id;
    void apiFetch(`/api/v1/appointments/${encodeURIComponent(id)}`).then((response) => readEnvelope<Appointment>(response, 'Appointment details could not be loaded.'))
      .then((result) => { if (result.data) void openAppointment(result.data); }).catch(() => undefined);
  }, [apiFetch, context, openAppointment]);

  useEffect(() => {
    if (!context || !filtersReady || typeof window === 'undefined') return;
    const appointmentId = new URLSearchParams(window.location.search).get('appointmentId');
    if (!appointmentId || deepLinkAppointmentId.current === appointmentId) return;
    deepLinkAppointmentId.current = appointmentId;
    void apiFetch(`/api/v1/appointments/${encodeURIComponent(appointmentId)}`)
      .then((response) => readEnvelope<Appointment>(response, 'Appointment details could not be loaded.'))
      .then((result) => { if (result.data) void openAppointment(result.data); })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Appointment details could not be loaded.'));
  }, [apiFetch, context, filtersReady, openAppointment]);

  useEffect(() => {
    if (!detailOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const first = detailDialogRef.current?.querySelector<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), summary, [tabindex="0"]');
      (first || detailDialogRef.current)?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [detailOpen]);

  useEffect(() => {
    if (!bookingOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const first = bookingDialogRef.current?.querySelector<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), summary, [tabindex="0"]');
      (first || bookingDialogRef.current)?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [bookingOpen, bookingStep, bookingSuccess]);

  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLElement>, kind: 'detail' | 'booking') {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (kind === 'booking') resetBooking();
      else closeDetail();
      return;
    }
    if (event.key !== 'Tab') return;
    const root = kind === 'booking' ? bookingDialogRef.current : detailDialogRef.current;
    if (!root) return;
    const focusable = Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]')).filter((element) => element.offsetParent !== null);
    if (!focusable.length) { event.preventDefault(); root.focus(); return; }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  function closeDetail() {
    setDetailOpen(false);
    window.requestAnimationFrame(() => returnFocusRef.current?.focus());
  }

  async function updateAppointmentStatus(item: Appointment, status: 'booked' | 'confirmed' | 'completed' | 'no_show' | 'cancelled') {
    const confirmations: Partial<Record<typeof status, string>> = {
      completed: 'Mark this appointment as completed? This updates the appointment status only.',
      no_show: 'Mark this appointment as no-show? This keeps the appointment in the patient record.',
      cancelled: 'Cancel this appointment? This will keep the record and release its time slot.',
    };
    const confirmation = confirmations[status];
    if (confirmation && !window.confirm(confirmation)) return;
    setDetailError('');
    try {
      const response = await apiFetch(`/api/v1/appointments/${encodeURIComponent(item.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
      });
      const result = await readEnvelope<Appointment>(response, 'Appointment status could not be updated.');
      if (result.data) setSelected(result.data);
      setReload((value) => value + 1);
      setSummaryReload((value) => value + 1);
      try {
        const historyResponse = await apiFetch(`/api/v1/appointments/${encodeURIComponent(item.id)}/history`);
        const historyResult = await readEnvelope<AppointmentHistory[]>(historyResponse, 'Appointment history could not be loaded.');
        setAppointmentHistory(historyResult.data ?? []);
        setHistoryError('');
      } catch (cause) {
        setHistoryError(cause instanceof Error ? cause.message : 'Appointment history could not be loaded.');
      }
    } catch (cause) { setDetailError(cause instanceof Error ? cause.message : 'Appointment status could not be updated.'); }
  }

  function resetBooking() {
    setBookingOpen(false); setBookingStep(1); setBookingError(''); setBookingPatient(null); setPatientSearch(''); setPatientResults([]); setPatientLoading(false);
    setBookingProvider(''); setProviderSearch(''); setAvailability(null); setAvailabilityLoading(false); setSelectedSlot(null); setAppointmentType(''); setReason('');
    setRescheduleTarget(null); setBookingSuccess(null);
    window.requestAnimationFrame(() => bookingReturnFocusRef.current?.focus());
  }

  function beginBooking() {
    bookingReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDetailOpen(false); setBookingError(''); setBookingSuccess(null); setRescheduleTarget(null); setBookingStep(1);
    setBookingPatient(null); setPatientSearch(''); setPatientResults([]); setPatientLoading(false); setBookingDate(dateKeyNow(timeZone));
    setBookingFacility(facilities[0]?.id ?? ''); setBookingDepartment(''); setBookingProvider('');
    setSelectedSlot(null); setAvailability(null); setAvailabilityLoading(false); setAppointmentType(''); setReason(''); setBookingOpen(true);
  }

  function beginReschedule(item: Appointment) {
    setDetailOpen(false);
    setPanel({ patient: { id: item.patientId, name: item.patientName || 'Patient', mrn: item.patientMedicalRecordNumber || '' },
      reschedule: { id: item.id, departmentId: item.departmentId, providerStaffId: item.providerStaffId, appointmentType: item.appointmentType, reason: item.reason, currentStart: item.scheduledStart } });
  }

  function legacyReschedule(item: Appointment) {
    bookingReturnFocusRef.current = returnFocusRef.current;
    setDetailOpen(false); setRescheduleTarget(item); setBookingError(''); setBookingSuccess(null); setBookingStep(3);
    setBookingPatient(null); setBookingFacility(item.facilityId); setBookingDepartment(item.departmentId ?? '');
    setBookingProvider(item.providerStaffId ?? ''); setBookingDate(dateKeyInZone(item.scheduledStart, timeZone));
    setAppointmentType(item.appointmentType ?? ''); setReason(item.reason ?? ''); setRescheduleReason(''); setAvailability(null); setAvailabilityLoading(true); setSelectedSlot(null); setBookingOpen(true);
  }

  useEffect(() => {
    if (!bookingOpen || rescheduleTarget || bookingStep !== 2 || !bookingPatient) return;
    const timer = window.setTimeout(() => {
      setBookingOpen(false);
      setPanel({ patient: { id: bookingPatient.id, name: patientName(bookingPatient), mrn: bookingPatient.medical_record_number }, reschedule: null });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [bookingOpen, bookingPatient, bookingStep, rescheduleTarget]);

  async function cancelAppointment(item: Appointment, declining = false) {
    // Day 3 walk: "Decline request" opened "Cancel appointment" with a red Cancel next to it.
    setAskReason({ ...(declining ? { title: 'Decline request', label: 'Reason for declining', submit: 'Decline request' } : { title: 'Cancel appointment', label: 'Reason for cancelling', submit: 'Cancel appointment' }), keep: 'Go back', run: async (why) => {
      const response = await apiFetch(`/api/v1/appointments/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'cancelled', changeReason: why }) });
      const result = await readEnvelope<Appointment>(response, 'Appointment could not be cancelled.');
      if (result.data) setSelected(result.data);
      setReload((value) => value + 1);
    } });
  }

  function startAppointmentDrag(item: Appointment, event: DragEvent<HTMLButtonElement>) {
    if (!canUpdate || !item.providerStaffId || !item.departmentId || !['booked', 'rescheduled', 'confirmed'].includes(item.status.toLowerCase())) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData('text/plain', item.id);
    event.dataTransfer.effectAllowed = 'move';
    setDraggingId(item.id); setDragError('');
  }

  function moveOverScheduleDay(day: string, event: DragEvent<HTMLDivElement>) {
    if (!draggingId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = event.currentTarget.getBoundingClientRect();
    const elapsed = Math.max(0, Math.min((hourEnd - hourStart) * 60, ((event.clientY - rect.top) / rect.height) * (hourEnd - hourStart) * 60));
    setDropTarget({ date: day, minute: Math.round((hourStart * 60 + elapsed) / 15) * 15 });
  }

  async function dropAppointmentOnSchedule(day: string, event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const appointmentId = event.dataTransfer.getData('text/plain') || draggingId;
    const rect = event.currentTarget.getBoundingClientRect();
    const elapsed = Math.max(0, Math.min((hourEnd - hourStart) * 60, ((event.clientY - rect.top) / rect.height) * (hourEnd - hourStart) * 60));
    const targetMinute = Math.round((hourStart * 60 + elapsed) / 15) * 15;
    const item = appointments.find((appointment) => appointment.id === appointmentId);
    setDraggingId(''); setDropTarget(null);
    if (!item?.providerStaffId || !item.departmentId) return;
    const targetHour = Math.floor(targetMinute / 60);
    const targetMinutePart = targetMinute % 60;
    const targetTime = `${String(targetHour).padStart(2, '0')}:${String(targetMinutePart).padStart(2, '0')}`;
    try {
      const params = new URLSearchParams({
        providerStaffId: item.providerStaffId,
        facilityId: item.facilityId,
        departmentId: item.departmentId,
        date: day,
        excludeAppointmentId: item.id,
      });
      const availabilityResponse = await apiFetch(`/api/v1/appointments/availability?${params}`);
      const result = await readEnvelope<Availability>(availabilityResponse, 'Available appointment times could not be loaded.');
      const slot = result.data?.slots.find((candidate) => formatDateTime(candidate.start, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) === targetTime);
      if (!slot) {
        setDragError('That time is not an available provider schedule slot. Drop the appointment onto an open time.');
        return;
      }
      const why = await new Promise<string | null>((resolve) => setAskReason({ title: 'Move appointment', label: 'Reason for moving', submit: 'Move appointment', run: async (text) => resolve(text), cancel: () => resolve(null) }));
      setAskReason(null);
      if (!why) return;
      const response = await apiFetch(`/api/v1/appointments/${encodeURIComponent(item.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changeReason: why,
          facilityId: item.facilityId,
          departmentId: item.departmentId,
          providerStaffId: item.providerStaffId,
          locationId: slot.locationId,
          scheduledDate: day,
          scheduledStart: slot.start,
          scheduledEnd: slot.end,
        }),
      });
      await readEnvelope<Appointment>(response, 'Appointment could not be rescheduled.');
      setReload((value) => value + 1);
      setSummaryReload((value) => value + 1);
    } catch (cause) {
      setDragError(cause instanceof Error ? cause.message : 'Appointment could not be rescheduled.');
    }
  }

  async function submitBooking() {
    if (!bookingPatient || !selectedSlot || !bookingFacility || !bookingDepartment || !bookingProvider) return;
    setBookingLoading(true); setBookingError('');
    const payload = {
      facilityId: bookingFacility,
      departmentId: bookingDepartment,
      providerStaffId: bookingProvider,
      patientId: rescheduleTarget?.patientId ?? bookingPatient.id,
      appointmentType: appointmentType.trim() || null,
      reason: reason.trim() || null,
      locationId: selectedSlot.locationId,
      scheduledDate: bookingDate,
      scheduledStart: selectedSlot.start,
      scheduledEnd: selectedSlot.end,
      ...(rescheduleTarget ? { changeReason: rescheduleReason.trim() } : {}),
    };
    try {
      const response = rescheduleTarget
        ? await apiFetch(`/api/v1/appointments/${encodeURIComponent(rescheduleTarget.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        : await apiFetch('/api/v1/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await readEnvelope<Appointment>(response, rescheduleTarget ? 'Appointment could not be rescheduled.' : 'Appointment could not be booked.');
      if (result.data) { setBookingSuccess(result.data); setSelected(result.data); }
      setSummaryReload((value) => value + 1);
      setBookingStep(5); setReload((value) => value + 1);
    } catch (cause) { setBookingError(cause instanceof Error ? cause.message : 'Appointment could not be saved.'); }
    finally { setBookingLoading(false); }
  }

  function canContinue() {
    if (bookingStep === 1) return Boolean(bookingPatient);
    if (bookingStep === 2) return Boolean(bookingFacility && bookingDepartment && bookingProvider);
    if (bookingStep === 3) return Boolean(selectedSlot);
    return (APPOINTMENT_TYPES as readonly string[]).includes(appointmentType) && (!rescheduleTarget || rescheduleReason.trim().length >= 3);
  }

  if (contextError) return <section className="mx-auto max-w-7xl p-6"><div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800"><strong>Appointment access could not be loaded</strong><p className="mt-2">{contextError}</p></div></section>;
  if (!context) return <section className="mx-auto max-w-7xl animate-pulse p-6"><div className="mb-4 h-9 w-60 rounded-lg bg-slate-200"/><div className="h-[520px] rounded-2xl bg-white"/></section>;

  if (!canRead) return <section className="mx-auto max-w-7xl p-6"><div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900"><strong>Appointment access is restricted</strong><p className="mt-2">You cannot see the appointment schedule. Ask an administrator.</p></div></section>;

  return <DsPage area="clinical" className="mx-auto w-full max-w-[1680px] px-3 py-5 sm:px-5 lg:px-7" aria-labelledby="appointments-title">
    {panel && <BookAppointmentPanel token={sessionRef.current.accessToken || ''} patient={panel.patient} reschedule={panel.reschedule} onClose={() => setPanel(null)} onBooked={() => { setReload((value) => value + 1); setSummaryReload((value) => value + 1); }} />}
    <DsPageHeader title="Appointments" description="Manage patient appointments, schedules, and upcoming visits." icon="calendar-check" titleId="appointments-title" actions={<><div className="flex items-center gap-2">{canCreate && <button disabled={!filtersReady} onClick={beginBooking} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 btn-tone btn-confirm"><Icon name="plus" size={16}/> New appointment</button>}</div></>} />

    {dragError && <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><span>{dragError}</span><button onClick={() => setDragError('')} className="text-xs font-semibold text-amber-800 underline">Dismiss</button></div>}
    <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs" aria-label="Today's appointment summary">
      <span className="font-semibold text-slate-800">Today <span className="ml-1 tabular-nums text-blue-700">{filters.todayCount ?? '—'}</span></span>
      {filters.todayStatusCounts.map((entry) => <button key={entry.status} onClick={() => { setStatusFilter(entry.status); setDatePreset('today'); setPage(1); }} className="text-slate-500 transition hover:text-blue-700">
        {statusLabel(entry.status)} <span className="ml-1 tabular-nums font-semibold text-slate-700">{entry.count}</span>
      </button>)}
      {!filters.todayStatusCounts.length && <span className="text-slate-500">No appointments scheduled today.</span>}
    </div>
    <WaitingAppRequests apiFetch={apiFetch} facilityId={facilityFilter} reload={reload} onOpen={(id) => { void apiFetch(`/api/v1/appointments/${encodeURIComponent(id)}`).then((response) => readEnvelope<Appointment>(response, 'Appointment details could not be loaded.')).then((result) => { if (result.data) void openAppointment(result.data); }).catch(() => undefined); }} />
    {filtersError && <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"><span>Organization timezone and status summary could not be refreshed. {filtersError}</span><button onClick={() => setSummaryReload((value) => value + 1)} className="shrink-0 font-semibold underline">Retry</button></div>}
    <div className="grid min-h-[720px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="border-b border-slate-200 bg-white p-4 sm:p-5 xl:border-b-0 xl:border-r">
        <div className="mb-5 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-[.14em] text-slate-400">Schedule</p><p className="mt-1 text-xs text-slate-500">{context.organizationName}</p></div><button aria-label="Refresh appointments" onClick={() => { setReload((value) => value + 1); setSummaryReload((value) => value + 1); }} className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 text-slate-500 transition hover:bg-slate-50"><Icon name="arrow" size={15}/></button></div>
        <div className="mb-3 flex items-center justify-between"><strong className="text-sm font-semibold text-slate-800">{formatDateKey(month, { month: 'long', year: 'numeric' })}</strong><div className="flex gap-1"><button aria-label="Previous month" onClick={() => { const date = new Date(`${month}T12:00:00Z`); date.setUTCMonth(date.getUTCMonth() - 1); setMonth(`${date.toISOString().slice(0, 7)}-01`); }} className="grid h-7 w-7 place-items-center rounded-full text-slate-500 hover:bg-slate-100"><span style={{ display: "inline-flex", transform: "rotate(180deg)" }}><Icon name="chevron" size={15}/></span></button><button aria-label="Next month" onClick={() => { const date = new Date(`${month}T12:00:00Z`); date.setUTCMonth(date.getUTCMonth() + 1); setMonth(`${date.toISOString().slice(0, 7)}-01`); }} className="grid h-7 w-7 place-items-center rounded-full text-slate-500 hover:bg-slate-100"><Icon name="chevron" size={15}/></button></div></div>
        <div className="grid grid-cols-7 gap-y-1 text-center text-xs font-semibold text-slate-400">{weekdaysShort.map((day) => <span key={day} className="py-2">{day}</span>)}{miniCalendarDays.map((day) => {
          const inMonth = day.slice(0, 7) === month.slice(0, 7);
          const isToday = day === dateKeyNow(timeZone);
          const isSelected = day === selectedDate;
          return <button key={day} aria-pressed={isSelected} onClick={() => { setSelectedDate(day); setDateRange('custom'); setPage(1); setMonth(`${day.slice(0, 7)}-01`); }} className={`mx-auto grid h-8 w-8 place-items-center rounded-full text-xs tabular-nums transition ${isSelected ? 'bg-blue-600 font-semibold text-white shadow-sm' : isToday ? 'font-bold text-blue-700 ring-1 ring-blue-200' : inMonth ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:bg-slate-50'}`}>{Number(day.slice(-2))}</button>;
        })}</div>
        <div className="mt-5 border-t border-slate-100 pt-4"><p className="mb-2 text-xs font-bold uppercase tracking-[.14em] text-slate-400">Date</p><div className="flex flex-wrap gap-2">{(['today', 'tomorrow', 'week'] as const).map((preset) => <button key={preset} onClick={() => setDatePreset(preset)} className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${dateRange === preset ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'} btn-tone btn-secondary`}>{preset === 'week' ? 'This week' : preset[0].toUpperCase() + preset.slice(1)}</button>)}</div></div>
        <div className="mt-5 border-t border-slate-100 pt-4"><p className="mb-3 text-xs font-bold uppercase tracking-[.14em] text-slate-400">Filter by</p><div className="space-y-2.5">
          <select value={facilityFilter} onChange={(event) => { setPage(1); setFacilityFilter(event.target.value); }} aria-label="Filter by facility" className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none focus:border-blue-500"><option value="">All facilities</option>{facilities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          <select value={departmentFilter} onChange={(event) => { setPage(1); setDepartmentFilter(event.target.value); }} aria-label="Filter by department" className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none focus:border-blue-500"><option value="">All departments</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          <select value={providerFilter} onChange={(event) => { setPage(1); setProviderFilter(event.target.value); }} aria-label="Filter by provider" className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none focus:border-blue-500"><option value="">All providers</option>{providers.map((item) => <option key={item.id} value={item.id}>{providerName(item)}</option>)}</select>
          <select value={statusFilter} onChange={(event) => { setPage(1); setStatusFilter(event.target.value); }} aria-label="Filter by status" className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none focus:border-blue-500"><option value="">All statuses</option>{filters.statuses.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}</select>
          <select value={typeFilter} onChange={(event) => { setPage(1); setTypeFilter(event.target.value); }} aria-label="Filter by appointment type" className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none focus:border-blue-500"><option value="">All appointment types</option>{filters.appointmentTypes.map((type) => <option key={type} value={type}>{humanizeLabel(type)}</option>)}</select>
        </div></div>
        <div className="mt-5 rounded-xl bg-slate-50 p-3"><div className="flex items-center gap-2 text-xs font-semibold text-slate-700"><Icon name="clock" size={15}/>{total.toLocaleString()} appointment{total === 1 ? '' : 's'}</div><p className="mt-1 text-xs text-slate-500">{calendarCaption} · organization scoped</p></div>
      </aside>

          <div className="min-w-0 bg-slate-50/80">
        <div className="border-b border-slate-200 bg-white p-3 sm:p-4">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-3 rounded-full border border-slate-200 bg-slate-50 px-4 text-slate-400 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100"><Icon name="search" size={17}/><input value={searchDraft} onChange={(event) => { setPage(1); setSearchDraft(event.target.value); }} placeholder="Search patients, providers, appointment records..." aria-label="Search appointments" className="min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"/>{searchDraft && <button onClick={() => { setSearchDraft(''); setSearch(''); }} aria-label="Clear search" className="text-lg leading-none text-slate-400"><Icon name="close" size={16}/></button>}</label>
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1"><button onClick={() => { const next = changeDateKey(selectedDate, dateRange === 'week' ? -7 : -1); setSelectedDate(next); setMonth(`${next.slice(0, 7)}-01`); setPage(1); }} aria-label="Previous date range" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><span style={{ display: "inline-flex", transform: "rotate(180deg)" }}><Icon name="chevron" size={15}/></span></button><button onClick={() => setDatePreset('today')} className="rounded-lg px-2 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 btn-tone btn-secondary">Today</button><button onClick={() => { const next = changeDateKey(selectedDate, dateRange === 'week' ? 7 : 1); setSelectedDate(next); setMonth(`${next.slice(0, 7)}-01`); setPage(1); }} aria-label="Next date range" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><Icon name="chevron" size={15}/></button></div><div role="group" aria-label="Appointment view" className="flex rounded-xl bg-slate-100 p-1"><button type="button" aria-pressed={view === 'calendar'} onClick={() => setView('calendar')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${view === 'calendar' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}>Calendar</button><button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${view === 'list' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}>List</button></div></div>
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-4 sm:px-5">
          <div><p className="mb-1 text-xs font-semibold text-blue-600">{dateRange === 'today' ? 'Today' : dateRange === 'tomorrow' ? 'Tomorrow' : dateRange === 'week' ? 'This week' : 'Selected date'}</p><h2 className="text-2xl font-bold tracking-tight text-slate-900">{dateRange === 'week' ? calendarCaption : formatDateKey(selectedDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</h2></div>
          <div className="text-right text-xs text-slate-500"><span className="font-semibold text-slate-800">{total.toLocaleString()}</span> visits · {context.organizationName}</div>
        </div>

        {error ? <div className="mx-4 mb-4 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800 sm:mx-5"><strong>Unable to load appointments</strong><p className="mt-1">{error}</p><button onClick={() => setReload((value) => value + 1)} className="mt-3 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 btn-tone btn-secondary">Retry</button></div>
          : loading ? <Skeleton rows={6}/>
            : view === 'calendar' ? <>
              <div className="hidden overflow-x-auto px-3 pb-4 sm:px-4 lg:block">
                <div className="min-w-[540px] overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <div className="grid grid-cols-[54px_repeat(7,minmax(64px,1fr))] border-b border-slate-100 bg-white">
                    <div className="border-r border-slate-100"/>{weekDates.map((day) => <button key={day} onClick={() => { setSelectedDate(day); if (dateRange !== 'week') setDateRange('custom'); }} className={`border-r border-slate-100 px-2 py-3 text-center last:border-r-0 ${day === dateKeyNow(timeZone) ? 'bg-blue-50/60' : ''}`}><span className={`block text-xs font-semibold uppercase tracking-wide ${day === dateKeyNow(timeZone) ? 'text-blue-600' : 'text-slate-400'}`}>{formatDateKey(day, { weekday: 'short' })}</span><span className={`mt-1 block text-lg font-bold tabular-nums ${day === selectedDate ? 'text-blue-700' : 'text-slate-800'}`}>{Number(day.slice(-2))}</span></button>)}</div>
                  <div className="grid grid-cols-[54px_repeat(7,minmax(64px,1fr))]">
                    <div className="relative border-r border-slate-100" style={{ height: (hourEnd - hourStart) * hourHeight }}>{Array.from({ length: hourEnd - hourStart }, (_, index) => <span key={index} className="absolute right-2 -translate-y-1/2 bg-white px-1 text-xs tabular-nums text-slate-400" style={{ top: index * hourHeight }}>{`${String(hourStart + index).padStart(2, '0')}:00`}</span>)}</div>
                    {weekDates.map((day) => {
                      const dayEvents = assignLanes(appointments, day, timeZone);
                      const currentMinute = minuteOfDay(now.toISOString(), timeZone);
                      const isNow = day === dateKeyNow(timeZone) && currentMinute >= hourStart * 60 && currentMinute <= hourEnd * 60;
                      return <div key={day} className={`relative border-r border-slate-100 last:border-r-0 ${day === selectedDate ? 'bg-blue-50/20' : 'bg-white'}`} style={{ height: (hourEnd - hourStart) * hourHeight }} onClick={() => setSelectedDate(day)} onDragOver={(event) => moveOverScheduleDay(day, event)} onDrop={(event) => void dropAppointmentOnSchedule(day, event)}>
                        {Array.from({ length: hourEnd - hourStart + 1 }, (_, index) => <div key={index} className="absolute inset-x-0 border-t border-slate-100" style={{ top: index * hourHeight }}/ >)}
                        {dropTarget?.date === day && <div className="pointer-events-none absolute inset-x-0 z-10 border border-dashed border-blue-400 bg-blue-100/60" style={{ top: (dropTarget.minute - hourStart * 60) * hourHeight / 60, height: 15 }}/>}
                        {isNow && <div className="pointer-events-none absolute z-20 flex w-full items-center" style={{ top: (currentMinute - hourStart * 60) }}><span className="-ml-1.5 h-3 w-3 animate-pulse rounded-full bg-red-500 ring-4 ring-red-500/20"/><span className="h-px flex-1 bg-red-500"/></div>}
                        {dayEvents.map(({ item, start, end, lane, laneCount }) => {
                          const height = Math.max(47, Math.min((hourEnd - hourStart) * hourHeight - 1, (end - hourStart * 60) * hourHeight / 60) - Math.max(1, (start - hourStart * 60) * hourHeight / 60));
                          // A late slot (e.g. 21:45) keeps its full box inside the day column.
                          const top = Math.min(Math.max(1, (start - hourStart * 60) * hourHeight / 60), (hourEnd - hourStart) * hourHeight - 1 - height);
                          const bottom = Math.min((hourEnd - hourStart) * hourHeight - 1, (end - hourStart * 60) * hourHeight / 60);
                          if (bottom <= 0 || top >= (hourEnd - hourStart) * hourHeight) return null;
                          const cancelled = !['booked', 'rescheduled', 'confirmed'].includes(item.status.toLowerCase());
                          const rescheduled = item.status.toLowerCase() === 'rescheduled';
                          const displayStart = formatDateTime(item.scheduledStart, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
                          const displayEnd = item.scheduledEnd ? formatDateTime(item.scheduledEnd, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '';
                          return <button key={item.id} draggable={canUpdate && !cancelled && Boolean(item.providerStaffId && item.departmentId)} onDragStart={(event) => startAppointmentDrag(item, event)} onDragEnd={() => { setDraggingId(''); setDropTarget(null); }} onClick={(event) => { event.stopPropagation(); void openAppointment(item); }} title={`${displayStart}${displayEnd ? `–${displayEnd}` : ''} · ${item.patientName || 'Patient'} · ${item.providerName || 'Provider'}`} className={`group absolute z-10 overflow-hidden rounded-lg border-l-4 p-2 text-left shadow-sm transition hover:z-30 hover:scale-[1.01] hover:shadow-md ${draggingId === item.id ? 'opacity-80 !border !border-dashed !border-blue-500' : ''} ${cancelled ? 'border-l-slate-300 bg-slate-100 text-slate-500' : rescheduled ? 'border-l-amber-500 bg-amber-50 text-slate-800' : 'border-l-blue-500 bg-blue-50 text-slate-800 hover:bg-blue-100'}`} style={{ top, height, left: `calc(${lane * 100 / laneCount}% + 2px)`, width: `calc(${100 / laneCount}% - 4px)` }}>
                            <span className="block truncate text-xs font-medium tabular-nums opacity-80">{displayStart}{displayEnd ? ` – ${displayEnd}` : ''}</span><strong className="mt-0.5 block truncate text-xs font-semibold leading-tight">{item.patientName || 'Patient record'}</strong><span className="mt-0.5 block truncate text-xs opacity-75">{item.providerName || (item.appointmentType ? humanizeLabel(item.appointmentType) : 'Appointment')}</span><span className="mt-0.5 block truncate text-xs font-semibold opacity-80">{item.status.replaceAll('_', ' ')}</span><span className="absolute bottom-1.5 right-1.5 grid h-5 w-5 place-items-center rounded-full bg-white text-xs font-bold text-blue-700 ring-2 ring-white">{initials(item.patientName || 'P')}</span><span className="absolute right-1 top-1 opacity-0 transition group-hover:opacity-100">⋯</span>
                          </button>;
                        })}
                      </div>;
                    })}
                  </div>
                </div>
              </div>

              <div className="space-y-2 px-3 pb-4 sm:px-4 lg:hidden">
                {appointments.length ? appointments.filter((item) => dateKeyInZone(item.scheduledStart, timeZone) === selectedDate).map((item) => <button onClick={() => void openAppointment(item)} key={item.id} className="flex w-full items-start gap-3 rounded-xl border border-slate-200 border-l-4 border-l-blue-500 bg-white p-4 text-left shadow-sm">
                  <span className="w-12 shrink-0 pt-0.5 text-xs font-semibold tabular-nums text-blue-700">{formatDateTime(item.scheduledStart, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</span><span className="min-w-0 flex-1"><strong className="block truncate text-sm text-slate-900">{item.patientName || 'Patient record'}</strong><span className="mt-1 block truncate text-xs text-slate-500">{item.providerName || 'Provider not assigned'} · {item.departmentName || (item.appointmentType ? humanizeLabel(item.appointmentType) : 'Appointment')}</span><span className="mt-2 block"><StatusBadge status={item.status}/></span></span>
                </button>) : <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center"><div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-blue-50 text-blue-600"><Icon name="calendar" size={20}/></div><strong className="block text-sm text-slate-800">No appointments found</strong><span className="mt-1 block text-xs text-slate-500">Try changing the date, provider, or status filters.</span></div>}
              </div>
            </> : <div className="px-3 pb-4 sm:px-4">
              {appointments.length ? <>
                <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white xl:block"><table className="w-full min-w-[860px] border-collapse text-left"><thead className="bg-slate-50 text-sm font-bold text-slate-800"><tr>{['Appointment', 'Patient', 'Provider', 'Department', 'Date & time', 'Status', ''].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody>{appointments.map((item) => <tr key={item.id} className="border-t border-slate-100 text-xs text-slate-700 hover:bg-slate-50/80"><td className="px-4 py-3"><button onClick={() => void openAppointment(item)} className="text-left font-semibold text-blue-700 hover:underline">{item.appointmentReference || (item.appointmentType ? humanizeLabel(item.appointmentType) : 'Appointment')}</button><span className="mt-1 block max-w-40 truncate text-xs text-slate-400">{item.appointmentType === 'patient_app_request' ? 'App request' : item.serviceCode || 'Scheduled visit'}</span></td><td className="px-4 py-3"><strong className="block font-semibold text-slate-800">{item.patientName || 'Patient record'}</strong><span className="mt-1 block text-xs text-slate-400">{item.patientMedicalRecordNumber || 'MRN not recorded'}</span></td><td className="px-4 py-3">{item.providerName || 'Not assigned'}</td><td className="px-4 py-3">{item.departmentName || 'Not assigned'}</td><td className="whitespace-nowrap px-4 py-3"><span className="block font-medium text-slate-800">{formatDateTime(item.scheduledStart, timeZone, { dateStyle: 'medium' })}</span><span className="mt-1 block tabular-nums text-slate-500">{formatDateTime(item.scheduledStart, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}{item.scheduledEnd ? ` – ${formatDateTime(item.scheduledEnd, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : ''}</span></td><td className="px-4 py-3"><StatusBadge status={item.status}/></td><td className="px-4 py-3"><button aria-label="View appointment" onClick={() => void openAppointment(item)} className="rounded-lg px-2 py-1.5 font-semibold text-blue-700 hover:bg-blue-50 btn-tone btn-view">View</button></td></tr>)}</tbody></table></div>
                <div className="space-y-2 xl:hidden">{appointments.map((item) => <button key={item.id} onClick={() => void openAppointment(item)} className="w-full rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm"><div className="flex items-start justify-between gap-3"><span><strong className="block text-sm text-slate-900">{item.patientName || 'Patient record'}</strong><span className="mt-1 block text-xs text-slate-500">{item.patientMedicalRecordNumber || 'MRN not recorded'} · {item.providerName || 'Provider not assigned'}</span></span><StatusBadge status={item.status}/></div><span className="mt-3 block text-xs font-medium tabular-nums text-slate-700">{formatDateTime(item.scheduledStart, timeZone, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}{item.scheduledEnd ? ` – ${formatDateTime(item.scheduledEnd, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : ''}</span></button>)}</div>
              </> : <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-9 text-center"><div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-blue-50 text-blue-600"><Icon name="calendar" size={20}/></div><strong className="block text-sm text-slate-800">No appointments found</strong><span className="mt-1 block text-xs text-slate-500">Try changing the date, provider, or status filters.</span></div>}
            </div>}

        {!error && !loading && total > 0 && <div className="flex items-center justify-between border-t border-slate-200 bg-white px-4 py-3 text-xs text-slate-500"><span>Showing {showingFrom}–{showingTo} of {total.toLocaleString()} · page {page} of {totalPages}</span><div className="flex gap-2"><button disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded-lg border border-slate-200 px-3 py-2 font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Previous</button><button disabled={page >= totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))} className="rounded-lg border border-slate-200 px-3 py-2 font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Next</button></div></div>}
      </div>
    </div>

    {detailOpen && selected && <div className="fixed inset-0 z-50 bg-slate-900/20 backdrop-blur-[2px]" onClick={closeDetail}>
      <aside ref={detailDialogRef} tabIndex={-1} onKeyDown={(event) => handleDialogKeyDown(event, 'detail')} role="dialog" aria-modal="true" aria-labelledby="appointment-detail-title" onClick={(event) => event.stopPropagation()} className="absolute right-0 top-0 flex h-full w-full max-w-[420px] flex-col bg-white shadow-2xl transition-transform duration-300">
        <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 px-6 py-4"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-emerald-800 text-white"><Icon name="calendar" size={20}/></span><span className="min-w-0 flex-1 text-base font-bold text-slate-900">Appointment</span><StatusBadge status={selected.status}/><button onClick={closeDetail} aria-label="Close appointment details" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-100"><Icon name="close" size={16}/></button></header>
        <div className="flex-1 overflow-y-auto px-6 pb-6">
          <div className="appt-patient mt-4" data-status={selected.status.toLowerCase()}>
            <span className="appt-avatar" aria-hidden="true">{initials(selected.patientName || '?')}</span>
            <div className="min-w-0"><h2 id="appointment-detail-title" className="text-lg font-bold leading-tight text-slate-900">{selected.patientName || 'Patient appointment'}</h2>
              <p className="mt-0.5 text-sm text-slate-600">{[selected.patientMedicalRecordNumber, selected.patientPhone].filter(Boolean).join(', ') || 'No record number or phone'}</p>
              <p className="mt-0.5 text-xs text-slate-500">Appointment {selected.appointmentReference || 'without a number'}</p></div>
          </div>
          {canUpdate && selected.status.toLowerCase() === 'requested' && <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3"><p className="text-sm font-semibold text-amber-950">Asked for in the patient app. The time is held until you answer.</p><div className="mt-2 grid grid-cols-2 gap-2"><button type="button" onClick={() => void updateAppointmentStatus(selected, 'booked')} className="min-h-11 rounded-xl bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-900">Accept request</button><button type="button" onClick={() => void cancelAppointment(selected, true)} className="min-h-11 rounded-xl border border-rose-300 bg-white px-4 text-sm font-bold text-rose-800 hover:bg-rose-50">Decline request</button></div></div>}
          {detailLoading ? <Skeleton rows={4}/> : detailError ? <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{detailError}</div> : <>
            <div className="mt-5 grid grid-cols-2 gap-3"><div className="rounded-xl bg-slate-50 p-3"><span className="text-xs font-semibold text-slate-500">Date</span><strong className="mt-1 block text-sm text-slate-800">{formatDateTime(selected.scheduledStart, timeZone, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</strong></div><div className="rounded-xl bg-slate-50 p-3"><span className="text-xs font-semibold text-slate-500">Time</span><strong className="mt-1 block text-sm tabular-nums text-slate-800">{formatDateTime(selected.scheduledStart, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}{selected.scheduledEnd ? ` – ${formatDateTime(selected.scheduledEnd, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : ''}</strong></div></div>
            <dl className="mt-5 divide-y divide-slate-100 border-y border-slate-100">{[
      ['Patient email', selected.patientEmail || 'Not provided'],
      ['Provider', selected.providerName || 'Not assigned'], ['Professional title', selected.providerProfessionalTitle || 'Not provided'],
              ['Department', selected.departmentName || 'Not assigned'], ['Facility', selected.facilityName || 'Not recorded'], ['Location', selected.locationName || 'Not specified'], ['Appointment type', selected.appointmentType ? humanizeLabel(selected.appointmentType) : 'Not specified'],
              ['Reason', selected.reason || 'Not recorded'], ['Duration', selected.scheduledEnd ? `${Math.max(0, Math.round((new Date(selected.scheduledEnd).getTime() - new Date(selected.scheduledStart).getTime()) / 60_000))} minutes` : 'Not recorded'],
              ['Created', formatDateTime(selected.createdAt, timeZone, { dateStyle: 'medium', timeStyle: 'short' })], ['Updated', formatDateTime(selected.updatedAt, timeZone, { dateStyle: 'medium', timeStyle: 'short' })],
            ].map(([label, value]) => <div key={label} className="flex items-start justify-between gap-4 py-3"><dt className="text-xs text-slate-500">{label}</dt><dd className="max-w-[65%] text-right text-xs font-semibold text-slate-800">{value}</dd></div>)}</dl>
            <div className="mt-3 flex flex-wrap gap-2">
              {context.permissions.includes('patients.read') && <Link href={`/patients/${encodeURIComponent(selected.patientId)}`} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50">View patient profile</Link>}
              {selected.providerStaffId && ['staff.read', 'staff.department_assignment.read', 'departments.read', 'facilities.read'].every((permission) => context.permissions.includes(permission)) && <a href={`/doctors-providers?providerId=${encodeURIComponent(selected.providerStaffId)}`} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50">View provider profile</a>}
            </div>
            <section className="mt-6" aria-labelledby="appointment-history-title">
              <h3 id="appointment-history-title" className="text-sm font-bold text-slate-800">Appointment history</h3>
              {historyLoading ? <div className="mt-3"><Skeleton rows={2}/></div> : historyError ? <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{historyError}</p> : appointmentHistory.length ? <ol className="mt-3 space-y-3 border-l border-slate-200 pl-4">{appointmentHistory.map((entry) => {
                const from = entry.oldValues?.scheduledStart;
                const to = entry.newValues?.scheduledStart;
                const oldStatus = entry.oldValues?.status;
                const newStatus = entry.newValues?.status;
                return <li key={entry.id} className="relative text-xs"><span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-blue-500 ring-1 ring-blue-200"/><strong className="block text-slate-800">{auditActionLabel(entry.action)}</strong><time dateTime={entry.createdAt} className="mt-1 block text-xs text-slate-500">{formatDateTime(entry.createdAt, timeZone, { dateStyle: 'medium', timeStyle: 'short' })}</time>{entry.actorName && <span className="mt-1 block text-xs text-slate-600">By {entry.actorName}</span>}{typeof from === 'string' && typeof to === 'string' && <span className="mt-1 block text-xs text-slate-600">{formatDateTime(from, timeZone, { dateStyle: 'short', timeStyle: 'short' })} → {formatDateTime(to, timeZone, { dateStyle: 'short', timeStyle: 'short' })}</span>}{typeof oldStatus === 'string' && typeof newStatus === 'string' && oldStatus !== newStatus && <span className="mt-1 block text-xs text-slate-600">{statusLabel(oldStatus)} → {statusLabel(newStatus)}</span>}</li>;
              })}</ol> : <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">No appointment-specific audit entries are available.</p>}
            </section>
            <section className="mt-6" aria-labelledby="patient-appointment-history-title">
              <h3 id="patient-appointment-history-title" className="text-sm font-bold text-slate-800">Other patient appointments</h3>
              {patientAppointmentsLoading ? <div className="mt-3"><Skeleton rows={2}/></div> : patientAppointmentsError ? <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{patientAppointmentsError}</p> : patientAppointments.length ? <div className="mt-3 divide-y divide-slate-100">{patientAppointments.map((item) => <button key={item.id} onClick={() => void openAppointment(item)} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-slate-50"><span className="min-w-0"><strong className="block truncate text-xs text-slate-800">{formatDateTime(item.scheduledStart, timeZone, { dateStyle: 'medium', timeStyle: 'short' })}</strong><span className="mt-1 block truncate text-xs text-slate-500">{item.providerName || 'Provider not assigned'} · {item.departmentName || (item.appointmentType ? humanizeLabel(item.appointmentType) : 'Appointment')}</span></span><StatusBadge status={item.status}/></button>)}</div> : <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">No other appointments are recorded for this patient.</p>}
            </section>
          </>}
        </div>
        {!detailLoading && canUpdate && <div className="flex justify-end gap-2 border-t border-slate-200 p-4">
          
          {['booked', 'rescheduled', 'confirmed'].includes(selected.status.toLowerCase()) && <ActionMenu label="Appointment actions" menuLabel="Available appointment actions" align="end"
            triggerClassName="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            trigger={<>Actions <span className="inline-block rotate-90"><Icon name="chevron" size={14} /></span></>}
            items={[
              { label: 'Reschedule', icon: 'calendar', tone: 'warning', onSelect: () => beginReschedule(selected), },
              { label: 'Confirm appointment', icon: 'check', tone: 'primary', onSelect: () => void updateAppointmentStatus(selected, 'confirmed'), hidden: !['booked', 'rescheduled'].includes(selected.status.toLowerCase()) },
              { label: 'Mark completed', icon: 'check', tone: 'success', onSelect: () => void updateAppointmentStatus(selected, 'completed'), hidden: new Date(selected.scheduledStart).getTime() > now.getTime() },
              { label: 'Mark no-show', icon: 'clock', tone: 'warning', onSelect: () => void updateAppointmentStatus(selected, 'no_show'), hidden: new Date(selected.scheduledStart).getTime() > now.getTime() },
              { label: 'Cancel appointment', icon: 'cancel', tone: 'danger', onSelect: () => void cancelAppointment(selected) },
            ]} />}
        </div>}
      </aside>
    </div>}

    {bookingOpen && <div className="fixed inset-0 z-[60] bg-slate-900/20 backdrop-blur-[2px]" onClick={resetBooking}>
      <aside ref={bookingDialogRef} tabIndex={-1} onKeyDown={(event) => handleDialogKeyDown(event, 'booking')} role="dialog" aria-modal="true" aria-labelledby="appointment-booking-title" onClick={(event) => event.stopPropagation()} className="absolute right-0 top-0 flex h-full w-full max-w-[620px] flex-col bg-white shadow-2xl transition-transform duration-300">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-5 sm:px-7"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-blue-600">{rescheduleTarget ? 'Update appointment' : 'Appointment booking'}</p><h2 id="appointment-booking-title" className="mt-1 text-xl font-bold text-slate-900">{bookingSuccess ? (rescheduleTarget ? 'Appointment rescheduled' : 'Appointment booked') : rescheduleTarget ? 'Choose a new time' : 'New appointment'}</h2><p className="mt-1 text-xs text-slate-500">{context.organizationName}</p></div><button onClick={resetBooking} aria-label="Close booking" className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 text-slate-500 hover:bg-slate-50"><Icon name="close" size={16}/></button></div>
        {!bookingSuccess && <div className="grid grid-cols-5 gap-1 border-b border-slate-100 px-5 py-4 sm:px-7">{['Patient', 'Provider', 'Schedule', 'Details', 'Confirm'].map((label, index) => <div key={label} className="flex items-center gap-1.5"><span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${bookingStep > index ? 'bg-blue-600 text-white' : bookingStep === index + 1 ? 'bg-blue-100 text-blue-700 ring-1 ring-blue-200' : 'bg-slate-100 text-slate-400'}`}>{index + 1}</span><span className={`hidden truncate text-xs font-semibold sm:inline ${bookingStep === index + 1 ? 'text-slate-800' : 'text-slate-400'}`}>{label}</span></div>)}</div>}
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-7">
          {bookingSuccess ? <div className="mx-auto max-w-sm py-10 text-center"><div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-50 text-emerald-600"><Icon name="shield" size={28}/></div><h3 className="mt-5 text-xl font-bold text-slate-900">{rescheduleTarget ? 'Appointment updated' : 'Appointment booked successfully'}</h3><p className="mt-2 text-sm text-slate-500">The appointment is saved in {context.organizationName}.</p><div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left"><span className="text-xs font-semibold text-slate-500">Patient</span><strong className="mt-1 block text-sm text-slate-800">{bookingSuccess.patientName || rescheduleTarget?.patientName || (bookingPatient ? patientName(bookingPatient) : 'Patient')}</strong><span className="mt-4 block text-xs font-semibold text-slate-500">Provider · time</span><strong className="mt-1 block text-sm text-slate-800">{bookingSuccess.providerName || 'Provider'} · {formatDateTime(bookingSuccess.scheduledStart, timeZone, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</strong></div></div>
            : <>
              {bookingStep === 1 && <div><label htmlFor="patient-search" className="text-xs font-semibold text-slate-700">Find a patient</label><p className="mb-3 mt-1 text-xs text-slate-500">Search this organization’s patient records by name or MRN.</p><div className="flex h-11 items-center gap-2 rounded-xl border border-slate-200 px-3 focus-within:border-blue-500"><Icon name="search" size={16}/><input id="patient-search" autoFocus value={patientSearch} onChange={(event) => { setPatientSearch(event.target.value); setBookingPatient(null); setPatientResults([]); setPatientLoading(false); setBookingError(''); }} placeholder="Name, phone or MRN" className="min-w-0 flex-1 outline-none"/></div>{bookingPatient && <div className="mt-4 flex items-center justify-between rounded-xl border border-blue-200 bg-blue-50 p-4"><div><strong className="block text-sm text-slate-900">{patientName(bookingPatient)}</strong><span className="mt-1 block text-xs text-slate-500">{bookingPatient.medical_record_number}</span></div><button onClick={() => setBookingPatient(null)} className="text-xs font-semibold text-blue-700">Change</button></div>}<div className="mt-3 divide-y divide-slate-100">{patientLoading ? <Skeleton rows={3}/> : patientResults.map((patient) => <button key={patient.id} onClick={() => { setBookingPatient(patient); setPatientSearch(patientName(patient)); setPatientResults([]); setPatientLoading(false); setBookingError(''); }} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-slate-50"><span><strong className="block text-sm text-slate-800">{patientName(patient)}</strong><span className="mt-1 block text-xs text-slate-500">{patient.medical_record_number}</span></span><span className="text-xs font-semibold text-blue-700">Select</span></button>)}</div>{patientSearch.trim().length < 2 && !bookingPatient && <p className="mt-5 rounded-xl bg-slate-50 p-4 text-xs text-slate-500">Enter at least two characters to search patients.</p>}{!patientLoading && patientSearch.trim().length >= 2 && !patientResults.length && !bookingPatient && <p className="mt-4 rounded-xl bg-slate-50 p-4 text-xs text-slate-500">No matching patients. Try another name or MRN.</p>}</div>}

              {bookingStep === 2 && <div className="space-y-4"><div><label className="mb-1.5 block text-xs font-semibold text-slate-700">Facility</label><select value={bookingFacility} onChange={(event) => { setBookingFacility(event.target.value); setBookingDepartment(''); setBookingProvider(''); }} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="">Choose a facility</option>{facilities.filter((item) => item.active).map((facility) => <option key={facility.id} value={facility.id}>{facility.name}</option>)}</select></div><div><label className="mb-1.5 block text-xs font-semibold text-slate-700">Department</label><select value={bookingDepartment} onChange={(event) => { setBookingDepartment(event.target.value); setBookingProvider(''); }} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="">Choose a department</option>{visibleDepartments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></div><div><label className="mb-1.5 block text-xs font-semibold text-slate-700">Provider</label><input value={providerSearch} onChange={(event) => setProviderSearch(event.target.value)} placeholder="Search providers" className="mb-2 h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-blue-500"/><select value={bookingProvider} onChange={(event) => setBookingProvider(event.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="">Choose a provider</option>{filteredProviders.map((provider) => <option key={provider.id} value={provider.id}>{providerName(provider)}</option>)}</select></div>{lookupError && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">{lookupError}</p>}{!facilities.length || !visibleDepartments.length || !filteredProviders.length ? <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">Only active, configured organization records are available for booking.</p> : null}</div>}

              {bookingStep === 3 && <div><div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"><div><label htmlFor="booking-date" className="text-xs font-semibold text-slate-700">Appointment date</label><p className="mt-1 text-xs text-slate-500">Available times come from the provider’s configured schedule.</p></div><DateField id="booking-date" min={dateKeyNow(timeZone)} value={bookingDate} onChange={(nextDate) => { setBookingDate(nextDate); setAvailability(null); setAvailabilityLoading(true); setSelectedSlot(null); }} /></div>{availabilityLoading ? <div className="mt-5 grid grid-cols-3 gap-2">{Array.from({ length: 9 }, (_, index) => <div key={index} className="h-10 animate-pulse rounded-xl bg-slate-100"/>)}</div> : !availability ? <p className="mt-5 rounded-xl bg-slate-50 p-4 text-xs text-slate-500">Choose a facility, department, provider, and date to load available appointment times.</p> : !availability.scheduleConfigured ? <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-5"><strong className="text-sm text-amber-900">No provider schedule</strong><p className="mt-1 text-xs text-amber-800">This provider does not have a configured schedule for this date.</p></div> : !availability.slots.length ? <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-5"><strong className="text-sm text-slate-800">No available appointment slots</strong><p className="mt-1 text-xs text-slate-500">All scheduled slots are currently booked or the schedule has no complete slots.</p></div> : <div className="mt-5"><div className="mb-3 flex items-center justify-between"><strong className="text-sm text-slate-800">Available times</strong><span className="text-xs text-slate-500">{availability.slots.length} open</span></div><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{availability.slots.map((slot) => <button key={`${slot.start}-${slot.locationId ?? 'none'}`} onClick={() => setSelectedSlot(slot)} className={`rounded-xl border px-3 py-3 text-sm font-semibold tabular-nums transition ${selectedSlot?.start === slot.start && selectedSlot?.locationId === slot.locationId ? 'border-blue-500 bg-blue-600 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50'}`}>{formatDateTime(slot.start, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} <span className="ml-1 text-xs font-normal opacity-75">– {formatDateTime(slot.end, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</span>{slot.locationName && <span className="mt-1 block truncate text-xs font-medium opacity-70">{slot.locationName}</span>}</button>)}</div></div>}</div>}

              {bookingStep === 4 && <div className="space-y-4"><div><label htmlFor="appointment-type" className="mb-1.5 block text-xs font-semibold text-slate-700">Appointment type</label><select id="appointment-type" required value={(APPOINTMENT_TYPES as readonly string[]).includes(appointmentType) ? appointmentType : ''} onChange={(event) => setAppointmentType(event.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500"><option value="">Choose…</option>{APPOINTMENT_TYPES.map((type) => <option value={type} key={type}>{APPOINTMENT_TYPE_LABELS[type]}</option>)}</select><p className="mt-1 text-xs text-slate-500">Required.</p></div>{rescheduleTarget && <div><label htmlFor="reschedule-reason" className="mb-1.5 block text-xs font-semibold text-slate-700">Reason for moving (required)</label><input id="reschedule-reason" value={rescheduleReason} onChange={(event) => setRescheduleReason(event.target.value)} maxLength={1000} placeholder="e.g. Patient asked for a later day" className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-blue-500"/></div>}<div><label htmlFor="appointment-reason" className="mb-1.5 block text-xs font-semibold text-slate-700">Reason for visit</label><textarea id="appointment-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} rows={4} placeholder="Add a brief reason or note" className="w-full resize-y rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-blue-500"/><p className="mt-1 text-right text-xs text-slate-400">{reason.length}/2000</p></div></div>}

              {bookingStep === 5 && <div><h3 className="text-sm font-bold text-slate-900">Review and confirm</h3><p className="mt-1 text-xs text-slate-500">The server will verify the slot again before saving.</p><div className="mt-4 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-4">{[
                ['Patient', rescheduleTarget?.patientName || (bookingPatient ? patientName(bookingPatient) : 'Patient')],
                ['Provider', providers.find((provider) => provider.id === bookingProvider) ? providerName(providers.find((provider) => provider.id === bookingProvider)!) : 'Provider'],
                ['Department', departments.find((department) => department.id === bookingDepartment)?.name || 'Department'],
                ['Facility', facilities.find((facility) => facility.id === bookingFacility)?.name || 'Facility'],
                ['Date', formatDateKey(bookingDate, { dateStyle: 'full' })],
                ['Time', selectedSlot ? `${formatDateTime(selectedSlot.start, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} – ${formatDateTime(selectedSlot.end, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : 'Not selected'],
                ['Type', appointmentType ? humanizeLabel(appointmentType) : 'Not specified'], ['Reason', reason || 'Not recorded'],
              ].map(([label, value]) => <div key={label} className="flex items-start justify-between gap-4 py-3"><span className="text-xs text-slate-500">{label}</span><strong className="max-w-[66%] text-right text-xs text-slate-800">{value}</strong></div>)}</div></div>}
            </>}
          {bookingError && <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{bookingError}</p>}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 p-4 sm:px-7">{bookingSuccess ? <><button onClick={() => { const savedAppointment = bookingSuccess; resetBooking(); void openAppointment(savedAppointment); }} className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 btn-tone btn-view">View appointment</button><button onClick={resetBooking} className="rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700">Done</button></> : <><button disabled={bookingStep <= (rescheduleTarget ? 3 : 1) || bookingLoading} onClick={() => { setBookingError(''); const nextStep = Math.max(rescheduleTarget ? 3 : 1, bookingStep - 1); if (nextStep === 3) { setAvailability(null); setAvailabilityLoading(true); setSelectedSlot(null); } setBookingStep(nextStep); }} className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Back</button>{bookingStep < 5 ? <button disabled={!canContinue() || bookingLoading} onClick={() => { setBookingError(''); if (bookingStep === 2) { setAvailability(null); setAvailabilityLoading(true); setSelectedSlot(null); } setBookingStep((value) => Math.min(5, value + 1)); }} className="rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40">Continue</button> : <button disabled={bookingLoading || !selectedSlot} onClick={() => void submitBooking()} className="rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-wait disabled:opacity-50 btn-tone btn-confirm">{bookingLoading ? 'Saving…' : rescheduleTarget ? 'Confirm reschedule' : 'Confirm appointment'}</button>}</>}</div>
      </aside>
    </div>}
    {askReason && <ClinicalFormDialog title={askReason.title} description="The reason is saved with the appointment history." fields={[{ name: 'reason', label: askReason.label, type: 'textarea', required: true }]} submitLabel={askReason.submit} cancelLabel={askReason.keep}
      onClose={() => { askReason.cancel?.(); setAskReason(null); }}
      onSubmit={async (values) => { const why = String(values.reason ?? '').trim(); if (why.length < 3) throw new Error('Give a reason (at least 3 characters).'); await askReason.run(why); setAskReason(null); }} />}
  </DsPage>;
}
