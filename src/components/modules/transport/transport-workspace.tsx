'use client';
import { DsFlow, DsPage, DsPageHeader } from '@/components/ui/ds';
import { shortNumber } from '@/lib/short-number';
// Note 142: plain counts instead of "Loaded 1 of 1 dispatches."
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Note 114: minutes a request may wait for dispatch before it is shown in red. */
const WAIT_LIMIT_MIN: Record<string, number> = { emergency: 5, urgent: 15, routine: 60 }; // owner 8 Dec
const hospitalDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date(iso));
const waitText = (min: number) => (min < 60 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} days`);

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { Icon } from '@/components/ui/icon';
import { FacilityDepartmentFields } from '@/components/ui/record-pickers';
import { AmbulanceLogs } from './ambulance-logs';
import {
  actOnTrip, acknowledgeHandover, assignCrew, cancelRequest, createAmbulance, createHandover, createRequest, dispatchRequest, endCrew,
  getAmbulances, getCrew, getDispatches, getFacilities, getHandovers, getRequests, getTrips, recordCheck, searchPatients, searchStaff,
  TransportApiError, updateAmbulance, type Ambulance, type CrewMember, type Dispatch, type Handover, type Page, type PatientOption,
  type StaffOption, type TransportFacility, type TransportRequest, type Trip,
} from './transport-api';
import { humanizeLabel } from '@/lib/labels';
import { useOpenFromUrl } from '@/components/ui/record-link';

type Resource<T> = { data: T[]; total: number; limit: number; page: number; totalPages: number; state: 'loading' | 'ready' | 'error' | 'restricted'; error: string };
type Tab = 'overview' | 'fleet' | 'requests' | 'active' | 'history';
type Feedback = { type: 'success' | 'error' | 'conflict'; message: string };
const emptyResource = <T,>(): Resource<T> => ({ data: [], total: 0, limit: 100, page: 1, totalPages: 0, state: 'loading', error: '' });

function Panel({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="ds-panel" aria-label={title}><div className="ds-panel-head"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div><div className="ds-panel-body">{children}</div></section>;
}

function ErrorMessage({ message, retry }: { message: string; retry: () => void }) {
  return <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert"><p>{message}</p><button type="button" onClick={retry} className="mt-2 font-semibold underline underline-offset-2">Try again</button></div>;
}

function StateMessage({ resource, label, retry }: { resource: Resource<unknown>; label: string; retry: () => void }) {
  if (resource.state === 'loading' && resource.data.length === 0) return <div role="status" className="rounded-lg bg-slate-50 px-4 py-6 text-sm text-slate-500">Loading {label}…</div>;
  if (resource.state === 'restricted') return <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">You do not have permission to view {label}.</div>;
  if (resource.state === 'error' && resource.data.length === 0) return <ErrorMessage message={resource.error} retry={retry}/>;
  if (resource.state === 'error') return <p role="alert" className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Refresh failed: {resource.error}. Previously loaded data remains visible.</p>;
  return null;
}

function dateTime(value: string | null | undefined) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Not recorded' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
function humanize(value: string | null | undefined) { return value ? humanizeLabel(value, '') : 'Not recorded'; }
function requestPriority(value: string | null) { return value ? humanize(value) : 'Unspecified priority'; }
/** Never show a record ID to staff (fix notes 2026-11-24 E18). */
function shortId(_value: string) { return '—'; }

const nextTripAction: Record<string, { action: string; label: string }> = {
  planned: { action: 'start', label: 'Dispatch vehicle' },
  en_route: { action: 'arrive_pickup', label: 'Arrive at pickup' },
  at_pickup: { action: 'load_patient', label: 'Load patient' },
  patient_loaded: { action: 'depart_pickup', label: 'Depart pickup' },
  in_transit: { action: 'arrive_destination', label: 'Arrive at destination' },
  arrived: { action: 'complete', label: 'Complete trip' },
};

const nextVehicleStatuses: Record<string, string[]> = {
  available: ['maintenance', 'out_of_service'],
  maintenance: ['available', 'out_of_service'],
  out_of_service: ['maintenance'],
};

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p><p className="mt-1 text-xs text-slate-500">{hint}</p></div>;
}

function Pager<T>({ resource, onOffset }: { resource: Resource<T>; onOffset: (offset: number) => void }) {
  if (resource.totalPages <= 1) return null;
  const first = (resource.page - 1) * resource.limit + 1;
  const last = Math.min(resource.page * resource.limit, resource.total);
  return <nav className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3" aria-label="List pagination">
    <p className="text-xs text-slate-500">Showing {first}–{last} of {resource.total}</p>
    <div className="flex gap-2"><button type="button" disabled={resource.page <= 1 || resource.state === 'loading'} onClick={() => onOffset((resource.page - 2) * resource.limit)} className="min-h-8 rounded border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Previous</button><span className="self-center text-xs tabular-nums text-slate-500">Page {resource.page} of {resource.totalPages}</span><button type="button" disabled={resource.page >= resource.totalPages || resource.state === 'loading'} onClick={() => onOffset(resource.page * resource.limit)} className="min-h-8 rounded border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Next</button></div>
  </nav>;
}

export function TransportWorkspace() {
  const session = useHospitalContext();
  const [facilities, setFacilities] = useState<TransportFacility[]>([]);
  const [facilityState, setFacilityState] = useState<'loading' | 'ready' | 'error' | 'restricted'>('loading');
  const [facilityError, setFacilityError] = useState('');
  const [facilityId, setFacilityId] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  // Opened from a link (?open=<request or trip id>): choose the tab that holds it, then scroll to it.
  const [focusId, setFocusId] = useState<string | null>(null);
  useOpenFromUrl((id) => { setFocusId(id); });
  const [reloadKey, setReloadKey] = useState(0);
  const [fleet, setFleet] = useState<Resource<Ambulance>>(emptyResource);
  const [requests, setRequests] = useState<Resource<TransportRequest>>(emptyResource);
  const [dispatches, setDispatches] = useState<Resource<Dispatch>>(emptyResource);
  const [trips, setTrips] = useState<Resource<Trip>>(emptyResource);
  const [offsets, setOffsets] = useState({ fleet: 0, requests: 0, dispatches: 0, trips: 0 });
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [createRequestOpen, setCreateRequestOpen] = useState(false);
  const [createAmbulanceOpen, setCreateAmbulanceOpen] = useState(false);
  const [checkAmbulanceId, setCheckAmbulanceId] = useState('');
  const [handoverTripId, setHandoverTripId] = useState('');
  const [handovers, setHandovers] = useState<Handover[]>([]);
  const [handoverError, setHandoverError] = useState('');
  const [patientSearch, setPatientSearch] = useState('');
  const [patientOptions, setPatientOptions] = useState<PatientOption[]>([]);
  const [patientSelected, setPatientSelected] = useState<PatientOption | null>(null);
  const [patientError, setPatientError] = useState('');
  const [dispatchAmbulance, setDispatchAmbulance] = useState<Record<string, string>>({});
  const [crewAmbulanceId, setCrewAmbulanceId] = useState('');
  const [requestView, setRequestView] = useState<'open' | 'today' | 'all'>('open');
  const [nowMs, setNowMs] = useState(0);
  useEffect(() => { const tick = () => setNowMs(Date.now()); const first = window.setTimeout(tick, 0); const timer = window.setInterval(tick, 60_000); return () => { window.clearTimeout(first); window.clearInterval(timer); }; }, []);
  const [crew, setCrew] = useState<CrewMember[]>([]);
  const [crewError, setCrewError] = useState('');
  const [staffSearch, setStaffSearch] = useState('');
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [staffSelected, setStaffSelected] = useState<StaffOption | null>(null);
  const [staffError, setStaffError] = useState('');

  const permissions = useMemo(() => new Set(session?.context.permissions ?? []), [session?.context.permissions]);
  const canRead = permissions.has('ambulance.read');
  const canCreate = permissions.has('ambulance.create');
  const canUpdate = permissions.has('ambulance.update');
  // Driver work (owner decision 2026-11-25): trips, times, fuel, daily checks — not dispatch.
  const canTrip = canUpdate || permissions.has('ambulance.trip');

  useEffect(() => {
    if (!session?.token || !session.context.organizationId) return;
    const controller = new AbortController();
    setFacilityState('loading');
    void getFacilities(session.token, session.context.organizationId, controller.signal).then((rows) => {
      if (controller.signal.aborted) return;
      setFacilities(rows);
      setFacilityState(rows.length ? 'ready' : 'restricted');
      setFacilityId((current) => rows.some((row) => row.id === current) ? current : rows[0]?.id ?? '');
      setFacilityError('');
    }).catch((error) => {
      if (controller.signal.aborted) return;
      const apiError = error instanceof TransportApiError ? error : null;
      setFacilityState(apiError?.status === 403 ? 'restricted' : 'error');
      setFacilityError(error instanceof Error ? error.message : 'Facility access could not be loaded.');
    });
    return () => controller.abort();
  }, [session?.context.organizationId, session?.token, reloadKey]);

  const loadBoard = useCallback(async (signal?: AbortSignal) => {
    if (!session?.token || !session.context.organizationId || !facilityId) return;
    if (!canRead) {
      setFleet((state) => ({ ...state, state: 'restricted' }));
      setRequests((state) => ({ ...state, state: 'restricted' }));
      setDispatches((state) => ({ ...state, state: 'restricted' }));
      setTrips((state) => ({ ...state, state: 'restricted' }));
      return;
    }
    const setLoading = <T,>(set: React.Dispatch<React.SetStateAction<Resource<T>>>) => set((previous) => ({ ...previous, state: 'loading', error: '' }));
    setLoading(setFleet); setLoading(setRequests); setLoading(setDispatches); setLoading(setTrips);
    const load = async <T,>(label: string, getter: (token: string, organizationId: string, selectedFacility: string, offset: number, signal?: AbortSignal) => Promise<Page<T>>, setter: React.Dispatch<React.SetStateAction<Resource<T>>>, offset: number) => {
      try {
        const result = await getter(session.token!, session.context.organizationId, facilityId, offset, signal);
        if (!signal?.aborted) setter({ data: result.rows, total: result.total, limit: result.limit, page: result.page, totalPages: result.totalPages, state: 'ready', error: '' });
      } catch (error) {
        if (signal?.aborted) return;
        const apiError = error instanceof TransportApiError ? error : null;
        setter((previous) => ({ ...previous, state: apiError?.status === 403 ? 'restricted' : 'error', error: error instanceof Error ? error.message : `${label} could not be loaded.` }));
      }
    };
    await Promise.all([
      load('ambulance fleet', getAmbulances, setFleet, offsets.fleet),
      load('transport requests', getRequests, setRequests, offsets.requests),
      load('dispatches', getDispatches, setDispatches, offsets.dispatches),
      load('transport trips', getTrips, setTrips, offsets.trips),
    ]);
  }, [canRead, facilityId, offsets, session?.context.organizationId, session?.token]);

  useEffect(() => {
    const controller = new AbortController();
    void loadBoard(controller.signal);
    return () => controller.abort();
  }, [loadBoard, reloadKey]);

  useEffect(() => {
    if (!createRequestOpen || !facilityId || !session?.token || !canCreate || patientSearch.trim().length < 2) {
      setPatientOptions([]); setPatientError(''); return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchPatients(session.token!, session.context.organizationId, facilityId, patientSearch, controller.signal)
        .then(setPatientOptions).catch((error) => { if (!controller.signal.aborted) { setPatientOptions([]); setPatientError(error instanceof Error ? error.message : 'Patient search failed.'); } });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [canCreate, createRequestOpen, facilityId, patientSearch, session?.context.organizationId, session?.token]);

  useEffect(() => {
    if (!crewAmbulanceId || !session?.token) { setCrew([]); return; }
    const controller = new AbortController();
    void getCrew(session.token, session.context.organizationId, crewAmbulanceId, controller.signal)
      .then((rows) => { if (!controller.signal.aborted) { setCrew(rows); setCrewError(''); } })
      .catch((error) => { if (!controller.signal.aborted) setCrewError(error instanceof Error ? error.message : 'Crew assignments could not be loaded.'); });
    return () => controller.abort();
  }, [crewAmbulanceId, reloadKey, session?.context.organizationId, session?.token]);

  useEffect(() => {
    if (!facilityId || !session?.token || !canUpdate || staffSearch.trim().length < 2 || !crewAmbulanceId) { setStaffOptions([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchStaff(session.token!, session.context.organizationId, facilityId, staffSearch, controller.signal)
        .then(setStaffOptions).catch((error) => { if (!controller.signal.aborted) { setStaffOptions([]); setStaffError(error instanceof Error ? error.message : 'Staff search failed.'); } });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [canUpdate, crewAmbulanceId, facilityId, session?.context.organizationId, session?.token, staffSearch]);

  useEffect(() => {
    if (!handoverTripId || !session?.token) { setHandovers([]); setHandoverError(''); return; }
    const controller = new AbortController();
    void getHandovers(session.token, session.context.organizationId, handoverTripId, controller.signal)
      .then((rows) => { if (!controller.signal.aborted) { setHandovers(rows); setHandoverError(''); } })
      .catch((error) => { if (!controller.signal.aborted) { setHandovers([]); setHandoverError(error instanceof Error ? error.message : 'Handover records could not be loaded.'); } });
    return () => controller.abort();
  }, [handoverTripId, reloadKey, session?.context.organizationId, session?.token]);

  const refresh = () => { setReloadKey((value) => value + 1); };

  const dispatchSelected = (request: TransportRequest) => {
    const ambulance = fleet.data.find((item) => item.id === dispatchAmbulance[request.id]);
    if (!session || !ambulance) return Promise.reject(new Error('Select an available ambulance from the current fleet list.'));
    return dispatchRequest(session.token, session.context.organizationId, request.id, {
      ambulanceId: ambulance.id, expectedVersion: request.version, ambulanceExpectedVersion: ambulance.version,
    });
  };

  const cancelSelected = (request: TransportRequest, reason: string) => {
    if (!session) return Promise.reject(new Error('Your session has expired. Sign in again.'));
    return cancelRequest(session.token, session.context.organizationId, request.id, reason, request.version);
  };

  const updateTrip = (trip: Trip, action: string) => {
    if (!session) return Promise.reject(new Error('Your session has expired. Sign in again.'));
    return actOnTrip(session.token, session.context.organizationId, trip.id, action, trip.version);
  };

  const createTripHandover = (trip: Trip, body: Record<string, unknown>) => {
    if (!session) return Promise.reject(new Error('Your session has expired. Sign in again.'));
    return createHandover(session.token, session.context.organizationId, trip.id, { ...body, expectedTripVersion: trip.version });
  };

  const acknowledgeTripHandover = (handover: Handover) => {
    if (!session) return Promise.reject(new Error('Your session has expired. Sign in again.'));
    return acknowledgeHandover(session.token, session.context.organizationId, handover.tripId, handover.id, handover.version);
  };

  async function runMutation(label: string, work: () => Promise<unknown>) {
    if (pendingRef.current) return;
    pendingRef.current = true; setPending(true); setFeedback(null);
    try {
      await work();
      setFeedback({ type: 'success', message: `${label} saved.` });
      refresh();
    } catch (error) {
      if (error instanceof TransportApiError && error.status === 409) {
        setFeedback({ type: 'conflict', message: 'This record changed or is no longer in the required state. The latest transport board is being refreshed; review it before taking another action.' });
        refresh();
      } else {
        setFeedback({ type: 'error', message: error instanceof Error ? error.message : `${label} failed.` });
      }
    } finally { pendingRef.current = false; setPending(false); }
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !facilityId || !canCreate || pendingRef.current) return;
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {
      facilityId, ...(patientSelected ? { patientId: patientSelected.id } : {}),
      reason: String(data.get('reason') ?? '').trim(), priority: String(data.get('priority') ?? '').trim() || undefined,
      transportType: String(data.get('transportType') ?? '').trim() || undefined,
      patientTransferId: String(data.get('patientTransferId') ?? '').trim() || undefined,
      pickupLocation: String(data.get('pickupLocation') ?? '').trim() || undefined,
      destinationLocation: String(data.get('destinationLocation') ?? '').trim() || undefined,
      clinicalInformation: String(data.get('clinicalInformation') ?? '').trim() || undefined,
      oxygenRequired: data.get('oxygenRequired') === 'on', ventilatorRequired: data.get('ventilatorRequired') === 'on',
      medicalEscortRequired: data.get('medicalEscortRequired') === 'on',
      callerName: String(data.get('callerName') ?? '').trim() || undefined,
      callerPhone: String(data.get('callerPhone') ?? '').trim() || undefined,
    };
    await runMutation('Transport request', async () => {
      await createRequest(session.token, session.context.organizationId, body);
      setCreateRequestOpen(false); setPatientSelected(null); setPatientSearch('');
    });
  }

  async function submitAmbulance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !facilityId || !canCreate || pendingRef.current) return;
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {
      facilityId, ambulanceCode: String(data.get('ambulanceCode') ?? '').trim(),
      registrationNumber: String(data.get('registrationNumber') ?? '').trim() || undefined,
      vehicleType: String(data.get('vehicleType') ?? '').trim() || undefined,
      oxygenAvailable: data.get('oxygenAvailable') === 'on', ventilatorAvailable: data.get('ventilatorAvailable') === 'on',
      cardiacMonitorAvailable: data.get('cardiacMonitorAvailable') === 'on', defibrillatorAvailable: data.get('defibrillatorAvailable') === 'on',
    };
    await runMutation('Ambulance record', async () => { await createAmbulance(session.token, session.context.organizationId, body); setCreateAmbulanceOpen(false); });
  }

  const selectedFacility = facilities.find((facility) => facility.id === facilityId);
  const loadedRequests = requests.data;
  const requested = loadedRequests.filter((row) => row.status === 'requested');
  const activeTripRows = trips.data.filter((trip) => trip.status !== 'completed' && trip.status !== 'cancelled');
  // ?open=<id>: an active trip opens "Active trips", a waiting request "Requests", anything else "History".
  useEffect(() => {
    if (!focusId || (!trips.data.length && !requests.data.length)) return;
    const trip = trips.data.find((t) => t.id === focusId || t.requestId === focusId);
    const request = requests.data.find((r) => r.id === focusId);
    setTab(trip && trip.status !== 'completed' && trip.status !== 'cancelled' ? 'active' : request && (request.status === 'requested' || request.status === 'assigned') ? 'requests' : 'history');
    const timer = setTimeout(() => {
      const el = document.querySelector(`[data-record-id="${focusId}"], [data-request-id="${focusId}"]`);
      el?.scrollIntoView({ block: 'center' }); el?.classList.add('ring-4', 'ring-emerald-400');
    }, 300);
    return () => clearTimeout(timer);
  }, [focusId, trips.data, requests.data]);
  const historyTripRows = trips.data.filter((trip) => trip.status === 'completed' || trip.status === 'cancelled');
  const loadedLabels = [fleet, requests, dispatches, trips].map((resource) => `${resource.data.length}/${resource.total}`);
  const tabs: { id: Tab; label: string }[] = [
    { id: 'overview', label: 'Overview' }, { id: 'fleet', label: 'Fleet' }, { id: 'requests', label: 'Requests' },
    { id: 'active', label: 'Active trips' }, { id: 'history', label: 'History' },
  ];

  if (!session) return <DsPage area="auto" aria-busy="true" className="p-6"><p role="status" className="text-sm text-slate-600">Loading your secure transport workspace…</p></DsPage>;

  return <DsPage area="clinical" className="mx-auto max-w-[1500px] space-y-5 p-4 sm:p-6 lg:p-8">
    <DsPageHeader title="Ambulance & Transport" description="Coordinate the local fleet, incoming transport requests, dispatches, and trip milestones." icon="ambulance" actions={<><div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="transport-facility">Facility</label>
        <select id="transport-facility" value={facilityId} disabled={facilityState !== 'ready'} onChange={(event) => { setFacilityId(event.target.value); setOffsets({ fleet: 0, requests: 0, dispatches: 0, trips: 0 }); setFeedback(null); }} className="min-h-10 min-w-48 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-100">
          {facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name ?? facility.code ?? facility.id}</option>)}
        </select>
        <button type="button" onClick={refresh} disabled={fleet.state === 'loading' || !facilityId} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary"><Icon name="clock" size={16}/>Refresh</button>
        {canCreate && <button type="button" onClick={() => { setCreateRequestOpen((open) => !open); setCreateAmbulanceOpen(false); setFeedback(null); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-sky-700 px-3 text-sm font-semibold text-white hover:bg-sky-800 btn-tone btn-confirm"><Icon name="plus" size={16}/>New request</button>}
      </div></>} />

    {facilityState === 'loading' && <p className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600" role="status">Loading permitted facilities…</p>}
    {facilityState === 'error' && <ErrorMessage message={facilityError || 'Facility access could not be loaded.'} retry={refresh}/>}
    {facilityState === 'restricted' && <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950" role="status"><h2 className="font-semibold">Transport access is restricted</h2><p className="mt-1">Your account has no facility-scoped ambulance read permission. Ask an administrator to grant ambulance.read for a facility.</p></div>}
    {!canRead && facilityState === 'ready' && <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950" role="status"><h2 className="font-semibold">Transport data is restricted</h2><p className="mt-1">The Ambulance workspace requires ambulance.read. Data is not loaded without that permission.</p></div>}

    {facilityId && canRead && <>
      <nav className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Transport workspace sections">{tabs.map((item) => <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)} className={`min-h-10 shrink-0 rounded-lg px-3 text-sm font-semibold ${tab === item.id ? 'bg-sky-700 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>{item.label}</button>)}</nav>
      {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${feedback.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : feedback.type === 'conflict' ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-rose-200 bg-rose-50 text-rose-900'}`} role={feedback.type === 'error' || feedback.type === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}
      {createRequestOpen && canCreate && <Panel title="Create transport request" description={`New request in ${selectedFacility?.name ?? 'the selected facility'}. The authenticated staff member is recorded by the server.`}>
        <form onSubmit={(event) => void submitRequest(event)} className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <label className="grid gap-1 text-xs font-medium text-slate-700 md:col-span-2"><span>Patient search <span className="font-normal text-slate-500">(optional)</span></span><input value={patientSelected ? `${patientSelected.displayName ?? patientSelected.medicalRecordNumber} · ${patientSelected.medicalRecordNumber ?? shortId(patientSelected.id)}` : patientSearch} onChange={(event) => { setPatientSelected(null); setPatientSearch(event.target.value); }} placeholder="Search name, phone or MRN" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/>
            {patientOptions.length > 0 && !patientSelected && <span className="grid overflow-hidden rounded-lg border border-slate-200">{patientOptions.map((patient) => <button key={patient.id} type="button" onClick={() => { setPatientSelected(patient); setPatientOptions([]); }} className="flex min-h-10 justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left text-sm last:border-b-0 hover:bg-sky-50"><span>{patient.displayName ?? 'Unnamed patient'}</span><span className="font-mono text-xs text-slate-500">{patient.medicalRecordNumber ?? shortId(patient.id)}</span></button>)}</span>}
            {patientError && <span className="text-xs text-rose-700">{patientError}</span>}{patientSelected && <span className="text-xs text-emerald-700">Selected: {patientSelected.displayName} · {patientSelected.medicalRecordNumber}</span>}
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Reason *</span><input name="reason" required maxLength={5000} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/></label>
          <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Priority</span><select name="priority" defaultValue="routine" className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="emergency">Emergency</option></select></label>
          <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Transport type</span><input name="transportType" maxLength={50} placeholder="Interfacility, emergency…" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/></label>
          <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Shared patient transfer ID <span className="font-normal text-slate-500">(optional)</span></span><input name="patientTransferId" inputMode="text" placeholder="Link an accepted patient transfer" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/><span className="text-xs font-normal text-slate-500">When linked, advance the patient transfer through its existing workflow before each matching ambulance trip milestone.</span></label>
          <label className="grid gap-1 text-sm font-semibold text-slate-700"><span>Caller name</span><input name="callerName" maxLength={160} placeholder="Who is calling? e.g. Hodan Ali (sister)" className="min-h-11 rounded-lg border border-slate-300 px-3 text-base"/></label>
          <label className="grid gap-1 text-sm font-semibold text-slate-700"><span>Caller phone</span><input name="callerPhone" type="tel" maxLength={30} pattern="\+?[0-9() .\-]{7,30}" placeholder="+252 63 412 3456" className="min-h-11 rounded-lg border border-slate-300 px-3 text-base"/></label>
          <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Pickup location</span><input name="pickupLocation" maxLength={500} placeholder="Address or landmark" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/></label>
          <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Destination</span><input name="destinationLocation" maxLength={500} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/></label>
          <label className="grid gap-1 text-xs font-medium text-slate-700 md:col-span-2"><span>Clinical information</span><textarea name="clinicalInformation" rows={2} maxLength={10000} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/></label>
          <div className="flex flex-wrap gap-x-5 gap-y-2 md:col-span-2 xl:col-span-3">{[['oxygenRequired','Oxygen required'],['ventilatorRequired','Ventilator required'],['medicalEscortRequired','Medical escort required']].map(([name,label]) => <label key={name} className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name={name} className="size-4 rounded border-slate-300 text-sky-700"/>{label}</label>)}</div>
          <div className="flex justify-end gap-2 md:col-span-2 xl:col-span-3"><button type="button" disabled={pending} onClick={() => { setCreateRequestOpen(false); setPatientSelected(null); setPatientSearch(''); }} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 btn-tone btn-secondary">Close</button><button type="submit" disabled={pending || !canCreate} className="min-h-10 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{pending ? 'Saving…' : 'Create request'}</button></div>
        </form>
      </Panel>}

      {tab === 'overview' && <>
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Stat label="Available ambulances" value={fleet.data.filter((item)=>item.isActive&&item.status==='available'&&!item.currentDispatchId).length}/>
          <Stat label="Requests awaiting dispatch" value={requests.data.filter((row) => row.status === 'requested').length}/>
          <Stat label="Active dispatches" value={dispatches.data.filter((row) => row.status === 'assigned' || row.status === 'dispatched').length}/>
          <Stat label="Active trips" value={activeTripRows.length}/>
        </section>
        <Panel title="Current operational work" description="What is happening now.">
          <div className="grid gap-4 xl:grid-cols-2">
            <section><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Requests awaiting dispatch</h3>{requested.length ? <div className="space-y-2">{requested.slice(0,5).map((request) => <RequestCard key={request.id} request={request} ambulances={fleet.data} nowMs={nowMs} onManageCrew={canUpdate ? setCrewAmbulanceId : undefined} canUpdate={canUpdate} pending={pending} selectedAmbulanceId={dispatchAmbulance[request.id] ?? ''} setSelectedAmbulance={(id) => setDispatchAmbulance((previous) => ({ ...previous,[request.id]:id }))} onDispatch={() => void runMutation('Dispatch', () => dispatchSelected(request))} onCancel={(reason) => void runMutation('Request cancellation', () => cancelSelected(request, reason))}/>)}</div> : <Empty label="No request is awaiting dispatch."/>}</section>
            <section><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Active trips</h3>{activeTripRows.length ? <div className="space-y-2">{activeTripRows.slice(0,5).map((trip) => <TripCard key={trip.id} trip={trip} canUpdate={canTrip} pending={pending} onAction={(action) => void runMutation('Trip update', () => updateTrip(trip, action))} onOpenHandover={() => setHandoverTripId(trip.id)}/>)}</div> : <Empty label="No active trip is loaded."/>}</section>
          </div>
        </Panel>
        <FleetBoard resource={fleet} canUpdate={canUpdate} canRecordCheck={canTrip} onRetry={refresh} onOpenCrew={setCrewAmbulanceId} onRecordCheck={(ambulance) => setCheckAmbulanceId(ambulance.id)} onOffset={(offset) => setOffsets((state) => ({ ...state, fleet: offset }))} onSetStatus={(ambulance,status) => session && void runMutation('Ambulance status update', () => updateAmbulance(session.token,session.context.organizationId,ambulance.id,{status,expectedVersion:ambulance.version}))}/>
      </>}

      {tab === 'fleet' && <div className="space-y-4">
        <div className="flex flex-wrap justify-end gap-2">{canCreate && <button type="button" onClick={() => setCreateAmbulanceOpen((open) => !open)} className="min-h-9 rounded-lg bg-sky-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">{createAmbulanceOpen ? 'Close fleet form' : 'Add ambulance'}</button>}</div>
        {createAmbulanceOpen && canCreate && <Panel title="Add ambulance" description="Creates a facility-owned ambulance using the existing fleet fields."><form onSubmit={(event) => void submitAmbulance(event)} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><label className="grid gap-1 text-xs font-medium text-slate-700">Ambulance code<input name="ambulanceCode" required maxLength={100} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/></label><label className="grid gap-1 text-xs font-medium text-slate-700">Registration number<input name="registrationNumber" maxLength={100} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/></label><label className="grid gap-1 text-xs font-medium text-slate-700">Vehicle type<input name="vehicleType" maxLength={50} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/></label><div className="flex flex-wrap gap-3 sm:col-span-2 xl:col-span-4">{[['oxygenAvailable','Oxygen'],['ventilatorAvailable','Ventilator'],['cardiacMonitorAvailable','Cardiac monitor'],['defibrillatorAvailable','Defibrillator']].map(([name,label])=><label key={name} className="flex items-center gap-2 text-sm"><input type="checkbox" name={name}/>{label}</label>)}</div><div className="flex justify-end sm:col-span-2 xl:col-span-4"><button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{pending?'Saving…':'Save ambulance'}</button></div></form></Panel>}
        {session && fleet.data.length > 0 && <AmbulanceLogs token={session.token} organizationId={session.context.organizationId} ambulances={fleet.data} canUpdate={canTrip} />}
        <FleetBoard resource={fleet} canUpdate={canUpdate} canRecordCheck={canTrip} onRetry={refresh} onOpenCrew={setCrewAmbulanceId} onRecordCheck={(ambulance) => setCheckAmbulanceId(ambulance.id)} onOffset={(offset) => setOffsets((state) => ({ ...state, fleet: offset }))} onSetStatus={(ambulance,status) => session && void runMutation('Ambulance status update', () => updateAmbulance(session.token,session.context.organizationId,ambulance.id,{status,expectedVersion:ambulance.version}))}/>
      </div>}

      {tab === 'requests' && <Panel title="Transport requests" description={plural(requests.total, 'request', 'requests')} action={canCreate && <button type="button" onClick={() => setCreateRequestOpen((open)=>!open)} className="min-h-9 rounded-lg bg-sky-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">New request</button>}>
        {/* Note 114: Open / Today / All, so old requests do not fill the list. */}
        <div role="group" aria-label="Which requests" className="mb-3 flex flex-wrap gap-2">{(['open','today','all'] as const).map((v)=><button key={v} type="button" aria-pressed={requestView===v} onClick={()=>setRequestView(v)} className={`min-h-9 rounded-full border px-4 text-xs font-semibold ${requestView===v?'border-sky-700 bg-sky-700 text-white':'border-slate-300 bg-white text-slate-700'}`}>{v==='open'?'Open':v==='today'?'Today':'All'}</button>)}</div>
        <StateMessage resource={requests} label="transport requests" retry={refresh}/>
        {requests.data.length>0?<div className="grid gap-3 xl:grid-cols-2">{requests.data.filter((request)=>requestView==='all'||(requestView==='today'?hospitalDay(request.requestedAt)===hospitalDay(new Date().toISOString()):!['completed','cancelled','closed'].includes(request.status))).map((request)=><RequestCard key={request.id} request={request} ambulances={fleet.data} nowMs={nowMs} onManageCrew={canUpdate ? setCrewAmbulanceId : undefined} canUpdate={canUpdate} pending={pending} selectedAmbulanceId={dispatchAmbulance[request.id]??''} setSelectedAmbulance={(id)=>setDispatchAmbulance((previous)=>({...previous,[request.id]:id}))} onDispatch={()=>void runMutation('Dispatch',()=>dispatchSelected(request))} onCancel={(reason)=>void runMutation('Request cancellation',()=>cancelSelected(request,reason))}/>)}</div>:requests.state==='ready'&&<Empty label="No transport requests are recorded for this facility."/>}
        <Pager resource={requests} onOffset={(offset)=>setOffsets((state)=>({...state,requests:offset}))}/>
      </Panel>}

      {tab === 'active' && <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Assigned and active dispatches" description={plural(dispatches.total, 'dispatch', 'dispatches')}>
          <StateMessage resource={dispatches} label="dispatches" retry={refresh}/>
          {dispatches.data.filter((dispatch)=>dispatch.status==='assigned'||dispatch.status==='dispatched').length > 0
            ? <div className="space-y-3">{dispatches.data.filter((dispatch)=>dispatch.status==='assigned'||dispatch.status==='dispatched').map((dispatch)=><DispatchCard key={dispatch.id} dispatch={dispatch}/>)}</div>
            : dispatches.state==='ready' && <Empty label="No active dispatch is loaded."/>}
          <Pager resource={dispatches} onOffset={(offset)=>setOffsets((state)=>({...state,dispatches:offset}))}/>
        </Panel>
        <Panel title="Active trips" description={plural(activeTripRows.length, 'active trip', 'active trips')}>
          <StateMessage resource={trips} label="transport trips" retry={refresh}/>
          {activeTripRows.length > 0
            ? <div className="space-y-3">{activeTripRows.map((trip)=><TripCard key={trip.id} trip={trip} canUpdate={canTrip} pending={pending} onAction={(action)=>void runMutation('Trip update',()=>updateTrip(trip,action))} onOpenHandover={()=>setHandoverTripId(trip.id)}/>)}</div>
            : trips.state==='ready' && <Empty label="No active trip is loaded."/>}
          <Pager resource={trips} onOffset={(offset)=>setOffsets((state)=>({...state,trips:offset}))}/>
        </Panel>
      </div>}

      {tab === 'history' && <Panel title="Completed and cancelled work" description={plural(trips.total, 'trip', 'trips')}><StateMessage resource={trips} label="trip history" retry={refresh}/>{historyTripRows.length?<div className="grid gap-3 xl:grid-cols-2">{historyTripRows.map((trip)=><TripCard key={trip.id} trip={trip} canUpdate={canTrip} pending={pending} onAction={()=>{}} onOpenHandover={()=>setHandoverTripId(trip.id)}/>)}</div>:trips.state==='ready'&&<Empty label="No completed trip is loaded."/>}<Pager resource={trips} onOffset={(offset)=>setOffsets((state)=>({...state,trips:offset}))}/></Panel>}
    </>}

    {crewAmbulanceId && canUpdate && <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-4" role="presentation" onMouseDown={(event)=>{if(event.target===event.currentTarget)setCrewAmbulanceId('');}}><section role="dialog" aria-modal="true" aria-labelledby="crew-dialog-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl sm:p-6"><header className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-sky-700">Fleet assignment</p><h2 id="crew-dialog-title" className="mt-1 text-lg font-semibold text-slate-950">Ambulance crew</h2><p className="mt-1 text-xs text-slate-500">{fleet.data.find((item)=>item.id===crewAmbulanceId)?.ambulanceCode}</p></div><button type="button" onClick={()=>setCrewAmbulanceId('')} className="rounded-lg border border-slate-200 px-3 py-2 text-sm btn-tone btn-secondary">Close</button></header>
      {crewError&&<p role="alert" className="mt-4 rounded bg-rose-50 p-3 text-sm text-rose-800">{crewError}</p>}
      <div className="mt-4 space-y-2">{crew.filter((item)=>!item.assignedUntil).map((item)=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3"><div><p className="text-sm font-semibold text-slate-800">{item.staffName??'Staff member'} {item.isLead&&<span className="ml-1 rounded bg-sky-50 px-2 py-0.5 text-xs text-sky-800">Lead</span>}</p><p className="text-xs text-slate-500">{item.role}{item.title?` · ${item.title}`:''}{item.employeeNumber?` · ${item.employeeNumber}`:''}</p><p className="text-xs text-slate-600">{item.phone?<a href={`tel:${item.phone.replace(/[^+\d]/g,'')}`} className="font-semibold text-sky-800 underline">{item.phone}</a>:'No phone recorded'}{' · '}{item.licenseNumber?`Licence ${item.licenseNumber}`:'No licence recorded'}{item.licenseExpiryDate&&<span className={new Date(item.licenseExpiryDate)<new Date()?' font-bold text-rose-700':''}>{` (expires ${item.licenseExpiryDate.slice(0,10)}${new Date(item.licenseExpiryDate)<new Date()?' — EXPIRED':''})`}</span>}</p><p className="text-xs font-semibold text-emerald-700">{item.onDuty?'On duty with this ambulance':'Off duty'}</p></div><button type="button" disabled={pending} onClick={()=>{const ambulance=fleet.data.find((row)=>row.id===crewAmbulanceId);if(ambulance)void runMutation('Crew release',()=>endCrew(session.token,session.context.organizationId,item.id,item.version,ambulance.version));}} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50">End assignment</button></div>)}{crew.filter((item)=>!item.assignedUntil).length===0&&!crewError&&<Empty label="No active crew assignment."/>}</div>
      <form className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2" onSubmit={(event)=>{event.preventDefault();if(!session||!staffSelected)return;const ambulance=fleet.data.find((row)=>row.id===crewAmbulanceId);if(!ambulance)return;const data=new FormData(event.currentTarget);void runMutation('Crew assignment',async()=>{await assignCrew(session.token,session.context.organizationId,crewAmbulanceId,{expectedVersion:ambulance.version,staffId:staffSelected.id,role:String(data.get('role')??'').trim(),isLead:data.get('isLead')==='on'});setStaffSelected(null);setStaffSearch('');});}}>
        <label className="grid gap-1 text-xs font-medium text-slate-700 sm:col-span-2">Staff search<input value={staffSelected?`${staffSelected.displayName??'Staff'} · ${staffSelected.employeeNumber??shortId(staffSelected.id)}`:staffSearch} onChange={(event)=>{setStaffSelected(null);setStaffSearch(event.target.value);setStaffError('');}} placeholder="Name or employee number" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/>{staffOptions.length>0&&!staffSelected&&<span className="grid max-h-36 overflow-auto rounded border border-slate-200">{staffOptions.map((staff)=><button key={staff.id} type="button" onClick={()=>{setStaffSelected(staff);setStaffOptions([]);}} className="flex justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left text-sm last:border-b-0 hover:bg-sky-50"><span>{staff.displayName??'Staff member'}</span><span className="text-xs text-slate-500">{staff.employeeNumber??shortId(staff.id)}</span></button>)}</span>}{staffError&&<span className="text-xs text-rose-700">{staffError}</span>}</label>
        <label className="grid gap-1 text-xs font-medium text-slate-700">Crew role<input name="role" required maxLength={60} placeholder="Driver, paramedic…" className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"/></label><label className="flex items-center gap-2 self-end pb-3 text-sm"><input type="checkbox" name="isLead"/>Lead crew member</label><button disabled={pending||!staffSelected} type="submit" className="min-h-10 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-2 btn-tone btn-confirm">{pending?'Saving…':'Assign crew member'}</button>
      </form></section></div>}

    {checkAmbulanceId && canTrip && (() => {
      const ambulance = fleet.data.find((row) => row.id === checkAmbulanceId);
      if (!ambulance) return null;
      return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-4" role="presentation" onMouseDown={(event)=>{if(event.target===event.currentTarget)setCheckAmbulanceId('');}}><section role="dialog" aria-modal="true" aria-labelledby="check-dialog-title" className="w-full max-w-xl rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl sm:p-6"><header className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-sky-700">Vehicle readiness</p><h2 id="check-dialog-title" className="mt-1 text-lg font-semibold text-slate-950">Record ambulance check</h2><p className="mt-1 text-xs text-slate-500">{ambulance.ambulanceCode}; an active dispatch remains in its current state if a check fails.</p></div><button type="button" onClick={()=>setCheckAmbulanceId('')} className="rounded-lg border border-slate-200 px-3 py-2 text-sm btn-tone btn-secondary">Close</button></header><form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(event)=>{event.preventDefault();if(!session)return;const data=new FormData(event.currentTarget);void runMutation('Vehicle check',async()=>{await recordCheck(session.token,session.context.organizationId,ambulance.id,{expectedVersion:ambulance.version,checkType:'pre_departure',passed:data.get('passed')==='true',overallStatus:data.get('passed')==='true'?'passed':'failed',problemsFound:String(data.get('problemsFound')??'').trim()||undefined,notes:String(data.get('notes')??'').trim()||undefined});setCheckAmbulanceId('');});}}><label className="grid gap-1 text-xs font-medium text-slate-700 sm:col-span-2"><span>Check result</span><select name="passed" defaultValue="true" className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"><option value="true">Passed</option><option value="false">Failed</option></select></label><label className="grid gap-1 text-xs font-medium text-slate-700 sm:col-span-2"><span>Problems found</span><textarea name="problemsFound" rows={2} maxLength={5000} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs font-medium text-slate-700 sm:col-span-2"><span>Notes</span><textarea name="notes" rows={2} maxLength={5000} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"/></label><div className="flex justify-end gap-2 sm:col-span-2"><button type="button" onClick={()=>setCheckAmbulanceId('')} className="min-h-9 rounded border border-slate-300 px-3 text-sm btn-tone btn-danger">Cancel</button><button type="submit" disabled={pending} className="min-h-9 rounded bg-sky-700 px-3 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Save check</button></div></form></section></div>;
    })()}

    {handoverTripId && canRead && (() => {
      const trip = trips.data.find((row) => row.id === handoverTripId);
      if (!trip) return null;
      return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-4" role="presentation" onMouseDown={(event)=>{if(event.target===event.currentTarget)setHandoverTripId('');}}><section role="dialog" aria-modal="true" aria-labelledby="handover-dialog-title" className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl sm:p-6"><header className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-sky-700">Patient transfer handover</p><h2 id="handover-dialog-title" className="mt-1 text-lg font-semibold text-slate-950">{trip.requestNumber} · {trip.ambulanceCode}</h2><p className="mt-1 text-xs text-slate-500">Receiver acknowledgement is recorded in the existing handover fields. Completion requires it only when configured by deployment policy.</p></div><button type="button" onClick={()=>setHandoverTripId('')} className="rounded-lg border border-slate-200 px-3 py-2 text-sm btn-tone btn-secondary">Close</button></header>
        {handoverError&&<p role="alert" className="mt-4 rounded bg-rose-50 p-3 text-sm text-rose-800">{handoverError}</p>}
        <div className="mt-4 space-y-2">{handovers.map((handover)=><article key={handover.id} className="rounded-lg border border-slate-200 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold text-slate-800">Handover · {dateTime(handover.handoverDatetime)}</p><p className="text-xs text-slate-500">{handover.clinicalSummary??handover.condition??'No summary recorded'} · {handover.acknowledgement?`Acknowledged by ${handover.receivedBy??'receiver'}`:'Awaiting acknowledgement'}</p></div>{canUpdate&&!handover.acknowledgement&&<button type="button" disabled={pending} onClick={()=>void runMutation('Handover acknowledgement',()=>acknowledgeTripHandover(handover))} className="min-h-8 rounded bg-sky-700 px-3 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Acknowledge receipt</button>}</div>{handover.pendingActions&&<p className="mt-2 text-xs text-slate-600">Pending actions: {handover.pendingActions}</p>}</article>)}</div>
        {canTrip&&trip.status==='arrived'&&<form className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2" onSubmit={(event)=>{event.preventDefault();const data=new FormData(event.currentTarget);const body:Record<string,unknown>={};for(const name of ['receivingDepartmentId','receivingFacilityId','clinicalSummary','condition','vitalSummary','medicationsGiven','interventions','devicesTransferred','pendingActions','documentsTransferred','notes']){const value=String(data.get(name)??'').trim();if(value)body[name]=value;}void runMutation('Patient handover',()=>createTripHandover(trip,body));}}>
          <FacilityDepartmentFields token={session?.token ?? ''} facilityName="receivingFacilityId" departmentName="receivingDepartmentId" facilityLabel="Receiving facility" departmentLabel="Receiving department" />
          {[["clinicalSummary","Clinical summary"],["condition","Condition"],["vitalSummary","Vital summary"],["medicationsGiven","Medications given"],["interventions","Interventions"],["devicesTransferred","Devices transferred"],["pendingActions","Pending actions"],["documentsTransferred","Documents transferred"],["notes","Notes"]].map(([name,label])=><label key={name} className="grid gap-1 text-xs font-medium text-slate-700"><span>{label}</span><textarea name={name} rows={2} maxLength={5000} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"/></label>)}
          <div className="flex justify-end sm:col-span-2"><button type="submit" disabled={pending} className="min-h-9 rounded bg-sky-700 px-3 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Record handover</button></div>
        </form>}
      </section></div>;
    })()}
  </DsPage>;
}

function Empty({ label }: { label: string }) { return <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500">{label}</p>; }

function RequestCard({ request, ambulances, canUpdate, pending, selectedAmbulanceId, setSelectedAmbulance, onDispatch, onCancel, onManageCrew, nowMs = 0 }: { nowMs?: number; request: TransportRequest; ambulances: Ambulance[]; canUpdate: boolean; pending: boolean; selectedAmbulanceId: string; setSelectedAmbulance: (id: string) => void; onDispatch: () => void; onCancel: (reason: string) => void; onManageCrew?: (ambulanceId: string) => void }) {
  const chosen = ambulances.find((a) => a.id === selectedAmbulanceId);
  // Note 114: a request waiting longer than its limit is flagged in red.
  const waitedMin = request.status === 'requested' && nowMs ? Math.floor((nowMs - new Date(request.requestedAt).valueOf()) / 60000) : 0;
  const overdue = waitedMin > (WAIT_LIMIT_MIN[String(request.priority ?? 'routine')] ?? WAIT_LIMIT_MIN.routine);
  const noCrew = chosen?.activeCrewCount === 0;
  const [cancelOpen,setCancelOpen]=useState(false);
  const available = ambulances.filter((item)=>item.isActive&&item.status==='available'&&!item.currentDispatchId&&(!request.oxygenRequired||item.oxygenAvailable)&&(!request.ventilatorRequired||item.ventilatorAvailable));
  // Note 113: the rail shows urgency at a glance (red: emergency or waiting too long, amber: urgent, blue: on its way).
  const rail = overdue || request.priority === 'emergency' ? 'bad' : request.priority === 'urgent' ? 'warn' : request.status === 'assigned' ? 'info' : 'neutral';
  return <article data-record-id={request.id} className="ds-case" data-rail={rail}><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold text-slate-900">{request.requestNumber} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold uppercase text-slate-600">{humanize(request.status)}</span></p><p className="mt-1 text-sm text-slate-700">{request.patientName??'Patient not linked'}{request.medicalRecordNumber?` · ${request.medicalRecordNumber}`:''}</p></div><span className="flex flex-wrap items-center gap-1.5">{overdue&&<span className="rounded-full bg-rose-700 px-2.5 py-1 text-xs font-bold text-white">Waiting {waitText(waitedMin)}</span>}<span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">{requestPriority(request.priority)}</span></span></div><p className="mt-2 text-sm text-slate-700">{request.reason}</p>{(request.callerName||request.callerPhone)&&<p className="mt-1 text-sm text-slate-800"><span className="font-semibold">Caller:</span> {request.callerName??'Name not given'}{request.callerPhone&&<> · <a href={`tel:${request.callerPhone.replace(/[^+\d]/g,'')}`} className="font-semibold text-sky-800 underline">{request.callerPhone}</a></>}{request.requestSource==='patient_app'&&<span className="ml-2 rounded bg-violet-100 px-1.5 py-0.5 text-xs font-bold text-violet-800">Patient app</span>}</p>}{request.pickupLatitude!==null&&request.pickupLongitude!==null&&<p className="mt-1 text-xs"><a href={`https://www.google.com/maps?q=${request.pickupLatitude},${request.pickupLongitude}`} target="_blank" rel="noreferrer" className="font-semibold text-sky-800 underline">Open pickup point on map</a></p>}<p className="mt-1 text-xs text-slate-500">{request.pickupLocation??'Pickup not recorded'} → {request.destinationLocation??'Destination not recorded'} · {dateTime(request.requestedAt)}</p><div className="mt-2 flex flex-wrap gap-1.5">{request.oxygenRequired&&<Tag>Oxygen</Tag>}{request.ventilatorRequired&&<Tag>Ventilator</Tag>}{request.medicalEscortRequired&&<Tag>Medical escort</Tag>}</div>
    {canUpdate&&request.status==='requested'&&<div className="mt-3 flex flex-col gap-2 sm:flex-row"><select aria-label={`Ambulance for ${request.requestNumber}`} value={selectedAmbulanceId} onChange={(event)=>setSelectedAmbulance(event.target.value)} className="min-h-9 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-xs"><option value="">Select available ambulance…</option>{available.map((ambulance)=><option key={ambulance.id} value={ambulance.id}>{ambulance.ambulanceCode} · {ambulance.registrationNumber??'No plate'}{ambulance.activeCrewCount===0?' · No crew':''}</option>)}</select><button type="button" disabled={pending||!selectedAmbulanceId} onClick={onDispatch} className="min-h-9 rounded-lg bg-sky-700 px-3 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Assign &amp; prepare trip</button></div>}
    {canUpdate&&request.status==='requested'&&noCrew&&<div role="note" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"><span>This ambulance has no crew yet. Add the driver as lead crew member first.</span>{onManageCrew&&<button type="button" onClick={()=>onManageCrew(selectedAmbulanceId)} className="min-h-8 rounded-lg border border-amber-400 bg-white px-3 font-semibold text-amber-950 btn-tone btn-secondary">Manage crew</button>}</div>}
    {request.status==='assigned'&&<p className="mt-3 rounded bg-sky-50 px-3 py-2 text-xs text-sky-900">Assigned to {request.ambulanceCode??'an ambulance'} · trip {humanize(request.tripStatus)}.</p>}
    {canUpdate&&(request.status==='requested'||request.status==='assigned')&&<div className="mt-3">{!cancelOpen?<button type="button" disabled={pending} onClick={()=>setCancelOpen(true)} className="min-h-8 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-danger">Cancel request</button>:<form onSubmit={(event)=>{event.preventDefault();const reason=String(new FormData(event.currentTarget).get('reason')??'').trim();if(reason.length)onCancel(reason);}} className="flex flex-col gap-2 sm:flex-row"><label className="sr-only" htmlFor={`cancel-${request.id}`}>Cancellation reason</label><input id={`cancel-${request.id}`} name="reason" required maxLength={2000} placeholder="Reason for cancellation" className="min-h-9 flex-1 rounded-lg border border-slate-300 px-3 text-xs"/><button type="submit" disabled={pending} className="min-h-9 rounded-lg bg-rose-700 px-3 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Confirm cancellation</button><button type="button" disabled={pending} onClick={()=>setCancelOpen(false)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700">Keep request</button></form>}</div>}
  </article>;
}

function Tag({ children }: { children: ReactNode }) { return <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">{children}</span>; }

function FleetBoard({ resource, canUpdate, canRecordCheck = canUpdate, onRetry, onOpenCrew, onSetStatus, onRecordCheck, onOffset }: { resource: Resource<Ambulance>; canUpdate: boolean; canRecordCheck?: boolean; onRetry: () => void; onOpenCrew: (id: string) => void; onSetStatus: (ambulance: Ambulance, status: string) => void; onRecordCheck: (ambulance: Ambulance) => void; onOffset: (offset: number) => void }) {
  return <Panel title="Ambulance fleet" description={plural(resource.total, 'ambulance', 'ambulances')} action={<button type="button" onClick={onRetry} className="min-h-8 rounded border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-secondary">Refresh</button>}>
    <StateMessage resource={resource} label="the ambulance fleet" retry={onRetry}/>
    {resource.data.length > 0 ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{resource.data.map((ambulance) => <article key={ambulance.id} className="min-w-0 rounded-lg border border-slate-200 p-4">
      <div className="flex items-start justify-between gap-2"><div><h3 className="font-semibold text-slate-900">{ambulance.ambulanceCode}</h3><p className="mt-0.5 text-xs text-slate-500">{ambulance.registrationNumber ?? 'Registration not recorded'} · {ambulance.vehicleType ?? 'Vehicle type not recorded'}</p></div><span className="flex flex-wrap gap-1.5">{ambulance.activeCrewCount !== undefined && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${ambulance.activeCrewCount ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{ambulance.activeCrewCount ? `Crew: ${ambulance.activeCrewCount}` : 'No crew'}</span>}<span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${ambulance.status === 'available' && ambulance.isActive ? 'bg-emerald-50 text-emerald-800' : ambulance.status === 'dispatched' ? 'bg-sky-50 text-sky-800' : 'bg-amber-50 text-amber-900'}`}>{ambulance.isActive ? humanize(ambulance.status) : 'Inactive'}</span></span></div>
      <p className="mt-3 text-xs text-slate-500">{ambulance.make ?? ''} {ambulance.model ?? ''} {ambulance.year ?? ''} {ambulance.capacity ? `· Capacity ${ambulance.capacity}` : ''}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">{ambulance.oxygenAvailable && <Tag>Oxygen</Tag>}{ambulance.ventilatorAvailable && <Tag>Ventilator</Tag>}{ambulance.cardiacMonitorAvailable && <Tag>Cardiac monitor</Tag>}{ambulance.defibrillatorAvailable && <Tag>Defibrillator</Tag>}{!ambulance.oxygenAvailable && !ambulance.ventilatorAvailable && !ambulance.cardiacMonitorAvailable && !ambulance.defibrillatorAvailable && <Tag>No equipment recorded</Tag>}</div>
      {ambulance.currentDispatchId && <p className="mt-3 rounded bg-sky-50 px-3 py-2 text-xs text-sky-900">Current work: {ambulance.currentRequestNumber ?? 'Trip in progress'} · {ambulance.currentPatientName ?? 'Patient not linked'} · {humanize(ambulance.currentTripStatus)}</p>}
      <div className="mt-4 flex flex-wrap gap-2">{canUpdate && <button type="button" onClick={() => onOpenCrew(ambulance.id)} className="min-h-8 rounded border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-view">Manage crew</button>}{canRecordCheck && <button type="button" onClick={() => onRecordCheck(ambulance)} className="min-h-8 rounded border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-confirm">Record check</button>}{canUpdate && ambulance.status !== 'dispatched' && <select aria-label={`Set ${ambulance.ambulanceCode} status`} value={ambulance.status} onChange={(event) => onSetStatus(ambulance, event.target.value)} className="min-h-8 min-w-32 rounded border border-slate-300 bg-white px-2 text-xs"><option value={ambulance.status}>{humanize(ambulance.status)} (current)</option>{(nextVehicleStatuses[ambulance.status] ?? []).map((status) => <option key={status} value={status}>{humanize(status)}</option>)}</select>}</div>
    </article>)}</div> : resource.state === 'ready' && <Empty label="No ambulance fleet records are available for this facility."/>}
    <Pager resource={resource} onOffset={onOffset}/>
  </Panel>;
}

function DispatchCard({ dispatch }: { dispatch: Dispatch }) { return <article className="rounded-lg border border-slate-200 p-3"><div className="flex flex-wrap justify-between gap-2"><p className="font-semibold text-slate-900">{shortNumber(dispatch.dispatchNumber)}</p><Tag>{humanize(dispatch.status)}</Tag></div><p className="mt-1 text-sm text-slate-700">{dispatch.patientName??'Patient not linked'} · {dispatch.ambulanceCode}</p><p className="mt-1 text-xs text-slate-500">Request {dispatch.requestNumber} · trip {humanize(dispatch.tripStatus)}</p></article>; }

function TripCard({ trip, canUpdate, pending, onAction, onOpenHandover }: { trip: Trip; canUpdate: boolean; pending: boolean; onAction: (action: string) => void; onOpenHandover: () => void }) {
  const action=nextTripAction[trip.status];
  const flow = [
    { title: 'Started', when: trip.startedAt ? dateTime(trip.startedAt) : null, done: Boolean(trip.startedAt) },
    { title: 'At pickup', when: trip.pickupArrivalAt ? dateTime(trip.pickupArrivalAt) : null, done: Boolean(trip.pickupArrivalAt) },
    { title: 'Departed', when: trip.departedPickupAt ? dateTime(trip.departedPickupAt) : null, done: Boolean(trip.departedPickupAt) },
    { title: 'Arrived', when: trip.arrivedDestinationAt ? dateTime(trip.arrivedDestinationAt) : null, done: Boolean(trip.arrivedDestinationAt) },
    { title: 'Completed', when: trip.completedAt ? dateTime(trip.completedAt) : null, done: Boolean(trip.completedAt) },
  ];
  const currentIndex = flow.findIndex((s) => !s.done);
  return <article data-record-id={trip.id} data-request-id={trip.requestId} className="ds-case" data-rail={trip.completedAt ? 'good' : trip.priority === 'emergency' ? 'bad' : 'info'}><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold text-slate-900">{trip.requestNumber} · {trip.ambulanceCode}</p><p className="mt-1 text-sm text-slate-700">{trip.patientName??'Patient not linked'}{trip.medicalRecordNumber?` · ${trip.medicalRecordNumber}`:''}</p></div><Tag>{humanize(trip.status)}</Tag></div><DsFlow label={`Trip ${trip.requestNumber}`} steps={flow.map((s, i) => ({ ...s, current: i === currentIndex }))}/><p className="mt-2 text-xs text-slate-500">Crew: {trip.crewName??'Not recorded'} · {trip.pickupLocation??'Pickup not recorded'} → {trip.destinationLocation??'Destination not recorded'}</p><p className="mt-1 text-xs text-slate-500">Started {dateTime(trip.startedAt)}{trip.pickupArrivalAt?` · pickup ${dateTime(trip.pickupArrivalAt)}`:''}{trip.departedPickupAt?` · departed ${dateTime(trip.departedPickupAt)}`:''}{trip.arrivedDestinationAt?` · arrived ${dateTime(trip.arrivedDestinationAt)}`:''}{trip.completedAt?` · completed ${dateTime(trip.completedAt)}`:''}</p>{trip.patientTransferId&&<p className="mt-2 text-xs text-slate-600">Linked patient transfer · {humanize(trip.patientTransferStatus)}</p>}{trip.handoverId&&<p className="mt-1 text-xs text-slate-600">Latest handover: {trip.handoverAcknowledged?'receiver acknowledged':'awaiting acknowledgement'}</p>}<div className="mt-3 flex flex-wrap gap-2">{canUpdate&&trip.status==='arrived'&&<button type="button" disabled={pending} onClick={onOpenHandover} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-view">View / record handover</button>}{canUpdate&&action&&<button type="button" disabled={pending} onClick={()=>onAction(action.action)} className="min-h-9 rounded-lg bg-sky-700 px-3 text-xs font-semibold text-white disabled:opacity-50">{action.label}</button>}{!canUpdate&&trip.handoverId&&<button type="button" onClick={onOpenHandover} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-view">View handover</button>}</div></article>;
}
