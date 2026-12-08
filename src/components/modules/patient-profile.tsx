"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { patientFullName } from '@/lib/patient-name';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { PatientAppLinkPanel } from './patient-app-link-panel';
import { NewbornAlertBanner } from './newborn-alert-banner';
import { PatientRadiologyHistory } from '@/components/modules/radiology/patient-radiology-history';
import { PatientConsents } from '@/components/modules/patient-consents';
import { PatientDocuments } from '@/components/modules/patient-documents';
import { patientVisitLabResultStatus, patientVisitPanelState, patientVisitProfileHref } from '@/modules/patient-visit-continuity/profile-links.mjs';
import { humanizeLabel } from '@/lib/labels';
import { Icon } from '@/components/ui/icon';
import { DsPage, DsPageHeader, DsSubHeader } from '@/components/ui/ds';
import { PatientIdentityPanel } from '@/components/modules/patient-identity-panel';
import { useRouter } from 'next/navigation';
import { BookAppointmentPanel } from '@/components/modules/book-appointment-panel';

type Patient = {
  id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null;
  preferred_name: string | null; sex_at_birth: string | null; gender_identity: string | null; date_of_birth: string | null;
  date_of_birth_estimated: boolean; marital_status: string | null; nationality: string | null; occupation: string | null;
  preferred_language: string | null; blood_group: string | null; rhesus_factor: string | null; status: string; created_at: string; updated_at: string;
  identity_status?: string | null; merged_into_patient_id?: string | null; provisional_code?: string | null; newborn_record_id?: string | null;
};
type Contact = { id: string; contact_type: string; contact_value: string; label: string | null; is_primary: boolean; active: boolean };
type Identifier = { id: string; identifier_type: string; identifier_value: string; issuer: string | null; is_primary: boolean; active: boolean };
type Address = { id: string; line1: string | null; line2: string | null; district: string | null; city: string | null; region: string | null; country_code: string | null; postal_code: string | null; is_primary: boolean };
type Relative = { id: string; relationship_type: string; full_name: string; phone: string | null; email: string | null; address: string | null; is_emergency_contact: boolean; active: boolean };
type Appointment = { id: string; scheduledStart: string; scheduledEnd: string | null; status: string; appointmentType: string | null; serviceCode: string | null; reason: string | null; providerStaffId: string | null; providerName: string | null; providerProfessionalTitle?: string | null; departmentName: string | null; facilityName: string | null };
type Activity = { id: string; action: string; actorName: string | null; createdAt: string };
type RecordItem = Record<string, unknown>;
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Section<T> = { loading: boolean; error: string; data: T[] };
const initialSection = <T,>(): Section<T> => ({ loading: true, error: '', data: [] });

async function read<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json() as Envelope<T>;
  if (!response.ok || !body.success || body.data === undefined) {
    const error = new Error(response.status === 403 ? 'Access to this section is restricted.' : response.status === 404 ? 'This patient record was not found in your organization.' : body.error?.message || fallback) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return body.data;
}

function patientName(p: Patient) { return patientFullName(p); }
function nice(value: string | null | undefined) { return value ? humanizeLabel(value, '') : 'Not recorded'; }
function date(value: string | null | undefined, withTime = false, timeZone = 'UTC') {
  if (!value) return 'Not recorded';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value;
  return new Intl.DateTimeFormat('en-GB', withTime ? { dateStyle: 'medium', timeStyle: 'short', timeZone } : { dateStyle: 'medium', timeZone: 'UTC' }).format(parsed);
}
function age(dob: string | null, now: Date | null) {
  if (!dob || !now) return null;
  const birth = new Date(`${dob.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(birth.valueOf()) || birth > now) return null;
  let years = now.getUTCFullYear() - birth.getUTCFullYear();
  if (now.getUTCMonth() < birth.getUTCMonth() || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate())) years--;
  return years;
}
function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase(); }

/** Codes such as "inpatient" or "in_progress" shown as words (note 86); names and numbers stay as they are. */
function plain(value: string | number) { return typeof value === 'string' && /^[a-z][a-z_-]*$/.test(value) ? humanizeLabel(value, value) : value; }
function niceOrEmpty(value: string | null | undefined) { return value ? humanizeLabel(value, '') : ''; }
/** Hand test note 59: only recorded facts are shown; the empty ones wait under "Show all". */
function Demographics({ rows }: { rows: [string, unknown][] }) {
  const filled = rows.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');
  const empty = rows.filter(([, v]) => v === null || v === undefined || String(v).trim() === '');
  return <><dl className="grid grid-cols-2 gap-x-5 gap-y-5">{filled.map(([label, value]) => <Info key={label} label={label}>{String(value)}</Info>)}</dl>
    {empty.length > 0 && <details className="mt-5 border-t border-slate-100 pt-3"><summary className="cursor-pointer text-sm font-semibold text-slate-700">Show all ({empty.length} not recorded)</summary><dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4">{empty.map(([label]) => <Info key={label} label={label}>{''}</Info>)}</dl></details>}</>;
}
function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0"><dt className="text-sm text-slate-600">{label}</dt><dd className="mt-0.5 break-words text-base font-semibold text-slate-950">{children || <span className="font-normal text-slate-500">Not recorded</span>}</dd></div>;
}
function Panel({ id, title, children, loading, error, empty, emptyMessage, count }: { id?: string; title: string; children: React.ReactNode; loading?: boolean; error?: string; empty?: boolean; emptyMessage?: string; count?: number }) {
  const state = patientVisitPanelState({ loading, error, empty });
  return <section id={id} className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold text-slate-900">{title}</h2>{count !== undefined && count > 0 && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{count}</span>}</div>{state === 'loading' ? <div className="mt-5 space-y-3" aria-label={`Loading ${title.toLowerCase()}`}><div className="h-4 w-2/3 animate-pulse rounded bg-slate-100"/><div className="h-4 w-full animate-pulse rounded bg-slate-100"/><div className="h-4 w-1/2 animate-pulse rounded bg-slate-100"/></div> : state === 'error' ? <p className="mt-4 rounded-xl bg-amber-50 px-3 py-3 text-sm text-amber-900" role="status">{error}</p> : state === 'empty' ? <p className="mt-4 text-sm text-slate-500">{emptyMessage || 'No records in this section.'}</p> : <div className="mt-4">{children}</div>}</section>;
}

export function PatientProfile({ patientId }: { patientId: string }) {
  const shell = useHospitalContext();
  const token = shell?.token;
  const router = useRouter();
  const permissions = useMemo(() => new Set(shell?.context?.permissions ?? []), [shell?.context?.permissions]);
  // Note 136: the section bar marks the part of the record on screen.
  const [section, setSection] = useState('#overview');
  useEffect(() => {
    const ids = ['overview', 'appointments', 'history', 'documents', 'activity'];
    const seen = new Map<string, boolean>();
    const watch = new IntersectionObserver((entries) => {
      for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting);
      const first = ids.find((x) => seen.get(x));
      if (first) setSection(`#${first}`);
    }, { rootMargin: '-120px 0px -55% 0px' });
    const timer = window.setTimeout(() => ids.forEach((x) => { const el = document.getElementById(x); if (el) watch.observe(el); }), 300);
    return () => { window.clearTimeout(timer); watch.disconnect(); };
  }, []);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [patientLoading, setPatientLoading] = useState(true);
  const [patientError, setPatientError] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [identifiers, setIdentifiers] = useState<Identifier[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [relatives, setRelatives] = useState<Relative[]>([]);
  const [appointments, setAppointments] = useState<Section<Appointment>>(initialSection);
  const [conditions, setConditions] = useState<Section<RecordItem>>(initialSection);
  const [allergies, setAllergies] = useState<Section<RecordItem>>(initialSection);
  const [procedures, setProcedures] = useState<Section<RecordItem>>(initialSection);
  const [notes, setNotes] = useState<Section<RecordItem>>(initialSection);
  const [observations, setObservations] = useState<Section<RecordItem>>(initialSection);
  const [medications, setMedications] = useState<Section<RecordItem>>(initialSection);
  const [currentMedications, setCurrentMedications] = useState<Section<RecordItem>>(initialSection);
  const [dispenses, setDispenses] = useState<Section<RecordItem>>(initialSection);
  const [administrations, setAdministrations] = useState<Section<RecordItem>>(initialSection);
  const [labResults, setLabResults] = useState<Section<RecordItem>>(initialSection);
  const [surgeryCases, setSurgeryCases] = useState<Section<RecordItem>>(initialSection);
  const [admissions, setAdmissions] = useState<Section<RecordItem>>(initialSection);
  const [encounters, setEncounters] = useState<Section<RecordItem>>(initialSection);
  const [carePlans, setCarePlans] = useState<Section<RecordItem>>(initialSection);
  const [referrals, setReferrals] = useState<Section<RecordItem>>(initialSection);
  const [activity, setActivity] = useState<Section<Activity>>(initialSection);
  const [relatedLoading, setRelatedLoading] = useState(true);
  const [relatedError, setRelatedError] = useState('');
  const [now, setNow] = useState<Date | null>(null);
  const [timeZone, setTimeZone] = useState('UTC');
  const [booking, setBooking] = useState(false);
  const [bookingRefresh, setBookingRefresh] = useState(0);

  const apiFetch = useCallback(async (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    return fetch(path, { ...init, headers, cache: 'no-store' });
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => setNow(new Date()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!token) return;
    let active = true;
    const controller = new AbortController();
    void apiFetch(`/api/v1/patients/${encodeURIComponent(patientId)}`, { signal: controller.signal })
      .then((response) => read<Patient>(response, 'The patient record could not be loaded.'))
      .then((data) => { if (active) { setPatient(data); setPatientError(''); } })
      .catch((error: unknown) => { if (active && !(error instanceof DOMException && error.name === 'AbortError')) setPatientError(error instanceof Error ? error.message : 'The patient record could not be loaded.'); })
      .finally(() => { if (active) setPatientLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, patientId, token]);

  useEffect(() => {
    if (!token || !patient) return;
    let active = true;
    const load = async <T,>(path: string, fallback: string, permission?: string): Promise<Section<T>> => {
      if (permission && !permissions.has(permission)) return { loading: false, error: 'Access to this section is restricted for your account.', data: [] };
      try { return { loading: false, error: '', data: await read<T[]>(await apiFetch(path), fallback) }; }
      catch (error) { return { loading: false, error: error instanceof Error ? error.message : fallback, data: [] }; }
    };
    const loadItems = async <T,>(path: string, fallback: string, permission: string): Promise<Section<T>> => {
      if (!permissions.has(permission)) return { loading: false, error: 'Access to this section is restricted for your account.', data: [] };
      try {
        const result = await read<{ items?: T[] }>(await apiFetch(path), fallback);
        if (!Array.isArray(result.items)) throw new Error(fallback);
        return { loading: false, error: '', data: result.items };
      } catch (error) { return { loading: false, error: error instanceof Error ? error.message : fallback, data: [] }; }
    };
    const base = `/api/v1/patients/${encodeURIComponent(patient.id)}`;
    void Promise.all([
      apiFetch(`${base}/contacts`).then((r) => read<Contact[]>(r, 'Contacts could not be loaded.')),
      apiFetch(`${base}/addresses`).then((r) => read<Address[]>(r, 'Addresses could not be loaded.')),
      apiFetch(`${base}/relatives`).then((r) => read<Relative[]>(r, 'Related people could not be loaded.')),
      apiFetch(`${base}/identifiers`).then((r) => read<Identifier[]>(r, 'Patient identifiers could not be loaded.')),
    ]).then(([c, a, rp, ids]) => { if (active) { setContacts(c); setAddresses(a); setRelatives(rp); setIdentifiers(ids); setRelatedError(''); } })
      .catch((error: unknown) => { if (active) setRelatedError(error instanceof Error ? error.message : 'Patient contact details could not be loaded.'); })
      .finally(() => { if (active) setRelatedLoading(false); });

    void load<Appointment>('/api/v1/appointments?' + new URLSearchParams({ patientId: patient.id, limit: '100', scheduledOrder: 'desc' }), 'Appointments could not be loaded.', 'appointments.read').then((s) => { if (active) setAppointments(s); });
    void load<RecordItem>(`${base}/conditions?limit=100`, 'Conditions could not be loaded.', 'conditions.read').then((s) => { if (active) setConditions(s); });
    void load<RecordItem>(`${base}/allergies?limit=100`, 'Allergies could not be loaded.', 'allergies.read').then((s) => { if (active) setAllergies(s); });
    void load<RecordItem>(`${base}/procedures?limit=100`, 'Procedures could not be loaded.', 'procedures.read').then((s) => { if (active) setProcedures(s); });
    void load<RecordItem>(`${base}/clinical-notes?limit=100`, 'Clinical notes could not be loaded.', 'clinical_notes.read').then((s) => { if (active) setNotes(s); });
    void load<RecordItem>(`${base}/observations?limit=100`, 'Observations could not be loaded.', 'observations.read').then((s) => { if (active) setObservations(s); });
    void loadItems<RecordItem>(`/api/v1/medication-requests?${new URLSearchParams({ patientId: patient.id, limit: '100' })}`, 'Medication history could not be loaded.', 'medication_requests.read').then((s) => { if (active) setMedications(s); });
    void loadItems<RecordItem>(`/api/v1/medication-requests?${new URLSearchParams({ patientId: patient.id, status: 'active', limit: '100' })}`, 'Current medication orders could not be loaded.', 'medication_requests.read').then((s) => { if (active) setCurrentMedications(s); });
    void loadItems<RecordItem>(`/api/v1/medication-dispenses?${new URLSearchParams({ patientId: patient.id, limit: '100' })}`, 'Dispensing history could not be loaded.', 'medication_dispenses.read').then((s) => { if (active) setDispenses(s); });
    void loadItems<RecordItem>(`/api/v1/medication-administrations?${new URLSearchParams({ patientId: patient.id, limit: '100' })}`, 'Administration history could not be loaded.', 'medication_administrations.read').then((s) => { if (active) setAdministrations(s); });
    void loadItems<RecordItem>(`/api/v1/lab-results?${new URLSearchParams({ patientId: patient.id, limit: '100' })}`, 'Lab results could not be loaded.', 'lab_results.read').then((s) => { if (active) setLabResults(s); });
    void loadItems<RecordItem>(`/api/v1/surgery-cases?${new URLSearchParams({ patientId: patient.id, limit: '100' })}`, 'Surgical history could not be loaded.', 'surgery_cases.read').then((s) => { if (active) setSurgeryCases(s); });
    void load<RecordItem>(`/api/v1/admissions?${new URLSearchParams({ patientId: patient.id, limit: '100' })}`, 'Admission history could not be loaded.', 'admissions.read').then((s) => { if (active) setAdmissions(s); });
    void load<RecordItem>(`/api/v1/encounters?${new URLSearchParams({ patientId: patient.id, limit: '100' })}`, 'Encounter history could not be loaded.', 'encounters.read').then((s) => { if (active) setEncounters(s); });
    void load<RecordItem>(`${base}/care-plans?limit=100`, 'Care plans could not be loaded.', 'care_plans.read').then((s) => { if (active) setCarePlans(s); });
    void load<RecordItem>(`${base}/referrals?limit=100`, 'Referrals could not be loaded.', 'referrals.read').then((s) => { if (active) setReferrals(s); });
    void load<Activity>(`${base}/activity`, 'Activity could not be loaded.', 'patients.read').then((s) => { if (active) setActivity(s); });
    if (permissions.has('appointments.read')) {
      void apiFetch('/api/v1/appointments/filters')
        .then((response) => read<{ timezone?: string }>(response, 'Appointment settings could not be loaded.'))
        .then((settings) => { if (active && settings.timezone) { try { new Intl.DateTimeFormat('en-GB', { timeZone: settings.timezone }); setTimeZone(settings.timezone); } catch { setTimeZone('UTC'); } } })
        .catch(() => undefined);
    }
    return () => { active = false; };
  }, [apiFetch, patient, permissions, token, bookingRefresh]);

  const phone = contacts.find((c) => c.active && c.contact_type.toLowerCase() === 'phone' && c.is_primary) || contacts.find((c) => c.active && c.contact_type.toLowerCase() === 'phone');
  const primaryAddress = addresses.find((a) => a.is_primary) || addresses[0];
  const emergency = relatives.filter((r) => r.active && r.is_emergency_contact);
  const upcoming = appointments.data.filter((a) => new Date(a.scheduledStart).getTime() >= (now?.getTime() ?? Number.POSITIVE_INFINITY));
  const past = appointments.data.filter((a) => new Date(a.scheduledStart).getTime() < (now?.getTime() ?? Number.NEGATIVE_INFINITY));
  const providers = Array.from(new Map(appointments.data.filter((a) => a.providerStaffId).map((a) => [a.providerStaffId!, a])).values());

  if (!token || patientLoading) return <DsPage area="clinical" className="patients-profile" aria-busy="true" label="Loading patient"><div className="h-8 w-36 animate-pulse rounded bg-slate-100"/><div className="h-40 animate-pulse rounded-2xl bg-slate-100"/><div className="grid gap-5 md:grid-cols-2"><div className="h-56 animate-pulse rounded-2xl bg-slate-100"/><div className="h-56 animate-pulse rounded-2xl bg-slate-100"/></div></DsPage>;
  if (patientError || !patient) return <DsPage area="clinical" className="patients-profile"><DsSubHeader crumbs={[{ label: 'Patients', href: '/patients' }, { label: 'Patient' }]} /><DsPageHeader title={patientError.includes('not found') ? 'Patient record not found' : 'Patient profile unavailable'} description={patientError || 'The patient record could not be loaded.'} icon="users" actions={<Link href="/patients">← Back to Patients</Link>} /></DsPage>;

  const canUpdate = permissions.has('patients.update');
  const canOpenClinicalRecord = permissions.has('patients.read') && [
    'encounters.read', 'encounters.create',
    'clinical_notes.read', 'clinical_notes.create',
    'allergies.read', 'allergies.create',
    'conditions.read', 'conditions.create',
    'medications.read', 'medications.create',
    'medication_requests.read', 'medication_requests.create',
    'medication_administrations.read', 'medication_administrations.create',
    'medication_dispenses.read', 'medication_dispenses.create',
    'clinical_handovers.read', 'clinical_handovers.create',
    'procedures.read', 'procedures.create', 'observations.read', 'audit.read',
  ].some((permission) => permissions.has(permission));
  const historySections: [string, Section<RecordItem>][] = [
    ['Conditions', conditions], ['Allergies', allergies], ['Procedures', procedures], ['Clinical notes', notes],
    ['Observations', observations],
    ['Current medication orders', currentMedications],
    ['Medication order history', { ...medications, data: medications.data.filter((item) => item.status !== 'active') }],
    ['Dispenses', dispenses], ['Administrations', administrations], ['Lab results', labResults], ['Surgical cases', surgeryCases], ['Admissions', admissions], ['Encounters', encounters],
    ['Care plans', carePlans], ['Referrals', referrals],
  ];
  const historyHasRows = historySections.some(([, section]) => section.data.length > 0);
  const historyLoading = historySections.some(([, section]) => section.loading);
  const historyError = historySections.some(([, section]) => Boolean(section.error));

  const years = age(patient.date_of_birth, now);
  const activeAllergies = allergies.data.filter((item) => !['inactive', 'resolved', 'entered-in-error'].includes(String(item.clinicalStatus ?? item.clinical_status ?? 'active').toLowerCase()));
  const allergyNames = activeAllergies.map((item) => String(item.substanceName ?? item.substance_name ?? 'Allergy')).filter(Boolean);
  const facts = [
    years !== null ? `${patient.date_of_birth_estimated ? '~' : ''}${years} years` : '',
    patient.sex_at_birth ? nice(patient.sex_at_birth) : '',
    [patient.blood_group, patient.rhesus_factor].filter(Boolean).join(' ') ? `Blood ${[patient.blood_group, patient.rhesus_factor].filter(Boolean).join(' ')}` : '',
    phone?.contact_value ?? '',
  ].filter(Boolean);
  const tiles: [string, string | number, string, string][] = [
    ['Upcoming appointments', appointments.error ? '—' : upcoming.length, 'calendar', '#appointments'],
    ['Active medicines', currentMedications.error ? '—' : currentMedications.data.length, 'medication', '#history'],
    ['Allergies', allergies.error ? '—' : activeAllergies.length, 'shield', '#history'],
    ['Admissions', admissions.error ? '—' : admissions.data.length, 'hospital', '#history'],
  ];
  const jump: [string, string][] = [['Overview', '#overview'], ['Appointments', '#appointments'], ['History', '#history'], ['Documents & consents', '#documents'], ['Activity', '#activity']];

  return <DsPage area="clinical" className="patients-profile">
    <DsSubHeader crumbs={[{ label: 'Patients', href: '/patients' }, { label: patientName(patient) }]} />
    <DsPageHeader title={patientName(patient)} description="Patient profile" mark={initials(patientName(patient))}
      meta={<>{patient.medical_record_number && <span className="font-mono">{patient.medical_record_number}</span>}<span>{nice(patient.status)}</span>{facts.map((fact) => <span key={fact}>{fact}</span>)}</>}
      actions={<>{canOpenClinicalRecord && <Link href={`/clinical/${encodeURIComponent(patient.id)}`}>Open clinical record</Link>}{canUpdate && <Link href={`/patients?patientId=${encodeURIComponent(patient.id)}&edit=1&returnToProfile=1`}>Edit patient</Link>}{permissions.has('billing.read') && <Link href={`/billing/patients/${encodeURIComponent(patient.id)}`}>Bill</Link>}{permissions.has('appointments.create') && <button type="button" onClick={() => setBooking(true)}>Book appointment</button>}{permissions.has('admissions.create') && permissions.has('encounters.read') && <Link href={`/admissions?admit=${encodeURIComponent(patient.id)}`}>Admit</Link>}</>} />
    <PatientIdentityPanel token={token} patient={patient} canLink={permissions.has('patients.update')} onLinked={(realId) => router.push(`/patients/${encodeURIComponent(realId)}`)} />
    {token && patient.newborn_record_id && permissions.has('newborns.read') && <NewbornAlertBanner token={token} newbornRecordId={patient.newborn_record_id} />}
    {allergyNames.length > 0 && <p role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-base text-rose-900"><strong className="font-bold">Allergies:</strong>{allergyNames.map((name) => <span key={name} className="rounded-full bg-rose-100 px-2.5 py-0.5 text-sm font-bold">{name}</span>)}</p>}
    <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tiles.map(([label, value, icon, href]) => <a key={label} href={href} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-blue-300 hover:shadow-md"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700"><Icon name={icon} size={20} /></span><span className="min-w-0"><span className="block text-2xl font-bold leading-none text-slate-900 tabular-nums">{value}</span><span className="mt-1 block text-sm font-semibold text-slate-700">{label}</span></span></a>)}</section>
    <nav aria-label="Jump to part of the record" className="sticky top-[70px] z-10 -mx-1 flex gap-2 overflow-x-auto rounded-xl bg-white/90 p-1.5 shadow-sm ring-1 ring-slate-200 backdrop-blur">{jump.map(([label, href]) => <a key={href} href={href} aria-current={section === href ? 'location' : undefined} className="patient-jump whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">{label}</a>)}</nav>
    <div id="overview" className="grid scroll-mt-24 gap-5 lg:grid-cols-2">
      <Panel title="Demographics"><Demographics rows={[['First name', patient.first_name], ['Father\'s name', patient.middle_name], ['Grandfather\'s name', patient.last_name], ['Preferred name', patient.preferred_name], ['Date of birth', patient.date_of_birth ? `${date(patient.date_of_birth)}${patient.date_of_birth_estimated ? ' (estimated)' : ''}` : ''], ['Age', age(patient.date_of_birth, now) === null ? '' : `${age(patient.date_of_birth, now)} years`], ['Sex', niceOrEmpty(patient.sex_at_birth)], ['Gender identity', niceOrEmpty(patient.gender_identity)], ['Nationality', patient.nationality], ['Marital status', niceOrEmpty(patient.marital_status)], ['Preferred language', patient.preferred_language], ['Occupation', patient.occupation], ['Registered', date(patient.created_at)], ['Blood group', [patient.blood_group, patient.rhesus_factor].filter(Boolean).join(' ')], ...identifiers.filter((identifier) => identifier.active).map((identifier) => [nice(identifier.identifier_type), identifier.identifier_value] as [string, unknown])]} /></Panel>
      <Panel title="Contact" loading={relatedLoading} error={relatedError} empty={!contacts.some((c) => c.active) && !primaryAddress} emptyMessage="No contact information recorded.">{contacts.filter((c) => c.active).length ? <dl className="grid grid-cols-2 gap-x-5 gap-y-5">{contacts.filter((c) => c.active).map((c) => <Info key={c.id} label={c.label || nice(c.contact_type)}>{c.contact_value}</Info>)}</dl> : <p className="text-sm text-slate-500">No contact information recorded.</p>}{primaryAddress && <address className="mt-5 border-t border-slate-100 pt-4 text-sm not-italic leading-6 text-slate-700">{[primaryAddress.line1, primaryAddress.line2, primaryAddress.district, primaryAddress.city, primaryAddress.region, primaryAddress.country_code, primaryAddress.postal_code].filter(Boolean).join(', ')}</address>}</Panel>
      <Panel title="Emergency Contact" loading={relatedLoading} error={relatedError} empty={emergency.length === 0} emptyMessage="No emergency contact recorded.">{emergency.length ? <div className="divide-y divide-slate-100">{emergency.map((person) => <div key={person.id} className="py-3 first:pt-0 last:pb-0"><p className="font-semibold text-slate-900">{person.full_name}</p><p className="mt-1 text-sm text-slate-600">{nice(person.relationship_type)}</p><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">{person.phone && <span>{person.phone}</span>}{person.email && <span>{person.email}</span>}{person.address && <span>{person.address}</span>}</div></div>)}</div> : <p className="text-sm text-slate-500">No emergency contact recorded.</p>}</Panel>
      <Panel title="Providers" loading={appointments.loading} error={appointments.error} empty={providers.length === 0} emptyMessage="No providers associated with this patient.">{providers.map((a) => <div key={a.providerStaffId} className="border-b border-slate-100 py-3 first:pt-0 last:border-0"><p className="font-semibold text-slate-900">{a.providerName || 'Provider name not recorded'}</p><p className="mt-1 text-sm text-slate-600">{[a.providerProfessionalTitle, a.departmentName, a.facilityName].filter(Boolean).join(' · ') || 'Appointment association'}</p><p className="mt-1 text-xs text-slate-500">Last associated appointment: {date(appointments.data.filter((x) => x.providerStaffId === a.providerStaffId).map((x) => x.scheduledStart).sort().at(-1), true, timeZone)}</p></div>)}</Panel>
    </div>
    <Panel id="appointments" title="Appointments" loading={appointments.loading} error={appointments.error} empty={appointments.data.length === 0} emptyMessage="No appointments recorded." count={appointments.data.length}><div className="space-y-5">{[["Upcoming", upcoming], ["Past", past]].map(([label, list]) => <div key={label as string}><h3 className="mb-2 text-sm font-semibold text-slate-700">{label as string}</h3>{(list as Appointment[]).length ? <div className="divide-y divide-slate-100">{(list as Appointment[]).map((a) => <Link key={a.id} href={patientVisitProfileHref('appointment', patient.id, a.id) || '/appointments'} aria-label={`View appointment on ${date(a.scheduledStart, true, timeZone)} for ${patientName(patient)}`} data-status={String(a.status).toLowerCase()} className="patient-appt grid gap-2 py-3 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 sm:grid-cols-[minmax(150px,1fr)_minmax(150px,1.4fr)_auto] sm:items-center"><div><p className="text-sm font-semibold text-slate-900">{date(a.scheduledStart, true, timeZone)}</p><p className="mt-1 text-xs text-slate-500">{a.appointmentType || a.serviceCode || 'Appointment'}{a.reason ? ` · ${a.reason}` : ''}</p></div><p className="text-sm text-slate-600">{[a.providerName, a.departmentName, a.facilityName].filter(Boolean).join(' · ') || 'Appointment details not recorded'}</p><span className="patient-appt-status w-fit rounded-full px-2.5 py-1 text-xs font-semibold">{nice(a.status)}</span></Link>)}</div> : <p className="py-2 text-sm text-slate-500">No {String(label).toLowerCase()} appointments.</p>}</div>)}</div></Panel>
    <Panel id="history" title="History" loading={historyLoading} empty={!historyHasRows && !historyError} emptyMessage="No clinical history has been recorded.">
      <div className="grid gap-4 sm:grid-cols-2">{historySections.filter(([, section]) => !section.error).map(([title, section]) => <section key={title} className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 pl-6"><span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1.5 ${section.data.length ? 'bg-emerald-700' : 'bg-slate-300'}`} /><h3 className="flex items-center justify-between gap-2 text-base font-bold text-slate-950">{title}<span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-sm font-semibold text-slate-700">{section.data.length}</span></h3>{section.data.length ? <ul className="mt-3 space-y-2">{section.data.slice(0, 5).map((item, index) => { const name = (title === 'Lab results' ? item.orderedTestName || item.ordered_test_name || item.testNames || item.test_names : undefined) || item.substanceName || item.substance_name || item.name || item.title || item.display || item.displayName || item.display_name || item.medicationGenericName || item.medication_generic_name || item.medicationName || item.prescriptionNumber || item.prescription_number || item.encounterType || item.encounter_type || item.encounterNumber || item.admissionType || item.admission_type || item.admissionNumber || item.observationType || item.observation_type || item.noteType || item.note_type || item.code || item.description || item.reason || item.valueText || item.value_text || item.valueNumeric || item.value_numeric || item.value; const status = title === 'Lab results' ? patientVisitLabResultStatus(item) : item.resultStatus || item.result_status || item.status || item.clinicalStatus || item.clinical_status; const when = item.resultedAt || item.resulted_at || item.recordedAt || item.recorded_at || item.observedAt || item.observed_at || item.authoredAt || item.authored_at || item.dispensedAt || item.dispensed_at || item.administeredAt || item.administered_at || item.admittedAt || item.admitted_at || item.performedAt || item.performed_at || item.startedAt || item.startAt || item.onsetDate || item.onset_date || item.createdAt || item.created_at; const recordId = typeof item.id === 'string' ? item.id : null; const admissionHref = title === 'Admissions' && recordId ? `/admissions/${encodeURIComponent(recordId)}` : null; const pharmacyTab = title === 'Current medication orders' || title === 'Medication order history' ? 'orders' : title === 'Dispenses' ? 'dispenses' : title === 'Administrations' ? 'administrations' : null; const pharmacyHref = pharmacyTab && recordId ? `/pharmacy?${new URLSearchParams({ tab: pharmacyTab, patientId: patient.id, recordId })}` : null; const encounterHref = title === 'Encounters' && recordId ? patientVisitProfileHref('encounter', patient.id, recordId) : null; const labResultHref = title === 'Lab results' && recordId ? patientVisitProfileHref('lab-result', patient.id, recordId) : null; const surgeryHref = title === 'Surgical cases' && recordId ? `/surgery?open=${encodeURIComponent(recordId)}` : null; const recordHref = admissionHref || pharmacyHref || encounterHref || labResultHref || surgeryHref; const admissionNumber = item.admissionNumber || item.admission_number; const labContext = title === 'Lab results' ? [item.orderedTestCode || item.ordered_test_code, item.labOrderId || item.lab_order_id ? 'Linked to a lab order' : '', item.specimenId || item.specimen_id ? `Specimen ${String(item.specimenId || item.specimen_id).slice(0, 8)}` : ''].filter(Boolean).join(' · ') : ''; return <li key={String(item.id || index)} className="border-t border-slate-200 pt-2">{recordHref ? <Link href={recordHref} className="block rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"><p className="text-sm font-semibold text-blue-800">{title === 'Admissions' && typeof admissionNumber === 'string' ? admissionNumber : typeof name === 'string' || typeof name === 'number' ? plain(name) : `${title} record`}</p><p className="mt-1 text-xs text-slate-500">{[typeof status === 'string' ? nice(status) : '', typeof when === 'string' ? date(when, true, timeZone) : '', labContext].filter(Boolean).join(' · ') || (admissionHref ? 'View admission details' : pharmacyHref ? 'View medication details' : encounterHref ? 'Open encounter details' : 'Open result in Laboratory')}</p></Link> : <><p className="text-sm font-medium text-slate-800">{typeof name === 'string' || typeof name === 'number' ? name : `${title} record`}</p><p className="mt-1 text-xs text-slate-500">{[typeof status === 'string' ? nice(status) : '', typeof when === 'string' ? date(when, true, timeZone) : ''].filter(Boolean).join(' · ')}</p></>}</li>; })}{section.data.length > 5 && <li className="text-xs text-slate-500">Showing 5 of {section.data.length} records.</li>}</ul> : <p className="mt-2 text-sm text-slate-500">No {title.toLowerCase()} recorded.</p>}</section>)}</div>
      {historySections.some(([, section]) => section.error) && <p className="mt-4 text-sm text-slate-600" role="status">Not shown for your role: {historySections.filter(([, section]) => section.error).map(([title]) => title.toLowerCase()).join(', ')}.</p>}
    </Panel>
    <PatientRadiologyHistory patientId={patient.id} token={token} permissions={permissions} />
    <div id="documents" className="scroll-mt-24" />
    {token && permissions.has('patient_app_links.manage') && <PatientAppLinkPanel token={token} patientId={patient.id} patientName={patientName(patient)} />}
    <PatientConsents patientId={patient.id} token={token} permissions={permissions} />
    <PatientDocuments patientId={patient.id} token={token} permissions={permissions} />
    {booking && token && <BookAppointmentPanel token={token} patient={{ id: patient.id, name: patientName(patient), mrn: patient.medical_record_number, phone: phone?.contact_value ?? null }} onClose={() => setBooking(false)} onBooked={() => setBookingRefresh((value) => value + 1)} />}
    <Panel id="activity" title="Activity" loading={activity.loading} error={activity.error} empty={activity.data.length === 0} emptyMessage="No activity recorded."><ol className="relative ml-2 border-l-2 border-slate-200">{activity.data.map((item) => <li key={item.id} className="relative pb-5 pl-6 last:pb-0"><span aria-hidden="true" className="absolute -left-[7px] top-1.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-700 ring-2 ring-emerald-100" /><time className="block text-sm text-slate-600">{date(item.createdAt, true, timeZone)}</time><p className="text-base font-semibold text-slate-950">{nice(item.action)}</p>{item.actorName && <p className="text-sm text-slate-700">By {item.actorName}</p>}</li>)}</ol></Panel>
  </DsPage>;
}
