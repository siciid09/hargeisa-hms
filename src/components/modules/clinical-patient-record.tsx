'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { Icon } from '@/components/ui/icon';
import { normalizeEncounterCreatePayload } from '@/modules/encounters/encounter-form-payload';
import { ClinicalFormDialog, type ClinicalField, type ClinicalOption } from './clinical-form-dialog';
import { VITALS, vitalFieldName, vitalLabel, vitalsToObservations } from '@/lib/vitals';
import { humanizeLabel } from '@/lib/labels';
import { ENCOUNTER_TYPES, SERVICE_TYPES, ENCOUNTER_PRIORITIES, DISCHARGE_DISPOSITIONS_SHORT, NOTE_TYPES, ALLERGY_TYPES, ALLERGY_CLINICAL_STATUSES, CONDITION_CLINICAL_STATUSES, VERIFICATION_STATUSES, CONDITION_CATEGORIES, SEVERITIES, DOSE_UNITS, DISPENSE_UNITS, ROUTES, FREQUENCIES, DISPENSE_STATUSES, HANDOVER_TYPES, PARTICIPANT_ROLES, LOCATION_STATUSES, optionsFor } from '@/lib/form-options';

type Row = Record<string, unknown>;
type CollectionKey = 'encounters' | 'notes' | 'allergies' | 'conditions' | 'medicationRequests' | 'administrations' | 'dispenses' | 'catalog' | 'procedures' | 'handovers' | 'observations' | 'appointments';
type ReferenceKey = 'facilities' | 'departments' | 'locations' | 'staff';
type SectionKey = 'overview' | 'encounters' | 'notes' | 'allergies' | 'conditions' | 'medications' | 'procedures' | 'handovers' | 'observations' | 'insurance' | 'timeline' | 'audit';
type Collection = { state: 'loading' | 'ready' | 'denied' | 'error'; rows: Row[]; message?: string };
type PatientAuditCollection = Collection & { patientId: string };
type ApiEnvelope<T> = { success?: boolean; data?: T; error?: { message?: string } };

const blankCollection: Collection = { state: 'loading', rows: [] };
const collectionKeys: CollectionKey[] = ['encounters', 'notes', 'allergies', 'conditions', 'medicationRequests', 'administrations', 'dispenses', 'catalog', 'procedures', 'handovers', 'observations', 'appointments'];

const paths: Record<CollectionKey, (patientId: string) => string> = {
  encounters: (id) => `/api/v1/encounters?${new URLSearchParams({ patientId: id, page: '1', limit: '20' })}`,
  notes: (id) => `/api/v1/patients/${encodeURIComponent(id)}/clinical-notes?page=1&limit=20`,
  allergies: (id) => `/api/v1/patients/${encodeURIComponent(id)}/allergies?page=1&limit=20`,
  conditions: (id) => `/api/v1/patients/${encodeURIComponent(id)}/conditions?page=1&limit=20`,
  medicationRequests: (id) => `/api/v1/medication-requests?${new URLSearchParams({ patientId: id, limit: '20', offset: '0' })}`,
  administrations: (id) => `/api/v1/medication-administrations?${new URLSearchParams({ patientId: id, limit: '20', offset: '0' })}`,
  dispenses: (id) => `/api/v1/medication-dispenses?${new URLSearchParams({ patientId: id, limit: '20', offset: '0' })}`,
  catalog: () => '/api/v1/medications?page=1&limit=50',
  procedures: (id) => `/api/v1/patients/${encodeURIComponent(id)}/procedures?page=1&limit=20`,
  handovers: (id) => `/api/v1/clinical-handovers?${new URLSearchParams({ patientId: id, limit: '20', offset: '0' })}`,
  observations: (id) => `/api/v1/patients/${encodeURIComponent(id)}/observations?page=1&limit=20`,
  appointments: (id) => `/api/v1/appointments?${new URLSearchParams({ patientId: id, page: '1', limit: '12', scheduledOrder: 'desc' })}`,
};

const permissions: Record<CollectionKey, string> = {
  encounters: 'encounters.read', notes: 'clinical_notes.read', allergies: 'allergies.read',
  medicationRequests: 'medication_requests.read', administrations: 'medication_administrations.read',
  conditions: 'conditions.read',
  dispenses: 'medication_dispenses.read', catalog: 'medications.read', procedures: 'procedures.read',
  handovers: 'clinical_handovers.read', observations: 'observations.read', appointments: 'appointments.read',
};

const sections: { key: SectionKey; label: string; icon: string; permissions?: string[] }[] = [
  { key: 'overview', label: 'Overview', icon: 'grid' },
  { key: 'encounters', label: 'Encounters', icon: 'hospital', permissions: ['encounters.read', 'encounters.create'] },
  { key: 'notes', label: 'Clinical notes', icon: 'list', permissions: ['clinical_notes.read', 'clinical_notes.create'] },
  { key: 'allergies', label: 'Allergies', icon: 'shield', permissions: ['allergies.read', 'allergies.create'] },
  { key: 'conditions', label: 'Conditions', icon: 'list', permissions: ['conditions.read', 'conditions.create'] },
  { key: 'medications', label: 'Medications', icon: 'list', permissions: ['medications.read', 'medications.create', 'medication_requests.read', 'medication_requests.create', 'medication_administrations.read', 'medication_administrations.create', 'medication_dispenses.read', 'medication_dispenses.create'] },
  { key: 'procedures', label: 'Procedures', icon: 'hospital', permissions: ['procedures.read', 'procedures.create'] },
  { key: 'handovers', label: 'Handovers', icon: 'users', permissions: ['clinical_handovers.read', 'clinical_handovers.create'] },
  { key: 'observations', label: 'Clinical observations', icon: 'list', permissions: ['observations.read'] },
  { key: 'insurance', label: 'Insurance coverage', icon: 'shield', permissions: ['patient_coverages.read'] },
  { key: 'timeline', label: 'Clinical timeline', icon: 'clock', permissions: ['encounters.read', 'clinical_notes.read', 'allergies.read', 'conditions.read', 'medication_requests.read', 'medication_administrations.read', 'medication_dispenses.read', 'clinical_handovers.read', 'procedures.read'] },
  { key: 'audit', label: 'Audit activity', icon: 'clock', permissions: ['audit.read'] },
];

function get(row: Row | null | undefined, ...keys: string[]): unknown {
  if (!row) return undefined;
  for (const key of keys) if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
  return undefined;
}

function text(row: Row | null | undefined, ...keys: string[]): string {
  const value = get(row, ...keys);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function records(value: unknown): Row[] {
  if (Array.isArray(value)) return value.filter((item): item is Row => typeof item === 'object' && item !== null);
  if (typeof value !== 'object' || value === null) return [];
  const object = value as Record<string, unknown>;
  for (const key of ['items', 'data', 'results', 'rows', 'records']) {
    if (Array.isArray(object[key])) return records(object[key]);
  }
  return [];
}

function human(value: string) {
  return humanizeLabel(value, '');
}

function dateTime(value: unknown) {
  if (typeof value !== 'string' && !(value instanceof Date)) return 'Date not recorded';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return 'Date not recorded';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
}

function dateOnly(value: string) {
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(parsed.valueOf()) ? 'Date of birth not recorded' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(parsed);
}

function age(value: string | undefined) {
  if (!value) return null;
  const born = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(born.valueOf()) || born > new Date()) return null;
  const today = new Date();
  let years = today.getUTCFullYear() - born.getUTCFullYear();
  if (today.getUTCMonth() < born.getUTCMonth() || (today.getUTCMonth() === born.getUTCMonth() && today.getUTCDate() < born.getUTCDate())) years--;
  return years;
}

function patientName(patient: Row) {
  return [text(patient, 'preferred_name', 'preferredName') || text(patient, 'first_name', 'firstName'), text(patient, 'middle_name', 'middleName'), text(patient, 'last_name', 'lastName')].filter(Boolean).join(' ') || 'Patient name not recorded';
}

class ClinicalApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function requestData<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  let envelope: ApiEnvelope<T>;
  try { envelope = await response.json() as ApiEnvelope<T>; }
  catch { throw new ClinicalApiError('The clinical record could not be loaded. Try again.', response.status); }
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    const message = response.status === 403 ? 'This clinical section is not available for your current permissions.' : response.status === 404 ? 'The requested record was not found in your organization.' : envelope.error?.message || 'The clinical record could not be loaded. Try again.';
    throw new ClinicalApiError(message, response.status);
  }
  return envelope.data;
}

function StatePanel({ title, collection, emptyText, children }: { title: string; collection: Collection; emptyText: string; children: React.ReactNode }) {
  return <section className="rounded-xl border border-slate-200 bg-white">
    <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3"><h3 className="text-sm font-semibold text-slate-900">{title}</h3>{collection.state === 'ready' && collection.rows.length > 0 && <span className="text-xs text-slate-500">{collection.rows.length}</span>}</header>
    <div className="p-4">
      {collection.state === 'loading' ? <div className="space-y-2" aria-label={`Loading ${title.toLowerCase()}`}><div className="h-4 w-2/3 animate-pulse rounded bg-slate-100"/><div className="h-4 w-full animate-pulse rounded bg-slate-100"/></div>
        : collection.state === 'denied' ? <p className="text-sm text-slate-500">{collection.message || `${title} access is not available for your current permissions.`}</p>
          : collection.state === 'error' ? <p className="text-sm text-rose-800" role="alert">{collection.message || `${title} could not be loaded.`}</p>
            : collection.rows.length === 0 ? <p className="text-sm text-slate-500">{emptyText}</p>
              : children}
    </div>
  </section>;
}

function LoadError({ retry }: { retry: () => void }) {
  return <div className="flex flex-col gap-2 rounded-lg border border-rose-200 bg-rose-50 p-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm text-rose-900">Some clinical information could not be loaded. Retry without treating an error as an empty record.</p><button onClick={retry} className="min-h-9 rounded-md border border-rose-300 bg-white px-3 text-sm font-semibold text-rose-800 hover:bg-rose-100 btn-tone btn-secondary">Retry</button></div>;
}

function rowsToOptions(rows: Row[], label: (row: Row) => string) {
  return rows.filter((row) => text(row, 'id')).map((row) => ({ value: text(row, 'id'), label: label(row), data: row } satisfies ClinicalOption));
}

function recordLabel(row: Row, ...keys: string[]) {
  for (const key of keys) {
    const result = get(row, key);
    if (typeof result === 'string' || typeof result === 'number') return String(result);
  }
  return 'Record';
}

function actorLabel(row: Row) {
  const actor = get(row, 'actor');
  return text(row, 'actorName', 'actor_name') || (typeof actor === 'object' && actor !== null ? text(actor as Row, 'name') : '');
}

export function ClinicalPatientRecord({ patientId, initialEncounterId = '' }: { patientId: string; initialEncounterId?: string }) {
  const shell = useHospitalContext();
  const token = shell?.token || '';
  const permissionSet = useMemo(() => new Set(shell?.context.permissions || []), [shell?.context.permissions]);
  const [patient, setPatient] = useState<Row | null>(null);
  const [patientState, setPatientState] = useState<'loading' | 'ready' | 'denied' | 'error'>('loading');
  const [patientMessage, setPatientMessage] = useState('');
  const [data, setData] = useState<Record<CollectionKey, Collection>>(() => Object.fromEntries(collectionKeys.map((key) => [key, blankCollection])) as Record<CollectionKey, Collection>);
  const [references, setReferences] = useState<Record<ReferenceKey, Collection>>({ facilities: blankCollection, departments: blankCollection, locations: blankCollection, staff: blankCollection });
  const [refreshKey, setRefreshKey] = useState(0);
  const [activeSection, setActiveSection] = useState<SectionKey>(initialEncounterId ? 'encounters' : 'overview');
  const [selectedEncounterId, setSelectedEncounterId] = useState(initialEncounterId);
  const [encounterDetail, setEncounterDetail] = useState<Row | null>(null);
  const [participants, setParticipants] = useState<Collection>(blankCollection);
  const [locations, setLocations] = useState<Collection>(blankCollection);
  const [auditRows, setAuditRows] = useState<PatientAuditCollection>({ state: 'denied', rows: [], message: 'Audit access is not available for your account.', patientId: '' });
  const [insurancePolicies, setInsurancePolicies] = useState<Collection>({ state: 'denied', rows: [], message: 'Insurance access is not available for your account.' });
  const [action, setAction] = useState('');
  const [editingRecord, setEditingRecord] = useState<Row | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');

  const refresh = useCallback(() => {
    setAuditRows({ state: 'loading', rows: [], patientId });
    setRefreshKey((value) => value + 1);
  }, [patientId]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    const load = async () => {
      setPatientState('loading');
      try {
        const result = await requestData<Row>(token, `/api/v1/patients/${encodeURIComponent(patientId)}`);
        if (active) { setPatient(result); setPatientMessage(''); setPatientState('ready'); }
      } catch (cause) {
        if (!active) return;
        const error = cause instanceof ClinicalApiError ? cause : new ClinicalApiError('The patient record could not be loaded.', 0);
        setPatient(null);
        setPatientMessage(error.message);
        setPatientState(error.status === 403 ? 'denied' : 'error');
      }
    };
    void load();
    return () => { active = false; };
  }, [patientId, refreshKey, token]);

  useEffect(() => {
    if (!token || !patient || patientState !== 'ready') return;
    let active = true;
    const load = async () => {
      const next = {} as Record<CollectionKey, Collection>;
      await Promise.all(collectionKeys.map(async (key) => {
        if (!permissionSet.has(permissions[key])) {
          next[key] = { state: 'denied', rows: [], message: `${key === 'observations' ? 'Clinical observations' : human(key)} access is not available for your current permissions.` };
          return;
        }
        try {
          const value = await requestData<unknown>(token, paths[key](patientId));
          next[key] = { state: 'ready', rows: records(value) };
        } catch (cause) {
          const error = cause instanceof Error ? cause.message : 'The clinical section could not be loaded.';
          next[key] = { state: (cause as ClinicalApiError)?.status === 403 ? 'denied' : 'error', rows: [], message: error };
        }
      }));
      if (active) setData(next);
    };
    void load();
    return () => { active = false; };
  }, [patient, patientId, patientState, permissionSet, refreshKey, token]);

  const encounters = data.encounters.rows;
  const selectedEncounter = encounters.find((row) => text(row, 'id') === selectedEncounterId)
    || (!initialEncounterId ? encounters[0] : null);
  const currentEncounterId = selectedEncounter ? text(selectedEncounter, 'id') : '';

  useEffect(() => {
    if (activeSection !== 'encounters' || !currentEncounterId || !token) return;
    let active = true;
    const loadDetail = async () => {
      if (permissionSet.has('encounters.read')) {
        try {
          const detail = await requestData<Row>(token, `/api/v1/encounters/${encodeURIComponent(currentEncounterId)}`);
          if (active) setEncounterDetail(detail);
        } catch { if (active) setEncounterDetail(selectedEncounter); }
      }
      const related = async (permission: string, path: string): Promise<Collection> => {
        if (!permissionSet.has(permission)) return { state: 'denied', rows: [], message: 'Access to this encounter section is restricted.' };
        try { return { state: 'ready', rows: records(await requestData<unknown>(token, path)) }; }
        catch (cause) { return { state: (cause as ClinicalApiError)?.status === 403 ? 'denied' : 'error', rows: [], message: cause instanceof Error ? cause.message : 'The encounter details could not be loaded.' }; }
      };
      const [people, places] = await Promise.all([
        related('encounter_participants.read', `/api/v1/encounters/${encodeURIComponent(currentEncounterId)}/participants?page=1&limit=20`),
        related('encounter_locations.read', `/api/v1/encounters/${encodeURIComponent(currentEncounterId)}/locations?page=1&limit=20`),
      ]);
      if (active) { setParticipants(people); setLocations(places); }
    };
    void loadDetail();
    return () => { active = false; };
  }, [activeSection, currentEncounterId, permissionSet, selectedEncounter, token, refreshKey]);

  useEffect(() => {
    if (activeSection !== 'audit' || !token || !permissionSet.has('audit.read')) return;
    let active = true;
    void requestData<unknown>(token, `/api/v1/audit?${new URLSearchParams({ patientId, page: '1', limit: '20' })}`)
      .then((value) => { if (active) setAuditRows({ state: 'ready', rows: records(value), patientId }); })
      .catch((cause: unknown) => { if (active) setAuditRows({ state: (cause as ClinicalApiError)?.status === 403 ? 'denied' : 'error', rows: [], message: cause instanceof Error ? cause.message : 'Audit activity could not be loaded.', patientId }); });
    return () => { active = false; };
  }, [activeSection, patientId, permissionSet, refreshKey, token]);

  useEffect(() => {
    if (!token || patientState !== 'ready' || !permissionSet.has('patient_coverages.read')) return;
    let active = true;
    const load = async () => {
      setInsurancePolicies({ state: 'loading', rows: [] });
      try {
        const result = await requestData<unknown>(token, `/api/v1/insurance/policies?patientId=${encodeURIComponent(patientId)}&limit=100&offset=0`);
        if (active) setInsurancePolicies({ state: 'ready', rows: records(result) });
      } catch (cause) {
        if (active) setInsurancePolicies({ state: (cause as ClinicalApiError)?.status === 403 ? 'denied' : 'error', rows: [], message: cause instanceof Error ? cause.message : 'Insurance policies could not be loaded.' });
      }
    };
    void load();
    return () => { active = false; };
  }, [patientId, patientState, permissionSet, refreshKey, token]);

  const visibleSections = sections.filter((section) => !section.permissions || section.permissions.some((permission) => permissionSet.has(permission)));
  const anyLoadError = Object.values(data).some((collection) => collection.state === 'error');
  const visibleAuditRows: Collection = !permissionSet.has('audit.read')
    ? { state: 'denied', rows: [], message: 'Audit access is not available for your account.' }
    : auditRows.patientId === patientId
      ? auditRows
      : { state: 'loading', rows: [] };
  const allergyRows = data.allergies.rows;
  const mainEncounterFields = useMemo<ClinicalField[]>(() => [
    { name: 'facilityId', label: 'Facility', type: 'select', required: true, options: (values) => rowsToOptions(references.facilities.rows, (row) => text(row, 'name') || text(row, 'code') || 'Facility').filter((option) => !values.appointmentId || option.value === String(findAppointment(data.appointments.rows, String(values.appointmentId))?.facilityId ?? '')) },
    { name: 'appointmentId', label: 'Appointment', type: 'select', options: [{ value: '', label: 'No linked appointment' }, ...rowsToOptions(data.appointments.rows, (row) => `${dateTime(get(row, 'scheduledStart', 'scheduled_start'))} · ${text(row, 'appointmentType', 'appointment_type') || 'Appointment'}`)] },
    { name: 'encounterType', label: 'Encounter type', type: 'select', options: optionsFor(ENCOUNTER_TYPES, 'encounterType'), required: true },
    { name: 'serviceType', label: 'Service type', type: 'select', options: optionsFor(SERVICE_TYPES, 'serviceType') },
    { name: 'departmentId', label: 'Department', type: 'select', options: (values) => rowsToOptions(references.departments.rows, (row) => text(row, 'name') || text(row, 'code') || 'Department').filter((option) => !values.facilityId || String(option.data?.facilityId ?? option.data?.facility_id) === values.facilityId) },
    { name: 'locationId', label: 'Location', type: 'select', options: (values) => rowsToOptions(references.locations.rows, (row) => text(row, 'name') || text(row, 'code') || 'Location').filter((option) => !values.facilityId || String(option.data?.facilityId ?? option.data?.facility_id) === values.facilityId) },
    { name: 'attendingStaffId', label: 'Attending staff', type: 'select', options: rowsToOptions(references.staff.rows, (row) => text(row, 'displayName', 'display_name') || [text(row, 'professionalTitle', 'professional_title'), text(row, 'firstName', 'first_name'), text(row, 'lastName', 'last_name')].filter(Boolean).join(' ') || 'Staff member') },
    { name: 'status', label: 'Status', type: 'select', required: true, options: [{ value: 'planned', label: 'Planned' }, { value: 'in_progress', label: 'In progress' }, { value: 'completed', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' }] },
    { name: 'priority', label: 'Priority', type: 'select', options: optionsFor(ENCOUNTER_PRIORITIES, 'priority') },
    { name: 'reasonForVisit', label: 'Reason for visit', type: 'textarea' },
    { name: 'startedAt', label: 'Started at', type: 'datetime-local' },
    { name: 'endedAt', label: 'Ended at', type: 'datetime-local' },
    { name: 'dischargeDisposition', label: 'Discharge disposition', type: 'select', options: optionsFor(DISCHARGE_DISPOSITIONS_SHORT, 'dischargeDisposition') },
  ], [data.appointments.rows, references]);

  const noteFields = useMemo<ClinicalField[]>(() => [
    { name: 'encounterId', label: 'Encounter', type: 'select', options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${dateTime(get(row, 'startedAt', 'started_at', 'createdAt', 'created_at'))}`) },
    { name: 'noteType', label: 'Note type', type: 'select', options: optionsFor(NOTE_TYPES, 'noteType'), required: true },
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'body', label: 'Clinical note', type: 'textarea', required: true },
    { name: 'status', label: 'Status', type: 'select', required: true, options: [{ value: 'draft', label: 'Draft' }, { value: 'preliminary', label: 'Preliminary' }, { value: 'final', label: 'Final and sign' }] },
    { name: 'confidential', label: 'Mark as confidential', type: 'checkbox', help: 'Confidentiality is stored on the clinical note and visible in its record.' },
  ], [encounters]);

  // Vital signs for any visit (outpatient included), fixed units (B9).
  const vitalsFields = useMemo<ClinicalField[]>(() => [
    { name: 'encounterId', label: 'Visit', type: 'select', required: true, options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${human(text(row, 'encounterType', 'encounter_type'))} · ${dateTime(get(row, 'startedAt', 'started_at', 'createdAt', 'created_at'))}`) },
    ...VITALS.map((v): ClinicalField => ({ name: vitalFieldName(v.key), label: vitalLabel(v), type: 'number', min: String(v.min), step: v.step })),
    { name: 'observedAt', label: 'Measured at', type: 'datetime-local' },
  ], [encounters]);

  async function recordVitals(values: Record<string, string | boolean | number>) {
    const { observations, error } = vitalsToObservations(values);
    if (error) throw new Error(error);
    const observedAt = values.observedAt ? new Date(String(values.observedAt)).toISOString() : new Date().toISOString();
    setSaving(true); setActionError('');
    let saved = 0;
    try {
      for (const observation of observations) {
        await requestData<unknown>(token, `/api/v1/patients/${encodeURIComponent(patientId)}/observations`, { method: 'POST', body: JSON.stringify({ ...observation, patientId, encounterId: values.encounterId || null, observedAt }) });
        saved++;
      }
      setAction(''); refresh();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Vital signs could not be saved.';
      throw new Error(saved ? `${saved} of ${observations.length} vital signs were saved; the rest failed: ${message}` : message);
    } finally { setSaving(false); }
  }

  const allergyFields = useMemo<ClinicalField[]>(() => [
    { name: 'encounterId', label: 'Encounter', type: 'select', options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${dateTime(get(row, 'startedAt', 'started_at', 'createdAt', 'created_at'))}`) },
    { name: 'substanceName', label: 'Substance name', type: 'text', required: true },
    { name: 'substanceCode', label: 'Substance code', type: 'text' },
    { name: 'allergyType', label: 'Allergy type', type: 'select', options: optionsFor(ALLERGY_TYPES, 'allergyType') },
    { name: 'clinicalStatus', label: 'Clinical status', type: 'select', options: optionsFor(ALLERGY_CLINICAL_STATUSES, 'clinicalStatus') },
    { name: 'verificationStatus', label: 'Verification status', type: 'select', options: optionsFor(VERIFICATION_STATUSES, 'verificationStatus') },
    { name: 'criticality', label: 'Criticality', type: 'text' },
    { name: 'reactionSummary', label: 'Reaction summary', type: 'textarea' },
    { name: 'onsetAt', label: 'Onset', type: 'datetime-local' },
    { name: 'note', label: 'Clinical note', type: 'textarea' },
  ], [encounters]);

  const conditionFields = useMemo<ClinicalField[]>(() => [
    { name: 'encounterId', label: 'Encounter', type: 'select', options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${human(text(row, 'status'))}`) },
    { name: 'name', label: 'Condition', type: 'text', required: true },
    { name: 'codeSystem', label: 'Code system', type: 'text' },
    { name: 'code', label: 'Code', type: 'text' },
    { name: 'category', label: 'Category', type: 'select', options: optionsFor(CONDITION_CATEGORIES, 'category') },
    { name: 'clinicalStatus', label: 'Clinical status', type: 'select', options: optionsFor(CONDITION_CLINICAL_STATUSES, 'clinicalStatus') },
    { name: 'verificationStatus', label: 'Verification status', type: 'select', options: optionsFor(VERIFICATION_STATUSES, 'verificationStatus') },
    { name: 'severity', label: 'Severity', type: 'select', options: optionsFor(SEVERITIES, 'severity') },
    { name: 'onsetAt', label: 'Onset', type: 'datetime-local' },
    { name: 'abatementAt', label: 'Abatement', type: 'datetime-local' },
    { name: 'note', label: 'Clinical note', type: 'textarea' },
  ], [encounters]);

  const medicationRequestFields = useMemo<ClinicalField[]>(() => [
    { name: 'encounterId', label: 'Encounter', type: 'select', options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${dateTime(get(row, 'startedAt', 'started_at', 'createdAt', 'created_at'))}`) },
    { name: 'medicationId', label: 'Medication', type: 'select', required: true, options: rowsToOptions(data.catalog.rows, (row) => [text(row, 'genericName', 'generic_name'), text(row, 'strength'), text(row, 'dosageForm', 'dosage_form'), text(row, 'code')].filter(Boolean).join(' · ')) },
    { name: 'intent', label: 'Intent', type: 'select', required: true, options: [{ value: 'order', label: 'Order' }, { value: 'plan', label: 'Plan' }, { value: 'proposal', label: 'Proposal' }] },
    { name: 'status', label: 'Status', type: 'select', required: true, options: [{ value: 'active', label: 'Active' }, { value: 'on-hold', label: 'On hold' }, { value: 'completed', label: 'Completed' }] },
    { name: 'priority', label: 'Priority', type: 'select', options: [{ value: 'routine', label: 'Routine' }, { value: 'urgent', label: 'Urgent' }, { value: 'stat', label: 'Stat' }] },
    { name: 'doseText', label: 'Dose', type: 'text' },
    { name: 'doseQuantity', label: 'Dose quantity', type: 'number', min: '0', step: 'any' },
    { name: 'doseUnit', label: 'Dose unit', type: 'select', options: optionsFor(DOSE_UNITS, 'doseUnit') },
    { name: 'route', label: 'Route', type: 'select', options: optionsFor(ROUTES, 'route') },
    { name: 'frequencyText', label: 'Frequency', type: 'select', options: optionsFor(FREQUENCIES, 'frequencyText') },
    { name: 'frequencyPerDay', label: 'Doses per day', type: 'number', min: '0', step: 'any' },
    { name: 'durationDays', label: 'Duration in days', type: 'number', min: '1', step: '1' },
    { name: 'quantityPrescribed', label: 'Quantity prescribed', type: 'number', min: '0', step: 'any' },
    { name: 'refillsAllowed', label: 'Refills allowed', type: 'number', min: '0', step: '1' },
    { name: 'startAt', label: 'Start at', type: 'datetime-local' },
    { name: 'endAt', label: 'End at', type: 'datetime-local' },
    { name: 'asNeeded', label: 'As needed', type: 'checkbox' },
    { name: 'asNeededReason', label: 'As-needed reason', type: 'text', help: 'Required when As needed is selected.' },
    { name: 'instructions', label: 'Instructions', type: 'textarea' },
    { name: 'reason', label: 'Reason', type: 'textarea' },
  ], [data.catalog.rows, encounters]);

  const medicationRequestUpdateFields = useMemo(
    () => medicationRequestFields.filter((field) => field.name !== 'status'),
    [medicationRequestFields]
  );

  const medicationRequestTransitionFields: ClinicalField[] = [
    { name: 'discontinuationReason', label: 'Reason', type: 'textarea', required: true },
  ];

  const medicationFields = useMemo<ClinicalField[]>(() => [
    { name: 'code', label: 'Catalog code', type: 'text', required: true },
    { name: 'genericName', label: 'Generic name', type: 'text', required: true },
    { name: 'brandName', label: 'Brand name', type: 'text' },
    { name: 'dosageForm', label: 'Dosage form', type: 'text' },
    { name: 'strength', label: 'Strength', type: 'text' },
    { name: 'route', label: 'Route', type: 'select', options: optionsFor(ROUTES, 'route') },
    { name: 'manufacturer', label: 'Manufacturer', type: 'text' },
    { name: 'controlledClass', label: 'Controlled class', type: 'text' },
    { name: 'active', label: 'Active in this organization', type: 'checkbox' },
  ], []);

  const procedureFields = useMemo<ClinicalField[]>(() => [
    { name: 'encounterId', label: 'Encounter', type: 'select', options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${human(text(row, 'status'))}`) },
    { name: 'name', label: 'Procedure name', type: 'text', required: true },
    { name: 'codeSystem', label: 'Code system', type: 'text' },
    { name: 'code', label: 'Procedure code', type: 'text' },
    // New procedures start scheduled/in progress, or completed when recorded afterwards;
    // later status changes use the Procedures work list actions.
    { name: 'status', label: 'Status', type: 'select', required: true, options: [{ value: 'completed', label: 'Completed (recorded afterwards)' }, { value: 'scheduled', label: 'Scheduled' }, { value: 'in_progress', label: 'In progress' }] },
    { name: 'performedStart', label: 'Started at', type: 'datetime-local' },
    { name: 'performedEnd', label: 'Ended at', type: 'datetime-local' },
    { name: 'locationId', label: 'Location', type: 'select', options: rowsToOptions(references.locations.rows, (row) => text(row, 'name') || text(row, 'code') || 'Location') },
    { name: 'reason', label: 'Reason', type: 'textarea' },
    { name: 'outcome', label: 'Outcome', type: 'textarea' },
    { name: 'complications', label: 'Complications', type: 'textarea' },
    { name: 'note', label: 'Procedure note', type: 'textarea' },
  ], [encounters, references.locations]);

  const administrationFields = useMemo<ClinicalField[]>(() => [
    { name: 'medicationRequestId', label: 'Medication request', type: 'select', options: rowsToOptions(data.medicationRequests.rows, (row) => `${text(row, 'medicationGenericName', 'medication_generic_name') || 'Medication request'} · ${human(text(row, 'status'))}`) },
    { name: 'medicationId', label: 'Medication', type: 'select', required: true, options: rowsToOptions(data.catalog.rows, (row) => [text(row, 'genericName', 'generic_name'), text(row, 'strength'), text(row, 'code')].filter(Boolean).join(' · ')) },
    { name: 'encounterId', label: 'Encounter', type: 'select', required: true, options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${human(text(row, 'status'))}`) },
    { name: 'administeredAt', label: 'Administered at', type: 'datetime-local', required: true },
    { name: 'doseQuantity', label: 'Dose quantity', type: 'number', min: '0', step: 'any' },
    { name: 'doseUnit', label: 'Dose unit', type: 'select', options: optionsFor(DOSE_UNITS, 'doseUnit') },
    { name: 'route', label: 'Route', type: 'select', options: optionsFor(ROUTES, 'route') },
    { name: 'site', label: 'Administration site', type: 'text' },
    { name: 'status', label: 'Status', type: 'select', required: true, options: [{ value: 'completed', label: 'Completed' }, { value: 'not_given', label: 'Not given' }, { value: 'held', label: 'Held' }, { value: 'refused', label: 'Refused' }, { value: 'partial', label: 'Partial' }, { value: 'cancelled', label: 'Cancelled' }] },
    { name: 'notGivenReason', label: 'Reason not given', type: 'textarea' },
    { name: 'note', label: 'Administration note', type: 'textarea' },
  ], [data.catalog.rows, data.medicationRequests.rows, encounters]);

  const dispenseFields = useMemo<ClinicalField[]>(() => [
    { name: 'medicationRequestId', label: 'Medication request', type: 'select', options: rowsToOptions(data.medicationRequests.rows, (row) => `${text(row, 'medicationGenericName', 'medication_generic_name') || 'Medication request'} · ${human(text(row, 'status'))}`) },
    { name: 'medicationId', label: 'Medication', type: 'select', required: true, options: rowsToOptions(data.catalog.rows, (row) => [text(row, 'genericName', 'generic_name'), text(row, 'strength'), text(row, 'code')].filter(Boolean).join(' · ')) },
    { name: 'encounterId', label: 'Encounter', type: 'select', options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${human(text(row, 'status'))}`) },
    { name: 'quantity', label: 'Quantity dispensed', type: 'number', required: true, min: '0', step: 'any' },
    { name: 'unit', label: 'Unit', type: 'select', options: optionsFor(DISPENSE_UNITS, 'unit') },
    { name: 'daysSupply', label: 'Days supply', type: 'number', min: '1', step: '1' },
    { name: 'lotNumber', label: 'Lot number', type: 'text' },
    { name: 'expiryDate', label: 'Expiry date', type: 'date' },
    { name: 'instructions', label: 'Instructions', type: 'textarea' },
    { name: 'status', label: 'Status', type: 'select', options: optionsFor(DISPENSE_STATUSES, 'status') },
  ], [data.catalog.rows, data.medicationRequests.rows, encounters]);

  const handoverFields = useMemo<ClinicalField[]>(() => [
    { name: 'encounterId', label: 'Encounter', type: 'select', options: rowsToOptions(encounters, (row) => `${text(row, 'encounterNumber', 'encounter_number') || 'Encounter'} · ${human(text(row, 'status'))}`) },
    { name: 'departmentId', label: 'Department', type: 'select', options: rowsToOptions(references.departments.rows, (row) => text(row, 'name') || text(row, 'code') || 'Department') },
    { name: 'toStaffId', label: 'Receiving staff', type: 'select', required: true, options: rowsToOptions(references.staff.rows, (row) => text(row, 'displayName', 'display_name') || [text(row, 'professionalTitle', 'professional_title'), text(row, 'firstName', 'first_name'), text(row, 'lastName', 'last_name')].filter(Boolean).join(' ') || 'Staff member') },
    { name: 'handoverType', label: 'Handover type', type: 'select', options: optionsFor(HANDOVER_TYPES, 'handoverType'), required: true },
    { name: 'handedOverAt', label: 'Handover time', type: 'datetime-local' },
    { name: 'situation', label: 'Situation', type: 'textarea' },
    { name: 'background', label: 'Background', type: 'textarea' },
    { name: 'assessment', label: 'Assessment', type: 'textarea' },
    { name: 'recommendation', label: 'Recommendation', type: 'textarea' },
    { name: 'pendingItems', label: 'Pending items', type: 'textarea' },
  ], [encounters, references]);

  const participantFields = useMemo<ClinicalField[]>(() => [
    { name: 'staffId', label: 'Staff member', type: 'select', required: true, options: rowsToOptions(references.staff.rows, (row) => text(row, 'displayName', 'display_name') || [text(row, 'professionalTitle', 'professional_title'), text(row, 'firstName', 'first_name'), text(row, 'lastName', 'last_name')].filter(Boolean).join(' ') || 'Staff member') },
    { name: 'participantRole', label: 'Participant role', type: 'select', options: optionsFor(PARTICIPANT_ROLES, 'participantRole'), required: true },
    { name: 'startsAt', label: 'Starts at', type: 'datetime-local' },
    { name: 'endsAt', label: 'Ends at', type: 'datetime-local' },
    { name: 'isPrimary', label: 'Primary participant', type: 'checkbox' },
  ], [references.staff]);

  const locationFields = useMemo<ClinicalField[]>(() => [
    { name: 'locationId', label: 'Location', type: 'select', required: true, options: rowsToOptions(references.locations.rows, (row) => text(row, 'name') || text(row, 'code') || 'Location') },
    { name: 'status', label: 'Location status', type: 'select', options: optionsFor(LOCATION_STATUSES, 'status') },
    { name: 'startsAt', label: 'Starts at', type: 'datetime-local' },
    { name: 'endsAt', label: 'Ends at', type: 'datetime-local' },
  ], [references.locations]);

  async function mutate(path: string, method: 'POST' | 'PATCH' | 'DELETE', values?: Record<string, string | boolean | number | null>, extra?: Record<string, unknown>) {
    setSaving(true);
    setActionError('');
    try {
      await requestData<unknown>(token, path, { method, body: method === 'DELETE' ? undefined : JSON.stringify({ ...extra, ...values }) });
      setAction('');
      setEditingRecord(null);
      refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'The clinical record could not be saved. Try again.');
      throw cause;
    } finally { setSaving(false); }
  }

  async function loadReferences() {
    const refs: Array<[string, string]> = [
      ['facilities.read', '/api/v1/facilities?page=1&limit=100'],
      ['departments.read', '/api/v1/departments?page=1&limit=100&active=true'],
      ['locations.read', '/api/v1/locations?page=1&limit=100&active=true'],
      ['staff.read', '/api/v1/staff?page=1&limit=100&employmentStatus=active'],
      ['medications.read', '/api/v1/medications?page=1&limit=100&active=true'],
    ];
    await Promise.all(refs.filter(([permission]) => permissionSet.has(permission)).map(async ([permission, path]) => {
      const key = permission.split('.')[0] as ReferenceKey | 'medications';
      try {
        const result = await requestData<unknown>(token, path);
        if (key === 'medications') setData((current) => ({ ...current, catalog: { state: 'ready', rows: records(result) } }));
        else setReferences((current) => ({ ...current, [key]: { state: 'ready', rows: records(result) } }));
      } catch (cause) {
        const failed = { state: 'error' as const, rows: [], message: cause instanceof Error ? cause.message : 'Reference list could not be loaded.' };
        if (key === 'medications') setData((current) => ({ ...current, catalog: failed }));
        else setReferences((current) => ({ ...current, [key]: failed }));
      }
    }));
  }

  async function openForm(name: string) {
    setActionError('');
    setEditingRecord(null);
    setAction(name);
    if (['createEncounter', 'createMedicationRequest', 'createAdministration', 'createDispense', 'createHandover', 'createParticipant', 'createLocation', 'createMedication', 'createProcedure'].includes(name)) await loadReferences();
  }

  function openEdit(name: string, row: Row) {
    setActionError('');
    setEditingRecord(row);
    setAction(name);
    if (['editMedicationRequest', 'editAdministration', 'editDispense', 'editHandover', 'editParticipant', 'editLocation', 'editMedication', 'editProcedure'].includes(name)) void loadReferences();
  }

  function removeRecord(path: string, description: string) {
    if (window.confirm(`Delete this ${description}? This action cannot be undone.`)) void mutate(path, 'DELETE');
  }

  const clinicalTimeline = useMemo(() => {
    const specs: Array<{ key: CollectionKey; label: string; time: string[]; heading: string[]; section: SectionKey }> = [
      { key: 'encounters', label: 'Encounter', time: ['startedAt', 'started_at', 'createdAt', 'created_at'], heading: ['encounterNumber', 'encounter_number', 'encounterType', 'encounter_type'], section: 'encounters' },
      { key: 'notes', label: 'Clinical note', time: ['createdAt', 'created_at'], heading: ['title', 'noteType', 'note_type'], section: 'notes' },
      { key: 'allergies', label: 'Allergy recorded', time: ['recordedAt', 'recorded_at'], heading: ['substanceName', 'substance_name'], section: 'allergies' },
      { key: 'conditions', label: 'Condition recorded', time: ['recordedAt', 'recorded_at'], heading: ['name', 'code'], section: 'conditions' },
      { key: 'medicationRequests', label: 'Medication order', time: ['authoredAt', 'authored_at'], heading: ['medicationGenericName', 'medication_generic_name', 'prescriptionNumber', 'prescription_number'], section: 'medications' },
      { key: 'administrations', label: 'Medication administration', time: ['administeredAt', 'administered_at'], heading: ['medicationName', 'medication_name', 'status'], section: 'medications' },
      { key: 'dispenses', label: 'Medication dispense', time: ['dispensedAt', 'dispensed_at'], heading: ['medicationName', 'medication_name', 'status'], section: 'medications' },
      { key: 'procedures', label: 'Procedure', time: ['performedStart', 'performed_start'], heading: ['name', 'code'], section: 'procedures' },
      { key: 'handovers', label: 'Clinical handover', time: ['handedOverAt', 'handed_over_at'], heading: ['handoverType', 'handover_type'], section: 'handovers' },
      { key: 'observations', label: 'Clinical observation', time: ['observedAt', 'observed_at'], heading: ['observationType', 'observation_type', 'code', 'valueText', 'value_text'], section: 'observations' },
    ];
    return specs.flatMap((spec) => data[spec.key].rows.map((row) => ({ row, label: spec.label, section: spec.section, at: get(row, ...spec.time), title: recordLabel(row, ...spec.heading) })))
      .sort((a, b) => new Date(String(b.at || '')).valueOf() - new Date(String(a.at || '')).valueOf())
      .slice(0, 20);
  }, [data]);

  if (!token || patientState === 'loading') return <main className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6 lg:p-8"><div className="h-7 w-40 animate-pulse rounded bg-slate-100"/><div className="h-32 animate-pulse rounded-xl bg-slate-100"/><div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]"><div className="h-96 animate-pulse rounded-xl bg-slate-100"/><div className="h-96 animate-pulse rounded-xl bg-slate-100"/></div></main>;
  if (patientState !== 'ready' || !patient) return <main className="mx-auto max-w-4xl p-4 sm:p-8"><Link href="/clinical" className="text-sm font-semibold text-blue-700 hover:underline">← Back to medical records</Link><section className="mt-5 rounded-xl border border-amber-200 bg-white p-6" role="alert"><h1 className="text-lg font-semibold text-slate-950">{patientState === 'denied' ? 'Patient access required' : 'Clinical record unavailable'}</h1><p className="mt-2 text-sm text-slate-600">{patientMessage || 'The patient record could not be loaded.'}</p></section></main>;

  const birthDate = text(patient, 'date_of_birth', 'dateOfBirth');
  const patientStatus = text(patient, 'status');
  const currentName = patientName(patient);
  const allergyHeading = allergyRows.length > 0 ? `${allergyRows.length} recorded` : data.allergies.state === 'ready' ? 'No allergies recorded' : 'Allergy information restricted or unavailable';

  function actionForm() {
    if (action === 'createEncounter') return <ClinicalFormDialog title="Create encounter" description="A visit record will only be linked to the selected appointment if you choose it." fields={mainEncounterFields} initialValues={{ status: 'planned' }} submitLabel="Create encounter" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate('/api/v1/encounters', 'POST', normalizeEncounterCreatePayload(values), { patientId })} />;
    if (action === 'createNote') return <ClinicalFormDialog title="Create clinical note" description="The authenticated staff member is recorded as author. A final note is signed by that staff member." fields={noteFields} initialValues={{ status: 'draft', encounterId: currentEncounterId || '' }} submitLabel="Save clinical note" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate(`/api/v1/patients/${encodeURIComponent(patientId)}/clinical-notes`, 'POST', values)} />;
    if (action === 'createVitals') return <ClinicalFormDialog title="Record vital signs" description="Fill in the measurements taken; leave the rest empty. Units are fixed." fields={vitalsFields} initialValues={{ encounterId: currentEncounterId || text(encounters[0] ?? {}, 'id') || '' }} submitLabel="Save vital signs" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={recordVitals} />;
    if (action === 'createAllergy') return <ClinicalFormDialog title="Record allergy" description="Recorded-by attribution is resolved from the authenticated staff account." fields={allergyFields} initialValues={{ encounterId: currentEncounterId || '' }} submitLabel="Record allergy" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate('/api/v1/allergies', 'POST', values, { patientId })} />;
    if (action === 'createCondition') return <ClinicalFormDialog title="Record condition" description="This is a condition record from the existing clinical model." fields={conditionFields} initialValues={{ encounterId: currentEncounterId || '', clinicalStatus: 'active' }} submitLabel="Record condition" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate(`/api/v1/patients/${encodeURIComponent(patientId)}/conditions`, 'POST', values)} />;
    if (action === 'createMedicationRequest') return <ClinicalFormDialog title="Create medication request" description="Use a real medication catalog item. Requesting staff is resolved from the authenticated account." fields={medicationRequestFields} initialValues={{ intent: 'order', status: 'active', encounterId: currentEncounterId || '' }} submitLabel="Create request" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate('/api/v1/medication-requests', 'POST', values, { patientId })} />;
    if ((action === 'cancelMedicationRequest' || action === 'discontinueMedicationRequest') && editingRecord) {
      const status = action === 'cancelMedicationRequest' ? 'cancelled' : 'stopped';
      const label = action === 'cancelMedicationRequest' ? 'Cancel request' : 'Discontinue request';
      return <ClinicalFormDialog title={label} description="Record the reason for ending this medication request." fields={medicationRequestTransitionFields} initialValues={{}} submitLabel={label} busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/medication-requests/${encodeURIComponent(text(editingRecord, 'id'))}`, 'POST', values, { status })} />;
    }
    if (action === 'createMedication') return <ClinicalFormDialog title="Add medication catalog item" description="The catalog item is scoped to your authenticated organization." fields={medicationFields} initialValues={{ active: true }} submitLabel="Add catalog item" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate('/api/v1/medications', 'POST', values)} />;
    if (action === 'createAdministration') return <ClinicalFormDialog title="Record medication administration" description="The medication, patient and encounter must match. Administering staff is set server-side." fields={administrationFields} initialValues={{ status: 'completed', administeredAt: new Date().toISOString(), encounterId: currentEncounterId || '' }} submitLabel="Record administration" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate('/api/v1/medication-administrations', 'POST', values, { patientId })} />;
    if (action === 'createDispense') return <ClinicalFormDialog title="Record medication dispense" description="This records a real dispense event against an existing medication catalog item." fields={dispenseFields} initialValues={{ status: 'completed', encounterId: currentEncounterId || '' }} submitLabel="Record dispense" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate('/api/v1/medication-dispenses', 'POST', values, { patientId })} />;
    if (action === 'createHandover') return <ClinicalFormDialog title="Create clinical handover" description="The sending staff member is resolved from the authenticated account." fields={handoverFields} initialValues={{ encounterId: currentEncounterId || '', handedOverAt: new Date().toISOString() }} submitLabel="Save handover" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate('/api/v1/clinical-handovers', 'POST', values, { patientId })} />;
    if (action === 'createParticipant') return <ClinicalFormDialog title="Add encounter participant" fields={participantFields} initialValues={{ startsAt: new Date().toISOString(), isPrimary: false }} submitLabel="Add participant" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate(`/api/v1/encounters/${encodeURIComponent(currentEncounterId)}/participants`, 'POST', values)} />;
    if (action === 'createLocation') return <ClinicalFormDialog title="Add encounter location" fields={locationFields} initialValues={{ startsAt: new Date().toISOString() }} submitLabel="Add location" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate(`/api/v1/encounters/${encodeURIComponent(currentEncounterId)}/locations`, 'POST', values)} />;
    if (action === 'createProcedure') return <ClinicalFormDialog title="Record procedure" description="The authenticated staff member is recorded as the performer." fields={procedureFields} initialValues={{ status: 'completed', encounterId: currentEncounterId || '', performedStart: new Date().toISOString() }} submitLabel="Record procedure" busy={saving} error={actionError} onClose={() => setAction('')} onSubmit={(values) => mutate(`/api/v1/patients/${encodeURIComponent(patientId)}/procedures`, 'POST', values)} />;
    if (action === 'editProcedure' && editingRecord) return <ClinicalFormDialog title="Edit procedure" fields={procedureFields.filter((field) => field.name !== 'status')} initialValues={editingRecord} submitLabel="Save procedure" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/procedures/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editNote' && editingRecord) return <ClinicalFormDialog title="Edit draft clinical note" description="Final or amended notes cannot be overwritten. Create an amendment according to your clinical workflow." fields={noteFields} initialValues={editingRecord} submitLabel="Save changes" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/clinical-notes/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editAllergy' && editingRecord) return <ClinicalFormDialog title="Edit allergy record" fields={allergyFields} initialValues={editingRecord} submitLabel="Save changes" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/allergies/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editCondition' && editingRecord) return <ClinicalFormDialog title="Edit condition" fields={conditionFields} initialValues={editingRecord} submitLabel="Save condition" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/conditions/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editMedicationRequest' && editingRecord) return <ClinicalFormDialog title="Update medication request" fields={medicationRequestUpdateFields} initialValues={editingRecord} submitLabel="Save request" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/medication-requests/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editMedication' && editingRecord) return <ClinicalFormDialog title="Edit medication catalog item" fields={medicationFields} initialValues={editingRecord} submitLabel="Save catalog item" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/medications/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editAdministration' && editingRecord) return <ClinicalFormDialog title="Update medication administration" description="Only correct the administration details recorded for this patient." fields={administrationFields} initialValues={editingRecord} submitLabel="Save administration" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/medication-administrations/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editDispense' && editingRecord) return <ClinicalFormDialog title="Update medication dispense" fields={dispenseFields} initialValues={editingRecord} submitLabel="Save dispense" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/medication-dispenses/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editHandover' && editingRecord) return <ClinicalFormDialog title="Update clinical handover" fields={handoverFields} initialValues={editingRecord} submitLabel="Save handover" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/clinical-handovers/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editParticipant' && editingRecord) return <ClinicalFormDialog title="Update encounter participant" fields={participantFields} initialValues={editingRecord} submitLabel="Save participant" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/encounter-participants/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    if (action === 'editLocation' && editingRecord) return <ClinicalFormDialog title="Update encounter location" fields={locationFields} initialValues={editingRecord} submitLabel="Save location" busy={saving} error={actionError} onClose={() => { setAction(''); setEditingRecord(null); }} onSubmit={(values) => mutate(`/api/v1/encounter-locations/${encodeURIComponent(text(editingRecord, 'id'))}`, 'PATCH', values)} />;
    return null;
  }

  return <main className="mx-auto max-w-[1500px] space-y-4 p-3 pb-10 sm:p-5 lg:p-7">
    <div className="flex flex-wrap items-center justify-between gap-3"><Link href="/clinical" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-blue-700 hover:underline"><span aria-hidden="true">←</span> Medical Records</Link><span className="text-xs text-slate-500">{shell?.context.organizationName}</span></div>
    <header className="rounded-xl border border-slate-200 bg-white px-4 py-4 shadow-sm sm:px-6 sm:py-5">
      {permissionSet.has('nursing_workspace.read') && <div className="mb-3 flex justify-end"><Link href={`/nursing?patientId=${encodeURIComponent(patientId)}`} className="inline-flex min-h-9 items-center rounded-md border border-blue-200 bg-white px-3 text-xs font-semibold text-blue-800 hover:bg-blue-50">Open Nursing history</Link></div>}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-slate-100 text-sm font-semibold text-slate-700" aria-hidden="true">{currentName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</div>
        <div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase tracking-[.12em] text-slate-500">Clinical record</p><h1 className="mt-1 break-words text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">{currentName}</h1><div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600"><span>MRN <strong className="text-slate-800">{text(patient, 'medical_record_number', 'medicalRecordNumber') || 'Not recorded'}</strong></span><span>{birthDate ? `${dateOnly(birthDate)}${patient.date_of_birth_estimated || patient.dateOfBirthEstimated ? ' (estimated)' : ''}${age(birthDate) !== null ? ` · ${age(birthDate)} years` : ''}` : 'Date of birth not recorded'}</span><span>{text(patient, 'gender_identity', 'genderIdentity', 'sex_at_birth', 'sexAtBirth') ? human(text(patient, 'gender_identity', 'genderIdentity', 'sex_at_birth', 'sexAtBirth')) : 'Sex not recorded'}</span>{patientStatus && <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">{human(patientStatus)}</span>}</div></div>
        {allergyRows.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><span className="font-semibold">Allergy information</span><span className="ml-2">{allergyRows.length} recorded</span></div>}
        <Link href={`/patients/${encodeURIComponent(patientId)}`} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Patient profile</Link>
      </div>
    </header>

    {anyLoadError && <LoadError retry={refresh} />}

    <div className="grid gap-4 lg:grid-cols-[245px_minmax(0,1fr)] xl:grid-cols-[270px_minmax(0,1fr)]">
      <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
        <section className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Patient context</p><dl className="mt-3 space-y-3 text-sm"><div><dt className="text-xs text-slate-500">Medical record number</dt><dd className="mt-0.5 font-semibold text-slate-900">{text(patient, 'medical_record_number', 'medicalRecordNumber') || 'Not recorded'}</dd></div><div><dt className="text-xs text-slate-500">Allergies</dt><dd className="mt-0.5 font-medium text-slate-800">{allergyHeading}</dd></div><div><dt className="text-xs text-slate-500">Most recent encounter</dt><dd className="mt-0.5 font-medium text-slate-800">{encounters.length ? `${text(encounters[0], 'encounterNumber', 'encounter_number') || human(text(encounters[0], 'encounterType', 'encounter_type'))} · ${dateTime(get(encounters[0], 'startedAt', 'started_at', 'createdAt', 'created_at'))}` : data.encounters.state === 'ready' ? 'No encounters recorded' : 'Unavailable'}</dd></div></dl></section>
        <nav aria-label="Clinical record sections" className="rounded-xl border border-slate-200 bg-white p-2">{visibleSections.map((section) => <button type="button" key={section.key} onClick={() => { if (section.key === 'audit') setAuditRows({ state: 'loading', rows: [], patientId }); setActiveSection(section.key); }} aria-current={activeSection === section.key ? 'page' : undefined} className={`flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium transition-colors ${activeSection === section.key ? 'bg-blue-50 text-blue-800' : 'text-slate-700 hover:bg-slate-50'}`}><Icon name={section.icon} size={16}/><span>{section.label}</span></button>)}</nav>
        <Link href="/appointments" className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"><Icon name="calendar" size={16}/>Appointments workspace</Link>
      </aside>

      <section className="min-w-0 space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-950">{visibleSections.find((section) => section.key === activeSection)?.label || 'Clinical overview'}</h2><p className="mt-1 text-sm text-slate-600">Real clinical records in this organization. Empty sections reflect saved data; access errors remain distinct.</p></div><button type="button" onClick={refresh} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-secondary"><Icon name="clock" size={15}/>Refresh</button></header>

        {activeSection === 'overview' && <div className="grid gap-3 xl:grid-cols-2">
          <StatePanel title="Encounters" collection={data.encounters} emptyText="No encounters recorded for this patient."><ul className="divide-y divide-slate-100">{data.encounters.rows.slice(0, 4).map((row) => <li key={text(row, 'id')} className="py-3 first:pt-0 last:pb-0"><button type="button" onClick={() => { setSelectedEncounterId(text(row, 'id')); setActiveSection('encounters'); }} className="w-full text-left"><p className="text-sm font-semibold text-slate-900">{text(row, 'encounterNumber', 'encounter_number') || human(text(row, 'encounterType', 'encounter_type'))}</p><p className="mt-1 text-xs text-slate-600">{[text(row, 'facilityName', 'facility_name'), text(row, 'departmentName', 'department_name'), human(text(row, 'status'))].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-500">{dateTime(get(row, 'startedAt', 'started_at', 'createdAt', 'created_at'))}</p></button></li>)}</ul></StatePanel>
          <StatePanel title="Allergies" collection={data.allergies} emptyText="No allergies recorded."><ul className="divide-y divide-slate-100">{data.allergies.rows.slice(0, 5).map((row) => <li key={text(row, 'id')} className="py-3 first:pt-0 last:pb-0"><p className="text-sm font-semibold text-slate-900">{text(row, 'substanceName', 'substance_name')}</p><p className="mt-1 text-xs text-slate-600">{[human(text(row, 'criticality')), human(text(row, 'clinicalStatus', 'clinical_status')), text(row, 'reactionSummary', 'reaction_summary')].filter(Boolean).join(' · ') || 'No additional allergy details recorded.'}</p></li>)}</ul></StatePanel>
          <StatePanel title="Recent clinical notes" collection={data.notes} emptyText="No clinical notes recorded."><ul className="divide-y divide-slate-100">{data.notes.rows.slice(0, 4).map((row) => <li key={text(row, 'id')} className="py-3 first:pt-0 last:pb-0"><p className="text-sm font-semibold text-slate-900">{text(row, 'title') || human(text(row, 'noteType', 'note_type'))}</p><p className="mt-1 text-xs text-slate-600">{[human(text(row, 'status')), get(row, 'confidential') === true ? 'Confidential' : ''].filter(Boolean).join(' · ')} · {dateTime(get(row, 'createdAt', 'created_at'))}</p></li>)}</ul></StatePanel>
          <StatePanel title="Appointments" collection={data.appointments} emptyText="No appointments recorded."><ul className="divide-y divide-slate-100">{data.appointments.rows.slice(0, 4).map((row) => <li key={text(row, 'id')} className="py-3 first:pt-0 last:pb-0"><p className="text-sm font-semibold text-slate-900">{text(row, 'appointmentType', 'appointment_type') || text(row, 'serviceCode', 'service_code') || 'Appointment'}</p><p className="mt-1 text-xs text-slate-600">{[text(row, 'providerName', 'provider_name'), text(row, 'departmentName', 'department_name'), text(row, 'facilityName', 'facility_name')].filter(Boolean).join(' · ') || human(text(row, 'status'))}</p><p className="mt-1 text-xs text-slate-500">{dateTime(get(row, 'scheduledStart', 'scheduled_start'))}</p></li>)}</ul></StatePanel>
          <StatePanel title="Medication requests" collection={data.medicationRequests} emptyText="No medication requests recorded."><ul className="divide-y divide-slate-100">{data.medicationRequests.rows.slice(0, 4).map((row) => <li key={text(row, 'id')} className="py-3 first:pt-0 last:pb-0"><p className="text-sm font-semibold text-slate-900">{text(row, 'medicationGenericName', 'medication_generic_name') || text(row, 'medicationName', 'medication_name') || text(row, 'prescriptionNumber', 'prescription_number') || 'Medication request'}</p><p className="mt-1 text-xs text-slate-600">{[human(text(row, 'status')), text(row, 'doseText', 'dose_text'), text(row, 'route')].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-500">{dateTime(get(row, 'authoredAt', 'authored_at'))}</p></li>)}</ul></StatePanel>
        </div>}

        {activeSection === 'insurance' && <div className="space-y-3">
          <StatePanel title="Patient Insurance coverage" collection={insurancePolicies} emptyText="No Insurance policies are recorded for this patient in your organization.">
            <div className="space-y-3">{insurancePolicies.rows.map((row) => <article key={text(row, 'id')} className="rounded-lg border border-slate-200 p-4">
              <header className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">{text(row, 'provider_name', 'providerName') || 'Insurance provider'} {text(row, 'provider_code', 'providerCode') ? `· ${text(row, 'provider_code', 'providerCode')}` : ''}</h3><p className="mt-1 text-xs text-slate-600">Policy {text(row, 'policy_number', 'policyNumber') || 'not recorded'} {text(row, 'member_number', 'memberNumber') ? `· Member ${text(row, 'member_number', 'memberNumber')}` : ''}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{human(text(row, 'effective_status', 'effectiveStatus', 'status'))}</span></header>
              <p className="mt-2 text-sm text-slate-700">{[text(row, 'plan_name', 'planName'), text(row, 'priority'), text(row, 'coverage_percent', 'coveragePercent') ? `${text(row, 'coverage_percent', 'coveragePercent')}% coverage` : ''].filter(Boolean).join(' · ') || 'Coverage details not recorded.'}</p>
              <p className="mt-1 text-xs text-slate-500">Effective {text(row, 'valid_from', 'validFrom') || 'date not recorded'}{text(row, 'valid_to', 'validTo') ? ` through ${text(row, 'valid_to', 'validTo')}` : ''} · Eligibility {human(text(row, 'latest_eligibility_status', 'latestEligibilityStatus')) || 'not checked'}</p>
            </article>)}</div>
            <div className="mt-4 border-t border-slate-100 pt-3"><Link href="/insurance" className="text-sm font-semibold text-blue-700 hover:underline">Open Insurance workspace</Link><p className="mt-1 text-xs text-slate-500">Eligibility is manually recorded; no payer was contacted.</p></div>
          </StatePanel>
        </div>}

        {activeSection === 'encounters' && <div className="space-y-3">
          <div className="flex flex-wrap justify-end gap-2">{permissionSet.has('encounters.create') && permissionSet.has('facilities.read') && <button onClick={() => void openForm('createEncounter')} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15}/>Create encounter</button>}</div>
          <StatePanel title="Patient encounters" collection={data.encounters} emptyText="No encounters recorded for this patient."><div className="grid gap-4 xl:grid-cols-[minmax(230px,.65fr)_minmax(0,1.35fr)]"><ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">{data.encounters.rows.map((row) => <li key={text(row, 'id')}><button type="button" onClick={() => setSelectedEncounterId(text(row, 'id'))} className={`w-full px-3 py-3 text-left ${text(selectedEncounter, 'id') === text(row, 'id') ? 'bg-blue-50' : 'hover:bg-slate-50'}`}><span className="flex items-center justify-between gap-2"><strong className="text-sm text-slate-900">{text(row, 'encounterNumber', 'encounter_number') || 'Encounter'}</strong><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">{human(text(row, 'status')) || 'Status not recorded'}</span></span><span className="mt-1 block text-xs text-slate-600">{human(text(row, 'encounterType', 'encounter_type'))} · {dateTime(get(row, 'startedAt', 'started_at', 'createdAt', 'created_at'))}</span><span className="mt-1 block text-xs text-slate-500">{[text(row, 'departmentName', 'department_name'), text(row, 'facilityName', 'facility_name')].filter(Boolean).join(' · ')}</span></button></li>)}</ul>
             {selectedEncounter ? <EncounterDetail encounter={encounterDetail || selectedEncounter} patientId={patientId} appointments={data.appointments.rows} participants={participants} locations={locations} related={{ notes: data.notes.rows, allergies: data.allergies.rows, requests: data.medicationRequests.rows, administrations: data.administrations.rows, dispenses: data.dispenses.rows, procedures: data.procedures.rows, handovers: data.handovers.rows }} permissions={permissionSet} onRefresh={refresh} onAddParticipant={() => void openForm('createParticipant')} onEditParticipant={(row) => openEdit('editParticipant', row)} onDeleteParticipant={(row) => removeRecord(`/api/v1/encounter-participants/${encodeURIComponent(text(row, 'id'))}`, 'encounter participant')} onAddLocation={() => void openForm('createLocation')} onEditLocation={(row) => openEdit('editLocation', row)} onDeleteLocation={(row) => removeRecord(`/api/v1/encounter-locations/${encodeURIComponent(text(row, 'id'))}`, 'encounter location')} onEditReason={async (reasonForVisit) => mutate(`/api/v1/encounters/${encodeURIComponent(currentEncounterId)}`, 'PATCH', { reasonForVisit })} onStart={async () => mutate(`/api/v1/encounters/${encodeURIComponent(currentEncounterId)}`, 'PATCH', { status: 'in_progress' })} onComplete={async () => mutate(`/api/v1/encounters/${encodeURIComponent(currentEncounterId)}`, 'PATCH', { status: 'completed', endedAt: new Date().toISOString() })} /> : initialEncounterId && data.encounters.state === 'ready' ? <p role="status" className="rounded-lg border border-dashed border-slate-300 p-6 text-sm text-slate-500">The requested encounter is not available in this patient&apos;s organization-scoped record.</p> : <p className="rounded-lg border border-dashed border-slate-300 p-6 text-sm text-slate-500">Select an encounter to review its clinical details.</p>}</div></StatePanel>
        </div>}

        {activeSection === 'notes' && <div className="space-y-3">
          <div className="flex justify-end">{permissionSet.has('clinical_notes.create') && <button onClick={() => void openForm('createNote')} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15}/>New clinical note</button>}</div>
          <StatePanel title="Clinical notes" collection={data.notes} emptyText="No clinical notes recorded."><div className="space-y-3">{data.notes.rows.map((row) => {
            const draft = text(row, 'status') === 'draft';
            return <article key={text(row, 'id')} className="rounded-lg border border-slate-200 p-4">
              <header className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">{text(row, 'title') || human(text(row, 'noteType', 'note_type'))}</h3><p className="mt-1 text-xs text-slate-600">{human(text(row, 'noteType', 'note_type'))} · {human(text(row, 'status'))} · {dateTime(get(row, 'createdAt', 'created_at'))}</p></div>{get(row, 'confidential') === true && <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">Confidential</span>}</header>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{text(row, 'body')}</p><p className="mt-3 text-xs text-slate-500">{get(row, 'signedAt', 'signed_at') ? `Signed ${dateTime(get(row, 'signedAt', 'signed_at'))}` : 'Not signed'}{text(row, 'authorName', 'author_name') ? ` · ${text(row, 'authorName', 'author_name')}` : ''}</p>
              {draft && <div className="mt-3 flex gap-2 border-t border-slate-100 pt-3">{permissionSet.has('clinical_notes.update') && <button onClick={() => openEdit('editNote', row)} className="min-h-9 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit draft</button>}{permissionSet.has('clinical_notes.delete') && <button onClick={() => removeRecord(`/api/v1/clinical-notes/${encodeURIComponent(text(row, 'id'))}`, 'draft note')} className="min-h-9 rounded-md border border-rose-300 px-3 text-xs font-semibold text-rose-800 btn-tone btn-danger">Delete draft</button>}</div>}
            </article>;
          })}</div></StatePanel>
        </div>}

        {activeSection === 'allergies' && <div className="space-y-3">
          <div className="flex justify-end">{permissionSet.has('allergies.create') && <button onClick={() => void openForm('createAllergy')} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15}/>Record allergy</button>}</div>
          <StatePanel title="Allergies" collection={data.allergies} emptyText="No allergies recorded."><ul className="divide-y divide-slate-100">{data.allergies.rows.map((row) => <li key={text(row, 'id')} className="py-3 first:pt-0 last:pb-0"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">{text(row, 'substanceName', 'substance_name')}</h3><p className="mt-1 text-xs text-slate-600">{[text(row, 'substanceCode', 'substance_code'), human(text(row, 'allergyType', 'allergy_type')), human(text(row, 'clinicalStatus', 'clinical_status')), human(text(row, 'verificationStatus', 'verification_status')), human(text(row, 'criticality'))].filter(Boolean).join(' · ') || 'No additional allergy details recorded.'}</p></div><time className="text-xs text-slate-500">{dateTime(get(row, 'recordedAt', 'recorded_at'))}</time></div>{text(row, 'reactionSummary', 'reaction_summary') && <p className="mt-2 text-sm text-slate-700">Reaction: {text(row, 'reactionSummary', 'reaction_summary')}</p>}{text(row, 'note') && <p className="mt-1 text-sm text-slate-600">{text(row, 'note')}</p>}<div className="mt-3 flex gap-2">{permissionSet.has('allergies.update') && <button onClick={() => openEdit('editAllergy', row)} className="min-h-9 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit</button>}{permissionSet.has('allergies.delete') && <button onClick={() => removeRecord(`/api/v1/allergies/${encodeURIComponent(text(row, 'id'))}`, 'allergy record')} className="min-h-9 rounded-md border border-rose-300 px-3 text-xs font-semibold text-rose-800 btn-tone btn-danger">Delete</button>}</div></li>)}</ul></StatePanel>
        </div>}

        {activeSection === 'conditions' && <div className="space-y-3">
          <div className="flex justify-end">{permissionSet.has('conditions.create') && <button onClick={() => void openForm('createCondition')} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15}/>Record condition</button>}</div>
          <StatePanel title="Conditions" collection={data.conditions} emptyText="No conditions recorded."><ul className="divide-y divide-slate-100">{data.conditions.rows.map((row) => <li key={text(row, 'id')} className="flex flex-wrap items-start justify-between gap-3 py-3"><div><h3 className="text-sm font-semibold text-slate-900">{text(row, 'name') || 'Condition'}</h3><p className="mt-1 text-xs text-slate-600">{[text(row, 'codeSystem', 'code_system'), text(row, 'code'), text(row, 'category'), human(text(row, 'clinicalStatus', 'clinical_status')), human(text(row, 'verificationStatus', 'verification_status')), human(text(row, 'severity'))].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-500">Onset {dateTime(get(row, 'onsetAt', 'onset_at'))} · Recorded {dateTime(get(row, 'recordedAt', 'recorded_at'))}</p>{text(row, 'note') && <p className="mt-2 text-sm text-slate-700">{text(row, 'note')}</p>}</div><div className="flex gap-2">{permissionSet.has('conditions.update') && <button onClick={() => openEdit('editCondition', row)} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit</button>}{permissionSet.has('conditions.delete') && <button onClick={() => removeRecord(`/api/v1/conditions/${encodeURIComponent(text(row, 'id'))}`, 'condition record')} className="min-h-8 rounded-md border border-rose-300 px-2.5 text-xs font-semibold text-rose-800 btn-tone btn-danger">Delete</button>}</div></li>)}</ul></StatePanel>
        </div>}
        {activeSection === 'medications' && <div className="space-y-4">
          <div className="flex flex-wrap justify-end gap-2">{permissionSet.has('medication_requests.create') && permissionSet.has('medications.read') && data.catalog.rows.length > 0 && <button onClick={() => void openForm('createMedicationRequest')} className="min-h-10 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">New medication request</button>}{permissionSet.has('medication_administrations.create') && permissionSet.has('medications.read') && permissionSet.has('encounters.read') && currentEncounterId && data.catalog.rows.length > 0 && <button onClick={() => void openForm('createAdministration')} className="min-h-10 rounded-lg border border-slate-300 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-confirm">Record administration</button>}{permissionSet.has('medication_dispenses.create') && permissionSet.has('medications.read') && data.catalog.rows.length > 0 && <button onClick={() => void openForm('createDispense')} className="min-h-10 rounded-lg border border-slate-300 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-confirm">Record dispense</button>}{permissionSet.has('medications.create') && <button onClick={() => void openForm('createMedication')} className="min-h-10 rounded-lg border border-slate-300 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-confirm">Add catalog item</button>}</div>
          <StatePanel title="Medication catalog · organization scope" collection={data.catalog} emptyText="No medication catalog items found in this organization."><ul className="divide-y divide-slate-100">{data.catalog.rows.map((row) => <li key={text(row, 'id')} className="flex flex-wrap items-start justify-between gap-3 py-2.5"><div><p className="text-sm font-semibold text-slate-900">{text(row, 'genericName', 'generic_name')} {text(row, 'strength') && <span className="font-normal text-slate-600">{text(row, 'strength')}</span>}</p><p className="mt-1 text-xs text-slate-600">{[text(row, 'brandName', 'brand_name'), text(row, 'dosageForm', 'dosage_form'), text(row, 'route'), text(row, 'code'), get(row, 'active') === false ? 'Inactive' : 'Active'].filter(Boolean).join(' · ')}</p></div>{permissionSet.has('medications.update') && <button onClick={() => openEdit('editMedication', row)} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit</button>}</li>)}</ul></StatePanel>
          <StatePanel title="Medication requests / orders" collection={data.medicationRequests} emptyText="No medication requests recorded.">
            <ul className="divide-y divide-slate-100">
              {data.medicationRequests.rows.map((row) => {
                const status = text(row, 'status');
                const canEndRequest = status === 'active' || status === 'on-hold';
                return <li key={text(row, 'id')} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{text(row, 'medicationGenericName', 'medication_generic_name') || text(row, 'medicationName', 'medication_name') || 'Medication request'}</p>
                    <p className="mt-1 text-xs text-slate-600">{[human(status), text(row, 'doseText', 'dose_text'), text(row, 'doseQuantity', 'dose_quantity'), text(row, 'doseUnit', 'dose_unit'), text(row, 'route'), text(row, 'frequencyText', 'frequency_text'), text(row, 'durationDays', 'duration_days') ? `${text(row, 'durationDays', 'duration_days')} days` : ''].filter(Boolean).join(' · ')}</p>
                    <p className="mt-1 text-xs text-slate-500">{dateTime(get(row, 'authoredAt', 'authored_at'))}{text(row, 'prescriptionNumber', 'prescription_number') ? ` · ${text(row, 'prescriptionNumber', 'prescription_number')}` : ''}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {permissionSet.has('medication_requests.update') && permissionSet.has('medications.read') && <button onClick={() => openEdit('editMedicationRequest', row)} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-confirm">Update</button>}
                    {canEndRequest && permissionSet.has('medication_requests.cancel') && <button onClick={() => openEdit('cancelMedicationRequest', row)} className="min-h-8 rounded-md border border-amber-300 px-2.5 text-xs font-semibold text-amber-900 btn-tone btn-danger">Cancel</button>}
                    {canEndRequest && permissionSet.has('medication_requests.discontinue') && <button onClick={() => openEdit('discontinueMedicationRequest', row)} className="min-h-8 rounded-md border border-rose-300 px-2.5 text-xs font-semibold text-rose-800 btn-tone btn-danger">Discontinue</button>}
                  </div>
                </li>;
              })}
            </ul>
          </StatePanel>
          <div className="grid gap-4 xl:grid-cols-2"><StatePanel title="Medication administrations" collection={data.administrations} emptyText="No medication administrations recorded."><ul className="divide-y divide-slate-100">{data.administrations.rows.map((row) => <li key={text(row, 'id')} className="flex flex-wrap items-start justify-between gap-2 py-2.5"><div><p className="text-sm font-semibold text-slate-900">{text(row, 'medicationName', 'medication_name') || text(row, 'medicationId', 'medication_id') || 'Medication administration'}</p><p className="mt-1 text-xs text-slate-600">{[human(text(row, 'status')), text(row, 'doseQuantity', 'dose_quantity'), text(row, 'doseUnit', 'dose_unit'), text(row, 'route'), text(row, 'site')].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-500">{dateTime(get(row, 'administeredAt', 'administered_at'))}</p></div>{permissionSet.has('medication_administrations.update') && permissionSet.has('medications.read') && permissionSet.has('encounters.read') && <button onClick={() => openEdit('editAdministration', row)} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit</button>}</li>)}</ul></StatePanel>
          <StatePanel title="Medication dispenses" collection={data.dispenses} emptyText="No medication dispenses recorded."><ul className="divide-y divide-slate-100">{data.dispenses.rows.map((row) => <li key={text(row, 'id')} className="flex flex-wrap items-start justify-between gap-2 py-2.5"><div><p className="text-sm font-semibold text-slate-900">{text(row, 'medicationName', 'medication_name') || text(row, 'medicationId', 'medication_id') || 'Medication dispense'}</p><p className="mt-1 text-xs text-slate-600">{[text(row, 'quantity'), text(row, 'unit'), text(row, 'daysSupply', 'days_supply') ? `${text(row, 'daysSupply', 'days_supply')} day supply` : '', human(text(row, 'status'))].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-500">{dateTime(get(row, 'dispensedAt', 'dispensed_at'))}</p></div><div className="flex gap-2">{permissionSet.has('medication_dispenses.update') && permissionSet.has('medications.read') && <button onClick={() => openEdit('editDispense', row)} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit</button>}{permissionSet.has('medication_dispenses.delete') && <button onClick={() => removeRecord(`/api/v1/medication-dispenses/${encodeURIComponent(text(row, 'id'))}`, 'medication dispense')} className="min-h-8 rounded-md border border-rose-300 px-2.5 text-xs font-semibold text-rose-800 btn-tone btn-danger">Delete</button>}</div></li>)}</ul></StatePanel></div>
        </div>}
        {activeSection === 'procedures' && <div className="space-y-3">
          <div className="flex justify-end">{permissionSet.has('procedures.create') && <button onClick={() => void openForm('createProcedure')} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15}/>Record procedure</button>}</div>
          <StatePanel title="Procedures" collection={data.procedures} emptyText="No procedures recorded."><ul className="divide-y divide-slate-100">{data.procedures.rows.map((row) => <li key={text(row, 'id')} className="flex flex-wrap items-start justify-between gap-3 py-3"><div><h3 className="text-sm font-semibold text-slate-900">{text(row, 'name') || 'Procedure'}</h3><p className="mt-1 text-xs text-slate-600">{[text(row, 'codeSystem', 'code_system'), text(row, 'code'), human(text(row, 'status'))].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-500">{dateTime(get(row, 'performedStart', 'performed_start'))}</p>{text(row, 'reason') && <p className="mt-2 text-sm text-slate-700">Reason: {text(row, 'reason')}</p>}{text(row, 'outcome') && <p className="mt-1 text-sm text-slate-700">Outcome: {text(row, 'outcome')}</p>}{text(row, 'complications') && <p className="mt-1 text-sm text-amber-800">Complications: {text(row, 'complications')}</p>}</div><div className="flex gap-2">{permissionSet.has('procedures.update') && <button onClick={() => openEdit('editProcedure', row)} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit</button>}{permissionSet.has('procedures.delete') && <button onClick={() => removeRecord(`/api/v1/procedures/${encodeURIComponent(text(row, 'id'))}`, 'procedure record')} className="min-h-8 rounded-md border border-rose-300 px-2.5 text-xs font-semibold text-rose-800 btn-tone btn-danger">Delete</button>}</div></li>)}</ul></StatePanel>
        </div>}
        {activeSection === 'handovers' && <div className="space-y-3">
          <div className="flex justify-end">{permissionSet.has('clinical_handovers.create') && permissionSet.has('staff.read') && <button onClick={() => void openForm('createHandover')} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15}/>New handover</button>}</div>
          <StatePanel title="Clinical handovers" collection={data.handovers} emptyText="No clinical handovers recorded."><div className="space-y-3">{data.handovers.rows.map((row) => <article key={text(row, 'id')} className="rounded-lg border border-slate-200 p-4"><header className="flex flex-wrap justify-between gap-2"><h3 className="text-sm font-semibold text-slate-900">{human(text(row, 'handoverType', 'handover_type')) || 'Clinical handover'}</h3><time className="text-xs text-slate-500">{dateTime(get(row, 'handedOverAt', 'handed_over_at'))}</time></header><p className="mt-1 text-xs text-slate-600">{[text(row, 'fromStaffName', 'from_staff_name'), text(row, 'toStaffName', 'to_staff_name'), text(row, 'departmentName', 'department_name')].filter(Boolean).join(' → ') || 'Staff attribution recorded with handover'}</p>{(['situation', 'background', 'assessment', 'recommendation', 'pendingItems'] as const).map((key) => { const label = key === 'pendingItems' ? 'Pending items' : human(key); const entry = text(row, key, key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)); return entry ? <p key={key} className="mt-2 text-sm text-slate-700"><strong>{label}:</strong> {entry}</p> : null; })}<p className="mt-2 text-xs text-slate-500">{get(row, 'acknowledgedAt', 'acknowledged_at') ? `Acknowledged ${dateTime(get(row, 'acknowledgedAt', 'acknowledged_at'))}` : 'Awaiting acknowledgement'}</p><div className="mt-3 flex gap-2">{permissionSet.has('clinical_handovers.update') && permissionSet.has('staff.read') && <button onClick={() => openEdit('editHandover', row)} className="min-h-9 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit</button>}{permissionSet.has('clinical_handovers.delete') && <button onClick={() => removeRecord(`/api/v1/clinical-handovers/${encodeURIComponent(text(row, 'id'))}`, 'clinical handover')} className="min-h-9 rounded-md border border-rose-300 px-3 text-xs font-semibold text-rose-800 btn-tone btn-danger">Delete</button>}</div></article>)}</div></StatePanel>
        </div>}
        {activeSection === 'observations' && permissionSet.has('observations.create') && <div className="mb-3 flex justify-end"><button onClick={() => void openForm('createVitals')} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15}/>Record vital signs</button></div>}
        {activeSection === 'observations' && <StatePanel title="Clinical observations" collection={data.observations} emptyText="No clinical observations recorded."><ul className="divide-y divide-slate-100">{data.observations.rows.map((row) => <li key={text(row, 'id')} className="py-3 first:pt-0 last:pb-0"><p className="text-sm font-semibold text-slate-900">{text(row, 'name') || text(row, 'observationType', 'observation_type') || text(row, 'code') || 'Observation'}</p><p className="mt-1 text-sm text-slate-700">{text(row, 'valueText', 'value_text') || text(row, 'valueNumeric', 'value_numeric') || 'No value recorded'} {text(row, 'unit')}</p><p className="mt-1 text-xs text-slate-500">{dateTime(get(row, 'observedAt', 'observed_at'))} {human(text(row, 'status'))}</p></li>)}</ul></StatePanel>}

        {activeSection === 'timeline' && <StatePanel title="Clinical history" collection={{ state: Object.values(data).some((item) => item.state === 'loading') ? 'loading' : Object.values(data).some((item) => item.state === 'error') && clinicalTimeline.length === 0 ? 'error' : 'ready', rows: clinicalTimeline.map((item) => item.row), message: 'Some clinical history could not be loaded.' }} emptyText="No clinical history recorded."><ol className="relative ml-2 border-l border-slate-200">{clinicalTimeline.map((event, index) => <li key={`${event.label}-${text(event.row, 'id') || index}`} className="relative pb-5 pl-5 last:pb-0"><span className="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-blue-600 ring-1 ring-blue-200" aria-hidden="true"/><button type="button" onClick={() => setActiveSection(event.section)} className="text-left"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{event.label}</p><p className="mt-0.5 text-sm font-semibold text-slate-900">{human(event.title)}</p><time className="mt-1 block text-xs text-slate-500">{dateTime(event.at)}</time></button></li>)}</ol></StatePanel>}

        {activeSection === 'audit' && <StatePanel title="Audit activity" collection={visibleAuditRows} emptyText="No audit activity recorded for this patient."><ul className="divide-y divide-slate-100">{visibleAuditRows.rows.map((row, index) => <li key={text(row, 'id') || String(index)} className="py-3"><p className="text-sm font-semibold text-slate-900">{human(text(row, 'action'))}</p><p className="mt-1 text-xs text-slate-600">{[text(row, 'entityType', 'entity_type'), actorLabel(row)].filter(Boolean).join(' · ')}</p><time className="mt-1 block text-xs text-slate-500">{dateTime(get(row, 'occurredAt', 'occurred_at'))}</time></li>)}</ul></StatePanel>}

      </section>
    </div>
    {actionForm()}
  </main>;
}

function EncounterDetail({ encounter, patientId, appointments, participants, locations, related, permissions: permissionSet, onRefresh, onEditReason, onStart, onComplete, onAddParticipant, onEditParticipant, onDeleteParticipant, onAddLocation, onEditLocation, onDeleteLocation }: {
  encounter: Row;
  patientId: string;
  appointments: Row[];
  participants: Collection;
  locations: Collection;
  related: { notes: Row[]; allergies: Row[]; requests: Row[]; administrations: Row[]; dispenses: Row[]; procedures: Row[]; handovers: Row[] };
  permissions: Set<string>;
  onRefresh: () => void;
  onEditReason: (reason: string | null) => Promise<void>;
  onStart: () => Promise<void>;
  onComplete: () => Promise<void>;
  onAddParticipant: () => void;
  onEditParticipant: (row: Row) => void;
  onDeleteParticipant: (row: Row) => void;
  onAddLocation: () => void;
  onEditLocation: (row: Row) => void;
  onDeleteLocation: (row: Row) => void;
}) {
  const [editingReason, setEditingReason] = useState(false);
  const [reason, setReason] = useState(text(encounter, 'reasonForVisit', 'reason_for_visit'));
  const [busy, setBusy] = useState(false);
  const id = text(encounter, 'id');
  const appointment = appointments.find((row) => text(row, 'id') === text(encounter, 'appointmentId', 'appointment_id'));
  const status = text(encounter, 'status');
  const relatedGroups: [string, string, Row[]][] = [
    ['Clinical notes', 'clinical_notes.read', related.notes.filter((row) => text(row, 'encounterId', 'encounter_id') === id)],
    ['Allergies', 'allergies.read', related.allergies.filter((row) => text(row, 'encounterId', 'encounter_id') === id)],
    ['Medication requests', 'medication_requests.read', related.requests.filter((row) => text(row, 'encounterId', 'encounter_id') === id)],
    ['Medication administrations', 'medication_administrations.read', related.administrations.filter((row) => text(row, 'encounterId', 'encounter_id') === id)],
    ['Medication dispenses', 'medication_dispenses.read', related.dispenses.filter((row) => text(row, 'encounterId', 'encounter_id') === id)],
    ['Procedures', 'procedures.read', related.procedures.filter((row) => text(row, 'encounterId', 'encounter_id') === id)],
    ['Handovers', 'clinical_handovers.read', related.handovers.filter((row) => text(row, 'encounterId', 'encounter_id') === id)],
  ];
  const saving = async (operation: () => Promise<void>) => { setBusy(true); try { await operation(); onRefresh(); } finally { setBusy(false); } };

  return <article className="min-w-0 space-y-3 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Encounter detail</p><h3 className="mt-1 break-words text-lg font-semibold text-slate-950">{text(encounter, 'encounterNumber', 'encounter_number') || 'Encounter'}</h3><p className="mt-1 text-xs text-slate-600">{dateTime(get(encounter, 'startedAt', 'started_at', 'createdAt', 'created_at'))} · {human(text(encounter, 'encounterType', 'encounter_type'))}</p></div><span className="h-fit rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{human(status)}</span></header>
    <dl className="grid gap-3 border-y border-slate-100 py-3 sm:grid-cols-2"><Detail label="Facility">{text(encounter, 'facilityName', 'facility_name') || 'Not recorded'}</Detail><Detail label="Department">{text(encounter, 'departmentName', 'department_name') || 'Not recorded'}</Detail><Detail label="Attending staff">{[text(encounter, 'attendingStaffProfessionalTitle', 'attending_staff_professional_title'), text(encounter, 'attendingStaffName', 'attending_staff_name')].filter(Boolean).join(' ') || 'Not recorded'}</Detail><Detail label="Service type">{text(encounter, 'serviceType', 'service_type') || 'Not recorded'}</Detail><Detail label="Priority">{text(encounter, 'priority') || 'Not recorded'}</Detail><Detail label="Appointment">{appointment ? `${text(appointment, 'appointmentType', 'appointment_type') || 'Appointment'} · ${dateTime(get(appointment, 'scheduledStart', 'scheduled_start'))}` : 'No linked appointment'}</Detail><Detail label="Location">{text(encounter, 'locationName', 'location_name') || 'See encounter locations below'}</Detail><Detail label="Started / ended">{`${dateTime(get(encounter, 'startedAt', 'started_at'))} / ${dateTime(get(encounter, 'endedAt', 'ended_at'))}`}</Detail></dl>
    <section><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-slate-900">Reason for visit</h4>{permissionSet.has('encounters.update') && !editingReason && <button type="button" onClick={() => setEditingReason(true)} className="text-xs font-semibold text-blue-700 hover:underline">Edit</button>}</div>{editingReason ? <div className="mt-2 space-y-2"><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/><div className="flex gap-2"><button type="button" disabled={busy} onClick={() => setEditingReason(false)} className="min-h-9 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-danger">Cancel</button><button type="button" disabled={busy} onClick={() => void saving(async () => { await onEditReason(reason.trim() || null); setEditingReason(false); })} className="min-h-9 rounded-md bg-blue-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">Save</button></div></div> : <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{text(encounter, 'reasonForVisit', 'reason_for_visit') || 'No reason for visit recorded.'}</p>}</section>
    {permissionSet.has('encounters.update') && <div className="flex flex-wrap gap-2">{status === 'planned' && <button type="button" disabled={busy} onClick={() => void saving(onStart)} className="min-h-9 rounded-md bg-blue-700 px-3 text-xs font-semibold text-white disabled:opacity-60 btn-tone btn-confirm">Start encounter</button>}{status === 'in_progress' && <button type="button" disabled={busy} onClick={() => void saving(onComplete)} className="min-h-9 rounded-md bg-emerald-700 px-3 text-xs font-semibold text-white disabled:opacity-60 btn-tone btn-confirm">Complete encounter</button>}</div>}
    <div className="grid gap-3 sm:grid-cols-2">
      <div>{permissionSet.has('encounter_participants.create') && permissionSet.has('staff.read') && <div className="mb-2 flex justify-end"><button type="button" onClick={onAddParticipant} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-confirm">Add participant</button></div>}<StatePanel title="Participants" collection={participants} emptyText="No participants recorded for this encounter."><ul className="space-y-2">{participants.rows.map((row) => <li key={text(row, 'id')} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-800"><span>{text(row, 'staffName', 'staff_name') || text(row, 'staffId', 'staff_id')}<span className="ml-2 text-xs text-slate-500">{human(text(row, 'participantRole', 'participant_role'))}{get(row, 'isPrimary', 'is_primary') === true ? ' · Primary' : ''}</span></span><span className="flex gap-1.5">{permissionSet.has('encounter_participants.update') && permissionSet.has('staff.read') && <button type="button" onClick={() => onEditParticipant(row)} className="min-h-7 rounded border border-slate-300 px-2 text-[11px] font-semibold btn-tone btn-view">Edit</button>}{permissionSet.has('encounter_participants.delete') && <button type="button" onClick={() => onDeleteParticipant(row)} className="min-h-7 rounded border border-rose-300 px-2 text-[11px] font-semibold text-rose-800 btn-tone btn-danger">Delete</button>}</span></li>)}</ul></StatePanel></div>
      <div>{permissionSet.has('encounter_locations.create') && permissionSet.has('locations.read') && <div className="mb-2 flex justify-end"><button type="button" onClick={onAddLocation} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-confirm">Add location</button></div>}<StatePanel title="Location history" collection={locations} emptyText="No location history recorded for this encounter."><ul className="space-y-2">{locations.rows.map((row) => <li key={text(row, 'id')} className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-800"><span>{text(row, 'locationName', 'location_name') || text(row, 'locationId', 'location_id')}<span className="ml-2 text-xs text-slate-500">{human(text(row, 'status'))} · {dateTime(get(row, 'startsAt', 'starts_at'))}</span></span><span className="flex gap-1.5">{permissionSet.has('encounter_locations.update') && permissionSet.has('locations.read') && <button type="button" onClick={() => onEditLocation(row)} className="min-h-7 rounded border border-slate-300 px-2 text-[11px] font-semibold btn-tone btn-view">Edit</button>}{permissionSet.has('encounter_locations.delete') && <button type="button" onClick={() => onDeleteLocation(row)} className="min-h-7 rounded border border-rose-300 px-2 text-[11px] font-semibold text-rose-800 btn-tone btn-danger">Delete</button>}</span></li>)}</ul></StatePanel></div>
    </div>
    <div className="space-y-2"><h4 className="text-sm font-semibold text-slate-900">Related clinical records</h4>{relatedGroups.map(([label, permission, rows]) => permissionSet.has(permission) && <div key={label} className="flex flex-wrap items-start justify-between gap-2 rounded-md bg-slate-50 px-3 py-2"><span className="text-xs font-medium text-slate-700">{label}</span><span className="text-xs text-slate-600">{rows.length ? rows.slice(0, 3).map((row) => recordLabel(row, 'title', 'name', 'substanceName', 'substance_name', 'medicationGenericName', 'medication_generic_name', 'medicationName', 'medication_name', 'handoverType', 'handover_type', 'noteType', 'note_type', 'status')).join(' · ') : 'No records'}</span></div>)}</div>
    <details className="rounded-lg border border-slate-200 px-3 py-2"><summary className="cursor-pointer text-sm font-semibold text-slate-800">Encounter fields</summary><dl className="mt-3 grid gap-3 sm:grid-cols-2"><Detail label="Patient ID">{patientId}</Detail><Detail label="Encounter ID">{id}</Detail><Detail label="Appointment ID">{text(encounter, 'appointmentId', 'appointment_id') || 'Not linked'}</Detail><Detail label="Discharge disposition">{text(encounter, 'dischargeDisposition', 'discharge_disposition') || 'Not recorded'}</Detail><Detail label="Updated">{dateTime(get(encounter, 'updatedAt', 'updated_at'))}</Detail></dl></details>
  </article>;
}
function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0"><dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</dt><dd className="mt-0.5 break-words text-sm text-slate-800">{children}</dd></div>;
}

function findAppointment(rows: Row[], id: string) { return rows.find((row) => text(row, 'id') === id); }
