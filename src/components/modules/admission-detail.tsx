'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { Icon } from '@/components/ui/icon';
import { StayBillPanel } from '@/components/modules/billing/stay-bill-panel';
import { canPerformPatientTransferTransition } from '@/modules/patient-transfers/patient-transfer-action-permission';
import {
  filterTransferDestinationBeds,
  filterTransferDestinationDepartments,
  filterTransferDestinationLocations,
  resolveTransferDestinationFacilityId,
  resolveTransferSourceDepartmentId,
} from './patient-transfer-source';
import { humanizeLabel } from '@/lib/labels';
import { DISCHARGE_CONDITIONS, DISCHARGE_DISPOSITIONS, dischargeLabel } from '@/modules/discharges/discharge-options';
import { RecordLink } from '@/components/ui/record-link';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { ADMISSION_TYPES, TRANSFER_TYPES, ORDER_PRIORITIES } from '@/lib/form-options';

const DISCHARGE_TEXT_LABELS = { finalDiagnosisSummary: 'Final diagnosis', treatmentSummary: 'Treatment given', medicationSummary: 'Medicines on discharge', followUpPlan: 'Follow-up plan' } as const;

type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; page: number; limit: number; totalPages: number }; error?: { message?: string } };
type Admission = {
  id: string; encounterId: string; patientId: string; admissionNumber: string; admittedByStaffName: string | null; admissionType: string | null;
  admissionSource: string | null; admissionReason: string | null; admittedAt: string; expectedDischargeAt: string | null; dischargedAt: string | null;
  dischargeDisposition: string | null; status: 'admitted' | 'discharged'; patientName: string | null; medicalRecordNumber: string | null;
  patientDateOfBirth: string | null; patientSexAtBirth: string | null; facilityId: string | null; facilityName: string | null;
  departmentId: string | null; departmentName: string | null; encounterNumber: string | null; encounterType: string | null; serviceType: string | null;
  encounterStatus: string | null; attendingStaffName: string | null; currentBedAssignmentId: string | null; currentBedId: string | null;
  currentBedNumber: string | null; currentBedType: string | null; currentWardId: string | null; currentWardName: string | null;
  currentRoomId: string | null; currentRoomNumber: string | null; currentLocationId: string | null; currentLocationName: string | null;
  currentFacilityId: string | null; currentFacilityName: string | null; currentAssignmentStartsAt: string | null;
};
type BedAssignment = { id: string; bedId: string; assignedByStaffId: string | null; startsAt: string; endsAt: string | null; status: string; reasonForChange: string | null };
type Discharge = { id: string; dischargedAt: string; disposition: string | null; finalDiagnosisSummary: string | null; treatmentSummary: string | null; dischargeInstructions: string | null; followUpPlan: string | null; medicationSummary: string | null; conditionAtDischarge: string | null };
type Transfer = { id: string; transferNumber: string; transferType: string; priority: string | null; fromFacilityId: string | null; toFacilityId: string | null; fromDepartmentId: string | null; toDepartmentId: string | null; fromLocationId: string | null; toLocationId: string | null; fromBedId: string | null; toBedId: string | null; reason: string; clinicalSummary: string | null; transportRequirements: string | null; status: string; requestedAt: string; requestedByStaffId: string | null; acceptedAt: string | null; departedAt: string | null; arrivedAt: string | null; completedAt: string | null; cancellationReason: string | null };
type Handover = { id: string; transferId: string; handoverAt: string | null; situation: string | null; background: string | null; assessment: string | null; recommendation: string | null; pendingTasks: string | null; medicationsSummary: string | null; equipmentSummary: string | null; note: string | null };
type Option = { id: string; name?: string; facilityId?: string | null; facilityName?: string; departmentId?: string | null; locationId?: string | null; effectiveLocationId?: string | null; wardName?: string; roomNumber?: string; bedNumber?: string; bedType?: string | null; locationName?: string; operationalStatus?: string };
type AuditItem = { id: string; action: string; occurredAt: string; actor: { name: string | null } | null; entityType: string | null; entityId: string | null };
type AuditData = { records: AuditItem[]; total: number; page: number; pageSize: number; totalPages: number };
type LookupState = { facilities: Option[]; departments: Option[]; locations: Option[]; beds: Option[] };

async function read<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let body: Envelope<T>;
  try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !body.success || body.data === undefined) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again to continue.' : body.error?.message || (response.status === 403 ? 'Your account does not have permission to perform this action.' : fallback));
  return body;
}
function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : 'Not recorded'; }
function messageOf(cause: unknown, fallback: string) { return cause instanceof Error ? cause.message : fallback; }
function date(value: string | null | undefined, withTime = false) {
  if (!value) return 'Not recorded';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return 'Not recorded';
  return new Intl.DateTimeFormat(undefined, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(parsed);
}
function toLocalDateTime(value?: string | null) { if (!value) return ''; const dateValue = new Date(value); dateValue.setMinutes(dateValue.getMinutes() - dateValue.getTimezoneOffset()); return dateValue.toISOString().slice(0, 16); }
const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>{children}</label>; }
function Info({ label, children }: { label: string; children?: React.ReactNode }) { return <div className="min-w-0"><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt><dd className="mt-1 break-words text-sm font-medium text-slate-800">{children || 'Not recorded'}</dd></div>; }
function Panel({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) { return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><div className="flex items-center justify-between gap-3"><h2 className="text-base font-semibold text-slate-900">{title}</h2>{action}</div><div className="mt-4">{children}</div></section>; }
function ErrorNotice({ children }: { children: React.ReactNode }) { return <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm leading-6 text-rose-800">{children}</p>; }

function TransferHandoverPanel({ transferId }: { transferId: string }) {
  const shell = useHospitalContext();
  const token = shell?.token;
  const canRead = shell?.context.permissions.includes('transfer_handovers.read') ?? false;
  const canCreate = shell?.context.permissions.includes('transfer_handovers.create') ?? false;
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Handover[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [create, setCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fields, setFields] = useState({ situation: '', background: '', assessment: '', recommendation: '', pendingTasks: '', medicationsSummary: '', equipmentSummary: '', note: '' });
  const load = useCallback(async () => {
    if (!token || !canRead) return;
    setLoading(true); setError('');
    try { const result = await read<Handover[]>(await fetch(`/api/v1/patient-transfers/${encodeURIComponent(transferId)}/handovers?page=1&limit=20`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }), 'Transfer handovers could not be loaded.'); setRows(result.data ?? []); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Transfer handovers could not be loaded.'); }
    finally { setLoading(false); }
  }, [canRead, token, transferId]);
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, open]);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (!token || !canCreate) return;
    setSaving(true); setError('');
    try {
      const response = await fetch(`/api/v1/patient-transfers/${encodeURIComponent(transferId)}/handovers`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transferId, ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.trim() || null])) }) });
      await read<Handover>(response, 'The transfer handover could not be saved.');
      setCreate(false); setFields({ situation: '', background: '', assessment: '', recommendation: '', pendingTasks: '', medicationsSummary: '', equipmentSummary: '', note: '' }); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The transfer handover could not be saved.'); }
    finally { setSaving(false); }
  }
  if (!canRead && !canCreate) return null;
  return <div className="mt-4 border-t border-slate-100 pt-3"><div className="flex flex-wrap items-center justify-between gap-2"><button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="text-xs font-semibold text-blue-800">{open ? 'Hide' : 'View'} handover records</button>{canCreate && open && <button type="button" onClick={() => setCreate((value) => !value)} className="text-xs font-semibold text-blue-800">{create ? 'Close handover form' : 'Add handover'}</button>}</div>{open && <div className="mt-3 space-y-3">{loading ? <p role="status" className="text-xs text-slate-500">Loading handover records…</p> : error && <p role="alert" className="text-xs text-rose-800">{error}</p>}{rows.map((handover) => <article key={handover.id} className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-700">Handover · {date(handover.handoverAt, true)}</p><dl className="mt-2 grid gap-2 sm:grid-cols-2">{(['situation', 'background', 'assessment', 'recommendation', 'pendingTasks', 'medicationsSummary', 'equipmentSummary', 'note'] as const).filter((key) => Boolean(handover[key])).map((key) => <div key={key}><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{human(key)}</dt><dd className="mt-0.5 whitespace-pre-wrap text-xs leading-5 text-slate-700">{handover[key]}</dd></div>)}</dl></article>)}{!loading && rows.length === 0 && !error && <p className="text-xs text-slate-500">No handover records are available.</p>}{create && <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-200 p-3">{error && <p role="alert" className="text-xs text-rose-800">{error}</p>}<div className="grid gap-3 sm:grid-cols-2">{(['situation', 'background', 'assessment', 'recommendation', 'pendingTasks', 'medicationsSummary', 'equipmentSummary', 'note'] as const).map((key) => <Field key={key} label={human(key)}><textarea rows={2} maxLength={10000} className={`${inputClass} py-2`} value={fields[key]} onChange={(event) => setFields((current) => ({ ...current, [key]: event.target.value }))} /></Field>)}</div><div className="flex justify-end"><button disabled={saving} className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{saving ? 'Saving…' : 'Save handover'}</button></div></form>}</div>}</div>;
}

export function AdmissionDetail({ admissionId }: { admissionId: string }) {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const organizationWidePermissions = useMemo(() => new Set(shell?.context.organizationWidePermissions ?? []), [shell?.context.organizationWidePermissions]);
  const [admission, setAdmission] = useState<Admission | null>(null);
  const [assignments, setAssignments] = useState<BedAssignment[]>([]);
  const [discharge, setDischarge] = useState<Discharge | null>(null);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [audit, setAudit] = useState<AuditItem[]>([]);
  const [relatedErrors, setRelatedErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [operationError, setOperationError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [bedForm, setBedForm] = useState(false);
  const [bedOptions, setBedOptions] = useState<Option[]>([]);
  const [bedId, setBedId] = useState('');
  const [bedReason, setBedReason] = useState('');
  const [dischargeForm, setDischargeForm] = useState(false);
  const [dischargeValues, setDischargeValues] = useState({ dischargedAt: new Date().toISOString().slice(0, 16), disposition: '', finalDiagnosisSummary: '', treatmentSummary: '', dischargeInstructions: '', followUpPlan: '', medicationSummary: '', conditionAtDischarge: '' });
  const [editForm, setEditForm] = useState(false);
  const [editValues, setEditValues] = useState({ admissionType: '', admissionSource: '', admissionReason: '', admittedAt: '', expectedDischargeAt: '' });
  const [transferForm, setTransferForm] = useState(false);
  const [lookupState, setLookupState] = useState<LookupState>({ facilities: [], departments: [], locations: [], beds: [] });
  const [lookupsLoading, setLookupsLoading] = useState(false);
  const [transferValues, setTransferValues] = useState({ transferNumber: '', transferType: '', priority: '', toFacilityId: '', toDepartmentId: '', toLocationId: '', toBedId: '', reason: '', clinicalSummary: '', transportRequirements: '', externalDestinationName: '' });
  const canReadPatient = permissions.has('patients.read');

  const fetchApi = useCallback(async <T,>(path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return read<T>(await fetch(path, { ...init, headers, cache: 'no-store' }), 'The admission service could not complete the request.');
  }, [token]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true); setError(''); setRelatedErrors({});
    try {
      const result = await fetchApi<Admission>(`/api/v1/admissions/${encodeURIComponent(admissionId)}`);
      const record = result.data!; setAdmission(record);
      const jobs: Promise<void>[] = [];
      if (organizationWidePermissions.has('bed_assignments.read')) jobs.push(fetchApi<BedAssignment[]>(`/api/v1/admissions/${encodeURIComponent(admissionId)}/bed-assignments?limit=100&page=1`).then((res) => setAssignments(res.data ?? [])).catch((cause) => { setAssignments([]); setRelatedErrors((current) => ({ ...current, beds: messageOf(cause, 'Bed assignment history could not be loaded.') })); }));
      if (permissions.has('discharges.read')) jobs.push(fetchApi<Discharge>(`/api/v1/admissions/${encodeURIComponent(admissionId)}/discharge`).then((res) => setDischarge(res.data ?? null)).catch((cause) => { setDischarge(null); setRelatedErrors((current) => ({ ...current, discharge: messageOf(cause, 'The discharge record could not be loaded.') })); }));
      if (permissions.has('patient_transfers.read')) jobs.push(fetchApi<Transfer[]>(`/api/v1/encounters/${encodeURIComponent(record.encounterId)}/transfers?admissionId=${encodeURIComponent(admissionId)}&limit=100&page=1`).then((res) => setTransfers(res.data ?? [])).catch((cause) => { setTransfers([]); setRelatedErrors((current) => ({ ...current, transfers: messageOf(cause, 'Transfer records could not be loaded.') })); }));
      if (permissions.has('audit.read') && canReadPatient) jobs.push(fetchApi<AuditData>(`/api/v1/audit?patientId=${encodeURIComponent(record.patientId)}&page=1&pageSize=30&range=all`).then((res) => setAudit(res.data?.records ?? [])).catch((cause) => { setAudit([]); setRelatedErrors((current) => ({ ...current, audit: messageOf(cause, 'Activity records could not be loaded.') })); }));
      await Promise.allSettled(jobs);
      setEditValues({ admissionType: record.admissionType ?? '', admissionSource: record.admissionSource ?? '', admissionReason: record.admissionReason ?? '', admittedAt: toLocalDateTime(record.admittedAt), expectedDischargeAt: toLocalDateTime(record.expectedDischargeAt) });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The admission could not be loaded.'); }
    finally { setLoading(false); }
  }, [admissionId, canReadPatient, fetchApi, organizationWidePermissions, permissions, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, retry]);

  async function submitBed(event: React.FormEvent) {
    event.preventDefault(); if (!admission || !bedId) return;
    setBusy('bed'); setOperationError('');
    try { await fetchApi(`/api/v1/admissions/${encodeURIComponent(admission.id)}/bed-assignments`, { method: 'POST', body: JSON.stringify({ bedId, reasonForChange: bedReason || null }) }); setBedForm(false); setBedId(''); setBedReason(''); setNotice('Bed assignment saved.'); await load(); }
    catch (cause) { setOperationError(cause instanceof Error ? cause.message : 'The bed could not be assigned.'); }
    finally { setBusy(''); }
  }

  async function openBedForm() {
    setBedForm(true); setOperationError('');
    if (!organizationWidePermissions.has('beds.read')) return;
    setBusy('beds');
    try { const result = await fetchApi<Option[]>('/api/v1/beds?active=true&operationalStatus=available&availableOnly=true&page=1&limit=100'); setBedOptions(result.data ?? []); }
    catch (cause) { setOperationError(cause instanceof Error ? cause.message : 'Available beds could not be loaded.'); }
    finally { setBusy(''); }
  }

  async function submitDischarge(event: React.FormEvent) {
    event.preventDefault(); if (!admission) return;
    setBusy('discharge'); setOperationError('');
    try {
      const body: Record<string, string | null> = { dischargedAt: new Date(dischargeValues.dischargedAt).toISOString(), disposition: dischargeValues.disposition.trim() };
      for (const key of ['finalDiagnosisSummary', 'treatmentSummary', 'dischargeInstructions', 'followUpPlan', 'medicationSummary', 'conditionAtDischarge'] as const) body[key] = dischargeValues[key].trim() || null;
      await fetchApi(`/api/v1/admissions/${encodeURIComponent(admission.id)}/discharge`, { method: 'POST', body: JSON.stringify(body) });
      setDischargeForm(false); setNotice('Discharge recorded successfully.'); await load();
    } catch (cause) { setOperationError(cause instanceof Error ? cause.message : 'The discharge could not be recorded.'); }
    finally { setBusy(''); }
  }

  async function submitEdit(event: React.FormEvent) {
    event.preventDefault(); if (!admission) return;
    setBusy('edit'); setOperationError('');
    try {
      await fetchApi(`/api/v1/admissions/${encodeURIComponent(admission.id)}`, { method: 'PATCH', body: JSON.stringify({
        admissionType: editValues.admissionType || null, admissionSource: editValues.admissionSource || null, admissionReason: editValues.admissionReason || null,
        admittedAt: new Date(editValues.admittedAt).toISOString(), expectedDischargeAt: editValues.expectedDischargeAt ? new Date(editValues.expectedDischargeAt).toISOString() : null,
      }) });
      setEditForm(false); setNotice('Admission details updated.'); await load();
    } catch (cause) { setOperationError(cause instanceof Error ? cause.message : 'The admission could not be updated.'); }
    finally { setBusy(''); }
  }

  async function openTransferForm() {
    setTransferForm(true); setOperationError('');
    const canLoad = permissions.has('facilities.read') && permissions.has('departments.read') && permissions.has('locations.read') && permissions.has('beds.read');
    if (!canLoad) return;
    setLookupsLoading(true);
    try {
      const [facilities, departments, locations, beds] = await Promise.all([
        fetchApi<Option[]>('/api/v1/facilities?page=1&limit=100'),
        fetchApi<Option[]>('/api/v1/departments?page=1&limit=100'),
        fetchApi<Option[]>('/api/v1/locations?page=1&limit=100'),
        fetchApi<Option[]>('/api/v1/beds?active=true&operationalStatus=available&availableOnly=true&page=1&limit=100'),
      ]);
      setLookupState({ facilities: facilities.data ?? [], departments: departments.data ?? [], locations: locations.data ?? [], beds: beds.data ?? [] });
    } catch (cause) { setOperationError(cause instanceof Error ? cause.message : 'Transfer destinations could not be loaded.'); }
    finally { setLookupsLoading(false); }
  }

  async function submitTransfer(event: React.FormEvent) {
    event.preventDefault(); if (!admission) return;
    setBusy('transfer'); setOperationError('');
    try {
      const sourceFacilityId = admission.currentFacilityId || admission.facilityId;
      if (!sourceFacilityId) throw new Error('The encounter facility is not recorded.');
      await fetchApi(`/api/v1/encounters/${encodeURIComponent(admission.encounterId)}/transfers`, { method: 'POST', body: JSON.stringify({
        facilityId: admission.facilityId, patientId: admission.patientId, encounterId: admission.encounterId, admissionId: admission.id,
        transferNumber: transferValues.transferNumber.trim(), transferType: transferValues.transferType.trim(), priority: transferValues.priority || null,
        fromFacilityId: sourceFacilityId, toFacilityId: transferValues.toFacilityId || sourceFacilityId,
        fromDepartmentId: resolveTransferSourceDepartmentId(admission.departmentId, sourceFacilityId, lookupState.departments), toDepartmentId: transferValues.toDepartmentId || null,
        fromLocationId: admission.currentLocationId, toLocationId: transferValues.toLocationId || null,
        fromBedId: admission.currentBedId, toBedId: transferValues.toBedId || null,
        reason: transferValues.reason.trim(), clinicalSummary: transferValues.clinicalSummary || null,
        transportRequirements: transferValues.transportRequirements || null, externalDestinationName: transferValues.externalDestinationName || null,
      }) });
      setTransferForm(false); setNotice('Transfer request created.'); await load();
    } catch (cause) { setOperationError(cause instanceof Error ? cause.message : 'The transfer could not be created.'); }
    finally { setBusy(''); }
  }

  async function advanceTransfer(transfer: Transfer, status: string) {
    const prompt = status === 'cancelled' ? window.prompt('Record the reason for cancellation:') : null;
    if (status === 'cancelled' && !prompt?.trim()) return;
    setBusy(transfer.id); setOperationError('');
    try { await fetchApi(`/api/v1/patient-transfers/${encodeURIComponent(transfer.id)}`, { method: 'PATCH', body: JSON.stringify({ status, cancellationReason: prompt }) }); setNotice(`Transfer marked ${human(status).toLowerCase()}.`); await load(); }
    catch (cause) { setOperationError(cause instanceof Error ? cause.message : 'The transfer could not be updated.'); }
    finally { setBusy(''); }
  }

  if (loading) return <main className="mx-auto max-w-7xl space-y-4 px-4 py-6 sm:px-6 lg:px-8" aria-label="Loading admission"><div className="h-36 animate-pulse rounded-2xl bg-slate-100"/><div className="grid gap-4 lg:grid-cols-2"><div className="h-64 animate-pulse rounded-2xl bg-slate-100"/><div className="h-64 animate-pulse rounded-2xl bg-slate-100"/></div></main>;
  if (error || !admission) return <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6"><Link href="/admissions" className="text-sm font-semibold text-blue-700">← Admissions</Link>{notice && <p role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}<div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 p-5"><p role="alert" className="text-sm text-rose-800">{error || 'Admission not found.'}</p><button onClick={() => setRetry((value) => value + 1)} className="mt-3 rounded-lg border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-900 btn-tone btn-secondary">Try again</button></div></main>;

  const canModify = permissions.has('admissions.update') && admission.status === 'admitted';
  const canAssignBed = organizationWidePermissions.has('bed_assignments.create')
    && organizationWidePermissions.has('beds.read')
    && admission.status === 'admitted';
  const canDischarge = permissions.has('discharges.create') && admission.status === 'admitted';
  const canTransfer = permissions.has('patient_transfers.create') && admission.status === 'admitted';
  const sourceFacilityId = admission.currentFacilityId || admission.facilityId;
  const destinationFacilityId = resolveTransferDestinationFacilityId(transferValues.toFacilityId, sourceFacilityId);
  const destinationDepartments = filterTransferDestinationDepartments(lookupState.departments, destinationFacilityId);
  const destinationLocations = filterTransferDestinationLocations(lookupState.locations, destinationFacilityId, transferValues.toDepartmentId);
  const destinationBeds = filterTransferDestinationBeds(lookupState.beds, destinationFacilityId, transferValues.toDepartmentId, transferValues.toLocationId, lookupState.locations);
  const sourceFacilityName = lookupState.facilities.find((facility) => facility.id === sourceFacilityId)?.name
    || admission.currentFacilityName || admission.facilityName || 'Same facility';
  const sourceDepartmentMatchesFacility = resolveTransferSourceDepartmentId(admission.departmentId, sourceFacilityId || '', lookupState.departments) !== null;
  const sourceDepartmentWillBeOmitted = Boolean(transferForm && !lookupsLoading && admission.departmentId && !sourceDepartmentMatchesFacility);
  const currentBed = [admission.currentWardName, admission.currentRoomNumber && `Room ${admission.currentRoomNumber}`, admission.currentBedNumber && `Bed ${admission.currentBedNumber}`].filter(Boolean).join(' · ');

  return <main className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
    <div className="flex flex-wrap items-center justify-between gap-3"><Link href="/admissions" className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"><span aria-hidden="true">←</span> Admissions</Link><div className="flex flex-wrap gap-2">{canReadPatient && <><Link href={`/patients/${encodeURIComponent(admission.patientId)}`} className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Patient profile</Link><Link href={`/clinical/${encodeURIComponent(admission.patientId)}`} className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Clinical record</Link></>}{canModify && <button type="button" onClick={() => { setEditValues({ admissionType: admission.admissionType ?? '', admissionSource: admission.admissionSource ?? '', admissionReason: admission.admissionReason ?? '', admittedAt: toLocalDateTime(admission.admittedAt), expectedDischargeAt: toLocalDateTime(admission.expectedDischargeAt) }); setOperationError(''); setEditForm(true); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-900 px-3 text-sm font-semibold text-white hover:bg-slate-800 btn-tone btn-view"><Icon name="settings" size={16}/>Edit details</button>}</div></div>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}
    {operationError && <ErrorNotice>{operationError}</ErrorNotice>}
    {Object.entries(relatedErrors).map(([section, message]) => <ErrorNotice key={section}>{human(section)} could not be loaded: {message}</ErrorNotice>)}

    <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7"><div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-[.13em] text-blue-700">Admission record</p><div className="mt-1 flex flex-wrap items-center gap-3"><h1 className="break-all text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">{admission.admissionNumber}</h1><span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${admission.status === 'admitted' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-100 text-slate-700'}`}>{human(admission.status)}</span></div><h2 className="mt-3 break-words text-lg font-semibold text-slate-900"><RecordLink kind="patient" id={admission.patientId}>{admission.patientName || 'Patient name not recorded'}</RecordLink></h2><p className="mt-1 text-sm text-slate-600">MRN <RecordLink kind="patient" id={admission.patientId}>{admission.medicalRecordNumber || 'Not recorded'}</RecordLink>{admission.patientDateOfBirth ? ` · DOB ${date(admission.patientDateOfBirth)}` : ''}{admission.patientSexAtBirth ? ` · ${human(admission.patientSexAtBirth)}` : ''}</p></div><div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:min-w-[250px]"><Info label="Admitted">{date(admission.admittedAt, true)}</Info><Info label="Expected discharge">{date(admission.expectedDischargeAt, true)}</Info><Info label="Admitted by">{admission.admittedByStaffName}</Info><Info label="Encounter"><RecordLink kind="encounter" id={admission.encounterId} patientId={admission.patientId}>{admission.encounterNumber}</RecordLink></Info></div></div><div className="mt-5 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2 lg:grid-cols-4"><Info label="Admission type">{human(admission.admissionType)}</Info><Info label="Admission source">{human(admission.admissionSource)}</Info><Info label="Facility">{admission.facilityName}</Info><Info label="Department">{admission.departmentName}</Info></div><div className="mt-4 flex flex-wrap gap-2">{canAssignBed && <button type="button" onClick={() => void openBedForm()} className="min-h-10 rounded-lg border border-blue-200 bg-blue-50 px-3 text-sm font-semibold text-blue-800 hover:bg-blue-100 btn-tone btn-confirm">Assign or change bed</button>}{canTransfer && <button type="button" onClick={() => void openTransferForm()} className="min-h-10 rounded-lg border border-blue-200 bg-white px-3 text-sm font-semibold text-blue-800 hover:bg-blue-50 btn-tone btn-confirm">Request transfer</button>}{canDischarge && <button type="button" onClick={() => { setOperationError(''); setDischargeForm(true); }} className="min-h-10 rounded-lg border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-800 hover:bg-rose-100 btn-tone btn-confirm">Record discharge</button>}</div>{admission.status === 'admitted' && permissions.has('bed_assignments.create') && !organizationWidePermissions.has('bed_assignments.create') && <p className="mt-3 text-xs text-slate-600">Bed assignment requires organization-wide bed_assignments.create access.</p>}{admission.status === 'admitted' && organizationWidePermissions.has('bed_assignments.create') && !organizationWidePermissions.has('beds.read') && <p className="mt-3 text-xs text-slate-600">Bed assignment also requires organization-wide beds.read access to choose an available bed.</p>}</header>

    <div className="grid gap-5 lg:grid-cols-2"><Panel title="Patient and encounter"><dl className="grid grid-cols-2 gap-x-5 gap-y-5"><Info label="Patient"><RecordLink kind="patient" id={admission.patientId}>{admission.patientName}</RecordLink></Info><Info label="MRN"><RecordLink kind="patient" id={admission.patientId}>{admission.medicalRecordNumber}</RecordLink></Info><Info label="DOB">{date(admission.patientDateOfBirth)}</Info><Info label="Sex at birth">{human(admission.patientSexAtBirth)}</Info><Info label="Encounter type">{human(admission.encounterType)}</Info><Info label="Encounter status">{human(admission.encounterStatus)}</Info><Info label="Service type">{human(admission.serviceType)}</Info><Info label="Attending staff">{admission.attendingStaffName}</Info></dl>{admission.admissionReason && <div className="mt-5 border-t border-slate-100 pt-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Admission reason</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{admission.admissionReason}</p></div>}</Panel>
      <Panel title="Current location"><dl className="grid grid-cols-2 gap-x-5 gap-y-5"><Info label="Facility">{admission.currentFacilityName || admission.facilityName}</Info><Info label="Location">{admission.currentLocationName}</Info><Info label="Ward">{admission.currentWardName}</Info><Info label="Room">{admission.currentRoomNumber}</Info><Info label="Bed">{admission.currentBedNumber}</Info><Info label="Bed type">{human(admission.currentBedType)}</Info><Info label="Assigned since">{date(admission.currentAssignmentStartsAt, true)}</Info><Info label="Department">{admission.departmentName}</Info></dl>{!currentBed && <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">No current bed assignment is recorded.</p>}</Panel>
    </div>

    {organizationWidePermissions.has('bed_assignments.read') && <Panel title="Bed assignment history" action={canAssignBed ? <button type="button" onClick={() => void openBedForm()} className="text-sm font-semibold text-blue-700">Assign bed</button> : null}>{assignments.length ? <ol className="divide-y divide-slate-100">{assignments.map((item) => <li key={item.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-semibold text-slate-800">Bed {item.bedId}</p><p className="mt-1 text-xs text-slate-500">{date(item.startsAt, true)}{item.endsAt ? ` to ${date(item.endsAt, true)}` : ' · Current assignment'}</p>{item.reasonForChange && <p className="mt-1 text-xs text-slate-500">{item.reasonForChange}</p>}</div><span className="w-fit rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{human(item.status)}</span></li>)}</ol> : <p className="text-sm text-slate-500">No bed assignment history is available.</p>}</Panel>}

    {permissions.has('discharges.read') && <Panel title="Discharge record">{discharge ? <><dl className="grid gap-4 sm:grid-cols-2"><Info label="Discharged at">{date(discharge.dischargedAt, true)}</Info><Info label="Disposition">{discharge.disposition ? dischargeLabel(DISCHARGE_DISPOSITIONS, discharge.disposition) : human(discharge.disposition)}</Info><Info label="Condition at discharge">{discharge.conditionAtDischarge ? dischargeLabel(DISCHARGE_CONDITIONS, discharge.conditionAtDischarge) : 'Not recorded'}</Info><Info label="Final diagnosis summary">{discharge.finalDiagnosisSummary}</Info><Info label="Treatment summary">{discharge.treatmentSummary}</Info><Info label="Medication summary">{discharge.medicationSummary}</Info><Info label="Follow-up plan">{discharge.followUpPlan}</Info></dl>{discharge.dischargeInstructions && <div className="mt-4 border-t border-slate-100 pt-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Discharge instructions</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{discharge.dischargeInstructions}</p></div>}</> : <p className="text-sm text-slate-500">{admission.status === 'discharged' ? 'Discharge details are not available to this account.' : 'Not discharged yet.'}</p>}</Panel>}

    {permissions.has('patient_transfers.read') && <Panel title="Transfers" action={canTransfer ? <button type="button" onClick={() => void openTransferForm()} className="text-sm font-semibold text-blue-700">Request transfer</button> : null}>{transfers.length ? <div className="space-y-3">{transfers.map((transfer) => <article key={transfer.id} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900"><RecordLink kind="transfer" id={transfer.id}>{transfer.transferNumber}</RecordLink> · {human(transfer.transferType)}</h3><p className="mt-1 text-xs text-slate-500">Requested {date(transfer.requestedAt, true)} · Priority {human(transfer.priority)}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{human(transfer.status)}</span></div><p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{transfer.reason}</p><div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2"><p>From bed: {transfer.fromBedId || 'Not recorded'}</p><p>To bed: {transfer.toBedId || 'Not recorded'}</p><p>From location: {transfer.fromLocationId || 'Not recorded'}</p><p>To location: {transfer.toLocationId || 'Not recorded'}</p></div><div className="mt-3 flex flex-wrap gap-2">{canPerformPatientTransferTransition('accepted', permissions) && transfer.status === 'requested' && <button disabled={busy === transfer.id} onClick={() => void advanceTransfer(transfer, 'accepted')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 btn-tone btn-confirm">Accept</button>}{canPerformPatientTransferTransition('departed', permissions) && transfer.status === 'accepted' && <button disabled={busy === transfer.id} onClick={() => void advanceTransfer(transfer, 'departed')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 btn-tone btn-confirm">Mark departed</button>}{canPerformPatientTransferTransition('arrived', permissions) && transfer.status === 'departed' && <button disabled={busy === transfer.id} onClick={() => void advanceTransfer(transfer, 'arrived')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 btn-tone btn-confirm">Mark arrived</button>}{canPerformPatientTransferTransition('completed', permissions) && transfer.status === 'arrived' && <button disabled={busy === transfer.id} onClick={() => void advanceTransfer(transfer, 'completed')} className="rounded-lg bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white btn-tone btn-confirm">Complete transfer</button>}{canPerformPatientTransferTransition('cancelled', permissions) && !['completed', 'cancelled'].includes(transfer.status) && <button disabled={busy === transfer.id} onClick={() => void advanceTransfer(transfer, 'cancelled')} className="rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-semibold text-rose-800 btn-tone btn-danger">Cancel transfer</button>}</div>{(permissions.has('transfer_handovers.read') || permissions.has('transfer_handovers.create')) && <TransferHandoverPanel transferId={transfer.id}/>}</article>)}</div> : <p className="text-sm text-slate-500">No transfers recorded for this admission.</p>}</Panel>}

    {permissions.has('audit.read') && canReadPatient && <Panel title="Admission and patient activity">{audit.length ? <ol className="divide-y divide-slate-100">{audit.map((item) => <li key={item.id} className="py-3 first:pt-0 last:pb-0"><div className="flex flex-wrap items-start justify-between gap-2"><p className="text-sm font-semibold text-slate-800">{human(item.action)}</p><time className="text-xs text-slate-500">{date(item.occurredAt, true)}</time></div><p className="mt-1 text-xs text-slate-500">{item.actor?.name || 'System user'} · {human(item.entityType)}</p></li>)}</ol> : <p className="text-sm text-slate-500">No activity is available for this patient.</p>}</Panel>}

    {bedForm && <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5"><section role="dialog" aria-modal="true" aria-labelledby="assign-bed-heading" className="max-h-[94vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"><div className="flex justify-between gap-3"><div><h2 id="assign-bed-heading" className="text-lg font-semibold text-slate-950">Assign a bed</h2><p className="mt-1 text-sm text-slate-600">Available beds are filtered from this organization’s active bed records.</p></div><button type="button" onClick={() => setBedForm(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">×</button></div>{!permissions.has('beds.read') ? <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Bed read access is required to choose an available bed.</p> : <form onSubmit={submitBed} className="mt-5 space-y-4">{busy === 'beds' ? <p className="text-sm text-slate-500">Loading available beds…</p> : <Field label="Available bed"><select required value={bedId} onChange={(event) => setBedId(event.target.value)} className={inputClass}><option value="">Choose a bed</option>{bedOptions.map((bed) => <option key={bed.id} value={bed.id}>{[bed.facilityName, bed.wardName, bed.roomNumber && `Room ${bed.roomNumber}`, `Bed ${bed.bedNumber}`, bed.bedType].filter(Boolean).join(' · ')}</option>)}</select>{bedOptions.length === 0 && <span className="mt-1 block text-xs text-slate-500">No currently available beds were returned.</span>}</Field>}<Field label="Reason for assignment or change"><input className={inputClass} maxLength={255} value={bedReason} onChange={(event) => setBedReason(event.target.value)} /></Field><div className="flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => setBedForm(false)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 btn-tone btn-danger">Cancel</button><button disabled={!bedId || busy === 'bed' || busy === 'beds'} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy === 'bed' ? 'Saving…' : 'Assign bed'}</button></div></form>}</section></div>}

    {dischargeForm && <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5"><section role="dialog" aria-modal="true" aria-labelledby="discharge-heading" className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"><div className="flex justify-between gap-3"><div><h2 id="discharge-heading" className="text-lg font-semibold text-slate-950">Record discharge</h2><p className="mt-1 text-sm text-slate-600">This closes the admission and its active bed assignment after the server confirms the discharge.</p></div><button type="button" onClick={() => setDischargeForm(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">×</button></div>{token && <StayBillPanel admissionId={admission.id} token={token} permissions={permissions} />}<form onSubmit={submitDischarge} className="mt-5 space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Field label="Discharged at"><input required type="datetime-local" className={inputClass} value={dischargeValues.dischargedAt} onChange={(event) => setDischargeValues((current) => ({ ...current, dischargedAt: event.target.value }))} /></Field><Field label="Disposition"><select required className={inputClass} value={dischargeValues.disposition} onChange={(event) => setDischargeValues((current) => ({ ...current, disposition: event.target.value }))}><option value="">Choose disposition</option>{DISCHARGE_DISPOSITIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field><Field label="Condition at discharge"><select className={inputClass} value={dischargeValues.conditionAtDischarge} onChange={(event) => setDischargeValues((current) => ({ ...current, conditionAtDischarge: event.target.value }))}><option value="">Choose condition</option>{DISCHARGE_CONDITIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>{(['finalDiagnosisSummary', 'treatmentSummary', 'medicationSummary', 'followUpPlan'] as const).map((key) => <Field key={key} label={DISCHARGE_TEXT_LABELS[key]}><textarea rows={3} maxLength={5000} className={`${inputClass} py-2.5`} value={dischargeValues[key]} onChange={(event) => setDischargeValues((current) => ({ ...current, [key]: event.target.value }))} /></Field>)}</div><Field label="Discharge instructions"><textarea rows={3} maxLength={5000} className={`${inputClass} py-2.5`} value={dischargeValues.dischargeInstructions} onChange={(event) => setDischargeValues((current) => ({ ...current, dischargeInstructions: event.target.value }))} /></Field><div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" onClick={() => setDischargeForm(false)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 btn-tone btn-danger">Cancel</button><button disabled={busy === 'discharge'} className="min-h-10 rounded-lg bg-rose-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy === 'discharge' ? 'Recording…' : 'Confirm discharge'}</button></div></form></section></div>}

    {editForm && <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5"><section role="dialog" aria-modal="true" aria-labelledby="edit-admission-heading" className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"><div className="flex justify-between gap-3"><div><h2 id="edit-admission-heading" className="text-lg font-semibold text-slate-950">Edit admission details</h2><p className="mt-1 text-sm text-slate-600">Admission number, patient, encounter, staff and status remain server controlled.</p></div><button type="button" onClick={() => setEditForm(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">×</button></div><form onSubmit={submitEdit} className="mt-5 space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Field label="Admission type"><ChoiceSelect allowOther aria-label="Admission type" className={inputClass} options={ADMISSION_TYPES} value={editValues.admissionType} onChange={(value) => setEditValues((current) => ({ ...current, admissionType: value }))} /></Field><Field label="Admission source"><input className={inputClass} value={editValues.admissionSource} onChange={(event) => setEditValues((current) => ({ ...current, admissionSource: event.target.value }))} /></Field><Field label="Admitted at"><input required type="datetime-local" className={inputClass} value={editValues.admittedAt} onChange={(event) => setEditValues((current) => ({ ...current, admittedAt: event.target.value }))} /></Field><Field label="Expected discharge"><input type="datetime-local" className={inputClass} value={editValues.expectedDischargeAt} onChange={(event) => setEditValues((current) => ({ ...current, expectedDischargeAt: event.target.value }))} /></Field></div><Field label="Admission reason"><textarea rows={3} className={`${inputClass} py-2.5`} maxLength={5000} value={editValues.admissionReason} onChange={(event) => setEditValues((current) => ({ ...current, admissionReason: event.target.value }))} /></Field><div className="flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => setEditForm(false)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 btn-tone btn-danger">Cancel</button><button disabled={busy === 'edit'} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy === 'edit' ? 'Saving…' : 'Save changes'}</button></div></form></section></div>}

    {transferForm && <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5"><section role="dialog" aria-modal="true" aria-labelledby="transfer-heading" className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6"><div className="flex justify-between gap-3"><div><h2 id="transfer-heading" className="text-lg font-semibold text-slate-950">Request patient transfer</h2><p className="mt-1 text-sm text-slate-600">Source references use the current admission location. Destination records must belong to this organization.</p></div><button type="button" onClick={() => setTransferForm(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">×</button></div>{!['facilities.read', 'departments.read', 'locations.read', 'beds.read'].every((permission) => permissions.has(permission)) ? <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm leading-6 text-amber-900">Facility, department, location and bed read access is required to select a transfer destination.</p> : <form onSubmit={submitTransfer} className="mt-5 space-y-4">{operationError && <ErrorNotice>{operationError}</ErrorNotice>}{sourceDepartmentWillBeOmitted && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The encounter department belongs to a different facility than the current bed, so it will be left unset on this transfer. The server will continue validating any supplied source locations.</p>}{lookupsLoading && <p role="status" className="text-sm text-slate-500">Loading facility, department, location and bed records…</p>}<div className="grid gap-4 sm:grid-cols-2"><Field label="Transfer number"><input required maxLength={100} className={inputClass} value={transferValues.transferNumber} onChange={(event) => setTransferValues((current) => ({ ...current, transferNumber: event.target.value }))} /></Field><Field label="Transfer type"><ChoiceSelect required className={inputClass} options={TRANSFER_TYPES} value={transferValues.transferType} onChange={(value) => setTransferValues((current) => ({ ...current, transferType: value }))} /></Field><Field label="Priority"><ChoiceSelect className={inputClass} options={ORDER_PRIORITIES} value={transferValues.priority} onChange={(value) => setTransferValues((current) => ({ ...current, priority: value }))} /></Field><Field label="Destination facility"><select className={inputClass} value={transferValues.toFacilityId} onChange={(event) => setTransferValues((current) => ({ ...current, toFacilityId: event.target.value, toDepartmentId: '', toLocationId: '', toBedId: '' }))}><option value="">{sourceFacilityName}</option>{lookupState.facilities.map((option) => <option key={option.id} value={option.id}>{option.name || option.id}</option>)}</select></Field><Field label="Destination department"><select className={inputClass} value={transferValues.toDepartmentId} onChange={(event) => setTransferValues((current) => ({ ...current, toDepartmentId: event.target.value, toLocationId: '', toBedId: '' }))}><option value="">No department selected</option>{destinationDepartments.map((option) => <option key={option.id} value={option.id}>{option.name || option.id}</option>)}</select></Field><Field label="Destination location"><select className={inputClass} value={transferValues.toLocationId} onChange={(event) => setTransferValues((current) => ({ ...current, toLocationId: event.target.value, toBedId: '' }))}><option value="">No location selected</option>{destinationLocations.map((option) => <option key={option.id} value={option.id}>{option.name || option.id}</option>)}</select></Field><Field label="Destination bed"><select className={inputClass} value={transferValues.toBedId} onChange={(event) => setTransferValues((current) => ({ ...current, toBedId: event.target.value }))}><option value="">No bed selected</option>{destinationBeds.map((option) => <option key={option.id} value={option.id}>{[option.facilityName, option.wardName, option.roomNumber && `Room ${option.roomNumber}`, `Bed ${option.bedNumber}`].filter(Boolean).join(' · ')}</option>)}</select></Field><Field label="External destination name"><input className={inputClass} value={transferValues.externalDestinationName} onChange={(event) => setTransferValues((current) => ({ ...current, externalDestinationName: event.target.value }))} /></Field></div><Field label="Transfer reason"><textarea required rows={2} maxLength={5000} className={`${inputClass} py-2.5`} value={transferValues.reason} onChange={(event) => setTransferValues((current) => ({ ...current, reason: event.target.value }))} /></Field><div className="grid gap-4 sm:grid-cols-2"><Field label="Clinical summary"><textarea rows={3} maxLength={5000} className={`${inputClass} py-2.5`} value={transferValues.clinicalSummary} onChange={(event) => setTransferValues((current) => ({ ...current, clinicalSummary: event.target.value }))} /></Field><Field label="Transport requirements"><textarea rows={3} maxLength={5000} className={`${inputClass} py-2.5`} value={transferValues.transportRequirements} onChange={(event) => setTransferValues((current) => ({ ...current, transportRequirements: event.target.value }))} /></Field></div><div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" onClick={() => setTransferForm(false)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 btn-tone btn-danger">Cancel</button><button disabled={busy === 'transfer' || lookupsLoading} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy === 'transfer' ? 'Submitting…' : 'Submit transfer request'}</button></div></form>}</section></div>}
  </main>;
}
