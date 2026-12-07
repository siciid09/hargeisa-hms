"use client";
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { DateField, DateTimeField } from '@/components/ui/date-field';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { BloodTraceLookup } from './blood-trace-lookup';
import { BloodDashboard, DonorMessagesPanel, PolicyStatusBanner, type PolicyApproval } from './blood-bank/blood-bank-dashboard';
import { BloodRefField, isBloodRef } from './blood-bank/blood-ref-field';
import type { PickedPatient } from '@/components/ui/record-pickers';
import { humanizeLabel } from '@/lib/labels';
import { hospitalToday } from '@/lib/dates';
import { dateOfBirthFromAge } from '@/lib/somaliland';
import { donorAgeProblem, donorPhoneProblem } from '@/lib/blood-donor';
import { ActionsMenu, BLOOD_GROUPS, BloodCell, printUnitLabel, orderedColumns } from './blood-bank/blood-table';
import { BloodPolicyPanel, COMMON_SCREENING_TESTS, SCREENING_RESULTS } from './blood-bank/blood-policy-panel';
import { ageInDays, ageText, unusualBloodAmount } from '@/lib/blood-quantity';
import { code128Svg } from '@/lib/code128';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string }; meta?: { total?: number } };
type Row = Record<string, unknown>;
type Facility = { id: string; name: string; code?: string };
type Section = 'overview' | 'messages' | 'donors' | 'donorHistory' | 'donations' | 'screening' | 'qualificationHistory' | 'units' | 'unitReviewHistory' | 'movements' | 'requests' | 'requestDecisions' | 'crossmatches' | 'reservations' | 'issues' | 'receipts' | 'transfusions' | 'observations' | 'verifications' | 'reactions' | 'groupings' | 'components' | 'traceability' | 'settings';
type Field = { name: string; label: string; type?: 'text' | 'number' | 'date' | 'datetime-local' | 'textarea' | 'select' | 'checkbox' | 'tel' | 'priority'; required?: boolean; options?: string[]; help?: string; defaultValue?: string };
// Day 3 walk: "AB" showed as "Ab" and the RhD result as "True" / "False".
const optionLabel = (field: string, option: string) => field === 'testCode' || field === 'interpretation' ? option : field === 'rhD' ? (option === 'true' ? 'Positive' : option === 'false' ? 'Negative' : option) : /^(A|B|AB|O)$/.test(option) ? option : humanizeLabel(option);
// Note 106: things that already happened cannot be dated in the future (the server checks too).
const PAST_ONLY = new Set(['collectedAt', 'performedAt', 'observedAt', 'detectedAt']);
type Operation = { title: string; path: string; fields: Field[]; row?: Row; policyCorrection?: boolean };

const sections: { id: Section; label: string; permission?: string }[] = [
  { id: 'overview', label: 'Overview', permission: 'blood_units.read' },
  { id: 'donors', label: 'Donors', permission: 'blood_donors.read' },
  { id: 'messages', label: 'Donor messages', permission: 'blood_donors.read' },
  { id: 'donorHistory', label: 'Eligibility history', permission: 'blood_donors.read' },
  { id: 'donations', label: 'Donations & screening', permission: 'blood_donations.read' },
  { id: 'screening', label: 'Screening evidence', permission: 'blood_screening.read' },
  { id: 'qualificationHistory', label: 'Donation decisions', permission: 'blood_screening.read' },
  { id: 'units', label: 'Inventory', permission: 'blood_units.read' },
  { id: 'unitReviewHistory', label: 'Unit review history', permission: 'blood_units.read' },
  { id: 'movements', label: 'Unit movements', permission: 'blood_units.read' },
  { id: 'requests', label: 'Requests', permission: 'blood_requests.read' },
  { id: 'requestDecisions', label: 'Request decisions', permission: 'blood_requests.read' },
  { id: 'crossmatches', label: 'Crossmatch', permission: 'blood_crossmatches.read' },
  { id: 'reservations', label: 'Reservations', permission: 'blood_reservations.read' },
  { id: 'issues', label: 'Issue & receipt', permission: 'blood_issues.read' },
  { id: 'receipts', label: 'Receipt records', permission: 'blood_issues.read' },
  { id: 'transfusions', label: 'Transfusions', permission: 'blood_transfusions.read' },
  { id: 'observations', label: 'Monitoring', permission: 'blood_transfusions.read' },
  { id: 'verifications', label: 'Bedside checks', permission: 'blood_transfusions.read' },
  { id: 'reactions', label: 'Reactions', permission: 'blood_reactions.read' },
  { id: 'groupings', label: 'ABO/Rh records', permission: 'blood_grouping.read' },
  { id: 'components', label: 'Components', permission: 'blood_units.read' },
  { id: 'traceability', label: 'Traceability', permission: 'blood_traceability.read' },
  { id: 'settings', label: 'Facility policy', permission: 'blood_policies.read' },
];

const PRIORITY_LOOK: Record<string, string> = { routine: 'border-slate-300 text-slate-800 has-[:checked]:border-slate-700 has-[:checked]:bg-slate-700', urgent: 'border-amber-500 text-amber-950 has-[:checked]:border-amber-600 has-[:checked]:bg-amber-600', emergency: 'border-rose-700 text-rose-900 has-[:checked]:border-rose-700 has-[:checked]:bg-rose-700' };
const COLUMN_LABEL: Record<string, string> = { donorName: 'Donor name', forPatient: 'For patient', donationNumber: 'Donation', donorNumber: 'Donor', fullName: 'Name', sexAtBirth: 'Sex', dateOfBirth: 'Born', donorType: 'Type', eligibilityStatus: 'Eligibility', contactConsent: 'SMS', lastDonationAt: 'Last donation', requestNumber: 'Request', medicalRecordNumber: 'MRN', patientName: 'Patient', componentType: 'Product', quantityUnits: 'Units', requestedAt: 'Requested', unitNumber: 'Unit', aboGroup: 'ABO', rhD: 'Rh', volumeMl: 'mL', expiresAt: 'Expires', qualificationState: 'Qualification' };
const configs: Record<string, { title: string; fields: Field[] }> = {
  donorUpdate: { title: 'Update donor profile', fields: [
    { name: 'fullName', label: 'Full name', required: true },
    { name: 'sexAtBirth', label: 'Sex at birth', type: 'select', options: ['male', 'female'] }, { name: 'dateOfBirth', label: 'Date of birth', type: 'date' },
    { name: 'phone', label: 'Phone', type: 'tel', help: 'For example 63 412 3456' }, { name: 'address', label: 'Address' },
  ] },
  donorCreate: { title: 'Register donor', fields: [
    { name: 'fullName', label: 'Full name', required: true }, { name: 'sexAtBirth', label: 'Sex at birth', type: 'select', options: ['male', 'female'], required: true, help: 'Needed for the haemoglobin limits.' },
    { name: 'dateOfBirth', label: 'Date of birth', type: 'date' }, { name: 'ageYears', label: 'Or age in years', type: 'number', help: 'Only if the date is not known. Donors are 17 to 65.' },
    { name: 'donorType', label: 'Donor type', type: 'select', options: ['voluntary', 'family_replacement', 'autologous', 'directed'] }, { name: 'phone', label: 'Phone', type: 'tel', help: 'For example 63 412 3456' }, { name: 'address', label: 'Address' },
  ] },
  donorEligibility: { title: 'Record donor eligibility decision', fields: [
    { name: 'eligibilityStatus', label: 'Decision', type: 'select', options: ['eligible', 'deferred', 'ineligible'], required: true },
    { name: 'reason', label: 'Reason', type: 'textarea' }, { name: 'effectiveUntil', label: 'Effective until', type: 'datetime-local' },
  ] },
  donationCreate: { title: 'Register donation', fields: [
    { name: 'donorId', label: 'Donor', required: true }, { name: 'forPatientId', label: 'For patient' }, { name: 'donationType', label: 'Donation type', type: 'select', options: ['whole_blood', 'platelets', 'plasma', 'apheresis'] },
    { name: 'collectedAt', label: 'Collected at', type: 'datetime-local', required: true }, { name: 'volumeMl', label: 'Volume (mL)', type: 'number' }, { name: 'notes', label: 'Notes', type: 'textarea' },
  ] },
  screening: { title: 'Record screening evidence', fields: [
    // FIX-LIST 4: plain words, no record-ID box; Test and Result are choice lists from the facility's screening rule.
    { name: 'testCode', label: 'Test', type: 'select', options: COMMON_SCREENING_TESTS, required: true }, { name: 'specimenReference', label: 'Sample number (optional)' },
    { name: 'externalResultReference', label: 'Lab report number', required: true, help: 'The number on the laboratory report for this test.' },
    { name: 'result', label: 'Result as written on the report (optional)' }, { name: 'interpretation', label: 'Result', type: 'select', options: SCREENING_RESULTS, required: true },
    { name: 'status', label: 'Status', type: 'select', options: ['completed', 'pending', 'invalidated'], required: true }, { name: 'performedAt', label: 'Tested on', type: 'datetime-local' },
  ] },
  qualification: { title: 'Record donation qualification', fields: [
    { name: 'decision', label: 'Decision', type: 'select', options: ['qualified', 'deferred', 'rejected'], required: true }, { name: 'reason', label: 'Reason', type: 'textarea' },
  ] },
  unitCreate: { title: 'Register blood unit', fields: [
    { name: 'donationId', label: 'Qualified donation ID', required: true }, { name: 'unitNumber', label: 'Unit number (leave empty)', help: 'Made automatically, for example BU-2026-00012. Type one only for a bag that already has a number.' },
    { name: 'componentType', label: 'Component code', required: true }, { name: 'aboGroup', label: 'ABO group', type: 'select', options: ['', 'A', 'B', 'AB', 'O'] },
    { name: 'rhD', label: 'RhD result', type: 'select', options: ['', 'true', 'false'] }, { name: 'volumeMl', label: 'Volume (mL)', type: 'number' },
    { name: 'collectedAt', label: 'Collected at', type: 'datetime-local' }, { name: 'expiresAt', label: 'Expires at', type: 'datetime-local' },
  ] },
  unitReview: { title: 'Record unit review', fields: [
    { name: 'decision', label: 'Decision', type: 'select', options: ['qualified', 'deferred', 'rejected'], required: true }, { name: 'reason', label: 'Reason', type: 'textarea' },
  ] },
  unitReason: { title: 'Confirm inventory action', fields: [{ name: 'reason', label: 'Reason', type: 'textarea' }] },
  reserve: { title: 'Reserve unit for request', fields: [
    { name: 'bloodRequestId', label: 'Approved request ID', required: true }, { name: 'expiresAt', label: 'Reservation expiry', type: 'datetime-local' },
  ] },
  requestCreate: { title: 'Create blood request', fields: [
    { name: 'patientId', label: 'Patient ID', required: true },
    { name: 'componentType', label: 'Component code', required: true }, { name: 'quantityUnits', label: 'Quantity (units)', type: 'number', required: true },
    { name: 'priority', label: 'Priority', required: true, type: 'priority', options: ['routine', 'urgent', 'emergency'] }, { name: 'reason', label: 'Clinical indication / reason', type: 'textarea', required: true },
    { name: 'encounterId', label: 'Encounter ID' }, { name: 'admissionId', label: 'Admission ID' },
    { name: 'requestingDepartmentId', label: 'Requesting department ID' }, { name: 'requestingClinicianStaffId', label: 'Requesting clinician staff ID' }, { name: 'clinicalInformation', label: 'Additional clinical information', type: 'textarea' },
  ] },
  decision: { title: 'Decision', fields: [{ name: 'reason', label: 'Reason (written in the record)', type: 'textarea' }] },
  crossmatchCreate: { title: 'Record crossmatch result', fields: [
    { name: 'bloodRequestId', label: 'Request ID', required: true }, { name: 'bloodUnitId', label: 'Unit ID', required: true },
    { name: 'sampleReference', label: 'Sample reference', required: true }, { name: 'laboratoryResultId', label: 'Shared lab result ID' }, { name: 'externalResultReference', label: 'External result reference' },
    { name: 'aboGroup', label: 'ABO group', type: 'select', options: ['', 'A', 'B', 'AB', 'O'] }, { name: 'rhD', label: 'RhD result', type: 'select', options: ['', 'true', 'false'] },
    { name: 'antibodyScreenReference', label: 'Antibody screen reference' }, { name: 'methodReference', label: 'Method reference', required: true },
    { name: 'compatibilityInterpretation', label: 'Explicit lab interpretation', type: 'select', options: ['compatible', 'incompatible', 'inconclusive'], required: true },
    { name: 'validUntil', label: 'Valid until', type: 'datetime-local', required: true }, { name: 'notes', label: 'Notes', type: 'textarea' },
  ] },
  crossmatchAmend: { title: 'Amend finalized crossmatch', fields: [
    { name: 'reason', label: 'Correction reason', type: 'textarea', required: true }, { name: 'correction.compatibilityInterpretation', label: 'Corrected interpretation', type: 'select', options: ['compatible', 'incompatible', 'inconclusive'], required: true },
    { name: 'correction.validUntil', label: 'Corrected validity', type: 'datetime-local', required: true }, { name: 'correction.notes', label: 'Corrected notes', type: 'textarea' },
  ] },
  issue: { title: 'Issue reserved unit', fields: [{ name: 'bloodRequestId', label: 'Request ID', required: true }] },
  emergencyIssue: { title: 'Emergency issue override', fields: [
    { name: 'bloodRequestId', label: 'Request ID', required: true }, { name: 'reason', label: 'Emergency reason', type: 'textarea', required: true }, { name: 'authorizationReference', label: 'Authorization reference', required: true },
  ] },
  receive: { title: 'Record clinical receipt', fields: [
    { name: 'receivingArea', label: 'Receiving area' }, { name: 'condition', label: 'Condition', required: true, type: 'select', options: ['intact', 'damaged', 'leaking', 'haemolysed', 'clotted', 'expired'] }, { name: 'exceptionNote', label: 'Exception note', type: 'textarea' }, { name: 'reason', label: 'Reason' },
  ] },
  return: { title: 'Return issued unit to quarantine', fields: [{ name: 'reason', label: 'Return reason', type: 'textarea', required: true }] },
  transfusionCreate: { title: 'Create transfusion record', fields: [{ name: 'bloodIssueId', label: 'Received issue ID', required: true }, { name: 'clinicalLocation', label: 'Clinical location' }] },
  verification: { title: 'Record bedside verification', fields: [
    { name: 'checkCode', label: 'Verification item', type: 'select', options: ['patient_identity','patient_record','unit_identity','component','abo_rh_information','expiry','compatibility_reference','required_documentation'], required: true },
    { name: 'passed', label: 'Check passed', type: 'select', options: ['true','false'], required: true }, { name: 'evidenceReference', label: 'Evidence reference' }, { name: 'notes', label: 'Notes', type: 'textarea' },
  ] },
  observation: { title: 'Record transfusion observation', fields: [
    { name: 'observedAt', label: 'Observed at', type: 'datetime-local' }, { name: 'observationType', label: 'Observation type', required: true, type: 'select', options: ['temperature', 'pulse', 'blood_pressure', 'respiratory_rate', 'oxygen_saturation', 'symptom'] }, { name: 'value', label: 'Value', type: 'number' }, { name: 'valueText', label: 'Text value' }, { name: 'unit', label: 'Unit', type: 'select', options: ['°C', 'bpm', 'mmHg', 'breaths/min', '%'] }, { name: 'note', label: 'Note', type: 'textarea' },
  ] },
  reaction: { title: 'Report transfusion reaction', fields: [
    { name: 'detectedAt', label: 'Detected at', type: 'datetime-local', required: true }, { name: 'classification', label: 'Classification', required: true }, { name: 'severity', label: 'Severity', type: 'select', options: ['mild', 'moderate', 'severe', 'life_threatening'] }, { name: 'signsSymptoms', label: 'Signs and symptoms', type: 'textarea', required: true }, { name: 'actionsTaken', label: 'Actions taken', type: 'textarea' }, { name: 'transfusionState', label: 'Transfusion state' },
  ] },
  closeReaction: { title: 'Close reaction investigation', fields: [{ name: 'outcome', label: 'Investigation outcome', type: 'textarea', required: true }] },
  policy: { title: 'Configure facility policy', fields: [
    { name: 'policyKey', label: 'Policy key', type: 'select', options: ['expiry','emergency_issue','identity_verification','request_approval','donation_screening','crossmatch','donor_eligibility'], required: true },
    { name: 'configuration', label: 'Configuration JSON', type: 'textarea', required: true, help: 'Facility-specific values only. Clinical thresholds and compatibility rules are not inferred by this application.' },
  ] },
  component: { title: 'Configure component type', fields: [{ name: 'code', label: 'Code', required: true }, { name: 'displayName', label: 'Display name', required: true }] },
  grouping: { title: 'Record ABO/Rh result', fields: [
    { name: 'patientId', label: 'Patient ID (or use donor ID)', help: 'Exactly one patient or donor is required.' }, { name: 'donorId', label: 'Donor ID' }, { name: 'laboratoryResultId', label: 'Shared lab result ID' }, { name: 'sourceReference', label: 'Result source', required: true },
    { name: 'aboGroup', label: 'ABO group', type: 'select', options: ['A','B','AB','O'], required: true }, { name: 'rhD', label: 'RhD result', type: 'select', options: ['true','false'], required: true },
    { name: 'verificationState', label: 'Verification state', type: 'select', options: ['unverified','verified','conflicting'], required: true }, { name: 'conflictingResult', label: 'Conflicting result', type: 'select', options: ['true','false'] },
  ] },
};

function createOperation(kind: string, row?: Row): Operation | null {
  const id = row?.id ? String(row.id) : '';
  const version = row?.version ? Number(row.version) : undefined;
  const byKind: Record<string, { config: string; path: string }> = {
    donorUpdate: { config: 'donorUpdate', path: `donors/${id}` },
    donorCreate: { config: 'donorCreate', path: 'donors' },
    donorEligibility: { config: 'donorEligibility', path: `donors/${id}/eligibility` },
    donationCreate: { config: 'donationCreate', path: 'donations' },
    screening: { config: 'screening', path: `donations/${id}/screening` },
    qualification: { config: 'qualification', path: `donations/${id}/qualification` },
    unitCreate: { config: 'unitCreate', path: 'units' },
    unitReview: { config: 'unitReview', path: `units/${id}/review` },
    quarantine: { config: 'unitReason', path: `units/${id}/quarantine` },
    release: { config: 'unitReason', path: `units/${id}/release` },
    discard: { config: 'unitReason', path: `units/${id}/discard` },
    expire: { config: 'unitReason', path: `units/${id}/expire` },
    reserve: { config: 'reserve', path: `units/${id}/reserve` },
    reservationRelease: { config: 'decision', path: `reservations/${id}/release` },
    requestCreate: { config: 'requestCreate', path: 'requests' },
    approve: { config: 'decision', path: `requests/${id}/approve` },
    reject: { config: 'decision', path: `requests/${id}/reject` },
    cancel: { config: 'decision', path: `requests/${id}/cancel` },
    crossmatchCreate: { config: 'crossmatchCreate', path: 'crossmatches' },
    crossmatchFinalize: { config: 'decision', path: `crossmatches/${id}/finalize` },
    crossmatchAmend: { config: 'crossmatchAmend', path: `crossmatches/${id}/amend` },
    issue: { config: 'issue', path: `units/${id}/issue` },
    emergencyIssue: { config: 'emergencyIssue', path: `units/${id}/emergency-issue` },
    receive: { config: 'receive', path: `issues/${id}/receive` },
    returnIssue: { config: 'return', path: `issues/${id}/return` },
    transfusionCreate: { config: 'transfusionCreate', path: 'transfusions' },
    verify: { config: 'verification', path: `transfusions/${id}/verify` },
    observation: { config: 'observation', path: `transfusions/${id}/observations` },
    reaction: { config: 'reaction', path: `transfusions/${id}/reactions` },
    start: { config: 'decision', path: `transfusions/${id}/start` },
    complete: { config: 'decision', path: `transfusions/${id}/complete` },
    abort: { config: 'return', path: `transfusions/${id}/abort` },
    investigate: { config: 'decision', path: `reactions/${id}/investigate` },
    closeReaction: { config: 'closeReaction', path: `reactions/${id}/close` },
    policy: { config: 'policy', path: 'policies' },
    policyEdit: { config: 'policy', path: 'policies' },
    component: { config: 'component', path: 'components' },
    grouping: { config: 'grouping', path: 'grouping-results' },
  };
  const selected = byKind[kind];
  const definition = selected ? configs[selected.config] : null;
  if (!selected || !definition) return null;
  const fields = [...definition.fields];
  if (kind === 'donorUpdate' && row) {
    for (const field of fields) {
      const value = row[field.name];
      if (value !== null && value !== undefined) field.defaultValue = field.name === 'dateOfBirth' ? String(value).slice(0, 10) : String(value);
      if (field.name === 'phone') field.type = 'tel';
    }
  }
  if (kind === 'policyEdit' && row) {
    fields[0] = { name: 'policyKey', label: 'Policy key', required: true, defaultValue: String(row.policyKey ?? '') };
    fields[1] = { name: 'configuration', label: 'Configuration JSON', type: 'textarea', required: true, defaultValue: JSON.stringify(row.configuration ?? {}, null, 2), help: 'Facility-specific values only.' };
  }
  if (version !== undefined && ['donorUpdate','donorEligibility','qualification','unitReview','quarantine','release','discard','expire','reserve','reservationRelease','approve','reject','cancel','crossmatchFinalize','crossmatchAmend','issue','emergencyIssue','returnIssue','start','complete','abort','investigate','closeReaction','policyEdit'].includes(kind)) {
    fields.push({ name: 'expectedVersion', label: 'Expected version', type: 'number', required: true, help: `Current record version: ${version}` });
  }
  return { title: ({ approve: 'Approve blood request', reject: 'Reject blood request', cancel: 'Cancel blood request' } as Record<string, string>)[kind] ?? definition.title, path: selected.path, fields, row, policyCorrection: kind === 'crossmatchAmend' };
}

function permissionForOperation(kind: string) {
  const map: Record<string, string> = {
    donorCreate: 'blood_donors.create', donorUpdate: 'blood_donors.update', donorEligibility: 'blood_donors.update', donationCreate: 'blood_donations.create', screening: 'blood_screening.create', qualification: 'blood_screening.qualify',
    unitCreate: 'blood_units.create', unitReview: 'blood_units.review', quarantine: 'blood_units.quarantine', release: 'blood_units.release', discard: 'blood_units.dispose', expire: 'blood_units.expire', reserve: 'blood_units.reserve', reservationRelease: 'blood_reservations.release',
    requestCreate: 'blood_requests.create', approve: 'blood_requests.approve', reject: 'blood_requests.reject', cancel: 'blood_requests.cancel', crossmatchCreate: 'blood_crossmatches.create', crossmatchFinalize: 'blood_crossmatches.update', crossmatchAmend: 'blood_crossmatches.update', issue: 'blood_issues.create', emergencyIssue: 'blood_issues.emergency', receive: 'blood_issues.receive', returnIssue: 'blood_issues.return', transfusionCreate: 'blood_transfusions.create', verify: 'blood_transfusions.update', observation: 'blood_transfusions.update', reaction: 'blood_reactions.create', start: 'blood_transfusions.start', complete: 'blood_transfusions.complete', abort: 'blood_transfusions.cancel', investigate: 'blood_reactions.update', closeReaction: 'blood_reactions.close', policy: 'blood_policies.manage', policyEdit: 'blood_policies.manage', component: 'blood_components.manage', grouping: 'blood_grouping.record',
  };
  return map[kind];
}

function actionKey() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `bb-${Date.now()}-${Math.random().toString(36).slice(2, 16)}`;
}

export function BloodBankWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const sessionRef = useRef<Session>(shell?.session ?? {});
  const [permissions, setPermissions] = useState<string[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilityId, setFacilityId] = useState('');
  const [requestedSection, setRequestedSection] = useState<Section>('overview');
  const [rows, setRows] = useState<Row[]>([]);
  const [overview, setOverview] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [facilityRetry, setFacilityRetry] = useState(0);
  const [searchInput, setSearch] = useState(''); const search = useDebouncedValue(searchInput);
  const [status, setStatus] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [operationKind, setOperationKind] = useState('');
  const [refPatient, setRefPatient] = useState<PickedPatient | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [facilityError, setFacilityError] = useState('');
  const [ownFacilities, setOwnFacilities] = useState<string[]>([]);
  const [elsewhere, setElsewhere] = useState<{ facility: Facility; count: number }[]>([]);
  // The user's own facility wins when nothing was chosen on this page yet (note 73).
  const [facilityChosen, setFacilityChosen] = useState(false);
  const ownFacility = facilities.find((facility) => ownFacilities.includes(facility.id))?.id;
  if (!facilityChosen && ownFacility && facilityId !== ownFacility) { let remembered = ''; try { remembered = localStorage.getItem('hms-blood-facility') ?? ''; } catch { /* storage may be blocked */ } if (!facilities.some((f) => f.id === remembered)) setFacilityId(ownFacility); setFacilityChosen(true); }

  useEffect(() => { sessionRef.current = { ...sessionRef.current, ...shell?.session, accessToken: token }; }, [shell?.session, token]);

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    const current = sessionRef.current;
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${current.accessToken || token}`);
    let response = await fetch(path, { ...init, headers, cache: 'no-store' });
    const refreshToken = current.refreshToken;
    if (response.status === 401 && refreshToken) {
      const refreshed = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }), cache: 'no-store' });
      const envelope = await refreshed.json() as Envelope<Session>;
      if (!refreshed.ok || !envelope.success || !envelope.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const next = { ...current, ...envelope.data, refreshToken: envelope.data.refreshToken || refreshToken };
      sessionRef.current = next;
      try { sessionStorage.setItem('hms-session', JSON.stringify(next)); } catch { /* The shell still holds the refreshed token in memory. */ }
      headers.set('Authorization', `Bearer ${next.accessToken}`);
      response = await fetch(path, { ...init, headers, cache: 'no-store' });
    }
    return response;
  }, [token]);

  const read = useCallback(async <T,>(response: Response, fallback: string): Promise<T> => {
    let payload: Envelope<T>;
    try { payload = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
    if (!response.ok || !payload.success || payload.data === undefined) throw new Error(payload.error?.message || fallback);
    return payload.data;
  }, []);

  useEffect(() => {
    if (!token) return;
    let active = true;
    // Access and facilities load separately: a role that cannot list facilities still gets its sections.
    void apiFetch('/api/v1/auth/context').then((response) => read<{ permissions: string[]; facilityIds?: string[] }>(response, 'Access could not be loaded.'))
      .then((context) => { if (active) { setPermissions(context.permissions ?? []); setOwnFacilities(context.facilityIds ?? []); } }).catch(() => undefined);
    void apiFetch('/api/v1/facilities?page=1&limit=100&active=true').then((response) => read<Facility[] | { items?: Facility[]; data?: Facility[] }>(response, 'Facilities could not be loaded.'))
    .then((facilityResult) => {
      if (!active) return;
      const facilityList = Array.isArray(facilityResult) ? facilityResult : facilityResult.items ?? facilityResult.data ?? [];
      setFacilities(facilityList);
      let remembered = ''; try { remembered = localStorage.getItem('hms-blood-facility') ?? ''; } catch { /* storage may be blocked */ }
      setFacilityId((current) => current && facilityList.some((facility) => facility.id === current) ? current : facilityList.find((facility) => facility.id === remembered)?.id ?? facilityList[0]?.id ?? '');
      setFacilityError(facilityList.length ? '' : 'No accessible facility was returned for this account.');
    }).catch((cause: unknown) => { if (active) setFacilityError(cause instanceof Error ? cause.message : 'Facility access could not be loaded.'); });
    return () => { active = false; };
  }, [apiFetch, read, token, facilityRetry]);

  const has = useCallback((permission?: string) => Boolean(permission && permissions.includes(permission)), [permissions]);
  const visibleSections = useMemo(() => sections.filter((item) => item.id === 'traceability' ? has('blood_traceability.read') || has('blood_transfusions.read') : has(item.permission)), [has]);
  const section = visibleSections.some((item) => item.id === requestedSection) ? requestedSection : visibleSections[0]?.id ?? 'overview';

  useEffect(() => {
    if (!facilityId || section === 'traceability' || section === 'messages' || !has(sections.find((item) => item.id === section)?.permission)) return;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams({ facilityId, limit: '100', offset: '0' });
    if (search.trim()) params.set('q', search.trim());
    if (status) params.set('status', status);
    const listName: Record<Section, string> = { overview: 'overview', messages: '', donors: 'donors', donorHistory: 'donor-eligibility', donations: 'donations', screening: 'donation-screening', qualificationHistory: 'donation-qualification-history', units: 'units', unitReviewHistory: 'unit-review-history', movements: 'movements', requests: 'requests', requestDecisions: 'request-decisions', crossmatches: 'crossmatches', reservations: 'reservations', issues: 'issues', receipts: 'issue-receipts', transfusions: 'transfusions', observations: 'transfusion-observations', verifications: 'transfusion-verifications', reactions: 'reactions', groupings: 'grouping-results', components: 'components', traceability: '', settings: 'policies' };
    const load = async () => {
      await Promise.resolve();
      if (!active) return;
      setLoading(true); setError('');
      const target = section === 'overview' ? 'overview' : listName[section];
      const payload = await read<Row | Row[]>(await apiFetch(`/api/v1/blood-workflow/${target}?${params}`, { signal: controller.signal }), 'Blood Bank data could not be loaded.');
      if (!active) return;
      if (section === 'overview') { setOverview(payload as Row); setRows([]); }
      else setRows(Array.isArray(payload) ? payload : []);
    };
    void load().then(() => { if (active) setLoading(false); }).catch((cause: unknown) => { if (active && !(cause instanceof DOMException && cause.name === 'AbortError')) { setLoading(false); setError(cause instanceof Error ? cause.message : 'Blood Bank data could not be loaded.'); } });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, facilityId, has, read, reload, search, section, status]);

  useEffect(() => {
    if (section !== 'requests' || loading || rows.length > 0 || facilities.length < 2 || !has('blood_requests.read')) return;
    let live = true;
    void Promise.all(facilities.filter((facility) => facility.id !== facilityId).map(async (facility) => {
      const response = await apiFetch(`/api/v1/blood-workflow/requests?${new URLSearchParams({ facilityId: facility.id, status: 'requested', limit: '100', offset: '0' })}`);
      const list = await read<Row[]>(response, '').catch(() => [] as Row[]);
      return { facility, count: Array.isArray(list) ? list.length : 0 };
    })).then((found) => { if (live) setElsewhere(found.filter((x) => x.count > 0)); }).catch(() => undefined);
    return () => { live = false; setElsewhere([]); };
  }, [apiFetch, facilities, facilityId, has, loading, read, rows.length, section]);

  const begin = (kind: string, row?: Row) => {
    const access = permissionForOperation(kind);
    const value = createOperation(kind, row);
    if (!access || !has(access) || !value) return;
    if (kind === 'reserve' && !has('blood_reservations.create')) return;
    if (kind === 'emergencyIssue' && !has('blood_issues.create')) return;
    setOperationKind(kind); setOperation(value); setFormError(''); setRefPatient(null);
    // FIX-LIST 4: offer exactly the tests and results of this facility's screening rule.
    if (kind === 'screening' && facilityId) void apiFetch(`/api/v1/blood-workflow/screening-requirements?${new URLSearchParams({ facilityId })}`).then((response) => read<Row[]>(response, 'Rules could not be loaded.')).then((found) => {
      const rule = (found ?? [])[0];
      const tests = Array.isArray(rule?.requiredTestCodes) ? (rule.requiredTestCodes as string[]) : [];
      if (!tests.length) return;
      setOperation((current) => current && { ...current, fields: current.fields.map((f) => f.name === 'testCode' ? { ...f, options: tests, help: 'The tests this facility requires for every donation.' } : f) });
    }).catch(() => undefined);
  };

  async function submitOperation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!operation) return;
    setFormBusy(true); setFormError('');
    const form = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = {};
    for (const field of operation.fields) {
      const raw = form.get(field.name);
      const stringValue = typeof raw === 'string' ? raw.trim() : '';
      if (!stringValue) continue;
      if (field.name.startsWith('correction.')) {
        const [, key] = field.name.split('.');
        const correction = (payload.correction ?? {}) as Record<string, unknown>;
        correction[key] = stringValue; payload.correction = correction;
      } else if (field.name === 'configuration') {
        try { payload.configuration = JSON.parse(stringValue) as unknown; } catch { setFormBusy(false); setFormError('Configuration must be valid JSON.'); return; }
      } else if (field.type === 'number') payload[field.name] = Number(stringValue);
      else if (field.name === 'rhD' || field.name === 'passed' || field.name === 'conflictingResult') payload[field.name] = stringValue === 'true';
      else payload[field.name] = stringValue;
    }
    if (operation.row?.version !== undefined && ['donorUpdate','donorEligibility','qualification','unitReview','quarantine','release','discard','expire','reserve','reservationRelease','approve','reject','cancel','crossmatchFinalize','crossmatchAmend','issue','emergencyIssue','returnIssue','start','complete','abort','investigate','closeReaction'].includes(operationKind)) payload.expectedVersion = Number(payload.expectedVersion || operation.row.version);
    if (operationKind === 'donorCreate' || operationKind === 'donorUpdate') {
      const years = Number(payload.ageYears); delete payload.ageYears;
      if (!payload.dateOfBirth && Number.isFinite(years) && years > 0) { payload.dateOfBirth = dateOfBirthFromAge(years, new Date(`${hospitalToday()}T00:00:00Z`)); payload.metadata = { ...(operation.row?.metadata as Record<string, unknown> | undefined), dateOfBirthEstimated: true }; }
      const problem = (operationKind === 'donorCreate' || payload.dateOfBirth !== String(operation.row?.dateOfBirth ?? '').slice(0, 10) ? donorAgeProblem(payload.dateOfBirth as string | undefined) : null) ?? donorPhoneProblem(payload.phone as string | undefined);
      if (problem) { setFormBusy(false); setFormError(problem); return; }
    }
    const query = new URLSearchParams({ facilityId });
    try {
      const response = await apiFetch(`/api/v1/blood-workflow/${operation.path}?${query}`, { method: operationKind === 'donorUpdate' ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': actionKey() }, body: JSON.stringify(payload) });
      await read<unknown>(response, 'Blood Bank action could not be completed.');
      setOperation(null); setReload((count) => count + 1);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Blood Bank action could not be completed.';
      // Note 140: an unusual amount for the patient's age: show the warning and ask for the reason (confirm step).
      if (/^Unusual amount:/.test(message)) setOperation((current) => current && !current.fields.some((f) => f.name === 'highQuantityReason') ? { ...current, fields: [...current.fields, { name: 'highQuantityReason', label: 'The amount is right because… (required)', type: 'textarea', required: true }] } : current);
      setFormError(message);
    }
    finally { setFormBusy(false); }
  }


  // FIX-LIST 3: the plain rules panel saves and approves through the facility's blood workflow.
  async function postPolicy(path: string, body: Record<string, unknown>, label: string): Promise<{ error: string | null; data?: Row }> {
    try {
      const data = await read<Row>(await apiFetch(`/api/v1/blood-workflow/${path}?${new URLSearchParams({ facilityId })}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': actionKey() }, body: JSON.stringify(body) }), `${label.replace(/ saved.*| approved.*/, '')} could not be saved.`);
      setReload((count) => count + 1);
      return { error: null, data };
    } catch (cause) { return { error: cause instanceof Error ? cause.message : 'The rule could not be saved.' }; }
  }

  async function quickAction(label: string, path: string, body: Record<string, unknown>, workflow = false) {
    setFormError(''); setError('');
    try {
      const url = workflow ? `/api/v1/blood-workflow/${path}?${new URLSearchParams({ facilityId })}` : path;
      await read<unknown>(await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': actionKey() }, body: JSON.stringify(body) }), `${label} could not be saved.`);
      setReload((count) => count + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : `${label} could not be saved.`); }
  }

  function extraActionItems(item: Row) {
    const items: { key: string; label: string; onSelect: () => void }[] = [];
    if (section === 'donors' && has('blood_donors.update')) {
      const consent = item.contactConsent === true;
      items.push({ key: 'consent', label: consent ? 'Withdraw SMS consent' : 'Record SMS consent', onSelect: () => void quickAction('SMS consent', `/api/v1/blood-donors/${encodeURIComponent(String(item.id))}/contact-consent`, { consent: !consent }) });
    }
    if (section === 'settings' && has('blood_policies.manage') && item.validationStatus !== 'LOCALLY_APPROVED') items.push({ key: 'approve', label: 'Approve', onSelect: () => void quickAction('Policy approval', 'policies/approve', { policyKey: item.policyKey, expectedVersion: Number(item.version) }, true) });
    return items;
  }
  const actionItems = (item: Row) => [...rowActionItems(item), ...extraActionItems(item), ...(section === 'units' ? [{ key: 'label', label: 'Print label', onSelect: () => { if (!printUnitLabel(item, facilities.find((x) => x.id === facilityId)?.name ?? '', (text) => code128Svg(text))) setError('The label window was blocked. Allow pop-ups for this site, then try again.'); } }] : [])];

  function rowActionItems(item: Row) {
    const state = String(item.status ?? item.eligibilityStatus ?? item.qualificationState ?? item.investigationState ?? '');
    const actions: [string, string][] = [];
    if (section === 'donors') { if (has('blood_donors.update')) actions.push(['donorUpdate', 'Edit profile']); actions.push(['donorEligibility', 'Eligibility']); if (has('blood_donations.create')) actions.push(['donationCreate', 'Register donation']); }
    if (section === 'donations') { actions.push(['screening', 'Record screening']); actions.push(['qualification', 'Qualify / defer']); if (has('blood_units.create')) actions.push(['unitCreate', 'Create unit']); }
    if (section === 'units') {
      if (['quarantined','processing'].includes(state) && has('blood_units.review')) actions.push(['unitReview', 'Review']);
      if (!['issued','discarded','expired'].includes(state) && has('blood_units.quarantine')) actions.push(['quarantine', 'Quarantine']);
      if (state === 'quarantined' && has('blood_units.release')) actions.push(['release', 'Release']);
      if (!['issued','discarded'].includes(state) && has('blood_units.dispose')) actions.push(['discard', 'Discard']);
      if (item.expired === true && state !== 'issued' && state !== 'discarded' && has('blood_units.expire')) actions.push(['expire', 'Mark expired']);
      if (has('blood_units.reserve')) actions.push(['reserve', 'Reserve']);
      if (has('blood_issues.create')) actions.push(['issue', 'Issue']);
      if (has('blood_issues.emergency')) actions.push(['emergencyIssue', 'Emergency issue']);
    }
    if (section === 'requests' && state === 'requested') { actions.push(['approve', 'Approve']); actions.push(['reject', 'Reject']); actions.push(['cancel', 'Cancel']); }
    if (section === 'crossmatches') { if (state === 'draft') actions.push(['crossmatchFinalize', 'Finalize']); if (state === 'finalized') actions.push(['crossmatchAmend', 'Amend']); }
    if (section === 'reservations' && state === 'active') actions.push(['reservationRelease', 'Release reservation']);
    if (section === 'issues') { if (state === 'issued') actions.push(['receive', 'Record receipt']); if (['issued','received'].includes(state)) actions.push(['returnIssue', 'Return']); if (state === 'received') actions.push(['transfusionCreate', 'Create transfusion']); }
    if (section === 'transfusions') { if (state === 'ready') actions.push(['verify', 'Record verification']); if (state === 'ready') actions.push(['start', 'Start']); if (state === 'in_progress') { actions.push(['observation', 'Record observation']); actions.push(['reaction', 'Report reaction']); actions.push(['complete', 'Complete']); actions.push(['abort', 'Abort']); } }
    if (section === 'reactions') { if (state === 'open') actions.push(['investigate', 'Investigate']); if (state === 'investigating') actions.push(['closeReaction', 'Close investigation']); }
    if (section === 'settings') actions.push(['policyEdit', 'Edit policy']);
    return actions.filter(([kind]) => has(permissionForOperation(kind)) && (kind !== 'reserve' || has('blood_reservations.create')) && (kind !== 'emergencyIssue' || has('blood_issues.create'))).map(([kind, label]) => ({ key: kind, label, danger: ['reject', 'cancel', 'discard', 'abort', 'emergencyIssue'].includes(kind), onSelect: () => begin(kind, item) }));
  }

  const columns: Record<Section, string[]> = {
    overview: [], messages: [], donors: ['donorNumber','fullName','sexAtBirth','dateOfBirth','donorType','phone','eligibilityStatus','contactConsent','lastDonationAt'], donorHistory: ['donorNumber','eligibilityStatus','reason','effectiveUntil','assessedByStaffId','assessedAt','supersedesId'], donations: ['donationNumber','donorNumber','donorName','forPatient','donationType','collectedAt','screeningState','qualificationState','version'], screening: ['donationId','testCode','specimenReference','laboratoryResultId','externalResultReference','interpretation','status','performedAt','recordedAt'], qualificationHistory: ['donationNumber','decision','reason','decidedByStaffId','decidedAt'],
    units: ['unitNumber','componentType','aboGroup','rhD','volumeMl','expiresAt','storageLocationId','status','qualificationState','version'], unitReviewHistory: ['unitNumber','decision','reason','actorStaffId','decidedAt'], requests: ['requestNumber','medicalRecordNumber','patientName','componentType','quantityUnits','priority','status','requestedAt','version'], requestDecisions: ['requestNumber','decision','patientId','reason','actorStaffId','decidedAt'],
    movements: ['bloodUnitId','movementType','fromStatus','toStatus','bloodRequestId','bloodIssueId','reason','occurredAt'],
    crossmatches: ['requestNumber','unitNumber','sampleReference','methodReference','compatibilityInterpretation','validUntil','status','version'], reservations: ['unitNumber','bloodRequestId','patientId','status','expiresAt','reservedAt','version'],
    issues: ['requestNumber','unitNumber','medicalRecordNumber','status','emergencyIssue','issuedAt','receivedAt','returnedAt','version'], receipts: ['bloodIssueId','bloodRequestId','bloodUnitId','receivingArea','condition','exceptionNote','reason','receivedByStaffId','receivedAt'], transfusions: ['medicalRecordNumber','unitNumber','componentType','clinicalLocation','status','startedAt','completedAt','version'],
    observations: ['transfusionId','observedAt','observationType','value','valueText','unit','note','actorStaffId'], verifications: ['transfusionId','checkCode','passed','evidenceReference','verifiedByStaffId','verifiedAt'],
    reactions: ['transfusionId','detectedAt','classification','severity','investigationState','outcome','version'], groupings: ['patientId','donorId','aboGroup','rhD','sourceReference','verificationState','verifiedAt','conflictingResult'], components: ['code','displayName','active','facilityId'], traceability: [], settings: ['policyKey','configuration','validationStatus','version','updatedAt'],
  };

  if (!shell || !token) return <div className="p-8 text-sm text-slate-600">Loading authenticated workspace…</div>;
  if (!visibleSections.length) return <DsPage area="auto" className="mx-auto max-w-5xl p-5"><section className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950"><h1 className="text-lg font-semibold">Blood Bank access required</h1><p className="mt-2">You cannot see the Blood Bank. Ask an administrator.</p></section></DsPage>;

  return <DsPage area="clinical" className="mx-auto max-w-[1600px] space-y-5 p-4 sm:p-6 lg:p-8">
    <DsPageHeader title="Blood Bank & Transfusion" description="Donor qualification, inventory, compatibility evidence, issue, administration and traceability." icon="droplet" actions={<><div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-medium text-slate-600">Facility
          {facilities.length ? <select value={facilityId} onChange={(event) => { setFacilityId(event.target.value); setFacilityChosen(true); try { localStorage.setItem('hms-blood-facility', event.target.value); } catch { /* storage may be blocked */ } setReload((count) => count + 1); }} className="min-w-48 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900">{facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name}{facility.code ? ` · ${facility.code}` : ''}</option>)}</select>
            : <span role="alert" className="flex min-h-9 items-center gap-2 text-sm text-amber-900">Facilities could not be loaded.<button type="button" onClick={() => setFacilityRetry((count) => count + 1)} className="rounded border border-amber-300 px-2 py-1 text-xs font-semibold btn-tone btn-secondary">Try again</button></span>}
        </label>
        <button type="button" onClick={() => setReload((count) => count + 1)} disabled={!facilityId || loading} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50 btn-tone btn-secondary">Refresh</button>
      </div></>} />

    {(section === 'overview' || section === 'settings') && <PolicyStatusBanner approval={(overview?.policyApproval as PolicyApproval | undefined) ?? null} canManage={has('blood_policies.manage')} onOpenPolicies={() => { setRequestedSection('settings'); setError(''); setStatus(''); }} />}
    {facilityError && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{facilityError}</div>}

    <nav aria-label="Blood Bank sections" className="space-y-2">
      <div className="flex flex-wrap gap-2">{BLOOD_GROUPS.map((group) => { const first = visibleSections.find((item) => group.sections.includes(item.id)); if (!first) return null; const on = group.sections.includes(section);
        return <button key={group.id} type="button" onClick={() => { setRequestedSection(first.id); setError(''); setStatus(''); }} aria-current={on ? 'true' : undefined} className={`min-h-11 rounded-xl px-4 text-sm font-bold ${on ? 'bg-rose-800 text-white' : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}>{group.label}</button>; })}</div>
      {(() => { const group = BLOOD_GROUPS.find((g) => g.sections.includes(section)); const inside = visibleSections.filter((item) => group?.sections.includes(item.id)); return inside.length > 1 ? <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">{inside.map((item) => <button key={item.id} type="button" onClick={() => { setRequestedSection(item.id); setError(''); setStatus(''); }} aria-current={section === item.id ? 'page' : undefined} className={`min-h-9 rounded-lg px-3 text-sm font-semibold ${section === item.id ? 'bg-white text-rose-900 shadow-sm' : 'text-slate-700 hover:text-slate-950'}`}>{item.label}</button>)}</div> : null; })()}
    </nav>

    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
      <div><h2 className="text-lg font-semibold text-slate-900">{visibleSections.find((item) => item.id === section)?.label}</h2><p className="text-sm text-slate-500">Your name is recorded with everything you save here.</p></div>
      <div className="flex flex-wrap gap-2">
        {['donors','donations','units','requests','crossmatches','settings'].includes(section) && <input aria-label="Search Blood Bank records" placeholder="Search records" value={searchInput} onChange={(event) => setSearch(event.target.value)} className="w-48 rounded-lg border border-slate-300 px-3 py-2 text-sm" />}
        {['units','requests','crossmatches','reservations','issues','transfusions','reactions'].includes(section) && <select aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"><option value="">All statuses</option>{(section === 'units' ? ['quarantined','available','released','reserved','issued','discarded','expired','processing'] : section === 'requests' ? ['requested','approved','partially_issued','fulfilled','rejected','cancelled'] : section === 'crossmatches' ? ['draft','finalized'] : section === 'reservations' ? ['active','released','expired','consumed'] : section === 'issues' ? ['issued','received','returned'] : section === 'transfusions' ? ['ready','in_progress','completed','aborted'] : ['open','investigating','closed']).map((value) => <option key={value} value={value}>{value.replaceAll('_',' ')}</option>)}</select>}
        {section === 'donors' && has('blood_donors.create') && <button onClick={() => begin('donorCreate')} className="rounded-lg bg-rose-800 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-900 btn-tone btn-confirm">Register donor</button>}
        {section === 'donations' && has('blood_donations.create') && <button onClick={() => begin('donationCreate')} className="rounded-lg bg-rose-800 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-900 btn-tone btn-confirm">Register donation</button>}
        {section === 'units' && has('blood_units.create') && <button onClick={() => begin('unitCreate')} className="rounded-lg bg-rose-800 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-900 btn-tone btn-confirm">Register unit</button>}
        {section === 'requests' && has('blood_requests.create') && <button onClick={() => begin('requestCreate')} className="rounded-lg bg-rose-800 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-900 btn-tone btn-confirm">New request</button>}
        {section === 'crossmatches' && has('blood_crossmatches.create') && <button onClick={() => begin('crossmatchCreate')} className="rounded-lg bg-rose-800 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-900 btn-tone btn-confirm">Record crossmatch</button>}
        {section === 'components' && has('blood_components.manage') && <button onClick={() => begin('component')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 btn-tone btn-confirm">Add component</button>}
        {section === 'groupings' && has('blood_grouping.record') && <button onClick={() => begin('grouping')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 btn-tone btn-confirm">Record ABO/Rh result</button>}
      </div>
    </div>

    {section === 'overview' && <>
      {loading && <div className="grid animate-pulse grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <div key={index} className="h-24 rounded-xl bg-slate-100" />)}</div>}
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
      {!loading && overview && <BloodDashboard overview={overview} onOpen={(next) => { if (visibleSections.some((item) => item.id === next)) { setRequestedSection(next as Section); setError(''); setStatus(''); } }} />}
      {!loading && !overview && !error && <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No facility census is available.</p>}
    </>}

    {section === 'traceability' && <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      {/* Note 138: one plain line; the permission note only for people who cannot trace donors. */}
      <div><h3 className="font-semibold text-slate-900">Find a blood unit</h3><p className="mt-1 text-sm text-slate-600">Type a bag number to see where the blood came from and who received it.</p>{!has('blood_traceability.read') && <p className="mt-1 text-sm text-amber-800">You can see a patient&apos;s transfusions. Tracing a donor to the patients needs the traceability permission (ask an administrator).</p>}</div>
      {facilityId ? <BloodTraceLookup token={token} facilityId={facilityId} canTraceDonors={has('blood_traceability.read')} /> : <p className="text-sm text-slate-600">Choose a facility first.</p>}
    </section>}

    {section === 'messages' && <DonorMessagesPanel apiFetch={apiFetch} canUpdate={has('blood_donors.update')} hospitalName={shell.context.organizationName} />}

    {section === 'settings' && <BloodPolicyPanel rows={rows} canManage={has('blood_policies.manage')} post={postPolicy} />}

    {section !== 'overview' && section !== 'traceability' && section !== 'messages' && section !== 'settings' && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      {loading ? <div className="animate-pulse space-y-3 p-5" aria-label="Loading Blood Bank records">{Array.from({ length: 5 }, (_, index) => <div key={index} className="h-12 rounded-lg bg-slate-100" />)}</div>
        : error ? <div role="alert" className="m-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>
          : rows.length === 0 ? <div className="p-12 text-center"><div className="mx-auto mb-3 grid size-10 place-items-center rounded-full bg-slate-100 text-lg text-slate-500">—</div><h3 className="text-base font-bold text-slate-900">Nothing here in {facilities.find((facility) => facility.id === facilityId)?.name ?? 'this facility'}</h3><p className="mt-1 text-sm text-slate-700">Change the filters, or choose another facility.</p>{elsewhere.length > 0 && <ul className="mx-auto mt-4 max-w-md space-y-2">{elsewhere.map(({ facility, count }) => <li key={facility.id}><button type="button" onClick={() => { setFacilityId(facility.id); setFacilityChosen(true); setReload((n) => n + 1); }} className="min-h-11 w-full rounded-xl border-2 border-rose-800 px-4 text-sm font-bold text-rose-900 hover:bg-rose-50">{count === 1 ? '1 request' : `${count} requests`} waiting in {facility.name}: open</button></li>)}</ul>}</div>
            : <div className="overflow-x-auto"><table className="min-w-full divide-y divide-slate-200 text-left text-sm"><thead className="bg-slate-50"><tr>{orderedColumns(columns[section]).map((column) => <th key={column} scope="col" className="whitespace-nowrap px-4 py-3 text-sm font-semibold text-slate-700">{COLUMN_LABEL[column] ?? humanizeLabel(column)}</th>)}<th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-700"><span className="sr-only">Actions</span></th></tr></thead><tbody className="divide-y divide-slate-100">{rows.map((item) => <tr key={String(item.id)} className="align-middle hover:bg-slate-50/70">{orderedColumns(columns[section]).map((column) => <td key={column} className="max-w-72 px-4 py-3 text-slate-900">{column === 'contactConsent' ? (item[column] === true ? 'SMS: yes' : 'No') : <BloodCell column={column} value={item[column]} />}</td>)}<td className="px-4 py-3 text-right"><ActionsMenu label={String(item.requestNumber ?? item.donorNumber ?? item.unitNumber ?? item.donationNumber ?? item.fullName ?? 'this record')} getItems={() => actionItems(item)} /></td></tr>)}</tbody></table></div>}
    </section>}

    {section !== 'messages' && section !== 'overview' && <footer className="flex flex-col gap-2 border-t border-slate-200 pt-4 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between"><span>{rows.length === 1 ? '1 record' : `${rows.length} records`} in {facilities.find((facility) => facility.id === facilityId)?.name ?? 'this facility'}</span><span>Your name is saved with every change.</span></footer>}

    {operation && <div role="presentation" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/45 p-3" onMouseDown={(event) => { if (event.target === event.currentTarget && !formBusy) setOperation(null); }}><section role="dialog" aria-modal="true" aria-labelledby="blood-action-title" className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-rose-700">Blood Bank</p><h2 id="blood-action-title" className="mt-1 text-xl font-semibold text-slate-950">{operation.title}</h2></div><button type="button" onClick={() => setOperation(null)} disabled={formBusy} aria-label="Close" className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100">✕</button></div>
      <form onSubmit={submitOperation} className="mt-5 space-y-4">{operation.row?.requestNumber && ['approve','reject','cancel'].includes(operationKind) ? <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 p-4 pl-6"><span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${String(operation.row.priority) === 'emergency' ? 'bg-rose-700' : String(operation.row.priority) === 'urgent' ? 'bg-amber-500' : 'bg-slate-400'}`} /><p className="text-sm text-slate-600">{String(operation.row.requestNumber)}</p><p className="text-lg font-bold text-slate-950">{String(operation.row.patientName ?? '')} <span className="font-normal text-slate-700">{String(operation.row.medicalRecordNumber ?? '')}</span> <span className="font-normal text-slate-700">· {ageText(ageInDays(operation.row.patientDateOfBirth as string | null))}</span></p><p className="text-base text-slate-800">{String(operation.row.quantityUnits ?? '')} × {humanizeLabel(String(operation.row.componentType ?? ''))} · {humanizeLabel(String(operation.row.priority ?? ''))}</p>{operation.row.reason ? <p className="mt-1 text-sm text-slate-700">{String(operation.row.reason)}</p> : null}{(() => { const warning = unusualBloodAmount(Number(operation.row?.quantityUnits ?? 0), ageInDays(operation.row?.patientDateOfBirth as string | null)); return warning ? <div role="alert" className="mt-3 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-950"><p className="font-bold">Check the amount before you approve</p><p>{warning}</p>{operation.row?.amountReason ? <p className="mt-1">Reason given: {String(operation.row.amountReason)}</p> : <p className="mt-1">No reason was given (asked before 8 Dec 2026).</p>}</div> : null; })()}</div> : null}<div className="grid gap-4 sm:grid-cols-2">{operation.fields.map((field) => field.type === 'priority' ? <fieldset key={field.name} className="sm:col-span-2"><legend className="mb-1.5 text-sm font-medium text-slate-700">{field.label}</legend><div className="grid grid-cols-3 gap-2">{(field.options ?? []).map((option) => <label key={option} className={`flex min-h-12 cursor-pointer items-center justify-center rounded-xl border-2 px-3 text-sm font-bold has-[:checked]:text-white ${PRIORITY_LOOK[option] ?? ''}`}><input type="radio" name={field.name} value={option} required={field.required} defaultChecked={option === 'routine'} className="sr-only" />{humanizeLabel(option)}</label>)}</div></fieldset> : field.name === 'expectedVersion' ? <input key={field.name} type="hidden" name={field.name} value={String(operation.row?.version ?? '')} readOnly /> : isBloodRef(field.name) ? <BloodRefField key={field.name} name={field.name} required={field.required} token={token} facilityId={facilityId} fetcher={apiFetch} patient={refPatient} onPatient={setRefPatient} /> : <label key={field.name} className={`grid gap-1.5 text-sm font-semibold text-slate-800 ${field.type === 'textarea' ? 'sm:col-span-2' : ''}`}>{field.label}{field.type === 'textarea' ? <textarea name={field.name} required={field.required} rows={3} defaultValue={field.defaultValue} className="min-h-12 rounded-xl border border-slate-300 px-3 py-2 text-base font-normal" /> : field.type === 'select' ? <select name={field.name} required={field.required} defaultValue={field.defaultValue ?? ''} className="min-h-12 w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-normal"><option value="">Select…</option>{field.options?.filter((option) => option !== '').map((option) => <option key={option} value={option}>{optionLabel(field.name, option)}</option>)}</select> : (field.type === 'date' ? <DateField name={field.name} required={field.required} defaultValue={field.defaultValue} max={field.name === 'dateOfBirth' ? hospitalToday() : undefined} /> : field.type === 'datetime-local' ? <DateTimeField name={field.name} required={field.required} defaultValue={field.defaultValue} max={PAST_ONLY.has(field.name) ? hospitalToday() : undefined} /> : <input name={field.name} type={field.type ?? 'text'} required={field.required} step={field.type === 'number' ? 'any' : undefined} defaultValue={field.name === 'expectedVersion' ? String(operation.row?.version ?? '') : field.defaultValue} className="min-h-12 rounded-xl border border-slate-300 px-3 py-2 text-base font-normal" />)}{field.help && <span className="text-xs font-normal text-slate-500">{field.help}</span>}</label>)}</div>
        {formError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{formError}</p>}
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4"><button type="button" onClick={() => setOperation(null)} disabled={formBusy} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 btn-tone btn-danger">Cancel</button><button disabled={formBusy} className="rounded-lg bg-rose-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{formBusy ? 'Saving…' : 'Save'}</button></div>
      </form></section></div>}
  </DsPage>;
}
