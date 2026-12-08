"use client";

import { formatMrn } from '@/lib/mrn';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { patientFullName } from '@/lib/patient-name';
import { useRouter } from 'next/navigation';

import { DsAlert, DsBadge, DsButton, DsChips, DsEmpty, DsLinkButton, DsPage, DsPageHeader, DsPanel, DsSearch, DsSkeletonRows, DsSubHeader, initialsOf } from '@/components/ui/ds';
import { PatientRegistrationFields, type AddressRegion, type PatientFormValues, type RegistrationExtrasValues } from './patient-registration-fields';
import { PatientPeek } from './patient-peek';
import { formatSomalilandPhone, isValidLocalPhone, localPhoneDigits } from '@/lib/somaliland';

type Patient = {
  id: string;
  medical_record_number: string;
  first_name: string;
  middle_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  sex_at_birth: string | null;
  clan?: string | null;
  gender_identity: string | null;
  date_of_birth: string | null;
  date_of_birth_estimated: boolean;
  marital_status: string | null;
  nationality: string | null;
  occupation: string | null;
  preferred_language: string | null;
  blood_group: string | null;
  rhesus_factor: string | null;
  status: string;
  primary_phone?: string | null;
  no_phone_reason?: string | null;
  created_at: string;
  updated_at: string;
};
type Session = { accessToken?: string | null; refreshToken?: string | null };
type Context = { permissions: string[]; organizationName: string };
type Contact = { id: string; contact_type: string; contact_value: string; label: string | null; is_primary: boolean; active: boolean };
type Address = { id: string; address_type: string | null; line1: string | null; line2: string | null; district: string | null; city: string | null; region: string | null; country_code: string | null; postal_code: string | null; is_primary: boolean };
/** The patient's saved phone, email, address and emergency contacts as form values (Edit patient). */
function extrasFromRecord(contacts: Contact[], addresses: Address[], relatives: Relative[], noPhoneReason = ''): RegistrationExtras {
  const active = contacts.filter((c) => c.active !== false);
  const phone = active.find((c) => c.contact_type === 'phone');
  const email = active.find((c) => c.contact_type === 'email');
  const address = addresses.find((a) => a.is_primary) ?? addresses[0];
  const emergency = relatives.filter((r) => r.active !== false && r.is_emergency_contact);
  return {
    ...emptyExtras,
    noPhone: !phone && Boolean(noPhoneReason), noPhoneReason: phone ? '' : noPhoneReason,
    phone: phone ? localPhoneDigits(phone.contact_value) : '', email: email?.contact_value ?? '',
    region: address?.region ?? '', district: address?.district ?? '', city: address?.city ?? '', addressLine1: address?.line1 ?? '',
    emergencyName: emergency[0]?.full_name ?? '', emergencyRelationship: emergency[0]?.relationship_type ?? '', emergencyPhone: emergency[0]?.phone ? localPhoneDigits(emergency[0].phone) : '',
    emergency2Name: emergency[1]?.full_name ?? '', emergency2Relationship: emergency[1]?.relationship_type ?? '', emergency2Phone: emergency[1]?.phone ? localPhoneDigits(emergency[1].phone) : '',
  };
}

/** Contacts, address and emergency contacts in the API shape (same for Add and Edit). */
function extrasPayload(extras: RegistrationExtras) {
  const contacts = [
    ...(extras.phone ? [{ contact_type: 'phone', contact_value: formatSomalilandPhone(extras.phone), label: 'Mobile' }] : []),
    ...(extras.email.trim() ? [{ contact_type: 'email', contact_value: extras.email.trim(), label: 'Email' }] : []),
  ];
  const rawAddress = { line1: extras.addressLine1.trim(), city: extras.city.trim(), district: extras.district.trim(), region: extras.region };
  const address = Object.values(rawAddress).some(Boolean) ? Object.fromEntries(Object.entries(rawAddress).map(([key, value]) => [key, value || null])) : null;
  const emergencyContacts = [
    [extras.emergencyName, extras.emergencyRelationship, extras.emergencyPhone],
    [extras.emergency2Name, extras.emergency2Relationship, extras.emergency2Phone],
  ].filter(([contactName]) => contactName.trim()).map(([contactName, relationship, phone]) => ({
    full_name: contactName.trim(), relationship_type: relationship.trim(), phone: phone ? formatSomalilandPhone(phone) : null,
  }));
  return { contacts, address, emergencyContacts };
}

type Relative = { id: string; relationship_type: string; full_name: string; phone: string | null; email: string | null; is_emergency_contact: boolean; is_guardian: boolean; is_next_of_kin: boolean; active: boolean };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string; details?: unknown }; meta?: { total: number; page: number; limit: number; totalPages: number } };
type DuplicateMatch = { id: string; mrn: string; firstName: string; fatherName: string | null; grandfatherName: string | null; dateOfBirth: string | null; phones: string[]; reasons: string[] };
type PatientForm = PatientFormValues;
type RegistrationExtras = RegistrationExtrasValues;

const emptyForm: PatientForm = {
  first_name: '', middle_name: '', last_name: '', preferred_name: '', clan: '', sex_at_birth: '',
  date_of_birth: '', date_of_birth_estimated: false, marital_status: '', nationality: '', occupation: '',
  preferred_language: '', blood_group: '', rhesus_factor: '',
};
const emptyExtras: RegistrationExtras = { phone: '', noPhone: false, noPhoneReason: '', email: '', region: '', district: '', city: '', addressLine1: '', emergencyName: '', emergencyRelationship: '', emergencyPhone: '', emergency2Name: '', emergency2Relationship: '', emergency2Phone: '' };

function formFromPatient(patient: Patient): PatientForm {
  return {
    first_name: patient.first_name,
    middle_name: patient.middle_name ?? '',
    last_name: patient.last_name ?? '',
    preferred_name: patient.preferred_name ?? '',
    clan: patient.clan ?? '',
    sex_at_birth: patient.sex_at_birth ?? '',
    date_of_birth: patient.date_of_birth ?? '',
    date_of_birth_estimated: patient.date_of_birth_estimated,
    marital_status: patient.marital_status ?? '',
    nationality: patient.nationality ?? '',
    occupation: patient.occupation ?? '',
    preferred_language: patient.preferred_language ?? '',
    blood_group: patient.blood_group ?? '',
    rhesus_factor: patient.rhesus_factor ?? '',
  };
}

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let payload: Envelope<T>;
  try { payload = await response.json() as Envelope<T>; }
  catch { throw new Error(fallback); }
  if (!response.ok || !payload.success || payload.data === undefined) {
    const serverMessage = payload.error?.message;
    const message = response.status === 401 ? 'Your session has expired. Please sign in again.'
      : response.status === 403 ? (serverMessage || 'You do not have permission to perform this action.')
        : response.status === 404 ? 'This patient record is no longer available in your organization.'
          : response.status === 409 ? (serverMessage || 'This patient record conflicts with an existing record.')
            : response.status === 422 || response.status === 400 ? (serverMessage || 'Review the information and try again.')
              : response.status >= 500 ? 'The patient service could not complete the request. Please try again.'
                : (serverMessage || fallback);
    const error = new Error(message) as Error & { status?: number; details?: unknown };
    error.status = response.status;
    error.details = payload.error?.details;
    throw error;
  }
  return payload;
}

function validationFields(details: unknown): Record<string, string> {
  if (!details || typeof details !== 'object') return {};
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(details)) {
    if (value && typeof value === 'object' && '_errors' in value) {
      const errors = (value as { _errors?: unknown })._errors;
      if (Array.isArray(errors) && typeof errors[0] === 'string') output[key] = errors[0];
    }
  }
  return output;
}

function ageYears(dob: string | null): number | null {
  if (!dob) return null;
  const born = new Date(`${dob.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(born.valueOf())) return null;
  const now = new Date();
  let years = now.getUTCFullYear() - born.getUTCFullYear();
  if (now.getUTCMonth() < born.getUTCMonth() || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() < born.getUTCDate())) years -= 1;
  return years >= 0 ? years : null;
}

function displayDate(value: string | null) {
  if (!value) return 'Not recorded';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(date);
}

function displayName(patient: Patient) {
  return patientFullName(patient);
}

export function PatientManagement({ token }: { token: string }) {
  const router = useRouter();
  const deepLinkPatientId = useRef('');
  const returnToProfile = useRef(false);
  const [session, setSession] = useState<Session>({ accessToken: token });
  const [context, setContext] = useState<Context | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState('');
  const [rows, setRows] = useState<Patient[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<'create' | 'edit' | null>(null);
  const [selected, setSelected] = useState<Patient | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [relatedError, setRelatedError] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [relatives, setRelatives] = useState<Relative[]>([]);
  const [form, setForm] = useState<PatientForm>(emptyForm);
  const [startPhone, setStartPhone] = useState('');
  const [peekId, setPeekId] = useState('');
  const [extras, setExtras] = useState<RegistrationExtras>(emptyExtras);
  const editStartExtras = useRef<RegistrationExtras>(emptyExtras);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [regions, setRegions] = useState<AddressRegion[] | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const ignoreDuplicates = useRef(false);
  const patientFormRef = useRef<HTMLFormElement>(null);
  const [success, setSuccess] = useState('');
  const [searchDraft, setSearchDraft] = useState(search);
  const [sexFilter, setSexFilter] = useState<'all' | 'female' | 'male'>('all');

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${session.accessToken || ''}`);
    let response = await fetch(path, { ...init, headers, cache: 'no-store' });
    if (response.status === 401 && session.refreshToken) {
      const refreshedResponse = await fetch('/api/v1/auth/refresh', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
      });
      const refreshed = await readEnvelope<Session>(refreshedResponse, 'Your session has expired. Please sign in again.');
      const refreshedSession = refreshed.data;
      if (!refreshedSession?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const next = { ...session, ...refreshedSession, refreshToken: refreshedSession.refreshToken || session.refreshToken };
      setSession(next);
      sessionStorage.setItem('hms-session', JSON.stringify(next));
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set('Authorization', `Bearer ${next.accessToken}`);
      response = await fetch(path, { ...init, headers: retryHeaders, cache: 'no-store' });
    }
    return response;
  }, [session]);

  const permissions = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const canRead = permissions.has('patients.read');
  const canCreate = permissions.has('patients.create');
  const canUpdate = permissions.has('patients.update');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiFetch('/api/v1/auth/context', { signal: controller.signal })
        .then((response) => readEnvelope<Context>(response, 'Your account access could not be loaded.'))
        .then((payload) => { if (active) { setContext(payload.data ?? null); setContextError(''); } })
        .catch((error: unknown) => {
          if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
          setContextError(error instanceof Error ? error.message : 'Your account access could not be loaded.');
        })
        .finally(() => { if (active) setContextLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchDraft.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  useEffect(() => {
    if (!context || !canRead) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '10' });
    if (search) params.set('q', search);
    if (sexFilter !== 'all') params.set('sex', sexFilter);
    const timer = window.setTimeout(() => {
      setLoading(true);
      setListError('');
      void apiFetch(`/api/v1/patients?${params}`, { signal: controller.signal })
        .then((response) => readEnvelope<Patient[]>(response, 'Patient records could not be loaded.'))
        .then((payload) => {
          setRows(payload.data ?? []);
          setTotal(payload.meta?.total ?? payload.data?.length ?? 0);
          setTotalPages(payload.meta?.totalPages ?? 0);
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          setRows([]); setTotal(0); setTotalPages(0);
          setListError(error instanceof Error ? error.message : 'Patient records could not be loaded.');
        })
        .finally(() => setLoading(false));
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [apiFetch, canRead, context, page, reload, search, sexFilter]);

  const openPatient = useCallback(async (patientId: string, editAfterLoad = false) => {
    setSelected(null);
    setContacts([]); setAddresses([]); setRelatives([]);
    setDetailError(''); setRelatedError(''); setDetailLoading(true);
    try {
      const response = await apiFetch(`/api/v1/patients/${encodeURIComponent(patientId)}`);
      const payload = await readEnvelope<Patient>(response, 'Patient details could not be loaded.');
      setSelected(payload.data!);
      const related = await Promise.allSettled([
        apiFetch(`/api/v1/patients/${encodeURIComponent(patientId)}/contacts`).then((result) => readEnvelope<Contact[]>(result, 'Patient contacts could not be loaded.')),
        apiFetch(`/api/v1/patients/${encodeURIComponent(patientId)}/addresses`).then((result) => readEnvelope<Address[]>(result, 'Patient addresses could not be loaded.')),
        apiFetch(`/api/v1/patients/${encodeURIComponent(patientId)}/relatives`).then((result) => readEnvelope<Relative[]>(result, 'Patient related people could not be loaded.')),
      ]);
      if (related[0].status === 'fulfilled') setContacts(related[0].value.data ?? []);
      if (related[1].status === 'fulfilled') setAddresses(related[1].value.data ?? []);
      if (related[2].status === 'fulfilled') setRelatives(related[2].value.data ?? []);
      if (editAfterLoad && canUpdate) {
        const loaded = extrasFromRecord(related[0].status === 'fulfilled' ? related[0].value.data ?? [] : [], related[1].status === 'fulfilled' ? related[1].value.data ?? [] : [], related[2].status === 'fulfilled' ? related[2].value.data ?? [] : [], payload.data?.no_phone_reason ?? '');
        setStartPhone(loaded.phone); setDuplicates([]); setShowDuplicates(false); ignoreDuplicates.current = false;
        editStartExtras.current = loaded;
        // Open the form only now: opening it earlier let the saved contacts overwrite what was typed.
        setForm(formFromPatient(payload.data!)); setExtras(loaded); setFieldErrors({}); setSaveError(''); setSuccess(''); setDialog('edit');
      }
      if (related.some((result) => result.status === 'rejected')) {
        setRelatedError('Some patient contact, address, or related-person details could not be loaded. Retry by closing and reopening the patient record.');
      }
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : 'Patient details could not be loaded.');
    } finally { setDetailLoading(false); }
  }, [apiFetch, canUpdate]);

  useEffect(() => {
    if (!context || !canRead || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const patientId = params.get('patientId');
    if (!patientId || deepLinkPatientId.current === patientId) return;
    deepLinkPatientId.current = patientId;
    returnToProfile.current = params.get('returnToProfile') === '1';
    void openPatient(patientId, params.get('edit') === '1');
  }, [canRead, context, openPatient]);

  function startCreate() {
    setForm(emptyForm); setExtras(emptyExtras); setFieldErrors({}); setSaveError(''); setSuccess(''); setDialog('create');
    setDuplicates([]); setShowDuplicates(false); ignoreDuplicates.current = false;
  }

  // Duplicate warning (backlog 2026-11-21 item 3): phone (also partial), name similarity, date of birth.
  const duplicateParams = useMemo(() => {
    // Edit patient checks too, but only when the phone changes (hand test 2026-11-30 note 11).
    const editingPhone = dialog === 'edit' && extras.phone.length >= 6 && extras.phone !== startPhone;
    if (!(dialog === 'create' || editingPhone) || !canRead || form.first_name.trim().length < 2) return '';
    const params = new URLSearchParams({ firstName: form.first_name.trim() });
    if (form.middle_name.trim()) params.set('fatherName', form.middle_name.trim());
    if (form.last_name.trim()) params.set('grandfatherName', form.last_name.trim());
    if (form.date_of_birth) params.set('dateOfBirth', form.date_of_birth);
    if (extras.phone.length >= 6) params.set('phone', extras.phone);
    // A first name alone matches too many people; wait for a second clue.
    return params.size > 1 ? params.toString() : '';
  }, [dialog, canRead, form.first_name, form.middle_name, form.last_name, form.date_of_birth, extras.phone, startPhone]);

  // Admin-editable region/district list; the form falls back to the built-in list if it cannot load.
  useEffect(() => {
    if (dialog !== 'create' || regions) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiFetch('/api/v1/address-regions', { signal: controller.signal })
        .then((response) => readEnvelope<AddressRegion[]>(response, 'Regions could not be loaded.'))
        .then((payload) => setRegions(payload.data ?? []))
        .catch(() => { /* built-in list */ });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [dialog, regions, apiFetch]);

  const checkDuplicates = useCallback(async (params: string, signal?: AbortSignal) => {
    if (!params) return [];
    const response = await apiFetch(`/api/v1/patients/possible-duplicates?${params}`, { signal });
    const matches = (await readEnvelope<DuplicateMatch[]>(response, 'Duplicate check failed.')).data ?? [];
    // Editing: never the patient themselves, and only people who share the new phone.
    return dialog === 'edit' ? matches.filter((match) => match.id !== selected?.id && match.reasons.some((reason) => /phone/i.test(reason))) : matches;
  }, [apiFetch, dialog, selected?.id]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (!duplicateParams) { setDuplicates([]); return; }
      checkDuplicates(duplicateParams, controller.signal).then((matches) => { setDuplicates(matches); ignoreDuplicates.current = false; }).catch(() => { /* the check never blocks registration */ });
    }, 450);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [duplicateParams, checkDuplicates]);

  function startEdit() {
    if (!selected || !canUpdate) return;
    const loaded = extrasFromRecord(contacts, addresses, relatives, selected.no_phone_reason ?? '');
    setStartPhone(loaded.phone); setDuplicates([]); setShowDuplicates(false); ignoreDuplicates.current = false;
    editStartExtras.current = loaded;
    setForm(formFromPatient(selected)); setExtras(loaded); setFieldErrors({}); setSaveError(''); setDialog('edit');
  }

  function closeDialog() {
    if (!saving) { setDialog(null); setSaveError(''); setFieldErrors({}); returnToProfile.current = false; }
  }

  function setField<K extends keyof PatientForm>(key: K, value: PatientForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => { const next = { ...current }; delete next[key]; return next; });
  }

  async function submitPatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || saving) return;
    setSaving(true); setSaveError(''); setFieldErrors({});
    const payload: Record<string, unknown> = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, typeof value === 'string' ? value.trim() || null : value]));
    const localErrors: Record<string, string> = {};
    if (!form.first_name.trim()) localErrors.first_name = 'First name is required.';
    if (!form.sex_at_birth) localErrors.sex_at_birth = 'Choose the patient\'s sex.';
    {
      if (extras.phone && !isValidLocalPhone(extras.phone)) localErrors.phone = 'Enter 7–9 digits after +252, e.g. 63 412 3456.';
      // Owner decision 2026-11-30: phone required; or ticked "Patient has no phone" with a reason.
      // Old patients without a phone can still be edited.
      else if (extras.noPhone && extras.noPhoneReason.trim().length < 3) localErrors.phone = 'Write why there is no phone (at least 3 letters).';
      else if (!extras.noPhone && !extras.phone && (dialog === 'create' || startPhone)) localErrors.phone = 'Enter the phone number, or tick "Patient has no phone".';
      if (extras.emergencyPhone && !isValidLocalPhone(extras.emergencyPhone)) localErrors.emergencyPhone = 'Enter 7–9 digits after +252.';
      const anyEmergency = extras.emergencyName.trim() || extras.emergencyRelationship || extras.emergencyPhone;
      if (anyEmergency && !extras.emergencyName.trim()) localErrors.emergencyName = 'Enter the contact\'s name.';
      if (anyEmergency && !extras.emergencyRelationship) localErrors.emergencyRelationship = 'Choose the relationship.';
      if (extras.emergency2Phone && !isValidLocalPhone(extras.emergency2Phone)) localErrors.emergency2Phone = 'Enter 7–9 digits after +252.';
      const anySecond = extras.emergency2Name.trim() || extras.emergency2Relationship || extras.emergency2Phone;
      if (anySecond && !extras.emergency2Name.trim()) localErrors.emergency2Name = 'Enter the contact\'s name.';
      if (anySecond && !extras.emergency2Relationship) localErrors.emergency2Relationship = 'Choose the relationship.';
    }
    if (Object.keys(localErrors).length) { setFieldErrors(localErrors); setSaveError('Check the highlighted fields.'); setSaving(false); return; }
    if (duplicateParams && !ignoreDuplicates.current) {
      let matches: DuplicateMatch[] = [];
      try { matches = await checkDuplicates(duplicateParams); } catch { /* the check never blocks registration */ }
      if (matches.length) { setDuplicates(matches); setShowDuplicates(true); setSaving(false); return; }
    }
    const next = extrasPayload(extras);
    const noPhoneReason = extras.noPhone ? extras.noPhoneReason.trim() : '';
    if (dialog === 'create' ? noPhoneReason : noPhoneReason !== editStartExtras.current.noPhoneReason) payload.no_phone_reason = noPhoneReason || null;
    if (dialog === 'create') {
      if (next.contacts.length) payload.contacts = next.contacts;
      if (next.address) payload.address = next.address;
      if (next.emergencyContacts.length) payload.emergency_contacts = next.emergencyContacts;
    } else {
      // Edit: send only what changed; the server replaces those (old entries kept as history).
      const before = extrasPayload(editStartExtras.current);
      if (JSON.stringify(next.contacts) !== JSON.stringify(before.contacts)) payload.contacts = next.contacts;
      if (JSON.stringify(next.address) !== JSON.stringify(before.address)) payload.address = next.address;
      if (JSON.stringify(next.emergencyContacts) !== JSON.stringify(before.emergencyContacts)) payload.emergency_contacts = next.emergencyContacts;
    }
    try {
      const editing = dialog === 'edit' && selected;
      const response = await apiFetch(editing ? `/api/v1/patients/${encodeURIComponent(selected.id)}` : '/api/v1/patients', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await readEnvelope<Patient>(response, editing ? 'Patient changes could not be saved.' : 'Patient registration could not be completed.');
      if (editing) {
        setSelected(result.data!);
        if (returnToProfile.current) {
          returnToProfile.current = false;
          router.push(`/patients/${encodeURIComponent(result.data!.id)}?updated=${Date.now()}`);
          return;
        }
        setSuccess('Patient details saved.');
      } else {
        // Load the full record so the phone, address and emergency contact just saved show at once.
        if (canRead) void openPatient(result.data!.id);
        setPage(1); setSearch(''); setSearchDraft(''); setSuccess(`Patient ${result.data!.medical_record_number} registered.`);
      }
      setDialog(null); setReload((value) => value + 1);
    } catch (error) {
      const details = error && typeof error === 'object' && 'details' in error ? error.details : null;
      setFieldErrors(validationFields(details));
      setSaveError(error instanceof Error ? error.message : 'Patient changes could not be saved.');
    } finally { setSaving(false); }
  }

  if (contextLoading) return <DsPage area="clinical" label="Patients"><DsPageHeader icon="users" title="Patients" description="Find a patient by name, phone number or MRN, then open their record." /><DsPanel flush label="Loading"><DsSkeletonRows rows={6} label="Loading patient records" /></DsPanel></DsPage>;
  if (contextError || !context) return <DsPage area="clinical" label="Patients"><DsPageHeader icon="users" title="Patients" /><DsAlert tone="error" title="Your access could not be checked.">{contextError || 'Sign in again and retry.'}</DsAlert></DsPage>;

  // Design system (backlog 2026-11-22c item 4a): clinical area band, a big search that finds as you
  // type, and list rows whose "Open record" button is always visible.
  return <DsPage area="clinical" label="Patients">
    <DsPageHeader icon="users" title="Patients" description="Find a patient by name, phone number or MRN, then open their record."
      meta={<><span>{canRead ? `${total.toLocaleString()} patients` : 'Access restricted'}</span><span>{context.organizationName}</span></>}
      actions={canCreate ? <DsButton variant="on-band" icon="plus" onClick={startCreate}>Register patient</DsButton> : undefined} />
    {success && <DsAlert tone="success">{success} <button type="button" className="ml-2 font-semibold underline" onClick={() => setSuccess('')}>Dismiss</button></DsAlert>}
    {!canRead ? <DsPanel title="Patient records are restricted"><DsEmpty icon="shield" title="Your role cannot list patients">Ask an administrator if you need to look up patient records.</DsEmpty></DsPanel> : <>
      <DsSearch label="Search patients" value={searchDraft} onChange={(value) => { setPage(1); setSearchDraft(value); }} placeholder="Name, phone or MRN"
        hint="Results update as you type. Phone numbers work in any form, even the last digits." />
      <DsSubHeader><DsChips label="Sex" value={sexFilter} onChange={(value) => { setPage(1); setSexFilter(value); }} options={[{ value: 'all', label: 'Everyone' }, { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]} /></DsSubHeader>
      <DsPanel title={search ? `Results for “${search}”` : 'Patient record list'} description={loading ? 'Updating…' : total === 0 ? 'No records' : `Showing ${(page - 1) * 10 + 1}–${Math.min(page * 10, total)} of ${total.toLocaleString()}`}
        actions={<DsButton variant="secondary" size="sm" onClick={() => setReload((value) => value + 1)} aria-label="Refresh patient records">Refresh</DsButton>} flush label="Patient records">
        {listError ? <div className="p-4"><DsAlert tone="error" title="Patient records could not be loaded.">{listError}</DsAlert></div>
          : loading && rows.length === 0 ? <DsSkeletonRows rows={6} label="Loading patient records" />
          : rows.length === 0 ? <DsEmpty icon="users" title={search ? `No patient matches “${search}”` : 'No patient records yet'}
              action={canCreate ? <DsButton icon="plus" onClick={startCreate}>{search ? 'Register a new patient' : 'Register first patient'}</DsButton> : undefined}>
              {search ? 'Check the spelling, try part of the name, or search by phone or MRN.' : 'Registered patients will be listed here.'}</DsEmpty>
          : <ul className="ds-rows" aria-label="Patient list">{rows.map((patient) => { const name = displayName(patient); const years = ageYears(patient.date_of_birth); return <li key={patient.id} className="ds-row">
              <span className="ds-avatar" aria-hidden="true">{initialsOf(name)}</span>
              <div className="min-w-0"><p className="ds-row-title"><a href={`/patients/${encodeURIComponent(patient.id)}`} className="hover:underline">{name}</a></p>
                <p className="ds-row-meta"><span className="ds-mono">{patient.medical_record_number}</span>
                  <span>{years !== null ? `${patient.date_of_birth_estimated ? '~' : ''}${years} years` : 'Age not recorded'}</span>
                  <span>{patient.sex_at_birth && patient.sex_at_birth !== 'unknown' ? patient.sex_at_birth.replace(/^./, (c) => c.toUpperCase()) : 'Sex not recorded'}</span>
                  <span>{patient.primary_phone ? formatSomalilandPhone(localPhoneDigits(patient.primary_phone)) : 'No phone'}</span></p></div>
              <div className="ds-row-actions">
                <DsBadge tone={patient.status.toLowerCase() === 'active' ? 'good' : patient.status.toLowerCase() === 'deceased' ? 'bad' : 'neutral'} dot>{patient.status.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())}</DsBadge>
                <DsLinkButton href={`/patients/${encodeURIComponent(patient.id)}`} size="sm">Open record</DsLinkButton>
              </div>
            </li>; })}</ul>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ds-line)] px-4 py-3">
          <span className="text-sm text-[var(--ds-ink-3)]">Page {page} of {Math.max(totalPages, 1)}</span>
          <div className="flex gap-2"><DsButton variant="secondary" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</DsButton><DsButton variant="secondary" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage((value) => value + 1)}>Next</DsButton></div>
        </div>
      </DsPanel>
    </>}
    {(detailLoading || selected || detailError) && <div className="patient-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !detailLoading) { setSelected(null); setDetailError(''); } }}><section className="patient-dialog patient-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="patient-detail-title"><header><div><div className="eyebrow"><span className="live-dot"/> PATIENT RECORD</div><h2 id="patient-detail-title">{selected ? displayName(selected) : 'Patient details'}</h2></div><button className="patient-close" onClick={() => { setSelected(null); setDetailError(''); }} aria-label="Close patient details">×</button></header>{detailLoading ? <div className="module-skeleton" aria-label="Loading patient details"><div className="module-skeleton-row"><i/><i/><i/></div><div className="module-skeleton-row"><i/><i/><i/></div></div> : detailError ? <div className="module-message module-error"><div><strong>Patient details could not be loaded</strong><span>{detailError}</span></div></div> : selected && <><div className="patient-detail-meta"><span><strong>{formatMrn(selected.medical_record_number)}</strong></span><span className={`status-pill ${selected.status.toLowerCase() === 'active' ? 'status-good' : 'status-neutral'}`}>{selected.status.replaceAll('_', ' ')}</span>{canUpdate && <button className="patient-secondary-button btn-tone btn-view" onClick={startEdit}>Edit patient</button>}</div>{relatedError && <div className="patient-form-error patient-related-error" role="alert">{relatedError}</div>}<div className="patient-detail-grid">{[
      ['First name', selected.first_name], ["Father's name", selected.middle_name], ["Grandfather's name", selected.last_name], ['Clan', selected.clan ?? null], ['Preferred name', selected.preferred_name],
      ['Sex', selected.sex_at_birth], ['Gender identity', selected.gender_identity], ['Date of birth', selected.date_of_birth ? `${displayDate(selected.date_of_birth)}${selected.date_of_birth_estimated ? ' (estimated)' : ''}` : null],
      ['Marital status', selected.marital_status], ['Nationality', selected.nationality], ['Occupation', selected.occupation], ['Preferred language', selected.preferred_language], ['Blood group', [selected.blood_group, selected.rhesus_factor].filter(Boolean).join(' ') || null],
    ].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value || 'Not recorded'}</strong></div>)}<div><span>Registered</span><strong>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(selected.created_at))}</strong></div></div><div className="patient-related-grid"><section><h3>Contact details</h3>{contacts.length ? contacts.filter((item) => item.active).map((item) => <p key={item.id}><span>{item.label || item.contact_type}</span><strong>{item.contact_value}</strong></p>) : <p className="patient-muted">No contact details recorded.</p>}</section><section><h3>Addresses</h3>{addresses.length ? addresses.map((item) => <p key={item.id}><span>{item.address_type || (item.is_primary ? 'Primary' : 'Address')}</span><strong>{[item.line1, item.line2, item.district, item.city, item.region, item.country_code, item.postal_code].filter(Boolean).join(', ') || 'Address details not recorded'}</strong></p>) : <p className="patient-muted">No address recorded.</p>}</section><section><h3>Related people</h3>{relatives.length ? relatives.filter((item) => item.active).map((item) => <p key={item.id}><span>{[item.relationship_type, item.is_emergency_contact ? 'Emergency contact' : null, item.is_guardian ? 'Guardian' : null, item.is_next_of_kin ? 'Next of kin' : null].filter(Boolean).join(' · ')}</span><strong>{item.full_name}{item.phone ? ` · ${item.phone}` : ''}</strong></p>) : <p className="patient-muted">No related people recorded.</p>}</section></div></>}</section></div>}

    {dialog && <div className="patient-dialog-backdrop" role="presentation"><section className="patient-dialog" role="dialog" aria-modal="true" aria-labelledby="patient-form-title"><header><div><div className="eyebrow"><span className="live-dot"/> PATIENT MANAGEMENT</div><h2 id="patient-form-title">{dialog === 'create' ? 'Register patient' : 'Edit patient details'}</h2><p>{dialog === 'create' ? 'Fields marked Required must be filled in. Everything else can be added later.' : `Updating ${selected ? displayName(selected) : 'patient record'}.`}</p></div><button className="patient-close" onClick={closeDialog} disabled={saving} aria-label="Close form">×</button></header><form ref={patientFormRef} onSubmit={submitPatient} noValidate><PatientRegistrationFields mode={dialog === 'create' ? 'create' : 'edit'} form={form} setField={setField} extras={extras} setExtras={setExtras} errors={fieldErrors} regions={regions} />{dialog && duplicates.length > 0 && !showDuplicates && <div className="patient-duplicate-banner" role="status"><strong>{duplicates.length === 1 ? '1 existing patient looks similar.' : `${duplicates.length} existing patients look similar.`}</strong> <button type="button" className="btn-tone btn-warn" onClick={() => setShowDuplicates(true)}>Review matches</button></div>}{saveError && <div className="patient-form-error" role="alert">{saveError}</div>}<footer><span>MRN, patient ID, status, and organization are assigned or controlled by the server.</span><div><button type="button" className="patient-secondary-button btn-tone btn-danger" onClick={closeDialog} disabled={saving}>Cancel</button><button type="submit" className="patient-primary-button btn-tone btn-confirm" disabled={saving}>{saving ? 'Saving…' : dialog === 'create' ? 'Register patient' : 'Save changes'}</button></div></footer></form></section></div>}
    {dialog && showDuplicates && duplicates.length > 0 && <div className="patient-dialog-backdrop patient-duplicate-backdrop" role="presentation"><section className="patient-duplicate-dialog" role="alertdialog" aria-modal="true" aria-labelledby="duplicate-title" aria-describedby="duplicate-help">
      <h2 id="duplicate-title">This patient may already be registered</h2>
      <p id="duplicate-help">Check the matches below. Open the existing record if it is the same person, so their history stays in one place.</p>
      <ul>{duplicates.map((match) => <li key={match.id}>
        <div><strong>{[match.firstName, match.fatherName, match.grandfatherName].filter(Boolean).join(' ')}</strong><span>{match.mrn}{match.dateOfBirth ? ` · born ${displayDate(match.dateOfBirth)}` : ''}{match.phones.length ? ` · ${match.phones.join(', ')}` : ''}</span>
          <p className="patient-duplicate-reasons">{match.reasons.map((reason) => <em key={reason}>{reason}</em>)}</p></div>
        <button type="button" className="btn-tone btn-view" onClick={() => setPeekId(match.id)}>View patient</button>
      </li>)}</ul>
      <footer><button type="button" className="btn-tone btn-secondary" onClick={() => setShowDuplicates(false)}>Back to the form</button><button type="button" className="btn-tone btn-warn" onClick={() => { ignoreDuplicates.current = true; setShowDuplicates(false); patientFormRef.current?.requestSubmit(); }}>Ignore and continue</button></footer>
    </section></div>}
    {peekId && <PatientPeek patientId={peekId} fetcher={apiFetch} onClose={() => setPeekId('')} onOpenRecord={() => { const id = peekId; setPeekId(''); setShowDuplicates(false); setDialog(null); router.push(`/patients/${encodeURIComponent(id)}`); }} />}
  </DsPage>;
}
