'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { ClinicalFormDialog, type ClinicalField } from '@/components/modules/clinical-form-dialog';
import { isActiveAllergy, matchingAllergies, type AllergyRecord } from '@/lib/allergy-check';
import { Icon } from '@/components/ui/icon';
import { isMedicationRequestEligibleForDispense } from '@/modules/medication-dispenses/medication-dispense.rules';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { useOpenFromUrl } from '@/components/ui/record-link';
import { ROUTES, DISPENSE_UNITS, optionsFor } from '@/lib/form-options';

type PharmacyTab = 'catalog' | 'orders' | 'dispenses' | 'administrations';
type Row = Record<string, unknown>;
type ApiEnvelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type PageResult = { items: Row[]; total: number; limit: number; offset: number };
type LoadState = { status: 'loading' | 'ready' | 'error'; rows: Row[]; total: number; message: string };
type DetailState = { status: 'idle' | 'loading' | 'ready' | 'error'; row: Row | null; message: string };
type DispensingOptions = { hasLinkedItem: boolean; inventoryReadable?: boolean; items: Row[]; locations: Row[]; balances: Row[] };

const pageSize = 20;
const endpoints: Record<PharmacyTab, string> = {
  catalog: '/api/v1/medications',
  orders: '/api/v1/medication-requests',
  dispenses: '/api/v1/medication-dispenses',
  administrations: '/api/v1/medication-administrations',
};
const tabMeta: Record<PharmacyTab, { label: string; description: string; read: string }> = {
  catalog: { label: 'Medication catalog', description: 'Organization medication definitions', read: 'medications.read' },
  orders: { label: 'Medication orders', description: 'Prescriptions and their lifecycle', read: 'medication_requests.read' },
  dispenses: { label: 'Dispenses', description: 'Recorded medication supply events', read: 'medication_dispenses.read' },
  administrations: { label: 'Administrations', description: 'Recorded medication administration events', read: 'medication_administrations.read' },
};

/** M4: quantity still to dispense on a prescription (null when no quantity was prescribed). */
function remainingToDispense(row: Row | null | undefined): number | null {
  const prescribed = Number(value(row, 'quantityPrescribed', 'quantity_prescribed'));
  if (!Number.isFinite(prescribed) || value(row, 'quantityPrescribed', 'quantity_prescribed') == null) return null;
  const given = Number(value(row, 'dispensedQuantity', 'dispensed_quantity') ?? 0) || 0;
  return Math.max(0, Number((prescribed - given).toFixed(3)));
}

function value(row: Row | null | undefined, ...keys: string[]): unknown {
  if (!row) return undefined;
  for (const key of keys) if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
  return undefined;
}

function text(row: Row | null | undefined, ...keys: string[]): string {
  const result = value(row, ...keys);
  return typeof result === 'string' || typeof result === 'number' ? String(result) : '';
}

function formatLabel(input: string) {
  return humanizeLabel(input, '');
}

function formatDate(input: unknown) {
  if (typeof input !== 'string' && !(input instanceof Date)) return 'Not recorded';
  const date = new Date(input);
  return Number.isNaN(date.valueOf()) ? 'Not recorded' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function asPage(data: unknown): PageResult {
  if (Array.isArray(data)) return { items: data.filter((row): row is Row => typeof row === 'object' && row !== null), total: data.length, limit: pageSize, offset: 0 };
  if (typeof data !== 'object' || data === null) throw new Error('The server returned an unexpected list response.');
  const result = data as Record<string, unknown>;
  const items = Array.isArray(result.items) ? result.items.filter((row): row is Row => typeof row === 'object' && row !== null) : [];
  const total = typeof result.total === 'number' ? result.total : items.length;
  return { items, total, limit: typeof result.limit === 'number' ? result.limit : pageSize, offset: typeof result.offset === 'number' ? result.offset : 0 };
}

async function apiRequest<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  let envelope: ApiEnvelope<T>;
  try {
    envelope = await response.json() as ApiEnvelope<T>;
  } catch {
    throw new Error('The server response could not be read.');
  }
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    throw new Error(response.status === 401
      ? 'Your session has expired. Sign in again to continue.'
      : response.status === 403
        ? 'Your account does not have permission to access this operation.'
        : envelope.error?.message || 'The pharmacy record could not be loaded.');
  }
  return envelope.data;
}

function recordTitle(tab: PharmacyTab, row: Row) {
  if (tab === 'catalog') return text(row, 'genericName', 'generic_name') || 'Medication';
  const medication = [text(row, 'medicationGenericName', 'medication_generic_name'), text(row, 'medicationStrength', 'medication_strength')].filter(Boolean).join(' ');
  if (tab === 'orders') return text(row, 'prescriptionNumber', 'prescription_number') || medication || 'Medication order';
  if (tab === 'dispenses') return medication || text(row, 'prescriptionNumber', 'prescription_number') || 'Medication dispense';
  return medication || text(row, 'prescriptionNumber', 'prescription_number') || 'Medication administration';
}

function recordSummary(tab: PharmacyTab, row: Row) {
  if (tab === 'catalog') return [text(row, 'code'), text(row, 'brandName', 'brand_name'), text(row, 'dosageForm', 'dosage_form'), getActive(row) ? 'Active' : 'Inactive'].filter(Boolean).join(' · ');
  const patient = text(row, 'patientName', 'patient_name') || 'Patient details unavailable';
  const status = text(row, 'status');
  const time = tab === 'orders'
    ? formatDate(value(row, 'authoredAt', 'authored_at'))
    : tab === 'dispenses'
      ? formatDate(value(row, 'dispensedAt', 'dispensed_at'))
      : formatDate(value(row, 'administeredAt', 'administered_at'));
  return [patient, status ? formatLabel(status) : '', time].filter(Boolean).join(' · ');
}

function getActive(row: Row) {
  return row.active !== false;
}

const detailFields: Record<PharmacyTab, [string, string[]][]> = {
  catalog: [
    ['Code', ['code']], ['Generic name', ['genericName', 'generic_name']], ['Brand name', ['brandName', 'brand_name']],
    ['Strength', ['strength']], ['Dosage form', ['dosageForm', 'dosage_form']], ['Route', ['route']],
    ['Manufacturer', ['manufacturer']], ['Controlled class', ['controlledClass', 'controlled_class']], ['Active', ['active']],
  ],
  orders: [
    ['Prescription number', ['prescriptionNumber', 'prescription_number']], ['Patient', ['patientName', 'patient_name']],
    ['Medical record number', ['medicalRecordNumber', 'medical_record_number']], ['Medication', ['medicationGenericName', 'medication_generic_name']],
    ['Brand', ['medicationBrandName', 'medication_brand_name']], ['Strength', ['medicationStrength', 'medication_strength']],
    ['Dosage form', ['medicationDosageForm', 'medication_dosage_form']], ['Status', ['status']], ['Intent', ['intent']], ['Priority', ['priority']],
    ['Dose', ['doseText', 'dose_text']], ['Dose quantity', ['doseQuantity', 'dose_quantity']], ['Dose unit', ['doseUnit', 'dose_unit']],
    ['Route', ['route']], ['Frequency', ['frequencyText', 'frequency_text']], ['Frequency per day', ['frequencyPerDay', 'frequency_per_day']],
    ['Duration (days)', ['durationDays', 'duration_days']], ['Quantity prescribed', ['quantityPrescribed', 'quantity_prescribed']], ['Dispensed so far', ['dispensedQuantity', 'dispensed_quantity']],
    ['Refills allowed', ['refillsAllowed', 'refills_allowed']], ['Start', ['startAt', 'start_at']], ['End', ['endAt', 'end_at']],
    ['As needed', ['asNeeded', 'as_needed']], ['As-needed reason', ['asNeededReason', 'as_needed_reason']],
    ['Instructions', ['instructions']], ['Clinical reason', ['reason']], ['Prescriber', ['requestedByStaffName', 'requested_by_staff_name']],
    ['Encounter', ['encounterNumber', 'encounter_number']], ['Authored', ['authoredAt', 'authored_at']],
    ['Discontinued', ['discontinuedAt', 'discontinued_at']], ['Discontinuation reason', ['discontinuationReason', 'discontinuation_reason']],
  ],
  dispenses: [
    ['Patient', ['patientName', 'patient_name']], ['Medical record number', ['medicalRecordNumber', 'medical_record_number']],
    ['Medication', ['medicationGenericName', 'medication_generic_name']], ['Brand', ['medicationBrandName', 'medication_brand_name']],
    ['Strength', ['medicationStrength', 'medication_strength']], ['Prescription number', ['prescriptionNumber', 'prescription_number']],
    ['Encounter', ['encounterNumber', 'encounter_number']], ['Quantity', ['quantity']], ['Unit', ['unit']], ['Days supply', ['daysSupply', 'days_supply']],
    ['Lot number', ['lotNumber', 'lot_number']], ['Expiry date', ['expiryDate', 'expiry_date']], ['Instructions', ['instructions']],
    ['Status', ['status']], ['Dispensed by', ['dispensedByStaffName', 'dispensed_by_staff_name']], ['Dispensed at', ['dispensedAt', 'dispensed_at']],
  ],
  administrations: [
    ['Patient', ['patientName', 'patient_name']], ['Medical record number', ['medicalRecordNumber', 'medical_record_number']],
    ['Medication', ['medicationGenericName', 'medication_generic_name']], ['Brand', ['medicationBrandName', 'medication_brand_name']],
    ['Strength', ['medicationStrength', 'medication_strength']], ['Prescription number', ['prescriptionNumber', 'prescription_number']],
    ['Encounter', ['encounterNumber', 'encounter_number']], ['Dose quantity', ['doseQuantity', 'dose_quantity']], ['Dose unit', ['doseUnit', 'dose_unit']],
    ['Route', ['route']], ['Site', ['site']], ['Status', ['status']], ['Not-given reason', ['notGivenReason', 'not_given_reason']],
    ['Note', ['note']], ['Administered by', ['administeredByStaffName', 'administered_by_staff_name']], ['Administered at', ['administeredAt', 'administered_at']],
  ],
};

export function PharmacyWorkspace({ initialTab, initialPatientId = '', initialRecordId = '' }: { initialTab: string; initialPatientId?: string; initialRecordId?: string }) {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const permissions = useMemo(() => new Set(shell?.context?.permissions ?? []), [shell?.context?.permissions]);
  const validInitialTab: PharmacyTab = initialTab === 'orders' || initialTab === 'dispenses' || initialTab === 'administrations' || initialTab === 'catalog' ? initialTab : 'catalog';
  const [activeTab, setActiveTab] = useState<PharmacyTab>(validInitialTab);
  const [page, setPage] = useState(0);
  const [patientId, setPatientId] = useState(initialPatientId);
  const [filters, setFilters] = useState({ term: '', code: '', status: '', active: '' });
  const [appliedFilters, setAppliedFilters] = useState(filters);
  const [refreshKey, setRefreshKey] = useState(0);
  const [list, setList] = useState<LoadState>({ status: 'loading', rows: [], total: 0, message: '' });
  const [selectedId, setSelectedId] = useState(initialRecordId);
  const [selectedTab, setSelectedTab] = useState<PharmacyTab>(validInitialTab);
  const [selectedRow, setSelectedRow] = useState<Row | null>(null);
  const [detail, setDetail] = useState<DetailState>({ status: initialRecordId ? 'loading' : 'idle', row: null, message: '' });
  const [detailRefreshKey, setDetailRefreshKey] = useState(0);
  const [catalogDialog, setCatalogDialog] = useState<{ mode: 'create' | 'edit'; row?: Row } | null>(null);
  const [dispenseDialog, setDispenseDialog] = useState<{ row: Row; options: DispensingOptions | null; error: string; allergies?: AllergyRecord[]; allergyError?: string; payMessage?: string } | null>(null);
  const [allowFor, setAllowFor] = useState<Row | null>(null);
  const [transitionDialog, setTransitionDialog] = useState<{ status: 'cancelled' | 'stopped'; row: Row } | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [toast, setToast] = useState('');

  const visibleTabs = useMemo(() => (Object.keys(tabMeta) as PharmacyTab[]).filter((tab) => permissions.has(tabMeta[tab].read)), [permissions]);
  const canRead = permissions.has(tabMeta[activeTab].read);
  const listPath = useMemo(() => {
    const params = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize) });
    if (activeTab === 'catalog') {
      if (appliedFilters.term) params.set('genericName', appliedFilters.term);
      if (appliedFilters.code) params.set('code', appliedFilters.code);
      if (appliedFilters.active) params.set('active', appliedFilters.active);
    } else {
      if (patientId) params.set('patientId', patientId);
      if (appliedFilters.status) params.set('status', appliedFilters.status);
      if (activeTab === 'orders' && appliedFilters.term) params.set('prescriptionNumber', appliedFilters.term);
      if (activeTab === 'dispenses' && appliedFilters.term) params.set('lotNumber', appliedFilters.term);
      if (activeTab === 'administrations' && appliedFilters.term) params.set('route', appliedFilters.term);
    }
    return `${endpoints[activeTab]}?${params.toString()}`;
  }, [activeTab, appliedFilters, page, patientId]);

  useEffect(() => {
    if (!canRead || !token) return;
    let current = true;
    apiRequest<unknown>(listPath, token)
      .then((data) => {
        const result = asPage(data);
        if (current) setList({ status: 'ready', rows: result.items, total: result.total, message: '' });
      })
      .catch((error: unknown) => {
        if (current) setList({ status: 'error', rows: [], total: 0, message: error instanceof Error ? error.message : 'This list could not be loaded.' });
      });
    return () => { current = false; };
  }, [canRead, listPath, refreshKey, token]);

  useEffect(() => {
    if (!selectedId || selectedTab !== activeTab || !permissions.has(tabMeta[selectedTab].read) || !token) return;
    let current = true;
    apiRequest<Row>(`${endpoints[selectedTab]}/${encodeURIComponent(selectedId)}`, token)
      .then((row) => {
        if (current) setDetail({ status: 'ready', row, message: '' });
      })
      .catch((error: unknown) => {
        if (current) setDetail({ status: 'error', row: null, message: error instanceof Error ? error.message : 'This record could not be loaded.' });
      });
    return () => { current = false; };
  }, [activeTab, detailRefreshKey, permissions, selectedId, selectedTab, token]);

  // Note 123: search while typing (a short pause), like the other pages; no Apply filters button.
  useEffect(() => {
    if (JSON.stringify(filters) === JSON.stringify(appliedFilters)) return;
    const timer = window.setTimeout(() => { setAppliedFilters(filters); setPage(0); setRefreshKey((current) => current + 1); }, 350);
    return () => window.clearTimeout(timer);
  }, [filters, appliedFilters]);

  // Note 125: show whether the prescription is paid, so it is clear why "Allow without payment" appears.
  const [payState, setPayState] = useState<{ id: string; state: string } | null>(null);
  function applyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setList({ status: 'loading', rows: [], total: 0, message: '' });
    setAppliedFilters(filters);
    setPage(0);
    setRefreshKey((current) => current + 1);
  }

  function changeTab(tab: PharmacyTab) {
    setActiveTab(tab);
    setPage(0);
    setSelectedId('');
    setSelectedRow(null);
    setDetail({ status: 'idle', row: null, message: '' });
    setList({ status: 'loading', rows: [], total: 0, message: '' });
    setToast('');
  }

  useOpenFromUrl((id) => {
    if (!permissions.has(tabMeta.orders.read)) return;
    setActiveTab('orders');
    setSelectedTab('orders');
    setSelectedId(id);
    setSelectedRow(null);
    setDetail({ status: 'loading', row: null, message: '' });
  });

  function openRecord(row: Row) {
    const id = text(row, 'id');
    if (!id) return;
    setSelectedTab(activeTab);
    setSelectedId(id);
    setSelectedRow(row);
    setDetail({ status: 'loading', row: null, message: '' });
  }

  async function submitCatalog(values: Record<string, string | boolean | number>) {
    if (!catalogDialog) return;
    setDialogBusy(true);
    try {
      const editing = catalogDialog.mode === 'edit';
      const id = text(catalogDialog.row, 'id');
      const path = editing ? `${endpoints.catalog}/${encodeURIComponent(id)}` : endpoints.catalog;
      const row = await apiRequest<Row>(path, token, { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(values) });
      setCatalogDialog(null);
      setSelectedId(row.id ? String(row.id) : '');
      setSelectedRow(row);
      setDetail({ status: 'ready', row, message: '' });
      setToast(editing ? 'Medication catalog item updated.' : 'Medication added to the catalog.');
      setList({ status: 'loading', rows: [], total: 0, message: '' });
      setRefreshKey((current) => current + 1);
    } finally {
      setDialogBusy(false);
    }
  }

  async function submitTransition(values: Record<string, string | boolean | number>) {
    if (!transitionDialog) return;
    setDialogBusy(true);
    try {
      const id = text(transitionDialog.row, 'id');
      const result = await apiRequest<Row>(`${endpoints.orders}/${encodeURIComponent(id)}`, token, {
        method: 'POST',
        body: JSON.stringify({ status: transitionDialog.status, discontinuationReason: values.discontinuationReason }),
      });
      setTransitionDialog(null);
      setSelectedRow(result);
      setDetail({ status: 'ready', row: result, message: '' });
      setToast(transitionDialog.status === 'cancelled' ? 'Medication order cancelled.' : 'Medication order discontinued.');
      setList({ status: 'loading', rows: [], total: 0, message: '' });
      setRefreshKey((current) => current + 1);
      setDetailRefreshKey((current) => current + 1);
    } finally {
      setDialogBusy(false);
    }
  }

  async function openDispenseDialog(row: Row) {
    const medicationId = text(row, 'medicationId', 'medication_id');
    if (!medicationId) { setToast('This order does not identify a medication.'); return; }
    setDialogBusy(true);
    setDispenseDialog({ row, options: null, error: '' });
    try {
      const patient = text(row, 'patientId', 'patient_id');
      // Allergy check before dispensing: load the patient's recorded allergies with the stock options.
      const [options, allergyResult] = await Promise.all([
        apiRequest<DispensingOptions>(`/api/v1/inventory/dispensing-options?medicationId=${encodeURIComponent(medicationId)}`, token),
        patient && permissions.has('allergies.read')
          ? apiRequest<AllergyRecord[]>(`/api/v1/patients/${encodeURIComponent(patient)}/allergies?page=1&limit=100`, token).then((list) => ({ list: Array.isArray(list) ? list : [], error: '' }), (cause: unknown) => ({ list: [] as AllergyRecord[], error: cause instanceof Error ? cause.message : 'Allergies could not be loaded.' }))
          : Promise.resolve({ list: [] as AllergyRecord[], error: 'You cannot read allergies, so check them with the prescriber.' }),
      ]);
      // Pharmacy is pay-first: tell the pharmacist before they fill in the form.
      const pay = await apiRequest<{ state: string; message?: string }>(`/api/v1/billing/prescriptions/${encodeURIComponent(text(row, 'id'))}/pay-status`, token).catch(() => null);
      setDispenseDialog({ row, options, error: '', allergies: allergyResult.list.filter(isActiveAllergy), allergyError: allergyResult.error, payMessage: pay?.state === 'not_paid' ? pay.message : undefined });
    } catch (error) {
      setDispenseDialog({ row, options: null, error: error instanceof Error ? error.message : 'Inventory availability could not be loaded.' });
    } finally { setDialogBusy(false); }
  }

  async function submitDispense(values: Record<string, string | boolean | number>) {
    if (!dispenseDialog) return;
    const row = dispenseDialog.row;
    const inventoryBacked = dispenseDialog.options?.hasLinkedItem === true;
    setDialogBusy(true);
    try {
      await apiRequest<Row>(endpoints.dispenses, token, { method: 'POST', body: JSON.stringify({
        medicationRequestId: text(row, 'id') || null,
        patientId: text(row, 'patientId', 'patient_id'),
        medicationId: text(row, 'medicationId', 'medication_id'),
        encounterId: text(row, 'encounterId', 'encounter_id') || null,
        quantity: values.quantity,
        unit: inventoryBacked ? text(dispenseDialog.options?.items.find((item) => text(item, 'id') === values.inventoryItemId) ?? {}, 'unitOfMeasure') || null : values.unit || null,
        daysSupply: values.daysSupply || null,
        inventoryItemId: values.inventoryItemId || undefined,
        inventoryLocationId: values.inventoryLocationId || undefined,
        inventoryBatchId: values.inventoryBatchId || undefined,
        fefoOverrideReason: values.fefoOverrideReason || undefined,
      }) });
      setDispenseDialog(null);
      changeTab('dispenses');
      setToast(inventoryBacked ? 'Medication dispense and stock movement recorded.' : 'Medication dispense recorded.');
      setRefreshKey((current) => current + 1);
    } finally { setDialogBusy(false); }
  }

  const record = detail.row ?? selectedRow;
  const recordId = record && activeTab === 'orders' ? text(record, 'id') : '';
  useEffect(() => {
    if (!recordId || !token) return;
    let live = true;
    apiRequest<{ state: string }>(`/api/v1/billing/prescriptions/${encodeURIComponent(recordId)}/pay-status`, token).then((s) => { if (live) setPayState({ id: recordId, state: s.state }); }, () => { if (live) setPayState({ id: recordId, state: 'unknown' }); });
    return () => { live = false; };
  }, [recordId, token]);
  const notPaid = payState?.id === recordId && payState.state === 'not_paid';
  const recordPatientId = text(record, 'patientId', 'patient_id');
  const recordEncounterId = text(record, 'encounterId', 'encounter_id');
  const status = text(record, 'status');
  const canEndOrder = selectedTab === 'orders' && (status === 'active' || status === 'on-hold');
  const currentStart = page * pageSize + 1;
  const currentEnd = Math.min((page + 1) * pageSize, list.total);

  const catalogFields: ClinicalField[] = [
    { name: 'code', label: 'Medication code', required: true },
    { name: 'genericName', label: 'Generic name', required: true },
    { name: 'brandName', label: 'Brand name' },
    { name: 'dosageForm', label: 'Dosage form' },
    { name: 'strength', label: 'Strength' },
    { name: 'route', label: 'Route', type: 'select', options: optionsFor(ROUTES, 'route') },
    { name: 'manufacturer', label: 'Manufacturer' },
    { name: 'controlledClass', label: 'Controlled class' },
    { name: 'active', label: 'Active in this organization', type: 'checkbox' },
  ];

  const allergyList = dispenseDialog?.allergies ?? [];
  const allergyMatches = dispenseDialog ? matchingAllergies(allergyList, [text(dispenseDialog.row, 'medicationGenericName', 'medication_generic_name'), text(dispenseDialog.row, 'medicationBrandName', 'medication_brand_name')]) : [];
  const allergyText = (a: AllergyRecord) => [a.substanceName, a.reactionSummary, a.criticality === 'high' ? 'HIGH RISK' : ''].filter(Boolean).join(' – ');
  const allergyNote = !dispenseDialog ? '' : dispenseDialog.allergyError
    ? `Allergies: ${dispenseDialog.allergyError}`
    : allergyMatches.length ? `ALLERGY WARNING: this patient is allergic to ${allergyMatches.map(allergyText).join('; ')}. Check with the prescriber before dispensing.`
    : allergyList.length ? `Allergies on record: ${allergyList.map(allergyText).join('; ')}.` : 'No allergies recorded for this patient.';
  const dispensingFields: ClinicalField[] = dispenseDialog?.options ? [
    ...(allergyMatches.length || dispenseDialog.allergyError ? [{ name: 'allergyConfirmed', label: allergyMatches.length ? 'I checked this allergy with the prescriber and it is safe to dispense' : 'I checked the patient’s allergies', type: 'checkbox' as const, required: true }] : []),
    { name: 'quantity', label: 'Quantity dispensed', type: 'number', required: true, min: '0.000001', step: 'any' },
    // Note 124: when the medicine is linked to a stock item, its unit is taken from that item (not typed).
    ...(dispenseDialog.options.hasLinkedItem ? [] : [{ name: 'unit', label: 'Unit', type: 'select' as const, options: optionsFor(DISPENSE_UNITS, 'unit') }]),
    { name: 'daysSupply', label: 'Days supply', type: 'number', min: '1', step: '1' },
    ...(dispenseDialog.options.hasLinkedItem ? [
      { name: 'inventoryItemId', label: 'Inventory item', type: 'select' as const, required: true, options: dispenseDialog.options.items.map((item) => ({ value: text(item, 'id'), label: `${text(item, 'name')} · ${text(item, 'unitOfMeasure')}` })) },
      { name: 'inventoryLocationId', label: 'Dispensing location', type: 'select' as const, required: true, options: dispenseDialog.options.locations.map((location) => ({ value: text(location, 'id'), label: `${text(location, 'facilityName')} · ${text(location, 'name')}` })) },
      { name: 'inventoryBatchId', label: 'Batch', type: 'select' as const, help: 'Oldest expiry first: give the batch that expires soonest, unless you write why not below.', options: (values: Record<string, string | boolean>) => dispenseDialog.options?.balances.filter((balance) => text(balance, 'itemId') === values.inventoryItemId && text(balance, 'inventoryLocationId') === values.inventoryLocationId && balance.expired !== true).map((balance) => ({ value: text(balance, 'batchId'), label: `${text(balance, 'batchNumber') || text(balance, 'lotNumber') || 'Unbatched'} · available ${text(balance, 'availableQuantity')} · exp ${text(balance, 'expiryDate') || 'not tracked'}` })) ?? [] },
      { name: 'fefoOverrideReason', label: 'Why not the oldest expiry first? (only if you chose a later batch)', type: 'textarea' as const, help: 'Needed only when you choose a batch that expires later than another one in stock.' },
    ] : []),
  ] : [];

  async function submitAllow(reason: string) {
    if (!allowFor) return;
    try {
      await apiRequest('/api/v1/billing/clearances', token, { method: 'POST', body: JSON.stringify({ entityType: 'medication_request', entityId: text(allowFor, 'id'), reason: reason.trim() }) });
      setToast('This prescription may be dispensed without payment. The reason is recorded.'); setAllowFor(null);
    } catch (error) { setToast(error instanceof Error ? error.message : 'Could not allow dispensing without payment.'); }
  }

  return <DsPage area="clinical" className="mx-auto max-w-7xl space-y-5 p-4 pb-12 sm:p-6 lg:p-8">
    <DsPageHeader title="Pharmacy & Medication Management" description="Manage the organization medication catalog and review patient orders, dispenses, and administrations from the existing clinical records." icon="medication" actions={<><div className="flex flex-wrap gap-2">
        {permissions.has('medication_requests.create') && permissions.has('patients.read') && <Link href="/clinical" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800"><Icon name="plus" size={16}/>New medication order</Link>}
        {permissions.has('patients.read') && <Link href="/patients" className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Find a patient</Link>}
        {permissions.has('inventory_items.read') && <Link href="/pharmacy?tab=inventory" className="inline-flex min-h-10 items-center rounded-lg border border-blue-300 px-3.5 text-sm font-semibold text-blue-800 hover:bg-blue-50">Inventory &amp; requisitions</Link>}
      </div></>} />

    <nav aria-label="Pharmacy resources" className="flex gap-2 overflow-x-auto border-b border-slate-200 pb-2">
      {visibleTabs.map((tab) => <button key={tab} type="button" onClick={() => changeTab(tab)} aria-current={activeTab === tab ? 'page' : undefined} className={`shrink-0 rounded-lg px-3.5 py-2.5 text-sm font-semibold transition-colors ${activeTab === tab ? 'bg-blue-50 text-blue-900 ring-1 ring-blue-200' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}>
        {tabMeta[tab].label}
      </button>)}
    </nav>

    {toast && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">{toast}</p>}

    {!token ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-5" role="status"><h2 className="font-semibold text-amber-950">Sign in to use Pharmacy</h2><p className="mt-1 text-sm text-amber-900">Your session is not available. Sign in again to load medication records.</p></section> : !canRead ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-5" role="status"><h2 className="font-semibold text-amber-950">Read access is unavailable</h2><p className="mt-1 text-sm text-amber-900">Your account does not have permission to view this medication section.</p></section> : <>
      <form onSubmit={applyFilters} className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-end">
        <div className="min-w-0 flex-1">
          <label htmlFor="pharmacy-search" className="text-sm font-semibold text-slate-700">{activeTab === 'catalog' ? 'Search generic name' : activeTab === 'orders' ? 'Prescription number or patient' : activeTab === 'dispenses' ? 'Lot number or patient' : 'Route'}</label>
          <input id="pharmacy-search" value={filters.term} onChange={(event) => setFilters((current) => ({ ...current, term: event.target.value }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" placeholder={activeTab === 'catalog' ? 'Search the medication catalog' : activeTab === 'orders' || activeTab === 'dispenses' ? 'Patient name, phone digits, MRN or number' : 'Filter records'} />
        </div>
        {activeTab === 'catalog' ? <>
          <div className="min-w-0 flex-1">
            <label htmlFor="pharmacy-code" className="text-sm font-semibold text-slate-700">Catalog code</label>
            <input id="pharmacy-code" value={filters.code} onChange={(event) => setFilters((current) => ({ ...current, code: event.target.value }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" placeholder="Code contains" />
          </div>
          <label className="block text-sm font-semibold text-slate-700">Availability
            <select value={filters.active} onChange={(event) => setFilters((current) => ({ ...current, active: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900">
              <option value="">All catalog items</option><option value="true">Active</option><option value="false">Inactive</option>
            </select>
          </label>
        </> : <div className="min-w-0 flex-1">
          <label htmlFor="pharmacy-status" className="text-sm font-semibold text-slate-700">Status</label>
          <input id="pharmacy-status" value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" placeholder="Exact stored status" />
        </div>}

        {patientId && <button type="button" onClick={() => { setPatientId(''); setPage(0); setList({ status: 'loading', rows: [], total: 0, message: '' }); }} className="min-h-10 rounded-lg px-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 btn-tone btn-secondary">Clear patient filter</button>}
      </form>

      <section className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,0.8fr)]">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
            <div><h2 className="font-semibold text-slate-950">{tabMeta[activeTab].label}</h2><p className="mt-0.5 text-xs text-slate-500">{tabMeta[activeTab].description}</p></div>
            {activeTab === 'catalog' && permissions.has('medications.create') && <button type="button" onClick={() => setCatalogDialog({ mode: 'create' })} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm"><Icon name="plus" size={15}/>Add medication</button>}
            {activeTab === 'orders' && permissions.has('medication_requests.create') && permissions.has('patients.read') && <Link href="/clinical" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-300 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-50"><Icon name="plus" size={15}/>New order</Link>}
          </div>
          {list.status === 'loading' ? <div className="space-y-3 p-5" aria-label={`Loading ${tabMeta[activeTab].label}`}><div className="h-4 w-2/3 animate-pulse rounded bg-slate-100"/><div className="h-12 rounded bg-slate-50"/><div className="h-12 rounded bg-slate-50"/><div className="h-12 rounded bg-slate-50"/></div>
            : list.status === 'error' ? <div className="m-4 rounded-lg border border-rose-200 bg-rose-50 p-4" role="alert"><p className="text-sm text-rose-900">{list.message}</p><button type="button" onClick={() => { setList({ status: 'loading', rows: [], total: 0, message: '' }); setRefreshKey((current) => current + 1); }} className="mt-2 text-sm font-semibold text-rose-900 underline">Try again</button></div>
              : list.rows.length === 0 ? <div className="px-5 py-12 text-center"><p className="text-sm font-semibold text-slate-800">No {tabMeta[activeTab].label.toLowerCase()} found</p><p className="mt-1 text-sm text-slate-500">Try another filter or check again after records are added.</p></div>
                : <ul className="divide-y divide-slate-100">{list.rows.map((row, index) => {
                  const id = text(row, 'id') || String(index);
                  const selected = selectedId === id && selectedTab === activeTab;
                  return <li key={id}><button type="button" onClick={() => openRecord(row)} aria-pressed={selected} className={`flex min-h-[76px] w-full items-start justify-between gap-4 px-4 py-3 text-left transition-colors sm:px-5 ${selected ? 'bg-blue-50' : 'hover:bg-slate-50'}`}>
                    <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-900">{recordTitle(activeTab, row)}</span><span className="mt-1 block truncate text-xs leading-5 text-slate-600">{recordSummary(activeTab, row)}</span></span>
                    <span className="mt-1 shrink-0 text-slate-400" aria-hidden="true"><Icon name="chevron" size={16}/></span>
                  </button></li>;
                })}</ul>}
          {list.status === 'ready' && list.total > pageSize && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 sm:px-5"><p className="text-xs text-slate-500">Showing {currentStart}–{currentEnd} of {list.total}</p><div className="flex gap-2"><button type="button" disabled={page === 0} onClick={() => { setPage((current) => Math.max(0, current - 1)); setList({ status: 'loading', rows: [], total: 0, message: '' }); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Previous</button><button type="button" disabled={currentEnd >= list.total} onClick={() => { setPage((current) => current + 1); setList({ status: 'loading', rows: [], total: 0, message: '' }); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-40 btn-tone btn-secondary">Next</button></div></div>}
        </div>

        <aside className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-live="polite">
          <RevealMarker openKey={selectedId}/>{!selectedId || selectedTab !== activeTab ? <div className="flex min-h-48 flex-col items-start justify-center"><p className="text-sm font-semibold text-slate-800">Select a record</p><p className="mt-1 text-sm text-slate-500">The selected record’s clinical details and available actions will appear here.</p></div>
            : detail.status === 'loading' ? <div className="space-y-3 py-5" aria-label="Loading medication details"><div className="h-5 w-2/3 animate-pulse rounded bg-slate-100"/><div className="h-4 w-full animate-pulse rounded bg-slate-50"/><div className="h-4 w-3/4 animate-pulse rounded bg-slate-50"/></div>
              : detail.status === 'error' ? <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4"><p className="text-sm text-rose-900">{detail.message}</p><button type="button" onClick={() => { setDetail({ status: 'loading', row: null, message: '' }); setDetailRefreshKey((current) => current + 1); }} className="mt-2 text-sm font-semibold text-rose-900 underline">Retry</button></div>
                : record ? <>
                  <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4"><div className="min-w-0"><p className="text-xs font-semibold text-blue-800">{tabMeta[activeTab].label}</p><h2 className="mt-1 break-words text-lg font-semibold text-slate-950">{recordTitle(activeTab, record)}</h2></div>
                    {activeTab === 'catalog' && permissions.has('medications.update') && <button type="button" onClick={() => setCatalogDialog({ mode: 'edit', row: record })} className="min-h-9 shrink-0 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-view">Edit</button>}
                  </div>
                  <dl className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2">{detailFields[activeTab].map(([label, keys]) => {
                    const raw = value(record, ...keys);
                    if (raw === undefined) return null;
                    const shown = typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : keys.some((key) => /At$|_at$/.test(key)) ? formatDate(raw) : label === 'Status' || label === 'Intent' || label === 'Priority' ? formatLabel(String(raw)) : String(raw);
                    return <div key={label} className="min-w-0"><dt className="text-sm font-semibold text-slate-700">{label}</dt><dd className="mt-1 break-words text-sm text-slate-800">{shown}</dd></div>;
                  })}</dl>
                  {recordPatientId && <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                    {permissions.has('patients.read') && <Link href={`/patients/${encodeURIComponent(recordPatientId)}`} className="min-h-9 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Patient profile</Link>}
                    {permissions.has('patients.read') && <Link href={`/clinical/${encodeURIComponent(recordPatientId)}`} className="min-h-9 rounded-lg border border-blue-300 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-50">Clinical record</Link>}
                    {recordEncounterId && permissions.has('admissions.read') && <Link href={`/admissions?encounterId=${encodeURIComponent(recordEncounterId)}`} className="min-h-9 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Admissions</Link>}
                  </div>}
                  {activeTab === 'orders' && <div className="mt-4 flex flex-wrap gap-2">{value(record, 'status') === 'completed' && <span className="rounded-full bg-emerald-700 px-3 py-1 text-xs font-bold text-white">Fully dispensed</span>}{notPaid && value(record, 'status') !== 'completed' && <span className="rounded-full bg-amber-200 px-3 py-1 text-xs font-bold text-amber-950">Not paid</span>}</div>}
                  {activeTab === 'orders' && permissions.has('medication_dispenses.create') && isMedicationRequestEligibleForDispense({ status: value(record, 'status'), intent: value(record, 'intent') }) && <div className="mt-4 border-t border-slate-100 pt-4"><button type="button" onClick={() => void openDispenseDialog(record)} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">Record dispense</button></div>}
                  {activeTab === 'orders' && notPaid && isMedicationRequestEligibleForDispense({ status: value(record, 'status'), intent: value(record, 'intent') }) && <div className="mt-2"><button type="button" onClick={() => setAllowFor(record)} className="min-h-9 rounded-lg px-3 text-xs btn-tone btn-warn">Allow without payment</button></div>}
                  {activeTab === 'orders' && canEndOrder && (permissions.has('medication_requests.cancel') || permissions.has('medication_requests.discontinue')) && <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                    {permissions.has('medication_requests.cancel') && <button type="button" onClick={() => setTransitionDialog({ status: 'cancelled', row: record })} className="min-h-9 rounded-lg border border-amber-300 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-50 btn-tone btn-danger">Cancel order</button>}
                    {permissions.has('medication_requests.discontinue') && <button type="button" onClick={() => setTransitionDialog({ status: 'stopped', row: record })} className="min-h-9 rounded-lg border border-rose-300 px-3 text-xs font-semibold text-rose-800 hover:bg-rose-50 btn-tone btn-danger">Discontinue order</button>}
                  </div>}
                  {permissions.has('audit.read') && <div className="mt-4 border-t border-slate-100 pt-3"><Link href={`/audit?entityType=${encodeURIComponent(activeTab === 'catalog' ? 'medications' : activeTab === 'orders' ? 'medication_requests' : activeTab === 'dispenses' ? 'medication_dispenses' : 'medication_administrations')}&q=${encodeURIComponent(text(record, 'id'))}`} className="text-xs font-semibold text-blue-800 hover:underline">View related audit activity</Link></div>}
                </> : <p className="py-8 text-sm text-slate-500">Select a record to view details.</p>}
        </aside>
      </section>
    </>}

    {catalogDialog && <ClinicalFormDialog
      title={catalogDialog.mode === 'create' ? 'Add medication to catalog' : 'Update medication catalog item'}
      description="This item is saved to the current organization’s medication catalog."
      fields={catalogFields}
      initialValues={catalogDialog.row ?? { active: true }}
      submitLabel={catalogDialog.mode === 'create' ? 'Add medication' : 'Save changes'}
      busy={dialogBusy}
      onClose={() => setCatalogDialog(null)}
      onSubmit={submitCatalog}
    />}
    {transitionDialog && <ClinicalFormDialog
      title={transitionDialog.status === 'cancelled' ? 'Cancel medication order' : 'Discontinue medication order'}
      description="Give a reason. Your name is recorded with it."
      fields={[{ name: 'discontinuationReason', label: 'Reason', type: 'textarea', required: true }]}
      submitLabel={transitionDialog.status === 'cancelled' ? 'Cancel order' : 'Discontinue order'}
      busy={dialogBusy}
      onClose={() => setTransitionDialog(null)}
      onSubmit={submitTransition}
    />}
    {dispenseDialog && !dispenseDialog.options && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-3 sm:p-6"><section role="dialog" aria-modal="true" className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl"><h2 className="text-lg font-semibold text-slate-950">Record medication dispense</h2>{dispenseDialog.error ? <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{dispenseDialog.error}</p> : <p className="mt-3 text-sm text-slate-600">Loading linked inventory and available stock…</p>}<div className="mt-4 flex justify-end"><button type="button" onClick={() => setDispenseDialog(null)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold btn-tone btn-secondary">Close</button></div></section></div>}
    {dispenseDialog?.options && dispenseDialog.options.hasLinkedItem && dispenseDialog.options.inventoryReadable === false && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-3 sm:p-6"><section role="dialog" aria-modal="true" className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl"><h2 className="text-lg font-semibold text-slate-950">Inventory access required</h2><p className="mt-2 text-sm text-slate-600">This medication is linked to stock. Your account can record medication dispenses, but inventory read access is required to select a location and batch.</p><div className="mt-4 flex justify-end"><button type="button" onClick={() => setDispenseDialog(null)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold btn-tone btn-secondary">Close</button></div></section></div>}
    {dispenseDialog?.options && dispenseDialog.options.hasLinkedItem && dispenseDialog.options.inventoryReadable !== false && dispenseDialog.options.items.length === 0 && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-3 sm:p-6"><section role="dialog" aria-modal="true" className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl"><h2 className="text-lg font-semibold text-slate-950">Inventory link is inactive</h2><p className="mt-2 text-sm text-slate-600">This medication is linked to inventory, but it has no active inventory item. Activate an item before dispensing.</p><div className="mt-4 flex justify-end"><button type="button" onClick={() => setDispenseDialog(null)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold btn-tone btn-secondary">Close</button></div></section></div>}
    {dispenseDialog?.options && (!dispenseDialog.options.hasLinkedItem || (dispenseDialog.options.inventoryReadable !== false && dispenseDialog.options.items.length > 0)) && <ClinicalFormDialog
      title="Record medication dispense"
      alert={[dispenseDialog.payMessage ? `NOT PAID: ${dispenseDialog.payMessage}` : '', allergyMatches.length || dispenseDialog.allergyError ? allergyNote : ''].filter(Boolean).join(' ') || undefined}
      description={`${allergyMatches.length || dispenseDialog.allergyError ? '' : `${allergyNote} `}${dispenseDialog.options.hasLinkedItem ? 'Stock is taken from the chosen batch when you save.' : 'This medicine is not linked to stock, so no stock is taken.'}${remainingToDispense(dispenseDialog.row) !== null && Number(value(dispenseDialog.row, 'dispensedQuantity', 'dispensed_quantity') ?? 0) > 0 ? ` Already dispensed: ${value(dispenseDialog.row, 'dispensedQuantity', 'dispensed_quantity')} of ${value(dispenseDialog.row, 'quantityPrescribed', 'quantity_prescribed')}; ${remainingToDispense(dispenseDialog.row)} left. You can give part now and the rest later.` : remainingToDispense(dispenseDialog.row) !== null ? ' You can give part now and the rest later.' : ''}`}
      fields={dispensingFields}
      initialValues={{ quantity: remainingToDispense(dispenseDialog.row) ?? value(dispenseDialog.row, 'quantityPrescribed', 'quantity_prescribed') ?? '', unit: value(dispenseDialog.row, 'doseUnit', 'dose_unit') ?? '' }}
      submitLabel="Record dispense"
      busy={dialogBusy}
      onClose={() => setDispenseDialog(null)}
      onSubmit={submitDispense}
    />}
    {allowFor && <ClinicalFormDialog title="Allow without payment" description="Only the prescribing doctor, the department head or an administrator can allow this. The reason is recorded."
      fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]} submitLabel="Allow" onClose={() => setAllowFor(null)}
      onSubmit={async (values) => { await submitAllow(String(values.reason ?? '')); }} />}
  </DsPage>;
}
