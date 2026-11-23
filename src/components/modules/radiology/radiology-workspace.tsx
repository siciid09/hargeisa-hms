'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { DateTimeField } from '@/components/ui/date-field';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { eligibleImagingServiceRequests } from '@/modules/imaging-workflow/workflow-rules';
import { RadiologyApiError, readRadiologyApiResponse } from './radiology-api-response';
import { humanizeLabel } from '@/lib/labels';
import { RecordLink } from '@/components/ui/record-link';
import { PatientDocuments } from '@/components/modules/patient-documents';

type Page<T> = { items: T[]; total: number; limit: number; offset: number };
type Order = { id: string; serviceRequestId: string; patientId: string; patientName: string | null; medicalRecordNumber: string | null; requestNumber: string | null; serviceName: string | null; encounterId: string | null; modality: string | null; bodySite: string | null; status: string; scheduledAt: string | null; performedAt: string | null };
type Study = { id: string; imagingOrderId: string; patientId: string; patientName: string | null; medicalRecordNumber: string | null; status: string; accessionNumber: string | null; studyInstanceUid: string | null; modality: string | null; studyDate: string | null; externalPacsUrl: string | null; storageReference: string | null; reportStatus: string | null; orderStatus: string | null; metadata: Record<string, unknown> };
type Report = { id: string; imagingOrderId: string; imagingStudyId: string; patientId: string; patientName: string | null; medicalRecordNumber: string | null; modality: string | null; accessionNumber: string | null; orderStatus: string; encounterId: string | null; radiologistStaffId: string | null; findings: string | null; impression: string | null; status: string; issuedAt: string | null; verifiedAt: string | null; isCritical: boolean; currentVersion: number; criticalNotificationDocumented: boolean; criticalFollowUpStatus: 'required' | 'assigned' | 'completed' | null; criticalFollowUpAssignedToStaffId: string | null; criticalFollowUpAssigneeName: string | null; criticalFollowUpDueAt: string | null; criticalFollowUpCompletedAt: string | null; criticalFindingResolvedAt: string | null; metadata: Record<string, unknown> };
type ServiceRequest = { id: string; patientId: string; requestNumber: string; serviceName: string; status: string; reason: string | null };
type FacilityOption = { id: string; name: string; code?: string | null };
type EncounterOption = { id: string; encounterNumber?: string | null; encounterType?: string | null; status?: string | null };
type PatientOption = { id: string; preferred_name?: string | null; first_name?: string | null; middle_name?: string | null; last_name?: string | null; medical_record_number?: string | null };
type Overview = { orders: { total: number; ordered: number; scheduled: number; inProgress: number; performed: number; completed: number }; studies: { awaitingReporting: number; inReporting: number }; reports: { draft: number; preliminary: number; amended: number; verified: number }; criticalFindingsRequiringAction: number };
type History = { versions: { id: string; version: number; status: string; findings: string | null; impression: string | null; issuedAt: string | null; verifiedAt: string | null; isCritical: boolean; metadata: Record<string, unknown>; correctionReason: string; changedAt: string; changedBy: string }[]; criticalEvents: { id: string; eventType: string; notificationEventId: string | null; recipient: string; contactMethod: string | null; note: string | null; occurredAt: string; recordedBy: string }[] };

const tabs = ['Overview', 'Orders', 'Studies', 'Reports'] as const;
type Tab = typeof tabs[number];
const labels: Record<string, string> = { legacy_unclassified: 'Legacy · review required', in_progress: 'In progress', preliminary: 'Preliminary', verified: 'Verified', in_reporting: 'In reporting' };
const human = (value: string | null | undefined) => value ? labels[value] || humanizeLabel(value, '') : '—';
const date = (value: string | null | undefined, time = false) => value ? new Intl.DateTimeFormat('en-GB', time ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(new Date(value)) : '—';

const firstFieldErrors = (errors: Record<string, string[]>) => Object.fromEntries(Object.entries(errors).map(([key, values]) => [key, values[0] || 'Check this value.']));
function FieldError({ id, message }: { id: string; message?: string }) { return message ? <p id={id} className="mt-1 text-xs text-rose-800" role="alert">{message}</p> : null; }

export function RadiologyWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token || '';
  const permissions = useMemo(() => new Set(shell?.context?.permissions || []), [shell?.context?.permissions]);
  const organizationWidePermissions = useMemo(() => new Set(shell?.context?.organizationWidePermissions || []), [shell?.context?.organizationWidePermissions]);
  const [tab, setTab] = useState<Tab>('Overview');
  const [filesFor, setFilesFor] = useState<Study | null>(null); // M8: study whose files are open
  const [overview, setOverview] = useState<Overview | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [studies, setStudies] = useState<Study[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [totals, setTotals] = useState({ orders: 0, studies: 0, reports: 0 });
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const mutationInFlight = useRef(false);
  const can = useCallback((permission: string) => permissions.has(permission), [permissions]);

  const api = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    return readRadiologyApiResponse<T>(response);
  }, [token]);

  const refresh = useCallback(async () => {
    if (!token) return;
    setLoading(true); setError('');
    try {
      const tasks: Promise<void>[] = [];
      const listQuery = (kind: 'Orders' | 'Studies' | 'Reports') => {
        const params = new URLSearchParams({ limit: '25', offset: String(tab === kind ? offset : 0) });
        if (search.trim()) params.set('q', search.trim());
        if (tab === kind && status) params.set('status', status);
        return params.toString();
      };
      if (can('imaging_orders.read')) {
        tasks.push(api<Overview>('/api/v1/imaging-overview').then(setOverview));
        tasks.push(api<Page<Order>>(`/api/v1/imaging-orders?${listQuery('Orders')}`).then((value) => { setOrders(value.items); setTotals((current) => ({ ...current, orders: value.total })); }));
      }
      if (can('imaging_studies.read')) tasks.push(api<Page<Study>>(`/api/v1/imaging-studies?${listQuery('Studies')}`).then((value) => { setStudies(value.items); setTotals((current) => ({ ...current, studies: value.total })); }));
      if (can('imaging_reports.read')) tasks.push(api<Page<Report>>(`/api/v1/imaging-reports?${listQuery('Reports')}`).then((value) => { setReports(value.items); setTotals((current) => ({ ...current, reports: value.total })); }));
      if (can('service_requests.read') && can('imaging_orders.create')) tasks.push(api<ServiceRequest[]>('/api/v1/service-requests?requestType=imaging&page=1&limit=100').then(setRequests));
      await Promise.all(tasks);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Radiology data could not be loaded.'); }
    finally { setLoading(false); }
  }, [api, can, offset, search, status, tab, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  const mutate = useCallback(async (path: string, method: 'POST' | 'PATCH', data?: unknown, success = 'Radiology record updated.', onFieldErrors?: (errors: Record<string, string[]>) => void, onSuccess?: (result: unknown) => void) => {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    setBusy(true); setNotice(''); setError('');
    try {
      const result = await api<unknown>(path, { method, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
      const duplicate = typeof result === 'object' && result !== null && 'duplicate' in result && result.duplicate === true;
      setNotice(duplicate ? 'This acknowledgement was already recorded for that notification and person.' : success);
      await refresh();
      onSuccess?.(result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The Radiology action failed.'); if (cause instanceof RadiologyApiError) onFieldErrors?.(cause.fieldErrors); }
    finally { mutationInFlight.current = false; setBusy(false); }
  }, [api, refresh]);

  const createImagingRequest = useCallback(async (input: unknown, onFieldErrors?: (errors: Record<string, string[]>) => void) => {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    setBusy(true); setNotice(''); setError('');
    try {
      const created = await api<ServiceRequest>('/api/v1/service-requests', { method: 'POST', body: JSON.stringify(input) });
      if (can('service_requests.read') && can('imaging_orders.create')) {
        setRequests((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      }
      setNotice(can('service_requests.read') && can('imaging_orders.create')
        ? 'Imaging service request created and added to the order selector.'
        : 'Imaging service request created. A user with request read and Imaging order access can select it to create the order.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The Imaging service request could not be created.'); if (cause instanceof RadiologyApiError) onFieldErrors?.(cause.fieldErrors); }
    finally { mutationInFlight.current = false; setBusy(false); }
  }, [api, can]);

  const filteredOrders = orders;
  const filteredStudies = studies;
  const filteredReports = reports;
  const changeTab = (next: Tab) => { setTab(next); setSearch(''); setStatus(''); setOffset(0); };
  const setListSearch = (value: string) => { setSearch(value); setOffset(0); };
  const setListStatus = (value: string) => { setStatus(value); setOffset(0); };

  return <DsPage area="clinical" className="mx-auto max-w-7xl space-y-5 p-4 pb-12 sm:p-6 lg:p-8">
    <DsPageHeader title="Radiology" description="Orders, studies, reporting, and critical finding follow-up." icon="scan" actions={<><div className="text-sm text-slate-500">{shell?.context?.organizationName}</div></>} />
    <div className="flex flex-wrap gap-2 border-b border-slate-200" role="tablist" aria-label="Radiology sections">{tabs.map((item) => <button key={item} role="tab" aria-selected={tab === item} onClick={() => changeTab(item)} className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === item ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{item}</button>)}</div>
    {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900" role="alert" aria-live="assertive">{error}</div>}
    {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status" aria-live="polite">{notice}</div>}
    {loading ? <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500" role="status">Loading Radiology workspace…</div> : null}
    {!loading && tab === 'Overview' && <OverviewPanel overview={overview} onSelect={setTab} />}
    {!loading && tab === 'Orders' && <section className="space-y-4">
      {can('service_requests.create') && can('patients.read') && can('facilities.read') && <CreateImagingRequest api={api} canReadEncounters={can('encounters.read')} busy={busy} onCreate={(data, onFieldErrors) => void createImagingRequest(data, onFieldErrors)} />}
      {can('service_requests.create') && (!can('patients.read') || !can('facilities.read')) && <Empty>Creating an Imaging service request also requires patient and facility read access.</Empty>}
      {can('imaging_orders.create') && can('service_requests.read') && <CreateOrder requests={requests} existingOrderRequestIds={new Set(orders.map((item) => item.serviceRequestId))} busy={busy} onCreate={(data, onFieldErrors) => void mutate('/api/v1/imaging-orders', 'POST', data, 'Imaging order created.', onFieldErrors)} />}
      {can('imaging_orders.create') && !can('service_requests.read') && <Empty>Your role can create Imaging orders but needs service request read access to select an Imaging request.</Empty>}
      <ListToolbar title="Imaging orders" search={search} status={status} onSearch={setListSearch} onStatus={setListStatus} total={totals.orders} statuses={['ordered','scheduled','in_progress','performed','completed','cancelled']} />
      {!can('imaging_orders.read') ? <Empty>Your role needs Imaging order read access to view the organization-scoped order list.</Empty> : !filteredOrders.length ? <Empty>No Imaging orders match this view.</Empty> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>{['Patient', 'Request', 'Modality / body site', 'Status', 'Schedule', 'Actions'].map((label) => <th className="px-4 py-3 font-semibold" key={label}>{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{filteredOrders.map((row) => <tr key={row.id} className="align-top"><td className="px-4 py-3"><strong className="font-semibold text-slate-900"><RecordLink kind="patient" id={row.patientId}>{row.patientName || 'Patient'}</RecordLink></strong><div className="text-xs text-slate-500">MRN <RecordLink kind="patient" id={row.patientId}>{row.medicalRecordNumber || '—'}</RecordLink></div></td><td className="px-4 py-3"><div>{row.requestNumber || 'Imaging request'}</div><div className="text-xs text-slate-500">{row.serviceName}</div></td><td className="px-4 py-3">{[row.modality, row.bodySite].filter(Boolean).join(' · ') || 'Not specified'}</td><td className="px-4 py-3"><Status value={row.status} />{row.performedAt && <div className="mt-1 text-xs text-slate-500">Performed {date(row.performedAt, true)}</div>}</td><td className="px-4 py-3">{date(row.scheduledAt, true)}</td><td className="px-4 py-3"><OrderActions row={row} busy={busy} can={can} mutate={mutate} /></td></tr>)}</tbody></table></div>}
      <Pagination offset={offset} limit={25} total={totals.orders} busy={loading} onChange={setOffset} />
    </section>}
    {!loading && tab === 'Studies' && <section className="space-y-4">
      {can('imaging_studies.create') && <CreateStudy orders={orders.filter((item) => item.status === 'performed')} busy={busy} onCreate={(data, onFieldErrors) => void mutate('/api/v1/imaging-studies', 'POST', data, 'Study registered.', onFieldErrors)} />}
      <ListToolbar title="Studies" search={search} status={status} onSearch={setListSearch} onStatus={setListStatus} total={totals.studies} statuses={['legacy_unclassified','received','in_reporting','reported','cancelled']} />
      {!can('imaging_studies.read') ? <Empty>Your role needs Imaging study read access to view the organization-scoped study list.</Empty> : !filteredStudies.length ? <Empty>No imaging studies match this view.</Empty> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full min-w-[780px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>{['Accession', 'Patient', 'Modality', 'Study date', 'Workflow', 'PACS', 'Files'].map((label) => <th className="px-4 py-3 font-semibold" key={label}>{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{filteredStudies.map((row) => <tr key={row.id}><td className="px-4 py-3 font-medium text-slate-900">{row.accessionNumber || 'Accession pending'}</td><td className="px-4 py-3"><RecordLink kind="patient" id={row.patientId}>{row.patientName || 'Patient'}</RecordLink><div className="text-xs text-slate-500">MRN <RecordLink kind="patient" id={row.patientId}>{row.medicalRecordNumber || '—'}</RecordLink></div></td><td className="px-4 py-3">{row.modality || '—'}</td><td className="px-4 py-3">{date(row.studyDate)}</td><td className="px-4 py-3"><Status value={row.status} /><div className="mt-1 text-xs text-slate-500">Report: {human(row.reportStatus)}</div></td><td className="px-4 py-3">{row.externalPacsUrl ? <a className="font-semibold text-blue-700 hover:underline" href={row.externalPacsUrl} target="_blank" rel="noreferrer">Open PACS ↗</a> : '—'}</td><td className="px-4 py-3"><button type="button" aria-pressed={filesFor?.id === row.id} aria-label={`Files for ${row.accessionNumber || 'study'} · ${row.patientName || 'patient'}`} onClick={() => setFilesFor(filesFor?.id === row.id ? null : row)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50">{filesFor?.id === row.id ? 'Hide files' : 'Files'}</button></td></tr>)}</tbody></table></div>}
      {filesFor && <PatientDocuments patientId={filesFor.patientId} token={token} permissions={permissions} imagingStudyId={filesFor.id} studyLabel={[filesFor.accessionNumber, filesFor.modality, filesFor.patientName].filter(Boolean).join(' · ')} />}
      <Pagination offset={offset} limit={25} total={totals.studies} busy={loading} onChange={setOffset} />
    </section>}
    {!loading && tab === 'Reports' && <section className="space-y-4">
      {can('imaging_reports.create') && <CreateReport studies={studies.filter((item) => !reports.some((report) => report.imagingStudyId === item.id) && item.orderStatus === 'performed')} busy={busy} onCreate={(data, onFieldErrors) => void mutate('/api/v1/imaging-reports', 'POST', data, 'Draft report created.', onFieldErrors)} />}
      <ListToolbar title="Reporting queue" search={search} status={status} onSearch={setListSearch} onStatus={setListStatus} total={totals.reports} statuses={['draft','preliminary','verified','amended','cancelled']} />
      {!can('imaging_reports.read') ? <Empty>Your role needs Imaging report read access to view reports and critical-finding history.</Empty> : !filteredReports.length ? <Empty>No imaging reports match this view.</Empty> : <div className="space-y-3">{filteredReports.map((row) => <ReportCard key={row.id} report={row} busy={busy} can={can} organizationWidePermissions={organizationWidePermissions} api={api} mutate={mutate} />)}</div>}
      <Pagination offset={offset} limit={25} total={totals.reports} busy={loading} onChange={setOffset} />
    </section>}
  </DsPage>;
}

function OverviewPanel({ overview, onSelect }: { overview: Overview | null; onSelect: (tab: Tab) => void }) {
  if (!overview) return <Empty>Your role does not have Imaging overview access.</Empty>;
  const cards = [
    ['Orders', 'Ordered', overview.orders.ordered], ['Orders', 'Scheduled', overview.orders.scheduled], ['Orders', 'In progress', overview.orders.inProgress],
    ['Orders', 'Performed', overview.orders.performed], ['Studies', 'Awaiting reporting', overview.studies.awaitingReporting], ['Reports', 'Preliminary', overview.reports.preliminary],
    ['Reports', 'Amended', overview.reports.amended], ['Reports', 'Critical follow-up', overview.criticalFindingsRequiringAction],
  ] as const;
  return <div className="space-y-5"><section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{cards.map(([tab, label, count]) => <button key={label} onClick={() => onSelect(tab)} className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700"><span className="text-sm text-slate-600">{label}</span><strong className="mt-2 block text-3xl font-semibold tabular-nums text-slate-950">{count}</strong></button>)}</section><div className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-900">Workflow snapshot</h2><dl className="mt-4 grid gap-4 sm:grid-cols-3"><div><dt className="text-xs uppercase tracking-wide text-slate-500">All orders</dt><dd className="mt-1 text-lg font-semibold">{overview.orders.total}</dd></div><div><dt className="text-xs uppercase tracking-wide text-slate-500">Studies in reporting</dt><dd className="mt-1 text-lg font-semibold">{overview.studies.inReporting}</dd></div><div><dt className="text-xs uppercase tracking-wide text-slate-500">Verified reports</dt><dd className="mt-1 text-lg font-semibold">{overview.reports.verified}</dd></div></dl><p className="mt-4 text-sm text-slate-500">Counts reflect records scoped to your active organization.</p></div></div>;
}

function patientName(patient: PatientOption) {
  const explicit = patient.preferred_name?.trim();
  if (explicit) return explicit;
  return [patient.first_name, patient.middle_name, patient.last_name].filter((part) => part?.trim()).join(' ') || 'Patient';
}

function CreateImagingRequest({ api, canReadEncounters, busy, onCreate }: {
  api: <T,>(path: string, init?: RequestInit) => Promise<T>;
  canReadEncounters: boolean;
  busy: boolean;
  onCreate: (data: unknown, onFieldErrors?: (errors: Record<string, string[]>) => void) => void;
}) {
  const [facilities, setFacilities] = useState<FacilityOption[]>([]);
  const [facilityLoading, setFacilityLoading] = useState(true);
  const [selectedPatient, setSelectedPatient] = useState<PatientOption | null>(null);
  const [patientSearch, setPatientSearch] = useState('');
  const [patientResults, setPatientResults] = useState<PatientOption[]>([]);
  const [patientResultsOpen, setPatientResultsOpen] = useState(false);
  const [patientLoading, setPatientLoading] = useState(false);
  const [facilityId, setFacilityId] = useState('');
  const [encounters, setEncounters] = useState<EncounterOption[]>([]);
  const [encounterId, setEncounterId] = useState('');
  const [encounterLoading, setEncounterLoading] = useState(false);
  const [serviceName, setServiceName] = useState('');
  const [priority, setPriority] = useState('routine');
  const [reason, setReason] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');

  function clearField(field: string) {
    setFieldErrors((current) => { const next = { ...current }; delete next[field]; return next; });
    setFormError('');
  }

  useEffect(() => {
    let active = true;
    void api<FacilityOption[]>('/api/v1/facilities?active=true&page=1&limit=100')
      .then((result) => { if (active) setFacilities(result); })
      .catch((cause) => { if (active) setLookupError(cause instanceof Error ? cause.message : 'Facilities could not be loaded.'); })
      .finally(() => { if (active) setFacilityLoading(false); });
    return () => { active = false; };
  }, [api]);

  useEffect(() => {
    const term = patientSearch.trim();
    if (selectedPatient && term === patientName(selectedPatient)) return;
    if (!patientResultsOpen || term.length < 2) {
      const timer = window.setTimeout(() => { setPatientResults([]); setLookupError(''); }, 0);
      return () => window.clearTimeout(timer);
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setPatientLoading(true);
      const params = new URLSearchParams({ q: term, page: '1', limit: '10' });
      void api<PatientOption[]>(`/api/v1/patients?${params.toString()}`)
        .then((result) => { if (active) setPatientResults(result); })
        .catch((cause) => { if (active) setLookupError(cause instanceof Error ? cause.message : 'Patients could not be searched.'); })
        .finally(() => { if (active) setPatientLoading(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, patientResultsOpen, patientSearch, selectedPatient]);

  useEffect(() => {
    if (!canReadEncounters || !selectedPatient) {
      const timer = window.setTimeout(() => { setEncounters([]); setEncounterLoading(false); }, 0);
      return () => window.clearTimeout(timer);
    }
    let active = true;
    const params = new URLSearchParams({ patientId: selectedPatient.id, page: '1', limit: '50' });
    const timer = window.setTimeout(() => {
      setEncounterLoading(true);
      void api<EncounterOption[]>(`/api/v1/encounters?${params.toString()}`)
        .then((result) => { if (active) setEncounters(result); })
        .catch((cause) => { if (active) setLookupError(cause instanceof Error ? cause.message : 'Patient encounters could not be loaded.'); })
        .finally(() => { if (active) setEncounterLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, canReadEncounters, selectedPatient]);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!selectedPatient) next.patientId = patientSearch.trim() ? 'Choose a patient from the search results.' : 'Select a patient.';
    if (!facilityId) next.facilityId = 'Select a facility.';
    if (!serviceName.trim()) next.serviceName = 'Enter the requested service or study.';
    setFieldErrors(next);
    if (Object.keys(next).length) {
      setFormError('Complete the highlighted fields before creating the Imaging request.');
      document.getElementById(Object.keys(next)[0])?.focus();
      return;
    }
    if (!selectedPatient) return;
    onCreate({
      facilityId,
      patientId: selectedPatient.id,
      encounterId: encounterId || null,
      requestType: 'imaging',
      category: 'imaging',
      serviceName: serviceName.trim(),
      status: 'active',
      intent: 'order',
      priority: priority || null,
      reason: reason.trim() || null,
    }, (serverErrors) => {
      const mapped = firstFieldErrors(serverErrors);
      setFieldErrors(mapped);
      setFormError('The server rejected the request. Review the highlighted fields and try again.');
      const first = Object.keys(mapped)[0];
      if (first) document.getElementById(first)?.focus();
    });
  }

  return <details className="rounded-xl border border-slate-200 bg-white">
    <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-blue-800">Create Imaging service request</summary>
    <form noValidate className="grid gap-3 border-t border-slate-100 p-4 md:grid-cols-2" onSubmit={submit}>
      {formError && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900 md:col-span-2" role="alert">{formError}</p>}
      {lookupError && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 md:col-span-2" role="alert">{lookupError}</p>}
      <label className="relative text-sm font-medium text-slate-700">Patient
        <input id="patientId" aria-invalid={Boolean(fieldErrors.patientId)} aria-describedby={fieldErrors.patientId ? 'patientId-error' : undefined} required autoComplete="off" value={patientSearch} onFocus={() => setPatientResultsOpen(true)}
          onBlur={() => window.setTimeout(() => setPatientResultsOpen(false), 120)}
          onChange={(event) => { setPatientSearch(event.target.value); setSelectedPatient(null); setEncounterId(''); setLookupError(''); clearField('patientId'); setPatientResultsOpen(true); }}
          placeholder="Search by patient name, phone or MRN" className="mt-1 block h-10 w-full rounded-lg border border-slate-300 px-3" />
        {patientResultsOpen && patientSearch.trim().length >= 2 && <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg" role="listbox" aria-label="Patient search results">
          {patientLoading ? <p className="p-3 text-sm text-slate-500" role="status">Searching patients…</p>
            : patientResults.length === 0 ? <p className="p-3 text-sm text-slate-500">No matching patients.</p>
              : patientResults.map((patient) => <button type="button" role="option" aria-selected={selectedPatient?.id === patient.id} key={patient.id}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => { setSelectedPatient(patient); setPatientSearch(patientName(patient)); setPatientResultsOpen(false); setEncounterId(''); setLookupError(''); clearField('patientId'); }}
                className="block w-full border-b border-slate-100 px-3 py-2 text-left text-sm last:border-b-0 hover:bg-blue-50">
                <span className="block font-medium text-slate-900">{patientName(patient)}</span>
                <span className="block text-xs text-slate-500">MRN {patient.medical_record_number || 'not recorded'}</span>
              </button>)}
        </div>}
        <FieldError id="patientId-error" message={fieldErrors.patientId} />
      </label>
      <label className="text-sm font-medium text-slate-700">Facility
        <select id="facilityId" aria-invalid={Boolean(fieldErrors.facilityId)} aria-describedby={fieldErrors.facilityId ? 'facilityId-error' : undefined} required value={facilityId} onChange={(event) => { setFacilityId(event.target.value); clearField('facilityId'); }} disabled={facilityLoading || facilities.length === 0}
          className="mt-1 block h-10 w-full rounded-lg border border-slate-300 bg-white px-3">
          <option value="">{facilityLoading ? 'Loading facilities…' : 'Select facility'}</option>
          {facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name}{facility.code ? ` · ${facility.code}` : ''}</option>)}
        </select>
        <FieldError id="facilityId-error" message={fieldErrors.facilityId} />
      </label>
      {canReadEncounters && <label className="text-sm font-medium text-slate-700">Encounter (optional)
        <select value={encounterId} onChange={(event) => setEncounterId(event.target.value)} disabled={!selectedPatient || encounterLoading}
          className="mt-1 block h-10 w-full rounded-lg border border-slate-300 bg-white px-3">
          <option value="">{encounterLoading ? 'Loading encounters…' : 'No encounter selected'}</option>
          {encounters.map((encounter) => <option key={encounter.id} value={encounter.id}>{encounter.encounterNumber || encounter.id.slice(0, 8)} · {encounter.encounterType || encounter.status || 'Encounter'}</option>)}
        </select>
      </label>}
      <label className="text-sm font-medium text-slate-700">Service / study requested
        <input id="serviceName" aria-invalid={Boolean(fieldErrors.serviceName)} aria-describedby={fieldErrors.serviceName ? 'serviceName-error' : undefined} required maxLength={255} value={serviceName} onChange={(event) => { setServiceName(event.target.value); clearField('serviceName'); }} placeholder="e.g. CT head" className="mt-1 block h-10 w-full rounded-lg border border-slate-300 px-3" />
        <FieldError id="serviceName-error" message={fieldErrors.serviceName} />
      </label>
      <label className="text-sm font-medium text-slate-700">Priority
        <select value={priority} onChange={(event) => setPriority(event.target.value)} className="mt-1 block h-10 w-full rounded-lg border border-slate-300 bg-white px-3">
          <option value="routine">Routine</option><option value="urgent">Urgent</option>
        </select>
      </label>
      <label className="text-sm font-medium text-slate-700 md:col-span-2">Reason / clinical context
        <textarea maxLength={5000} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
      </label>
      {facilities.length === 0 && !facilityLoading && <p className="text-sm text-amber-900 md:col-span-2" role="status">A facility with read access is required before an Imaging request can be created.</p>}
      <div className="flex justify-end md:col-span-2"><button type="submit" disabled={busy || facilityLoading || facilities.length === 0}
        className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Creating…' : 'Create Imaging request'}</button></div>
      <p className="text-xs text-slate-500 md:col-span-2">The server derives organization from your signed-in context. A selected encounter is validated against the patient and organization; then use the order selector below to create the Imaging order.</p>
    </form>
  </details>;
}

function CreateOrder({ requests, existingOrderRequestIds, busy, onCreate }: { requests: ServiceRequest[]; existingOrderRequestIds: Set<string>; busy: boolean; onCreate: (data: unknown, onFieldErrors?: (errors: Record<string, string[]>) => void) => void }) {
  const [requestId, setRequestId] = useState(''); const [modality, setModality] = useState(''); const [bodySite, setBodySite] = useState('');
  const [fieldError, setFieldError] = useState(''); const [formError, setFormError] = useState('');
  const available = eligibleImagingServiceRequests(requests, existingOrderRequestIds);
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setFieldError(''); setFormError('');
    if (!requestId) { setFieldError('Select an Imaging service request.'); setFormError('Choose an eligible request before creating an Imaging order.'); document.getElementById('imaging-service-request')?.focus(); return; }
    onCreate({ serviceRequestId: requestId, modality: modality || null, bodySite: bodySite || null }, (errors) => { setFieldError(firstFieldErrors(errors).serviceRequestId || 'Check the selected request.'); setFormError('The server rejected this order. Review the request selection.'); });
  }
  return <details className="rounded-xl border border-slate-200 bg-white"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-blue-800">Create order from an existing Imaging service request</summary><form noValidate className="grid gap-3 border-t border-slate-100 p-4 md:grid-cols-[minmax(240px,1fr)_180px_220px_auto] md:items-end" onSubmit={submit}>
    {formError && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900 md:col-span-4" role="alert">{formError}</p>}
    <label className="text-sm font-medium text-slate-700">Service request<select id="imaging-service-request" aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? 'imaging-service-request-error' : undefined} value={requestId} onChange={(event) => { setRequestId(event.target.value); setFieldError(''); setFormError(''); }} className="mt-1 block h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Select request</option>{available.map((item) => <option key={item.id} value={item.id}>{item.requestNumber} · {item.serviceName} · {item.status}</option>)}</select><FieldError id="imaging-service-request-error" message={fieldError} /></label>
    <label className="text-sm font-medium text-slate-700">Modality<input value={modality} onChange={(event) => setModality(event.target.value)} maxLength={100} className="mt-1 block h-10 w-full rounded-lg border border-slate-300 px-3" placeholder="e.g. CT" /></label><label className="text-sm font-medium text-slate-700">Body site<input value={bodySite} onChange={(event) => setBodySite(event.target.value)} maxLength={200} className="mt-1 block h-10 w-full rounded-lg border border-slate-300 px-3" /></label><button disabled={busy || !available.length} className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Create order</button>
    {!available.length && <p className="text-sm text-slate-500 md:col-span-4">No eligible Imaging service requests are available. A request must be active and not already have an Imaging order.</p>}{available.length > 0 && !requestId && <p className="text-sm text-slate-500 md:col-span-4">Select an eligible Imaging request to enable order creation.</p>}
  </form></details>;
}

function CreateStudy({ orders, busy, onCreate }: { orders: Order[]; busy: boolean; onCreate: (data: unknown, onFieldErrors?: (errors: Record<string, string[]>) => void) => void }) {
  const [orderId, setOrderId] = useState(''); const [accession, setAccession] = useState(''); const [studyDate, setStudyDate] = useState(''); const [formError, setFormError] = useState(''); const [fieldError, setFieldError] = useState('');
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setFormError(''); setFieldError('');
    if (!orderId) { setFieldError('Select a performed order.'); setFormError('Choose an order that has been marked performed before registering a study.'); document.getElementById('performed-imaging-order')?.focus(); return; }
    const parsedDate = studyDate ? new Date(studyDate) : null;
    if (parsedDate && !Number.isFinite(parsedDate.getTime())) { setFieldError('Enter a valid study date and time.'); setFormError('Correct the study date before submitting.'); document.getElementById('study-date')?.focus(); return; }
    onCreate({ imagingOrderId: orderId, accessionNumber: accession || null, studyDate: parsedDate?.toISOString() ?? null }, (errors) => { const mapped=firstFieldErrors(errors); setFieldError(mapped.imagingOrderId || mapped.studyDate || 'Check the study details.'); setFormError('The server rejected the study registration. Review the highlighted field.'); });
  }
  return <details className="rounded-xl border border-slate-200 bg-white"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-blue-800">Register a study for a performed order</summary><form noValidate className="grid gap-3 border-t border-slate-100 p-4 md:grid-cols-[minmax(260px,1fr)_220px_220px_auto] md:items-end" onSubmit={submit}>
    {formError && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900 md:col-span-4" role="alert">{formError}</p>}
    <label className="text-sm font-medium text-slate-700">Performed order<select id="performed-imaging-order" aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? 'performed-imaging-order-error' : undefined} value={orderId} onChange={(event)=>{setOrderId(event.target.value);setFieldError('');setFormError('');}} className="mt-1 block h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Select order</option>{orders.map((item) => <option key={item.id} value={item.id}>{item.requestNumber || item.id.slice(0, 8)} · {item.patientName || 'Patient'} · {item.modality || 'Modality not set'}</option>)}</select><FieldError id="performed-imaging-order-error" message={fieldError} /></label>
    <label className="text-sm font-medium text-slate-700">Accession number<input value={accession} onChange={(event) => setAccession(event.target.value)} maxLength={200} className="mt-1 block h-10 w-full rounded-lg border border-slate-300 px-3" /></label><label className="text-sm font-medium text-slate-700">Study date<DateTimeField id="study-date" value={studyDate} onChange={(nextDate) => {setStudyDate(nextDate);setFieldError('');setFormError('');}} /></label>
    <button disabled={busy || !orders.length} className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Register study</button>{!orders.length && <p className="text-sm text-slate-500 md:col-span-4">A study can be registered after an order is performed and no report already exists for its study.</p>}{orders.length > 0 && !orderId && <p className="text-sm text-slate-500 md:col-span-4">Select a performed order to register its study.</p>}
  </form></details>;
}

function CreateReport({ studies, busy, onCreate }: { studies: Study[]; busy: boolean; onCreate: (data: unknown, onFieldErrors?: (errors: Record<string, string[]>) => void) => void }) {
  const [studyId, setStudyId] = useState(''); const [fieldError, setFieldError] = useState(''); const [formError, setFormError] = useState('');
  return <details className="rounded-xl border border-slate-200 bg-white"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-blue-800">Start a report</summary><form noValidate className="flex flex-wrap items-end gap-3 border-t border-slate-100 p-4" onSubmit={(event) => { event.preventDefault(); setFieldError(''); setFormError(''); if (!studyId) { setFieldError('Select an eligible study.'); setFormError('Choose a performed study that does not already have a report.'); document.getElementById('report-study')?.focus(); return; } onCreate({ imagingStudyId: studyId }, (errors) => { setFieldError(firstFieldErrors(errors).imagingStudyId || 'Check the study selection.'); setFormError('The server could not start this report. Review the selected study.'); }); }}>
    {formError && <p className="w-full rounded-lg bg-rose-50 p-3 text-sm text-rose-900" role="alert">{formError}</p>}
    <label className="min-w-[280px] flex-1 text-sm font-medium text-slate-700">Study<select id="report-study" aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? 'report-study-error' : undefined} value={studyId} onChange={(event)=>{setStudyId(event.target.value);setFieldError('');setFormError('');}} className="mt-1 block h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Select study</option>{studies.map((item) => <option key={item.id} value={item.id}>{item.accessionNumber || 'Accession pending'} · {item.patientName || 'Patient'} · {item.modality || 'Modality not set'}</option>)}</select><FieldError id="report-study-error" message={fieldError} /></label>
    <button disabled={busy || !studies.length} className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Create draft</button>{!studies.length && <p className="w-full text-sm text-slate-500">There are no performed studies without an existing report. Complete the order and register the study first.</p>}{studies.length > 0 && !studyId && <p className="w-full text-sm text-slate-500">Select an eligible study to create a draft report.</p>}
  </form></details>;
}

function OrderActions({ row, busy, can, mutate }: { row: Order; busy: boolean; can: (permission: string) => boolean; mutate: (path: string, method: 'POST' | 'PATCH', data?: unknown, success?: string, onFieldErrors?: (errors: Record<string, string[]>) => void) => Promise<void> }) {
  const [scheduledAt, setScheduledAt] = useState(''); const [scheduleError, setScheduleError] = useState(''); const [formError, setFormError] = useState('');
  const button = (text: string, path: string, success: string, data?: unknown) => <button type="button" disabled={busy} onClick={() => void mutate(path, 'POST', data, success)} className="mr-2 mb-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{text}</button>;
  if (row.status === 'ordered' || row.status === 'scheduled') return <div className="min-w-[225px]">
    {can('imaging_orders.schedule') ? <form noValidate className="mb-2" onSubmit={(event) => { event.preventDefault(); setScheduleError(''); setFormError(''); const value=new Date(scheduledAt); if(!scheduledAt || !Number.isFinite(value.getTime())) { setScheduleError('Enter a valid schedule date and time.'); setFormError('Choose a valid future schedule time.'); document.getElementById(`schedule-${row.id}`)?.focus(); return; } if(value.getTime()<=Date.now()) { setScheduleError('Choose a time later than now.'); setFormError('The order cannot be scheduled in the past.'); document.getElementById(`schedule-${row.id}`)?.focus(); return; } void mutate(`/api/v1/imaging-orders/${row.id}/schedule`, 'POST', { scheduledAt: value.toISOString() }, 'Order scheduled.'); }}>
      <div className="flex gap-1"><DateTimeField id={`schedule-${row.id}`} aria-label="Schedule time" aria-invalid={Boolean(scheduleError)} aria-describedby={scheduleError ? `schedule-error-${row.id}` : undefined} required value={scheduledAt} onChange={(nextDate) => {setScheduledAt(nextDate);setScheduleError('');setFormError('');}} /><button disabled={busy} className="rounded-md bg-blue-700 px-2 py-1 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Schedule</button></div>
      {scheduleError && <p id={`schedule-error-${row.id}`} className="mt-1 text-xs text-rose-800" role="alert">{scheduleError}</p>}{formError && <p className="mt-1 text-xs text-rose-800" role="alert">{formError}</p>}
    </form> : <p className="mb-2 text-xs text-amber-900">Scheduling requires the Imaging order schedule permission.</p>}
    {row.status === 'scheduled' && can('imaging_orders.perform') && button('Start', `/api/v1/imaging-orders/${row.id}/start`, 'Order started.')}
    {row.status === 'scheduled' && !can('imaging_orders.perform') && <p className="mb-2 text-xs text-amber-900">Starting the order requires the Imaging order perform permission.</p>}
    {can('imaging_orders.cancel') ? button('Cancel', `/api/v1/imaging-orders/${row.id}/cancel`, 'Order cancelled.', {}) : <p className="text-xs text-amber-900">Cancelling requires the Imaging order cancel permission.</p>}
    <p className="mt-1 text-xs text-slate-500">Only ordered or scheduled orders can be cancelled; the server also blocks cancellation after a study exists.</p>
  </div>;
  if (row.status === 'in_progress') return can('imaging_orders.perform') ? button('Mark performed', `/api/v1/imaging-orders/${row.id}/perform`, 'Order marked performed.') : <span className="text-xs text-amber-900">Marking performed requires the Imaging order perform permission.</span>;
  return <span className="text-xs text-slate-500">No transition is available from {human(row.status)}. Completed and cancelled orders are read-only here.</span>;
}

function ReportCard({ report, busy, can, organizationWidePermissions, api, mutate }: { report: Report; busy: boolean; can: (permission: string) => boolean; organizationWidePermissions: Set<string>; api: <T,>(path: string, init?: RequestInit) => Promise<T>; mutate: (path: string, method: 'POST' | 'PATCH', data?: unknown, success?: string, onFieldErrors?: (errors: Record<string, string[]>) => void, onSuccess?: (result: unknown) => void) => Promise<void> }) {
  const [findings, setFindings] = useState(report.findings || ''); const [impression, setImpression] = useState(report.impression || ''); const [reason, setReason] = useState('');
  const [notifyRecipient, setNotifyRecipient] = useState(''); const [notifyMethod, setNotifyMethod] = useState<'phone' | 'in_person' | 'secure_message' | 'other'>('phone');
  const [ackRecipient, setAckRecipient] = useState(''); const [ackNotificationId, setAckNotificationId] = useState('');
  const [followUpDueAt, setFollowUpDueAt] = useState(''); const [completionNote, setCompletionNote] = useState(''); const [resolutionNote, setResolutionNote] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({}); const [formError, setFormError] = useState('');
  const [history, setHistory] = useState<History | null>(null); const [historyOpen, setHistoryOpen] = useState(false); const [historyError, setHistoryError] = useState(''); const [historyRefresh, setHistoryRefresh] = useState(0);
  const path = `/api/v1/imaging-reports/${report.id}`;
  const fieldId = (name: string) => `${report.id}-${name}`;
  const setField = (name: string, message?: string) => setFieldErrors((current) => { const next={...current}; if(message) next[name]=message; else delete next[name]; return next; });
  const clearFormError = () => setFormError('');
  const apiFieldErrors = (errors: Record<string, string[]>, aliases: Record<string, string> = {}) => {
    const mapped=Object.fromEntries(Object.entries(firstFieldErrors(errors)).map(([key,value])=>[aliases[key]??key,value])); setFieldErrors(mapped); setFormError('The server rejected this action. Review the highlighted fields.');
    const first=Object.keys(mapped)[0]; if(first) document.getElementById(fieldId(first))?.focus();
  };
  const mutateAction = (endpoint: string, method: 'POST' | 'PATCH', payload: unknown, success: string, onSuccess?: (result: unknown) => void) => {
    const aliases: Record<string, string> = endpoint.endsWith('/critical/acknowledge')
      ? { notificationEventId: 'ackNotificationId', recipient: 'ackRecipient' }
      : endpoint.endsWith('/critical/notify') ? { recipient: 'notifyRecipient' } : {};
    setFormError(''); setFieldErrors({}); void mutate(endpoint,method,payload,success,(errors)=>apiFieldErrors(errors,aliases),onSuccess);
  };
  const canEditText = (['draft','preliminary'].includes(report.status) && can('imaging_reports.update')) || (['verified','amended'].includes(report.status) && can('imaging_reports.correct'));
  const finalized = report.status === 'verified' || report.status === 'amended';
  const criticalFollowUpStatus = report.criticalFollowUpStatus || 'required';
  const notificationEvents = history?.criticalEvents.filter((event) => event.eventType === 'notification_documented') ?? [];
  const existingAcknowledgements = history?.criticalEvents.filter((event) => event.eventType === 'acknowledgement_recorded') ?? [];
  const duplicateAcknowledgement = Boolean(ackNotificationId && ackRecipient.trim() && existingAcknowledgements.some((event) => event.notificationEventId === ackNotificationId && event.recipient.trim().toLocaleLowerCase() === ackRecipient.trim().toLocaleLowerCase()));

  useEffect(() => {
    if (!report.isCritical) return;
    let active=true;
    void api<History>(`${path}/history`).then((value) => { if(active) { setHistory(value); setHistoryError(''); setAckNotificationId((current) => current || value.criticalEvents.filter((event)=>event.eventType==='notification_documented').at(-1)?.id || ''); } })
      .catch((cause) => { if(active) setHistoryError(cause instanceof Error ? cause.message : 'Critical event history could not be loaded.'); });
    return () => { active=false; };
  }, [api,path,report.isCritical,historyRefresh]);

  function save(correct = false) {
    setFormError(''); setFieldErrors({});
    if (correct && reason.trim().length < 8) { setField('reason','Enter a correction reason of at least 8 characters.'); setFormError('A correction reason and revised report content are required.'); document.getElementById(fieldId('reason'))?.focus(); return; }
    if (correct && findings === (report.findings || '') && impression === (report.impression || '')) { setField('findings','Change at least one report field before saving a correction.'); setFormError('The correction must differ from the current finalized report.'); document.getElementById(fieldId('findings'))?.focus(); return; }
    mutateAction(correct ? `${path}/correct` : path, correct ? 'POST' : 'PATCH', correct ? { reason, findings, impression } : { findings, impression }, correct ? 'Versioned report correction saved.' : 'Report draft saved.');
  }

  function verifyBlockers() {
    const blockers: string[]=[];
    if(!['preliminary','amended'].includes(report.status)) blockers.push('The report must be preliminary or amended.');
    if(!['performed','completed'].includes(report.orderStatus)) blockers.push('The imaging order must be marked performed or completed.');
    if(!findings.trim()) blockers.push('Enter findings.');
    if(!impression.trim()) blockers.push('Enter an impression.');
    if(report.isCritical&&!report.criticalNotificationDocumented) blockers.push('Document the critical finding notification first.');
    return blockers;
  }
  const verificationBlockers=verifyBlockers();

  return <article className="rounded-xl border border-slate-200 bg-white">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 p-4"><div><p className="font-semibold text-slate-950">{report.accessionNumber || 'Accession pending'} · {report.modality || 'Imaging study'}</p><p className="mt-1 text-sm text-slate-600"><RecordLink kind="patient" id={report.patientId}>{report.patientName || 'Patient'}</RecordLink> · MRN <RecordLink kind="patient" id={report.patientId}>{report.medicalRecordNumber || '—'}</RecordLink></p><p className="mt-1 text-xs text-slate-500">Order {human(report.orderStatus)} · Version {report.currentVersion} · Issued {date(report.issuedAt, true)}</p></div><div className="flex flex-wrap gap-2"><Status value={report.status} />{report.isCritical && <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800">Critical</span>}</div></div>
    {formError && <p className="mx-4 mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-900" role="alert" aria-live="assertive">{formError}</p>}
    <div className="grid gap-4 p-4 lg:grid-cols-2">
      <label className="text-sm font-medium text-slate-700">Findings<textarea id={fieldId('findings')} aria-invalid={Boolean(fieldErrors.findings)} aria-describedby={fieldErrors.findings ? fieldId('findings-error') : undefined} value={findings} onChange={(event) => {setFindings(event.target.value);setField('findings');clearFormError();}} readOnly={!canEditText || report.status === 'cancelled'} maxLength={10000} rows={4} className="mt-1 block w-full rounded-lg border border-slate-300 p-3 text-sm read-only:bg-slate-50" /><FieldError id={fieldId('findings-error')} message={fieldErrors.findings} /></label>
      <label className="text-sm font-medium text-slate-700">Impression<textarea id={fieldId('impression')} aria-invalid={Boolean(fieldErrors.impression)} aria-describedby={fieldErrors.impression ? fieldId('impression-error') : undefined} value={impression} onChange={(event) => {setImpression(event.target.value);setField('impression');clearFormError();}} readOnly={!canEditText || report.status === 'cancelled'} maxLength={10000} rows={4} className="mt-1 block w-full rounded-lg border border-slate-300 p-3 text-sm read-only:bg-slate-50" /><FieldError id={fieldId('impression-error')} message={fieldErrors.impression} /></label>
    </div>
    <div className="flex flex-wrap gap-2 border-t border-slate-100 px-4 py-3">
      {['draft','preliminary'].includes(report.status) && can('imaging_reports.update') && <button disabled={busy} onClick={() => save()} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-confirm">Save draft</button>}
      {report.status==='draft' && can('imaging_reports.update') && <button disabled={busy} onClick={() => mutateAction(`${path}/preliminary`, 'POST', {}, 'Report marked preliminary.')} className="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Mark preliminary</button>}
      {['preliminary','amended'].includes(report.status) && can('imaging_reports.verify') && <button disabled={busy || verificationBlockers.length > 0} title={verificationBlockers.join(' ')} onClick={() => mutateAction(`${path}/verify`, 'POST', {}, 'Report verified and finalized.')} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Verify and finalize</button>}
      {!report.isCritical && ['draft','preliminary','amended'].includes(report.status) && can('imaging_reports.update') && <button disabled={busy} onClick={() => mutateAction(`${path}/critical`, 'POST', {}, 'Report marked critical; follow-up is now required.')} className="rounded-lg border border-rose-300 px-3 py-2 text-xs font-semibold text-rose-800 disabled:opacity-50 btn-tone btn-confirm">Mark critical</button>}
      {['draft','preliminary','amended'].includes(report.status) && !can('imaging_reports.update') && <span className="self-center text-xs text-amber-900">Editing, preliminary status, and critical designation require Imaging report update permission.</span>}
      {['preliminary','amended'].includes(report.status) && can('imaging_reports.verify') && verificationBlockers.length > 0 && <p className="basis-full text-xs text-amber-900" role="status">Cannot verify yet: {verificationBlockers.join(' ')}</p>}
      {['preliminary','amended'].includes(report.status) && !can('imaging_reports.verify') && <span className="self-center text-xs text-amber-900">Verification requires Imaging report verify permission.</span>}
      {finalized && !can('imaging_reports.correct') && <span className="self-center text-xs text-amber-900">Correcting a finalized report requires Imaging report correct permission.</span>}
      {finalized && can('imaging_reports.correct') && <form noValidate className="flex flex-wrap items-center gap-2" onSubmit={(event) => {event.preventDefault();save(true);}}><label className="text-xs text-slate-700">Correction reason<input id={fieldId('reason')} aria-invalid={Boolean(fieldErrors.reason)} aria-describedby={fieldErrors.reason ? fieldId('reason-error') : undefined} value={reason} onChange={(event)=>{setReason(event.target.value);setField('reason');clearFormError();}} minLength={8} maxLength={1000} className="ml-2 h-9 w-56 rounded-md border border-slate-300 px-2" /></label><FieldError id={fieldId('reason-error')} message={fieldErrors.reason} /><button disabled={busy} className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-semibold text-amber-900 disabled:opacity-50 btn-tone btn-confirm">Save correction version</button></form>}
      {report.isCritical && can('imaging_reports.critical_notify') && <form noValidate className="flex flex-wrap items-center gap-2" onSubmit={(event) => {event.preventDefault();setFormError('');if(notifyRecipient.trim().length<2){setField('notifyRecipient','Enter the notified person or role.');setFormError('Identify who was notified before recording this event.');document.getElementById(fieldId('notifyRecipient'))?.focus();return;}mutateAction(`${path}/critical/notify`,'POST',{recipient:notifyRecipient,contactMethod:notifyMethod},'Notification documented manually; no external message was sent.');}}><label className="text-xs text-slate-700">Notified person<input id={fieldId('notifyRecipient')} aria-invalid={Boolean(fieldErrors.notifyRecipient)} aria-describedby={fieldErrors.notifyRecipient ? fieldId('notifyRecipient-error') : undefined} required minLength={2} maxLength={200} value={notifyRecipient} onChange={(event)=>{setNotifyRecipient(event.target.value);setField('notifyRecipient');clearFormError();}} placeholder="Person / role" className="ml-2 h-9 w-36 rounded-md border border-slate-300 px-2" /></label><FieldError id={fieldId('notifyRecipient-error')} message={fieldErrors.notifyRecipient} /><label className="text-xs text-slate-700">Method<select value={notifyMethod} onChange={(event) => setNotifyMethod(event.target.value as typeof notifyMethod)} className="ml-1 h-9 rounded-md border border-slate-300 bg-white px-2"><option value="phone">Phone</option><option value="in_person">In person</option><option value="secure_message">Secure message</option><option value="other">Other</option></select></label><button disabled={busy} className="h-9 rounded-lg bg-rose-700 px-3 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Record notification</button><span className="text-xs text-slate-500">Record each distinct manual contact; the application does not send messages.</span></form>}
      {report.isCritical && !can('imaging_reports.critical_notify') && <span className="self-center text-xs text-amber-900">Recording critical notification and acknowledgement requires Imaging critical notification permission.</span>}
      {report.isCritical && can('imaging_reports.critical_notify') && <form noValidate className="flex flex-wrap items-center gap-2" onSubmit={(event) => {event.preventDefault();setFormError('');if(!ackNotificationId){setField('ackNotificationId','Select a documented notification.');setFormError('Choose the notification this person is acknowledging.');document.getElementById(fieldId('ackNotificationId'))?.focus();return;}if(ackRecipient.trim().length<2){setField('ackRecipient','Enter the name or role of the person acknowledging.');setFormError('Identify the person acknowledging this finding.');document.getElementById(fieldId('ackRecipient'))?.focus();return;}if(duplicateAcknowledgement){setField('ackRecipient','This person has already acknowledged the selected notification.');setFormError('This acknowledgement is already recorded for that notification.');document.getElementById(fieldId('ackRecipient'))?.focus();return;}mutateAction(`${path}/critical/acknowledge`,'POST',{notificationEventId:ackNotificationId,recipient:ackRecipient},'Critical finding acknowledgement recorded.',()=>setHistoryRefresh((value)=>value+1));}}>
        <label className="text-xs text-slate-700">Notification<select id={fieldId('ackNotificationId')} aria-invalid={Boolean(fieldErrors.ackNotificationId)} aria-describedby={fieldErrors.ackNotificationId ? fieldId('ackNotificationId-error') : undefined} value={ackNotificationId} onChange={(event)=>{setAckNotificationId(event.target.value);setField('ackNotificationId');clearFormError();}} className="ml-2 h-9 rounded-md border border-slate-300 bg-white px-2"><option value="">Select notification</option>{notificationEvents.map((event)=><option key={event.id} value={event.id}>{event.recipient} · {date(event.occurredAt,true)}</option>)}</select><FieldError id={fieldId('ackNotificationId-error')} message={fieldErrors.ackNotificationId} /></label>
        <label className="text-xs text-slate-700">Acknowledging person<input id={fieldId('ackRecipient')} aria-invalid={Boolean(fieldErrors.ackRecipient)} aria-describedby={fieldErrors.ackRecipient ? fieldId('ackRecipient-error') : undefined} required minLength={2} maxLength={200} value={ackRecipient} onChange={(event)=>{setAckRecipient(event.target.value);setField('ackRecipient');clearFormError();}} placeholder="Name / role" className="ml-2 h-9 w-40 rounded-md border border-slate-300 px-2" /></label><FieldError id={fieldId('ackRecipient-error')} message={fieldErrors.ackRecipient} />
        <button disabled={busy || !notificationEvents.length} className="h-9 rounded-lg border border-rose-300 px-3 text-xs font-semibold text-rose-800 disabled:opacity-50 btn-tone btn-confirm">Record acknowledgement</button>{!notificationEvents.length && <span className="text-xs text-amber-900">Document a notification before recording an acknowledgement.</span>}
      </form>}
      {report.isCritical && organizationWidePermissions.has('imaging_reports.follow_up') && <section className="basis-full rounded-lg border border-rose-200 bg-rose-50 p-3" aria-label="Critical finding follow-up"><h3 className="font-semibold text-rose-950">Critical finding follow-up</h3><p className="mt-1 text-sm text-rose-900">Follow-up: {human(criticalFollowUpStatus)}. Finding resolution: {report.criticalFindingResolvedAt ? `documented ${date(report.criticalFindingResolvedAt,true)}` : 'not documented'}. Report verification and acknowledgement do not complete follow-up or resolve the finding.</p>{report.criticalFollowUpAssigneeName && <p className="mt-1 text-xs text-rose-900">Assigned to {report.criticalFollowUpAssigneeName}{report.criticalFollowUpDueAt ? ` · due ${date(report.criticalFollowUpDueAt,true)}` : ''}</p>}
        {criticalFollowUpStatus!=='completed' && <form noValidate className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event)=>{event.preventDefault();setFormError('');let dueAt:string|null=null;if(followUpDueAt){const parsed=new Date(followUpDueAt);if(!Number.isFinite(parsed.getTime())){setField('followUpDueAt','Enter a valid due date.');setFormError('Correct the follow-up due date.');document.getElementById(fieldId('followUpDueAt'))?.focus();return;}dueAt=parsed.toISOString();}mutateAction(`${path}/critical/follow-up/assign`,'POST',{dueAt},'Critical follow-up assigned to you.');}}><label className="text-xs text-slate-700">Optional due date<DateTimeField id={fieldId('followUpDueAt')} aria-invalid={Boolean(fieldErrors.followUpDueAt)} aria-describedby={fieldErrors.followUpDueAt ? fieldId('followUpDueAt-error') : undefined} value={followUpDueAt} onChange={(nextDate) => {setFollowUpDueAt(nextDate);setField('followUpDueAt');clearFormError();}} /><FieldError id={fieldId('followUpDueAt-error')} message={fieldErrors.followUpDueAt} /></label><button disabled={busy} className="h-9 rounded-md border border-rose-300 px-3 text-xs font-semibold text-rose-900 disabled:opacity-50 btn-tone btn-confirm">{criticalFollowUpStatus==='assigned' ? 'Assign / reassign to me' : 'Assign follow-up to me'}</button></form>}
        {criticalFollowUpStatus!=='completed' && <form noValidate className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event)=>{event.preventDefault();setFormError('');if(completionNote.trim().length<2){setField('completionNote','Enter a brief follow-up completion note.');setFormError('A note is required to record follow-up completion.');document.getElementById(fieldId('completionNote'))?.focus();return;}mutateAction(`${path}/critical/follow-up/complete`,'POST',{note:completionNote},'Critical follow-up completion recorded.');}}><label className="min-w-[240px] flex-1 text-xs text-slate-700">Follow-up completed note<textarea id={fieldId('completionNote')} aria-invalid={Boolean(fieldErrors.completionNote)} aria-describedby={fieldErrors.completionNote ? fieldId('completionNote-error') : undefined} minLength={2} maxLength={1000} value={completionNote} onChange={(event)=>{setCompletionNote(event.target.value);setField('completionNote');clearFormError();}} rows={2} className="mt-1 block w-full rounded-md border border-slate-300 p-2" /></label><FieldError id={fieldId('completionNote-error')} message={fieldErrors.completionNote} /><button disabled={busy} className="h-9 rounded-md bg-rose-700 px-3 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">Record follow-up complete</button></form>}
        {criticalFollowUpStatus==='completed' && !report.criticalFindingResolvedAt && <form noValidate className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event)=>{event.preventDefault();setFormError('');if(resolutionNote.trim().length<2){setField('resolutionNote','Enter a note documenting the resolution decision.');setFormError('A note is required to explicitly document finding resolution.');document.getElementById(fieldId('resolutionNote'))?.focus();return;}mutateAction(`${path}/critical/resolve`,'POST',{note:resolutionNote},'Critical finding resolution documented.');}}><label className="min-w-[240px] flex-1 text-xs text-slate-700">Resolution note<textarea id={fieldId('resolutionNote')} aria-invalid={Boolean(fieldErrors.resolutionNote)} aria-describedby={fieldErrors.resolutionNote ? fieldId('resolutionNote-error') : undefined} minLength={2} maxLength={1000} value={resolutionNote} onChange={(event)=>{setResolutionNote(event.target.value);setField('resolutionNote');clearFormError();}} rows={2} className="mt-1 block w-full rounded-md border border-slate-300 p-2" /></label><FieldError id={fieldId('resolutionNote-error')} message={fieldErrors.resolutionNote} /><button disabled={busy} className="h-9 rounded-md bg-rose-700 px-3 text-xs font-semibold text-white disabled:opacity-50">Document finding resolved</button></form>}
      </section>}
      {report.isCritical && !organizationWidePermissions.has('imaging_reports.follow_up') && <p className="basis-full text-xs text-amber-900">Assigning/completing critical follow-up or documenting finding resolution requires the Imaging critical follow-up permission. No role assignment is changed by this application update.</p>}
      {finalized && can('imaging_reports.correct') && <FieldError id={fieldId('reason-error')} message={fieldErrors.reason} />}
      {report.isCritical && formError && <p className="basis-full text-xs text-rose-800" role="alert">{formError}</p>}
      <button className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700" aria-expanded={historyOpen} onClick={() => setHistoryOpen((open)=>!open)}>Version / critical history</button>
    </div>
    {report.isCritical && <p className="px-4 pb-3 text-xs text-slate-600">Notification is a manually recorded event; the application does not send external messages. Verification, acknowledgement, follow-up completion, and explicit resolution are separate states.</p>}
    {historyError && <p className="px-4 pb-3 text-sm text-rose-800" role="alert">{historyError}</p>}
    {historyOpen && history && <div className="border-t border-slate-100 bg-slate-50 p-4"><h3 className="text-sm font-semibold text-slate-900">Report versions</h3>{history.versions.length ? <ol className="mt-2 space-y-3">{history.versions.map((version) => <li key={version.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><strong>Version {version.version} · {human(version.status)}</strong><span className="text-xs text-slate-500">{date(version.changedAt, true)} · {version.changedBy}</span></div><p className="mt-1 text-slate-700">Correction reason: {version.correctionReason}</p><p className="mt-2 whitespace-pre-wrap text-xs text-slate-600">{version.findings || 'No findings recorded'}{version.impression ? `\n\nImpression: ${version.impression}` : ''}</p></li>)}</ol> : <p className="mt-2 text-sm text-slate-500">No finalized versions have been amended.</p>}<h3 className="mt-4 text-sm font-semibold text-slate-900">Critical events</h3>{history.criticalEvents.length ? <ul className="mt-2 space-y-2">{history.criticalEvents.map((event) => <li key={event.id} className="text-sm text-slate-700">{human(event.eventType)} · {event.recipient} · {date(event.occurredAt, true)} · recorded by {event.recordedBy}{event.notificationEventId ? ` · notification ${event.notificationEventId.slice(0,8)}` : ''}</li>)}</ul> : <p className="mt-2 text-sm text-slate-500">No critical communication events recorded.</p>}</div>}
  </article>;
}

function ListToolbar({ title, search, status, onSearch, onStatus, total, statuses }: { title: string; search: string; status: string; onSearch: (value: string) => void; onStatus: (value: string) => void; total: number; statuses: string[] }) {
  return <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-950">{title}</h2><p className="text-xs text-slate-500">{total} matching records</p></div><div className="flex flex-wrap gap-2"><label className="text-sm"><span className="sr-only">Search this list</span><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search patient, accession, modality…" className="h-10 w-72 max-w-full rounded-lg border border-slate-300 bg-white px-3" /></label><label className="text-sm"><span className="sr-only">Filter by status</span><select value={status} onChange={(event) => onStatus(event.target.value)} className="h-10 rounded-lg border border-slate-300 bg-white px-3"><option value="">All statuses</option>{statuses.map((item) => <option value={item} key={item}>{human(item)}</option>)}</select></label></div></div>;
}
function Pagination({ offset, limit, total, busy, onChange }: { offset: number; limit: number; total: number; busy: boolean; onChange: (offset: number) => void }) {
  if (total <= limit) return null;
  const page = Math.floor(offset / limit) + 1; const pages = Math.ceil(total / limit);
  return <div className="flex items-center justify-end gap-3 text-sm text-slate-600"><span>Page {page} of {pages}</span><button disabled={busy || offset === 0} onClick={() => onChange(Math.max(0, offset - limit))} className="rounded-md border border-slate-300 px-3 py-2 font-semibold disabled:opacity-50 btn-tone btn-secondary">Previous</button><button disabled={busy || offset + limit >= total} onClick={() => onChange(offset + limit)} className="rounded-md border border-slate-300 px-3 py-2 font-semibold disabled:opacity-50 btn-tone btn-secondary">Next</button></div>;
}
function Status({ value }: { value: string }) { return <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{human(value)}</span>; }
function Empty({ children }: { children: React.ReactNode }) { return <div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center text-sm text-slate-500">{children}</div>; }
