'use client';
import { DsBadge, DsButton, DsDetailGrid, DsDrawer, DsEmpty, DsFilterBar, DsListRow, DsPage, DsPageHeader, DsStatusBadge, type DsRail } from '@/components/ui/ds';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { ClinicalFormDialog, type ClinicalField } from '@/components/modules/clinical-form-dialog';
import { isActiveAllergy, matchingAllergies, type AllergyRecord } from '@/lib/allergy-check';
import { Icon } from '@/components/ui/icon';
import { isMedicationRequestEligibleForDispense } from '@/modules/medication-dispenses/medication-dispense.rules';
import { humanizeLabel } from '@/lib/labels';
import { formatMrn } from '@/lib/mrn';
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

function getActive(row: Row) {
  return row.active !== false;
}

// Stored values differ per list, so each tab offers the statuses it really has.
const statusOptions: Record<Exclude<PharmacyTab, 'catalog'>, [string, string][]> = {
  orders: [['active', 'Active'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['on-hold', 'On hold']],
  dispenses: [['active', 'Active'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['on-hold', 'On hold']],
  administrations: [['completed', 'Completed'], ['cancelled', 'Cancelled'], ['held', 'On hold'], ['partial', 'Partial'], ['not_given', 'Not given'], ['refused', 'Refused']],
};

const medicineName = (row: Row) => [text(row, 'medicationGenericName', 'medication_generic_name'), text(row, 'medicationStrength', 'medication_strength')].filter(Boolean).join(' ') || 'Medication';
const patientNameOf = (row: Row) => text(row, 'patientName', 'patient_name') || 'Patient details unavailable';
const amount = (row: Row, quantity: string[], unit: string[]) => [text(row, ...quantity), text(row, ...unit)].filter(Boolean).join(' ');
const canDispense = (row: Row) => isMedicationRequestEligibleForDispense({ status: value(row, 'status'), intent: value(row, 'intent') });

function rail(row: Row, notPaid: boolean): DsRail {
  const status = text(row, 'status');
  if (status === 'completed') return 'good';
  if (notPaid || status === 'on-hold' || status === 'held' || status === 'partial') return 'warn';
  if (status === 'refused' || status === 'not_given') return 'bad';
  return status === 'active' ? 'info' : 'neutral';
}

/** "6 of 10 given" with a small bar. Nothing when no quantity was prescribed. */
function GivenProgress({ row }: { row: Row }) {
  const prescribed = Number(value(row, 'quantityPrescribed', 'quantity_prescribed'));
  if (!(prescribed > 0)) return null;
  const given = Number(value(row, 'dispensedQuantity', 'dispensed_quantity') ?? 0) || 0;
  return <span className="inline-flex items-center gap-2 align-middle">{Number(given.toFixed(3))} of {Number(prescribed.toFixed(3))} given<progress className="h-1.5 w-20 accent-emerald-700" max={prescribed} value={Math.min(given, prescribed)} aria-label="Quantity given" /></span>;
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
  const [codeText, setCodeText] = useState('');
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
      if (filters.term) params.set('genericName', filters.term);
      if (filters.code) params.set('code', filters.code);
      if (filters.active) params.set('active', filters.active);
    } else {
      if (patientId) params.set('patientId', patientId);
      if (filters.status) params.set('status', filters.status);
      if (activeTab === 'orders' && filters.term) params.set('prescriptionNumber', filters.term);
      if (activeTab === 'dispenses' && filters.term) params.set('lotNumber', filters.term);
      if (activeTab === 'administrations' && filters.term) params.set('route', filters.term);
    }
    return `${endpoints[activeTab]}?${params.toString()}`;
  }, [activeTab, filters, page, patientId]);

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

  // Note 125: show whether the prescription is paid, so it is clear why "Allow without payment" appears.
  const [payStates, setPayStates] = useState<Record<string, string>>({});
  function updateFilters(patch: Partial<typeof filters>) {
    setList({ status: 'loading', rows: [], total: 0, message: '' });
    setFilters((current) => ({ ...current, ...patch }));
    setPage(0);
    setRefreshKey((current) => current + 1);
  }

  function clearFilters() {
    setCodeText('');
    setPatientId('');
    updateFilters({ term: '', code: '', status: '', active: '' });
  }

  // The catalog code box also filters while typing.
  useEffect(() => {
    if (codeText === filters.code) return;
    const timer = window.setTimeout(() => {
      setList({ status: 'loading', rows: [], total: 0, message: '' });
      setFilters((current) => ({ ...current, code: codeText }));
      setPage(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [codeText, filters.code]);

  function closeRecord() {
    setSelectedId('');
    setSelectedRow(null);
    setDetail({ status: 'idle', row: null, message: '' });
  }

  function changeTab(tab: PharmacyTab) {
    setActiveTab(tab);
    setPage(0);
    setCodeText('');
    setFilters({ term: '', code: '', status: '', active: '' });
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
  // Pay status of every order that can still be dispensed (rows on screen and the open one).
  const payIds = activeTab === 'orders' && permissions.has('medication_dispenses.read')
    ? [...new Set([...list.rows, ...(record && selectedTab === 'orders' ? [record] : [])].filter(canDispense).map((row) => text(row, 'id')).filter(Boolean))].join(',')
    : '';
  useEffect(() => {
    if (!payIds || !token) return;
    let live = true;
    const queue = payIds.split(',');
    // Four at a time: each check also refreshes the patient's charges.
    const next = async () => {
      for (let id = queue.shift(); id && live; id = queue.shift()) {
        const state = await apiRequest<{ state: string }>(`/api/v1/billing/prescriptions/${encodeURIComponent(id)}/pay-status`, token).then((r) => r.state, () => 'unknown');
        if (live) setPayStates((current) => ({ ...current, [id as string]: state }));
      }
    };
    void Promise.all([next(), next(), next(), next()]);
    return () => { live = false; };
  }, [payIds, token]);
  const isNotPaid = (row: Row) => canDispense(row) && payStates[text(row, 'id')] === 'not_paid';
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
      setPayStates((current) => ({ ...current, [text(allowFor, 'id')]: 'ok' }));
      setToast('This prescription may be dispensed without payment. The reason is recorded.'); setAllowFor(null);
    } catch (error) { setToast(error instanceof Error ? error.message : 'Could not allow dispensing without payment.'); }
  }

  const mayDispense = permissions.has('medication_dispenses.create');
  const dialogOpen = Boolean(catalogDialog || transitionDialog || dispenseDialog || allowFor);
  const drawerOpen = Boolean(selectedId) && selectedTab === activeTab && canRead && Boolean(token) && !dialogOpen;
  const orderActions = (row: Row) => activeTab === 'orders' && canDispense(row) && (mayDispense || isNotPaid(row)) ? <div className="flex flex-wrap justify-end gap-2">
    {mayDispense && <DsButton size="sm" onClick={() => void openDispenseDialog(row)}>Record dispense</DsButton>}
    {isNotPaid(row) && <DsButton size="sm" variant="secondary" onClick={() => setAllowFor(row)}>Allow without payment</DsButton>}
  </div> : null;

  function listRow(row: Row, index: number) {
    const id = text(row, 'id') || String(index);
    const open = () => openRecord(row);
    if (activeTab === 'catalog') return <DsListRow key={id} tone={getActive(row) ? 'good' : 'neutral'} onOpen={open} title={recordTitle('catalog', row)}
      badge={<DsBadge tone={getActive(row) ? 'good' : 'neutral'}>{getActive(row) ? 'Active' : 'Switched off'}</DsBadge>}
      meta={[text(row, 'code'), text(row, 'dosageForm', 'dosage_form'), text(row, 'strength')]} />;
    if (activeTab === 'orders') return <DsListRow key={id} tone={rail(row, isNotPaid(row))} onOpen={open}
      title={[text(row, 'prescriptionNumber', 'prescription_number') || 'Medication order', patientNameOf(row), formatMrn(value(row, 'medicalRecordNumber', 'medical_record_number'))].join(' · ')}
      badge={<><DsStatusBadge status={text(row, 'status')} />{(text(row, 'status') === 'completed' || remainingToDispense(row) === 0) && <DsBadge tone="good">Fully dispensed</DsBadge>}{isNotPaid(row) && <DsBadge tone="warn">Not paid</DsBadge>}</>}
      meta={[medicineName(row), text(row, 'doseText', 'dose_text') || amount(row, ['doseQuantity', 'dose_quantity'], ['doseUnit', 'dose_unit']), Number(value(row, 'quantityPrescribed', 'quantity_prescribed')) > 0 ? <GivenProgress row={row} /> : null]}
      action={orderActions(row)} />;
    const dispensed = activeTab === 'dispenses';
    return <DsListRow key={id} tone={rail(row, false)} onOpen={open} title={`${medicineName(row)} · ${patientNameOf(row)}`}
      badge={text(row, 'status') ? <DsStatusBadge status={text(row, 'status')} /> : null}
      meta={[dispensed ? amount(row, ['quantity'], ['unit']) : amount(row, ['doseQuantity', 'dose_quantity'], ['doseUnit', 'dose_unit']),
        formatDate(dispensed ? value(row, 'dispensedAt', 'dispensed_at') : value(row, 'administeredAt', 'administered_at')),
        dispensed ? text(row, 'dispensedByStaffName', 'dispensed_by_staff_name') : text(row, 'administeredByStaffName', 'administered_by_staff_name')]} />;
  }

  const linkClass = 'ds-btn ds-btn-secondary ds-btn-sm';
  return <DsPage area="clinical" className="space-y-5">
    <DsPageHeader title="Pharmacy & Medication Management" description="Manage the organization medication catalog and review patient orders, dispenses, and administrations from the existing clinical records." icon="medication" actions={<><div className="flex flex-wrap gap-2">
        {activeTab === 'catalog' && permissions.has('medications.create') && <button type="button" onClick={() => setCatalogDialog({ mode: 'create' })} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white"><Icon name="plus" size={16}/>Add medication</button>}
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
      <DsFilterBar key={activeTab} search={filters.term} onSearch={(term) => updateFilters({ term })}
        searchLabel={activeTab === 'catalog' ? 'Search generic name' : activeTab === 'orders' ? 'Prescription number or patient' : activeTab === 'dispenses' ? 'Lot number or patient' : 'Route'}
        placeholder={activeTab === 'catalog' ? 'Search the medication catalog' : activeTab === 'administrations' ? 'Filter by route' : 'Patient name, phone digits, MRN or number'}
        count={list.status === 'ready' ? list.total : undefined} onClear={clearFilters}>
        {activeTab === 'catalog' ? <>
          <label className="ds-field"><span>Catalog code</span><input className="ds-input" value={codeText} onChange={(event) => setCodeText(event.target.value)} placeholder="Code contains" /></label>
          <label className="ds-field"><span>Availability</span><select className="ds-select" value={filters.active} onChange={(event) => updateFilters({ active: event.target.value })}><option value="">All catalog items</option><option value="true">Active</option><option value="false">Switched off</option></select></label>
        </> : <label className="ds-field"><span>Status</span><select className="ds-select" value={filters.status} onChange={(event) => updateFilters({ status: event.target.value })}><option value="">All statuses</option>{statusOptions[activeTab].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
      </DsFilterBar>

      <section aria-label={tabMeta[activeTab].label} className="grid gap-2">
        {list.status === 'loading' ? <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5" aria-label={`Loading ${tabMeta[activeTab].label}`}><div className="h-4 w-2/3 animate-pulse rounded bg-slate-100"/><div className="h-12 rounded bg-slate-50"/><div className="h-12 rounded bg-slate-50"/></div>
          : list.status === 'error' ? <div className="rounded-lg border border-rose-200 bg-rose-50 p-4" role="alert"><p className="text-sm text-rose-900">{list.message}</p><button type="button" onClick={() => { setList({ status: 'loading', rows: [], total: 0, message: '' }); setRefreshKey((current) => current + 1); }} className="mt-2 text-sm font-semibold text-rose-900 underline">Try again</button></div>
            : list.rows.length === 0 ? <div className="rounded-xl border border-slate-200 bg-white"><DsEmpty title={`No ${tabMeta[activeTab].label.toLowerCase()} found`}>Try another filter or check again after records are added.</DsEmpty></div>
              : list.rows.map(listRow)}
        {list.status === 'ready' && list.total > pageSize && <div className="flex flex-wrap items-center justify-between gap-3 py-2"><p className="text-sm text-slate-600">Showing {currentStart}–{currentEnd} of {list.total}</p><div className="flex gap-2"><DsButton size="sm" variant="secondary" disabled={page === 0} onClick={() => { setPage((current) => Math.max(0, current - 1)); setList({ status: 'loading', rows: [], total: 0, message: '' }); }}>Previous</DsButton><DsButton size="sm" variant="secondary" disabled={currentEnd >= list.total} onClick={() => { setPage((current) => current + 1); setList({ status: 'loading', rows: [], total: 0, message: '' }); }}>Next</DsButton></div></div>}
      </section>
    </>}

    {drawerOpen && <DsDrawer title={record ? recordTitle(activeTab, record) : tabMeta[activeTab].label} subtitle={tabMeta[activeTab].label} onClose={closeRecord}
      footer={detail.status === 'ready' && record ? <>
        {activeTab === 'catalog' && permissions.has('medications.update') && <DsButton size="sm" onClick={() => setCatalogDialog({ mode: 'edit', row: record })}>Edit</DsButton>}
        {activeTab === 'orders' && canEndOrder && permissions.has('medication_requests.cancel') && <DsButton size="sm" variant="secondary" onClick={() => setTransitionDialog({ status: 'cancelled', row: record })}>Cancel order</DsButton>}
        {activeTab === 'orders' && canEndOrder && permissions.has('medication_requests.discontinue') && <DsButton size="sm" variant="danger" onClick={() => setTransitionDialog({ status: 'stopped', row: record })}>Discontinue order</DsButton>}
        {orderActions(record)}
      </> : undefined}>
      {detail.status === 'loading' ? <div className="space-y-3" aria-label="Loading medication details"><div className="h-5 w-2/3 animate-pulse rounded bg-slate-100"/><div className="h-4 w-full animate-pulse rounded bg-slate-50"/></div>
        : detail.status === 'error' ? <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4"><p className="text-sm text-rose-900">{detail.message}</p><button type="button" onClick={() => { setDetail({ status: 'loading', row: null, message: '' }); setDetailRefreshKey((current) => current + 1); }} className="mt-2 text-sm font-semibold text-rose-900 underline">Retry</button></div>
          : record && <div className="space-y-5">
            {activeTab === 'orders' && <div className="flex flex-wrap gap-2">{text(record, 'status') === 'completed' && <DsBadge tone="good">Fully dispensed</DsBadge>}{isNotPaid(record) && <DsBadge tone="warn">Not paid</DsBadge>}</div>}
            <DsDetailGrid items={detailFields[activeTab].flatMap(([label, keys]) => {
              const raw = value(record, ...keys);
              if (raw === undefined) return [];
              const shown = label === 'Medical record number' ? formatMrn(raw) : typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : keys.some((key) => /At$|_at$/.test(key)) ? formatDate(raw) : label === 'Status' || label === 'Intent' || label === 'Priority' ? formatLabel(String(raw)) : String(raw);
              return [{ label, value: shown }];
            })} />
            {recordPatientId && <div className="flex flex-wrap gap-2">
              {permissions.has('patients.read') && <Link href={`/patients/${encodeURIComponent(recordPatientId)}`} className={linkClass}>Patient profile</Link>}
              {permissions.has('patients.read') && <Link href={`/clinical/${encodeURIComponent(recordPatientId)}`} className={linkClass}>Clinical record</Link>}
              {recordEncounterId && permissions.has('admissions.read') && <Link href={`/admissions?encounterId=${encodeURIComponent(recordEncounterId)}`} className={linkClass}>Admissions</Link>}
            </div>}
            {permissions.has('audit.read') && <Link href={`/audit?entityType=${encodeURIComponent(activeTab === 'catalog' ? 'medications' : activeTab === 'orders' ? 'medication_requests' : activeTab === 'dispenses' ? 'medication_dispenses' : 'medication_administrations')}&q=${encodeURIComponent(text(record, 'id'))}`} className="text-sm font-semibold text-blue-800 hover:underline">View related audit activity</Link>}
          </div>}
    </DsDrawer>}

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
