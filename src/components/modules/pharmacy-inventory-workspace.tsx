'use client';
import { DsBadge, DsButton, DsDetailGrid, DsDrawer, DsEmpty, DsFilterBar, DsFlow, DsListRow, DsPage, DsPageHeader, DsStatusBadge, type DsRail } from '@/components/ui/ds';
import { DateField } from '@/components/ui/date-field';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { ClinicalFormDialog, type ClinicalField, type ClinicalOption } from '@/components/modules/clinical-form-dialog';
import { humanizeLabel } from '@/lib/labels';
import { INVENTORY_CATEGORIES, UNITS_OF_MEASURE, optionsFor } from '@/lib/form-options';

type Row = Record<string, unknown>;
type Tab = 'items' | 'locations' | 'batches' | 'balances' | 'requisitions' | 'transactions';
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type PageData = { items: Row[]; total: number };
type Lookups = Record<string, Row[]>;
type Dialog = { kind: 'item' | 'location' | 'batch' | 'stock'; row?: Row; operation?: 'receive' | 'adjust' | 'transfer' };
type RequisitionAction = 'approve' | 'fulfill' | 'reject' | 'cancel';

const tabs: Array<{ id: Tab; label: string; permission: string }> = [
  { id: 'items', label: 'Inventory items', permission: 'inventory_items.read' },
  { id: 'locations', label: 'Locations', permission: 'inventory_locations.read' },
  { id: 'batches', label: 'Batches', permission: 'inventory_batches.read' },
  { id: 'balances', label: 'Stock balances', permission: 'stock_balances.read' },
  { id: 'requisitions', label: 'Requisitions', permission: 'stock_requisitions.read' },
  { id: 'transactions', label: 'Stock history', permission: 'stock_transactions.read' },
];

function get(row: Row | null | undefined, ...keys: string[]) {
  for (const key of keys) if (row?.[key] !== undefined && row[key] !== null) return row[key];
  return undefined;
}
function str(row: Row | null | undefined, ...keys: string[]) {
  const value = get(row, ...keys);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}
function number(row: Row | null | undefined, ...keys: string[]) {
  const value = Number(get(row, ...keys));
  return Number.isFinite(value) ? value : 0;
}
function label(input: string) {
  return humanizeLabel(input, '');
}
function date(input: unknown) {
  if (typeof input !== 'string' && !(input instanceof Date)) return '—';
  const parsed = new Date(input);
  return Number.isNaN(parsed.valueOf()) ? String(input) : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(parsed);
}
function options(rows: Row[], valueKey = 'id', nameKeys: string[] = ['name']) : ClinicalOption[] {
  return rows.map((row) => ({ value: str(row, valueKey), label: nameKeys.map((key) => str(row, key)).filter(Boolean).join(' · ') })).filter((option) => option.value);
}

async function api<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  const payload = await response.json() as Envelope<T>;
  if (!response.ok || !payload.success || payload.data === undefined) throw new Error(payload.error?.message || 'The inventory request could not be completed.');
  return payload.data;
}

const itemTypes = ['MEDICATION', 'MEDICAL_SUPPLY', 'CONSUMABLE', 'OTHER'];
const locationTypes = ['STORE', 'PHARMACY', 'WARD', 'DEPARTMENT', 'OTHER'];

const TZ = 'Africa/Mogadishu';
const inFormat = new Set(['RECEIVE', 'ADJUSTMENT_IN']);
const outFormat = new Set(['DISPENSE', 'ADJUSTMENT_OUT', 'REQUISITION_ISSUE', 'ISSUE']);
function dayHeading(input: unknown) {
  const parsed = new Date(String(input ?? ''));
  return Number.isNaN(parsed.valueOf()) ? 'Date not recorded' : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }).format(parsed);
}
function timeOf(input: unknown) {
  const parsed = new Date(String(input ?? ''));
  return Number.isNaN(parsed.valueOf()) ? '' : new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(parsed);
}

/** +30 in green for stock that came in, −6 in red for stock that went out; a transfer has no sign. */
function SignedQuantity({ row }: { row: Row }) {
  const type = str(row, 'transactionType');
  const sign = inFormat.has(type) ? '+' : outFormat.has(type) ? '−' : '';
  return <span className={`min-w-16 text-right text-base font-bold tabular-nums ${sign === '+' ? 'text-emerald-700' : sign ? 'text-rose-700' : 'text-slate-700'}`}>{sign}{Math.abs(number(row, 'quantity'))}</span>;
}
const typeTone = (type: string) => inFormat.has(type) ? 'good' as const : outFormat.has(type) ? 'bad' as const : 'info' as const;

/** Whole days until the expiry date (negative once it has passed); null when none is recorded. */
function daysToExpiry(input: unknown): number | null {
  if (!input) return null;
  const expiry = new Date(String(input));
  if (Number.isNaN(expiry.valueOf())) return null;
  const day = (value: Date) => Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(value));
  return Math.round((day(expiry) - day(new Date())) / 86_400_000);
}

/** Stock warnings of one balance or batch. Low needs a reorder level. */
function stockWarnings(available: number, reorderLevel: unknown, expiry: unknown): { label: string; tone: 'bad' | 'warn' }[] {
  const days = daysToExpiry(expiry);
  const warnings: { label: string; tone: 'bad' | 'warn' }[] = [];
  if (available <= 0) warnings.push({ label: 'Out of stock', tone: 'bad' });
  else if (reorderLevel !== null && reorderLevel !== undefined && reorderLevel !== '' && available < Number(reorderLevel)) warnings.push({ label: 'Low', tone: 'warn' });
  if (days !== null && days < 0) warnings.push({ label: 'Expired', tone: 'bad' });
  else if (days !== null && days <= 90) warnings.push({ label: 'Expires soon', tone: 'warn' });
  return warnings;
}

const REQUISITION_STEPS = ['Draft', 'Submitted', 'Approved', 'Fulfilled'];
/** Index of the furthest step reached (rejected and cancelled stop where they were). */
function requisitionStep(row: Row) {
  const status = str(row, 'status');
  if (status === 'FULFILLED') return 3;
  if (status === 'APPROVED' || status === 'PARTIALLY_FULFILLED') return 2;
  if (status === 'SUBMITTED' || status === 'REJECTED') return 1;
  return get(row, 'approvedAt') ? 2 : 0;
}
function StatusLine({ row }: { row: Row }) {
  const reached = requisitionStep(row);
  return <span aria-label="Progress">{REQUISITION_STEPS.map((step, i) => <span key={step} className={i <= reached ? 'font-semibold text-slate-900' : 'text-slate-400'}>{i > 0 && ' → '}{step}</span>)}</span>;
}
function requisitionRail(status: string): DsRail {
  if (status === 'FULFILLED') return 'good';
  if (status === 'APPROVED' || status === 'PARTIALLY_FULFILLED') return 'info';
  if (status === 'DRAFT' || status === 'SUBMITTED') return 'warn';
  return 'neutral';
}
function Quantity({ label: name, value }: { label: string; value: number }) {
  return <span className="block min-w-20 text-right tabular-nums"><span className="block text-xs text-slate-500">{name}</span><span className="text-base font-bold text-slate-900">{value}</span></span>;
}
const activeBadge = (row: Row) => get(row, 'active') === false ? <DsBadge tone="neutral">Switched off</DsBadge> : <DsBadge tone="good">Active</DsBadge>;

export function PharmacyInventoryWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const permissions = useMemo(() => new Set(shell?.context?.permissions ?? []), [shell?.context?.permissions]);
  const visibleTabs = useMemo(() => tabs.filter((tab) => permissions.has(tab.permission)), [permissions]);
  const [activeTab, setActiveTab] = useState<Tab>('items');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState({ q: '', itemType: '', category: '', active: '', medicationLinked: '', transactionType: '', itemId: '', locationId: '', batchId: '', dateFrom: '', dateTo: '', expiringBefore: '', status: '', priority: '' });
  const [appliedFilters, setAppliedFilters] = useState(filters);
  const [lookups, setLookups] = useState<Lookups>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [refresh, setRefresh] = useState(0);
  // Note 123: filters apply at once; the category box waits for a short pause. No Apply filters button.
  useEffect(() => {
    if (JSON.stringify(filters) === JSON.stringify(appliedFilters)) return;
    const timer = window.setTimeout(() => { setAppliedFilters(filters); setPage(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [filters, appliedFilters]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [selectedReq, setSelectedReq] = useState<Row | null>(null);
  const [selectedItem, setSelectedItem] = useState<Row | null>(null);
  const [itemDetailLoading, setItemDetailLoading] = useState(false);
  const [action, setAction] = useState<RequisitionAction | null>(null);
  const [actionLines, setActionLines] = useState<Array<{ itemId: string; quantity: number; batchId: string; reason: string }>>([]);
  const [reqCreate, setReqCreate] = useState(false);
  const [editingReqId, setEditingReqId] = useState('');
  const [reqDepartmentId, setReqDepartmentId] = useState('');
  const [reqLocationId, setReqLocationId] = useState('');
  const [reqPriority, setReqPriority] = useState('NORMAL');
  const [reqNotes, setReqNotes] = useState('');
  const [reqLineItem, setReqLineItem] = useState('');
  const [reqLineQuantity, setReqLineQuantity] = useState('1');
  const [reqLines, setReqLines] = useState<Array<{ itemId: string; quantityRequested: number }>>([]);

  const loadLookups = useCallback(async () => {
    if (!token || !permissions.has('inventory_items.read')) return;
    const [data, inventoryItems, inventoryBatches] = await Promise.all([
      api<Lookups>('/api/v1/inventory/lookups', token),
      api<PageData>('/api/v1/inventory/items?limit=100&offset=0', token),
      api<PageData>('/api/v1/inventory/batches?limit=100&offset=0', token),
    ]);
    setLookups({ ...data, inventoryItems: inventoryItems.items, inventoryBatches: inventoryBatches.items });
  }, [token, permissions]);

  const latest = useRef(0);
  const loadRows = useCallback(async () => {
    const request = ++latest.current;
    const params = new URLSearchParams({ limit: '20', offset: String(page * 20) });
    if (appliedFilters.q) params.set(activeTab === 'transactions' ? 'reference' : 'q', appliedFilters.q);
    if (activeTab === 'items') {
      if (appliedFilters.itemType) params.set('itemType', appliedFilters.itemType);
      if (appliedFilters.category) params.set('category', appliedFilters.category);
      if (appliedFilters.active) params.set('active', appliedFilters.active);
      if (appliedFilters.medicationLinked) params.set('medicationLinked', appliedFilters.medicationLinked);
    }
    if (activeTab === 'batches' && appliedFilters.expiringBefore) params.set('expiringBefore', appliedFilters.expiringBefore);
    if (activeTab === 'transactions') {
      if (appliedFilters.transactionType) params.set('transactionType', appliedFilters.transactionType);
      if (appliedFilters.itemId) params.set('itemId', appliedFilters.itemId);
      if (appliedFilters.locationId) params.set('locationId', appliedFilters.locationId);
      if (appliedFilters.batchId) params.set('batchId', appliedFilters.batchId);
      if (appliedFilters.dateFrom) params.set('dateFrom', new Date(`${appliedFilters.dateFrom}T00:00:00`).toISOString());
      if (appliedFilters.dateTo) params.set('dateTo', new Date(`${appliedFilters.dateTo}T23:59:59.999`).toISOString());
    }
    if (activeTab === 'requisitions') {
      if (appliedFilters.status) params.set('status', appliedFilters.status);
      if (appliedFilters.priority) params.set('priority', appliedFilters.priority);
    }
    const pathByTab: Record<Tab, string> = {
      items: `/api/v1/inventory/items?${params}`,
      locations: `/api/v1/inventory/locations?${params}`,
      batches: `/api/v1/inventory/batches?${params}`,
      balances: `/api/v1/inventory/balances?${params}`,
      requisitions: `/api/v1/inventory/requisitions?${params}`,
      transactions: `/api/v1/inventory/transactions?${params}`,
    };
    setLoading(true); setError('');
    try {
      const data = await api<PageData>(pathByTab[activeTab], token);
      if (request !== latest.current) return;
      setRows(data.items);
      setTotal(data.total);
    } catch (cause) {
      if (request !== latest.current) return;
      setRows([]); setTotal(0); setError(cause instanceof Error ? cause.message : 'Inventory could not be loaded.');
    } finally { if (request === latest.current) setLoading(false); }
  }, [activeTab, appliedFilters, page, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadLookups().catch((cause) => setError(cause instanceof Error ? cause.message : 'Inventory lookups could not be loaded.')); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadLookups]);
  useEffect(() => {
    if (visibleTabs.length === 0 || visibleTabs.some((tab) => tab.id === activeTab)) return;
    const timer = window.setTimeout(() => setActiveTab(visibleTabs[0].id), 0);
    return () => window.clearTimeout(timer);
  }, [activeTab, visibleTabs]);
  useEffect(() => {
    if (!visibleTabs.some((tab) => tab.id === activeTab)) return;
    const timer = window.setTimeout(() => { void loadRows(); }, 0);
    return () => window.clearTimeout(timer);
  }, [activeTab, refresh, loadRows, visibleTabs]);

  async function saveDialog(values: Record<string, string | boolean | number>) {
    if (!dialog) return;
    if (dialog.kind === 'stock' && dialog.operation === 'adjust' && !window.confirm(`Confirm ${values.direction === 'ADJUSTMENT_OUT' ? 'decrease' : 'increase'} adjustment of ${values.quantity}?`)) return;
    if (dialog.kind === 'stock' && dialog.operation === 'transfer' && !window.confirm(`Transfer ${values.quantity} units between the selected inventory locations?`)) return;
    setBusy(true);
    try {
      let path = '';
      let method = 'POST';
      let body: Record<string, unknown> = { ...values };
      if (dialog.kind === 'item') {
        path = '/api/v1/inventory/items';
        if (dialog.row) { path += `/${encodeURIComponent(str(dialog.row, 'id'))}`; method = 'PATCH'; }
      } else if (dialog.kind === 'location') {
        path = '/api/v1/inventory/locations';
        if (dialog.row) { path += `/${encodeURIComponent(str(dialog.row, 'id'))}`; method = 'PATCH'; }
      } else if (dialog.kind === 'batch') {
        path = '/api/v1/inventory/batches';
        if (dialog.row) { path += `/${encodeURIComponent(str(dialog.row, 'id'))}`; method = 'PATCH'; }
      } else {
        const operation = dialog.operation ?? 'receive';
        path = `/api/v1/inventory/stock/${operation}`;
        if (operation === 'adjust') body = { ...values, direction: values.direction };
      }
      await api(path, token, { method, body: JSON.stringify(body) });
      setDialog(null); setSelectedItem(null); setToast('Inventory record saved.'); setRefresh((n) => n + 1); void loadLookups();
    } finally { setBusy(false); }
  }

  async function chooseRequisition(row: Row) {
    setError('');
    try { setSelectedReq(await api<Row>(`/api/v1/inventory/requisitions/${encodeURIComponent(str(row, 'id'))}`, token)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Requisition details could not be loaded.'); }
  }

  async function chooseItem(row: Row) {
    setError(''); setItemDetailLoading(true);
    try { setSelectedItem(await api<Row>(`/api/v1/inventory/items/${encodeURIComponent(str(row, 'id'))}`, token)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Item details could not be loaded.'); }
    finally { setItemDetailLoading(false); }
  }

  function viewItemTransactions() {
    if (!selectedItem) return;
    const next = { ...filters, q: '', itemId: str(selectedItem, 'id'), locationId: '', batchId: '', dateFrom: '', dateTo: '' };
    setFilters(next); setAppliedFilters(next); setPage(0); setActiveTab('transactions'); setSelectedReq(null);
  }

  async function runRequisitionAction(actionName: 'submit' | RequisitionAction, values: Record<string, string | boolean | number> = {}) {
    if (!selectedReq) return;
    const id = str(selectedReq, 'id');
    const body: Record<string, unknown> = { action: actionName };
    if (actionName === 'approve') body.items = actionLines.map((line) => ({ itemId: line.itemId, quantityApproved: line.quantity }));
    if (actionName === 'fulfill') body.items = actionLines.filter((line) => line.quantity > 0).map((line) => ({ itemId: line.itemId, quantity: line.quantity, batchId: line.batchId || null, fefoOverrideReason: line.reason || undefined }));
    if (actionName === 'reject' || actionName === 'cancel') body.reason = values.reason;
    setBusy(true);
    try {
      const data = await api<Row>(`/api/v1/inventory/requisitions/${encodeURIComponent(id)}/actions`, token, { method: 'POST', body: JSON.stringify(body) });
      setSelectedReq(data); setAction(null); setToast(`Requisition ${actionName} completed.`); setRefresh((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The requisition action could not be completed.');
    } finally { setBusy(false); }
  }

  function editRequisition() {
    if (!selectedReq) return;
    setEditingReqId(str(selectedReq, 'id'));
    setReqDepartmentId(str(selectedReq, 'requestingDepartmentId', 'requesting_department_id'));
    setReqLocationId(str(selectedReq, 'fromInventoryLocationId', 'from_inventory_location_id'));
    setReqPriority(str(selectedReq, 'priority') || 'NORMAL');
    setReqNotes(str(selectedReq, 'notes'));
    setReqLines(((selectedReq.items as Row[] | undefined) ?? []).map((line) => ({
      itemId: str(line, 'itemId', 'item_id'),
      quantityRequested: number(line, 'quantityRequested', 'quantity_requested'),
    })));
    setReqCreate(true);
  }

  async function createRequisition(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      const editing = Boolean(editingReqId);
      const body = editing
        ? { priority: reqPriority, notes: reqNotes || null, items: reqLines }
        : { requestingDepartmentId: reqDepartmentId, fromInventoryLocationId: reqLocationId, priority: reqPriority, notes: reqNotes || undefined, items: reqLines };
      const data = await api<Row>(editing ? `/api/v1/inventory/requisitions/${encodeURIComponent(editingReqId)}` : '/api/v1/inventory/requisitions', token, { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      setReqCreate(false); setEditingReqId(''); setReqDepartmentId(''); setReqLocationId(''); setReqNotes(''); setReqLines([]); setSelectedReq(data); setToast(editing ? 'Requisition updated.' : 'Draft requisition created.'); setRefresh((n) => n + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The requisition could not be saved.'); }
    finally { setBusy(false); }
  }

  const itemRows = lookups.inventoryItems ?? (activeTab === 'items' ? rows : []);
  const itemOptions = options(itemRows, 'id', ['name', 'code']);
  const locOptions = options(lookups.inventoryLocations ?? (activeTab === 'locations' ? rows : []), 'id', ['facilityName', 'name']);
  const medicationOptions = options(lookups.medications ?? [], 'id', ['genericName', 'strength', 'brandName']);
  const facilityOptions = options(lookups.facilities ?? []);
  const departmentOptions = options(lookups.departments ?? [], 'id', ['facilityName', 'name']);
  const hospitalLocationRows = lookups.locations ?? [];
  const supplierRows = lookups.suppliers ?? [];
  const supplierOptions = (values: Record<string, string | boolean>): ClinicalOption[] => {
    const existingSupplierId = typeof values.supplierId === 'string' ? values.supplierId : '';
    const selectable = supplierRows.filter((row) => str(row, 'status').toLowerCase() === 'active' || str(row, 'id') === existingSupplierId);
    return options(selectable).map((option) => {
      const row = selectable.find((item) => str(item, 'id') === option.value);
      return row && str(row, 'status').toLowerCase() !== 'active'
        ? { ...option, label: `${option.label} (inactive; existing reference)` }
        : option;
    });
  };
  const batchRows = lookups.inventoryBatches ?? (activeTab === 'batches' ? rows : []);
  const batchOptions = options(batchRows, 'id', ['itemName', 'batchNumber', 'lotNumber']);

  const fieldsForDialog = (): ClinicalField[] => {
    if (dialog?.kind === 'item') return [
      { name: 'code', label: 'Item code', required: true }, { name: 'name', label: 'Item name', required: true },
      { name: 'itemType', label: 'Item type', type: 'select', required: true, options: itemTypes.map((value) => ({ value, label: label(value) })) },
      { name: 'category', label: 'Category', type: 'select', options: optionsFor(INVENTORY_CATEGORIES, 'category') }, { name: 'unitOfMeasure', label: 'Unit of measure', required: true, type: 'select', options: optionsFor(UNITS_OF_MEASURE, 'unitOfMeasure') },
      { name: 'medicationId', label: 'Linked medication', type: 'select', options: medicationOptions },
      { name: 'reorderLevel', label: 'Reorder level', type: 'number', min: '0', step: 'any' },
      { name: 'minimumLevel', label: 'Minimum level', type: 'number', min: '0', step: 'any' },
      { name: 'maximumLevel', label: 'Maximum level', type: 'number', min: '0', step: 'any' },
      { name: 'trackBatch', label: 'Track batch', type: 'checkbox' }, { name: 'trackExpiry', label: 'Track expiry', type: 'checkbox' }, { name: 'active', label: 'Active', type: 'checkbox' },
    ];
    if (dialog?.kind === 'location') return [
      { name: 'facilityId', label: 'Facility', type: 'select', required: true, options: facilityOptions },
      { name: 'name', label: 'Location name', required: true }, { name: 'code', label: 'Location code' },
      { name: 'inventoryLocationType', label: 'Location type', type: 'select', options: locationTypes.map((value) => ({ value, label: label(value) })) },
      { name: 'departmentId', label: 'Department', type: 'select', options: (values) => departmentOptions.filter((option) => { const dep = (lookups.departments ?? []).find((row) => str(row, 'id') === option.value); return !values.facilityId || str(dep, 'facilityId') === values.facilityId; }) },
      { name: 'locationId', label: 'Hospital location', type: 'select', options: (values) => options(hospitalLocationRows.filter((row) => !values.facilityId || str(row, 'facilityId') === values.facilityId), 'id', ['name']) },
      { name: 'active', label: 'Active', type: 'checkbox' },
    ];
    if (dialog?.kind === 'batch') return [
      ...(!dialog.row ? [{ name: 'itemId', label: 'Inventory item', type: 'select' as const, required: true, options: itemOptions }] : []),
      { name: 'supplierId', label: 'Supplier', type: 'select', options: supplierOptions },
      { name: 'batchNumber', label: 'Batch number' }, { name: 'lotNumber', label: 'Lot number' },
      { name: 'manufacturedDate', label: 'Manufactured date', type: 'date' }, { name: 'expiryDate', label: 'Expiry date', type: 'date' },
      { name: 'unitCost', label: 'Unit cost', type: 'number', min: '0', step: 'any' },
    ];
    const operation = dialog?.operation ?? 'receive';
    return [
      { name: 'itemId', label: 'Inventory item', type: 'select', required: true, options: itemOptions },
      { name: operation === 'transfer' ? 'fromLocationId' : 'locationId', label: operation === 'transfer' ? 'Source location' : 'Location', type: 'select', required: true, options: locOptions },
      ...(operation === 'transfer' ? [{ name: 'toLocationId', label: 'Destination location', type: 'select' as const, required: true, options: locOptions }] : []),
      ...(operation === 'adjust' ? [{ name: 'direction', label: 'Adjustment direction', type: 'select' as const, required: true, options: [{ value: 'ADJUSTMENT_IN', label: 'Increase' }, { value: 'ADJUSTMENT_OUT', label: 'Decrease' }] }] : []),
      { name: 'batchId', label: 'Batch (if applicable)', type: 'select', options: (values) => batchOptions.filter((option) => {
        const selected = batchRows.find((batch) => str(batch, 'id') === option.value);
        return !values.itemId || str(selected, 'itemId', 'item_id') === values.itemId;
      }) },
      { name: 'quantity', label: 'Quantity', type: 'number', required: true, min: '0.000001', step: 'any' },
      ...(operation === 'receive' ? [{ name: 'unitCost', label: 'Unit cost', type: 'number' as const, min: '0', step: 'any' }, { name: 'referenceType', label: 'Reference type' }, { name: 'referenceId', label: 'Reference ID' }] : []),
      ...(operation === 'adjust' ? [{ name: 'reason', label: 'Adjustment reason', type: 'textarea' as const, required: true }] : [{ name: 'reason', label: 'Reason', type: 'textarea' as const }]),
      ...(operation !== 'receive' ? [{ name: 'fefoOverrideReason', label: 'Why not the oldest expiry first?', type: 'textarea' as const, help: 'Required when selecting a later-expiry batch instead of the earliest valid batch.' }] : []),
    ];
  };

  function beginAction(next: RequisitionAction) {
    if (!selectedReq) return;
    const lines = (selectedReq.items as Row[] ?? []).map((line) => ({
      itemId: str(line, 'itemId', 'item_id'),
      quantity: next === 'approve' ? number(line, 'quantityRequested', 'quantity_requested') : Math.max(0, number(line, 'quantityApproved', 'quantity_approved') - number(line, 'quantityIssued', 'quantity_issued')),
      batchId: '', reason: '',
    }));
    setActionLines(lines); setAction(next);
  }

  const addReqLine = () => {
    const quantity = Number(reqLineQuantity);
    if (!reqLineItem || !Number.isFinite(quantity) || quantity <= 0) return;
    setReqLines((current) => {
      const existing = current.find((line) => line.itemId === reqLineItem);
      return existing
        ? current.map((line) => line.itemId === reqLineItem ? { ...line, quantityRequested: line.quantityRequested + quantity } : line)
        : [...current, { itemId: reqLineItem, quantityRequested: quantity }];
    }); setReqLineItem(''); setReqLineQuantity('1');
  };

  const canCreateItem = permissions.has('inventory_items.create');
  const canCreateLocation = permissions.has('inventory_locations.create');
  const canCreateBatch = permissions.has('inventory_batches.create');
  const canReceive = permissions.has('stock_transactions.create');
  const canAdjust = permissions.has('stock_transactions.adjust');
  const canTransfer = permissions.has('stock_transactions.transfer');

  const update = (patch: Partial<typeof filters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setAppliedFilters((current) => ({ ...current, ...patch }));
    setPage(0);
  };
  const clearFilters = () => update({ q: '', itemType: '', category: '', active: '', medicationLinked: '', transactionType: '', itemId: '', locationId: '', batchId: '', dateFrom: '', dateTo: '', expiringBefore: '', status: '', priority: '' });
  const choose = (name: string, key: keyof typeof filters, list: ClinicalOption[]) => <label className="ds-field"><span>{name}</span><select className="ds-select" value={filters[key]} onChange={(event) => update({ [key]: event.target.value })}><option value="">All</option>{list.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
  const named = (values: string[]) => values.map((value) => ({ value, label: label(value) }));
  const chooseDate = (name: string, key: 'expiringBefore' | 'dateFrom' | 'dateTo') => <div className="ds-field"><span>{name}</span><DateField aria-label={name} value={filters[key]} onChange={(next) => update({ [key]: next })} /></div>;
  const secondary = (name: string, onClick: () => void) => <DsButton size="sm" variant="secondary" onClick={onClick}>{name}</DsButton>;
  const bannerButton = (name: string, onClick: () => void) => <button type="button" onClick={onClick}>{name}</button>;

  function listRow(row: Row, index: number) {
    const id = str(row, 'id') || String(index);
    if (activeTab === 'items') {
      const available = number(row, 'totalAvailable');
      const warnings = stockWarnings(available, get(row, 'reorderLevel'), null);
      return <DsListRow key={id} tone={get(row, 'active') === false ? 'neutral' : warnings[0]?.tone ?? 'good'} onOpen={() => void chooseItem(row)} title={str(row, 'name')}
        badge={<>{activeBadge(row)}{warnings.map((w) => <DsBadge key={w.label} tone={w.tone}>{w.label}</DsBadge>)}</>}
        meta={[str(row, 'code'), str(row, 'category'), label(str(row, 'itemType')), str(row, 'unitOfMeasure'), `On hand ${number(row, 'totalOnHand')}`, `Reserved ${number(row, 'totalReserved')}`]}
        action={<div className="flex items-center gap-3"><Quantity label="Available" value={available} />{permissions.has('inventory_items.update') && secondary('Edit', () => setDialog({ kind: 'item', row }))}</div>} />;
    }
    if (activeTab === 'locations') return <DsListRow key={id} tone={get(row, 'active') === false ? 'neutral' : 'good'} title={str(row, 'name')} badge={activeBadge(row)}
      meta={[str(row, 'code'), str(row, 'facilityName'), str(row, 'departmentName'), label(str(row, 'inventoryLocationType')), str(row, 'locationName') && `Hospital location: ${str(row, 'locationName')}`]}
      action={permissions.has('inventory_locations.update') ? secondary('Edit', () => setDialog({ kind: 'location', row })) : null} />;
    if (activeTab === 'batches') {
      const onHand = number(row, 'totalOnHand');
      const warnings = stockWarnings(onHand, null, get(row, 'expiryDate'));
      return <DsListRow key={id} tone={warnings.some((w) => w.tone === 'bad') ? 'bad' : warnings.length ? 'warn' : 'good'} title={str(row, 'itemName')}
        badge={warnings.map((w) => <DsBadge key={w.label} tone={w.tone}>{w.label}</DsBadge>)}
        meta={[str(row, 'itemCode'), `Batch ${str(row, 'batchNumber') || '—'}`, `Lot ${str(row, 'lotNumber') || '—'}`, `Expiry ${date(get(row, 'expiryDate'))}`, str(row, 'supplierName')]}
        action={<div className="flex items-center gap-3"><Quantity label="On hand" value={onHand} />{permissions.has('inventory_batches.update') && secondary('Edit', () => setDialog({ kind: 'batch', row }))}</div>} />;
    }
    if (activeTab === 'balances') {
      const available = number(row, 'availableQuantity');
      const warnings = stockWarnings(available, get(row, 'reorderLevel'), get(row, 'expiryDate'));
      return <DsListRow key={id} tone={warnings.some((w) => w.tone === 'bad') ? 'bad' : warnings.length ? 'warn' : 'good'} title={str(row, 'itemName')}
        badge={warnings.map((w) => <DsBadge key={w.label} tone={w.tone}>{w.label}</DsBadge>)}
        meta={[str(row, 'itemCode'), str(row, 'inventoryLocationName'), (str(row, 'batchNumber') || str(row, 'lotNumber')) && `Batch ${str(row, 'batchNumber') || str(row, 'lotNumber')}`, get(row, 'expiryDate') ? `Expiry ${date(get(row, 'expiryDate'))}` : '', `On hand ${number(row, 'quantityOnHand')}`, `Reserved ${number(row, 'quantityReserved')}`]}
        action={<Quantity label="Available" value={available} />} />;
    }
    if (activeTab === 'requisitions') return <DsListRow key={id} tone={requisitionRail(str(row, 'status'))} onOpen={() => void chooseRequisition(row)} title={str(row, 'requestingDepartmentName')}
      badge={<><DsStatusBadge status={str(row, 'status')} />{str(row, 'priority') === 'HIGH' && <DsBadge tone="bad">High priority</DsBadge>}</>}
      meta={[`${number(row, 'itemCount')} item${number(row, 'itemCount') === 1 ? '' : 's'}`, `Requested ${date(get(row, 'requestedAt'))}`, <StatusLine key="line" row={row} />]}
      action={secondary('Open', () => void chooseRequisition(row))} />;
    const from = str(row, 'fromLocationName');
    const to = str(row, 'toLocationName');
    return <DsListRow key={id} tone={typeTone(str(row, 'transactionType'))} title={str(row, 'itemName')} badge={<DsBadge tone={typeTone(str(row, 'transactionType'))}>{label(str(row, 'transactionType'))}</DsBadge>}
      meta={[timeOf(get(row, 'performedAt')), from && to ? `${from} → ${to}` : from ? `From ${from}` : to ? `To ${to}` : '', str(row, 'performedByName') || str(row, 'performedByUsername')]}
      action={<SignedQuantity row={row} />} />;
  }

  // Stock history is grouped by day, newest first (the server already sorts it).
  const days = activeTab === 'transactions' ? [...new Set(rows.map((row) => dayHeading(get(row, 'performedAt'))))] : [];
  const closeRequisitionForm = () => {
    if (editingReqId) { setEditingReqId(''); setReqDepartmentId(''); setReqLocationId(''); setReqPriority('NORMAL'); setReqNotes(''); setReqLines([]); }
    setReqCreate(false);
  };
  const drawerError = error ? <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-900">{error}</p> : null;
  const reqStatus = str(selectedReq, 'status');
  const subRows = (title: string, empty: string, list: React.ReactNode[]) => <section aria-label={title} className="space-y-2"><h3 className="text-sm font-semibold text-slate-900">{title}</h3>{list.length ? list : <p className="text-sm text-slate-500">{empty}</p>}</section>;

  return <DsPage area="auto" className="space-y-5">
    <DsPageHeader title="Inventory & requisitions" description="Organization stock, item and location records, traceable movements, and department requisitions." icon="auto" actions={<>
      {activeTab === 'items' && canCreateItem && bannerButton('Add item', () => setDialog({ kind: 'item' }))}
      {activeTab === 'locations' && canCreateLocation && bannerButton('Add location', () => setDialog({ kind: 'location' }))}
      {activeTab === 'batches' && canCreateBatch && bannerButton('Add batch', () => setDialog({ kind: 'batch' }))}
      {activeTab === 'balances' && canReceive && bannerButton('Receive stock', () => setDialog({ kind: 'stock', operation: 'receive' }))}
      {activeTab === 'balances' && canAdjust && bannerButton('Adjust stock', () => setDialog({ kind: 'stock', operation: 'adjust' }))}
      {activeTab === 'balances' && canTransfer && bannerButton('Transfer stock', () => setDialog({ kind: 'stock', operation: 'transfer' }))}
      {activeTab === 'requisitions' && permissions.has('stock_requisitions.create') && permissions.has('stock_requisition_items.create') && bannerButton('New requisition', () => setReqCreate(true))}
      <Link href="/pharmacy">Back to Pharmacy</Link>
    </>} />
    {!token ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-semibold text-amber-950">Sign in to use inventory</h2></section> : visibleTabs.length === 0 ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-semibold text-amber-950">Inventory access is unavailable</h2><p className="mt-1 text-sm text-amber-900">You cannot see stock. Ask an administrator.</p></section> : <>
      <nav aria-label="Inventory sections" className="flex gap-2 overflow-x-auto border-b border-slate-200 pb-2">{visibleTabs.map((tab) => <button key={tab.id} type="button" onClick={() => { setActiveTab(tab.id); setSelectedReq(null); setSelectedItem(null); setError(''); setRows([]); setLoading(true); clearFilters(); }} aria-current={activeTab === tab.id ? 'page' : undefined} className={`shrink-0 rounded-lg px-3.5 py-2.5 text-sm font-semibold ${activeTab === tab.id ? 'bg-blue-50 text-blue-900 ring-1 ring-blue-200' : 'text-slate-600 hover:bg-slate-100'}`}>{tab.label}</button>)}</nav>
      {toast && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">{toast}</p>}
      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-900">{error}</p>}
      <DsFilterBar key={activeTab} search={filters.q} onSearch={(q) => update({ q })} searchLabel={activeTab === 'transactions' ? 'Reference / reason' : activeTab === 'requisitions' ? 'Search requisitions' : 'Search'}
        placeholder={activeTab === 'items' ? 'Name, code, category, medication' : activeTab === 'balances' ? 'Item, code, location or batch' : 'Search records'} count={loading ? undefined : total} onClear={clearFilters}>
        {activeTab === 'items' && <>
          {choose('Item type', 'itemType', named(itemTypes))}
          <label className="ds-field"><span>Category</span><input className="ds-input" value={filters.category} onChange={(event) => setFilters((current) => ({ ...current, category: event.target.value }))} placeholder="Category contains" /></label>
          {choose('Active', 'active', [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Switched off' }])}
          {choose('Medication link', 'medicationLinked', [{ value: 'true', label: 'Linked' }, { value: 'false', label: 'Not linked' }])}
        </>}
        {activeTab === 'batches' && chooseDate('Expiring by', 'expiringBefore')}
        {activeTab === 'transactions' && <>
          {choose('Transaction type', 'transactionType', named(['RECEIVE', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER', 'REQUISITION_ISSUE', 'DISPENSE']))}
          {choose('Item', 'itemId', itemOptions)}
          {choose('Location', 'locationId', locOptions)}
          {choose('Batch', 'batchId', batchOptions)}
          {chooseDate('From date', 'dateFrom')}
          {chooseDate('To date', 'dateTo')}
        </>}
        {activeTab === 'requisitions' && <>
          {choose('Status', 'status', named(['DRAFT', 'SUBMITTED', 'APPROVED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'REJECTED', 'CANCELLED']))}
          {choose('Priority', 'priority', named(['LOW', 'NORMAL', 'HIGH']))}
        </>}
      </DsFilterBar>

      <section aria-label={tabs.find((tab) => tab.id === activeTab)?.label} className="grid gap-2">
        {loading ? <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Loading inventory…</div>
          : rows.length === 0 ? <div className="rounded-xl border border-slate-200 bg-white"><DsEmpty title="Nothing matches">Change the search or the filters, or add a new record.</DsEmpty></div>
            : activeTab === 'transactions' ? days.map((day) => <div key={day} className="grid gap-2"><h2 className="pt-2 text-sm font-semibold text-slate-600">{day}</h2>{rows.filter((row) => dayHeading(get(row, 'performedAt')) === day).map(listRow)}</div>)
              : rows.map(listRow)}
        {!loading && total > 20 && <div className="flex items-center justify-between gap-3 py-2"><p className="text-sm text-slate-600">Showing {page * 20 + 1}–{Math.min((page + 1) * 20, total)} of {total}</p><div className="flex gap-2"><DsButton size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage((current) => Math.max(0, current - 1))}>Previous</DsButton><DsButton size="sm" variant="secondary" disabled={(page + 1) * 20 >= total} onClick={() => setPage((current) => current + 1)}>Next</DsButton></div></div>}
      </section>
      {itemDetailLoading && <p role="status" className="text-sm text-slate-600">Loading inventory item details…</p>}
    </>}

    {activeTab === 'items' && selectedItem && !dialog && <DsDrawer title={str(selectedItem, 'name')} subtitle={str(selectedItem, 'code')} onClose={() => setSelectedItem(null)}
      footer={<>{secondary('View transaction history', viewItemTransactions)}{permissions.has('inventory_items.update') && <DsButton size="sm" onClick={() => setDialog({ kind: 'item', row: selectedItem })}>Edit item</DsButton>}</>}>
      <div className="space-y-5">
        <DsDetailGrid items={[
          { label: 'Type / category', value: `${label(str(selectedItem, 'itemType'))}${str(selectedItem, 'category') ? ` · ${str(selectedItem, 'category')}` : ''}` },
          { label: 'Unit', value: str(selectedItem, 'unitOfMeasure') || '—' },
          { label: 'Linked medication', value: [str(selectedItem, 'medicationGenericName'), str(selectedItem, 'medicationBrandName')].filter(Boolean).join(' · ') || 'None' },
          { label: 'Tracking', value: `Batch ${get(selectedItem, 'trackBatch') === true ? 'on' : 'off'} · Expiry ${get(selectedItem, 'trackExpiry') === true ? 'on' : 'off'}` },
          { label: 'Reorder level', value: str(selectedItem, 'reorderLevel') || 'Not set' },
          { label: 'Minimum / maximum', value: `${str(selectedItem, 'minimumLevel') || '—'} / ${str(selectedItem, 'maximumLevel') || '—'}` },
          { label: 'Status', value: activeBadge(selectedItem) },
          { label: 'Total on hand', value: number(selectedItem, 'totalOnHand') },
          { label: 'Total reserved', value: number(selectedItem, 'totalReserved') },
          { label: 'Total available', value: <strong>{number(selectedItem, 'totalAvailable')}</strong> },
        ]} />
        {subRows('Location balances', 'No stock balances are recorded for this item.', ((selectedItem.locations as Row[] | undefined) ?? []).map((balance) => <DsListRow key={str(balance, 'id')} title={`${str(balance, 'facilityName')} · ${str(balance, 'inventoryLocationName')}`} meta={[(str(balance, 'batchNumber') || str(balance, 'lotNumber')) && `Batch ${str(balance, 'batchNumber') || str(balance, 'lotNumber')}`, `On hand ${number(balance, 'quantityOnHand')}`, `Reserved ${number(balance, 'quantityReserved')}`]} action={<Quantity label="Available" value={number(balance, 'availableQuantity')} />} />))}
        {subRows('Batches and expiry', 'No batches are recorded for this item.', ((selectedItem.batches as Row[] | undefined) ?? []).map((batch) => <DsListRow key={str(batch, 'id')} title={`${str(batch, 'batchNumber') || '—'} / ${str(batch, 'lotNumber') || '—'}`} meta={[`Expiry ${date(get(batch, 'expiryDate'))}`, str(batch, 'supplierName')]} action={<Quantity label="On hand" value={number(batch, 'totalOnHand')} />} />))}
        {subRows('Recent transactions', 'No stock transactions are recorded for this item.', ((selectedItem.recentTransactions as Row[] | undefined) ?? []).map((transaction) => <DsListRow key={str(transaction, 'id')} tone={typeTone(str(transaction, 'transactionType'))} title={dayHeading(get(transaction, 'performedAt'))} badge={<DsBadge tone={typeTone(str(transaction, 'transactionType'))}>{label(str(transaction, 'transactionType'))}</DsBadge>} meta={[str(transaction, 'fromLocationName') && `From ${str(transaction, 'fromLocationName')}`, str(transaction, 'toLocationName') && `To ${str(transaction, 'toLocationName')}`, str(transaction, 'performedByName') || str(transaction, 'performedByUsername')]} action={<SignedQuantity row={transaction} />} />))}
      </div>
    </DsDrawer>}

    {activeTab === 'requisitions' && selectedReq && !reqCreate && !action && <DsDrawer title={str(selectedReq, 'requestingDepartmentName') || 'Requisition'} subtitle={`Source: ${str(selectedReq, 'sourceLocationName')} · Priority: ${label(str(selectedReq, 'priority'))}`} onClose={() => setSelectedReq(null)}
      footer={<>
        {['DRAFT', 'SUBMITTED'].includes(reqStatus) && permissions.has('stock_requisitions.update') && permissions.has('stock_requisition_items.update') && secondary('Edit requisition', editRequisition)}
        {['DRAFT', 'SUBMITTED', 'APPROVED'].includes(reqStatus) && permissions.has('stock_requisitions.update') && secondary('Cancel', () => beginAction('cancel'))}
        {reqStatus === 'SUBMITTED' && permissions.has('stock_requisitions.approve') && permissions.has('stock_requisition_items.update') && <><DsButton size="sm" variant="danger" onClick={() => beginAction('reject')}>Reject</DsButton><DsButton size="sm" onClick={() => beginAction('approve')}>Approve</DsButton></>}
        {reqStatus === 'DRAFT' && permissions.has('stock_requisitions.update') && <DsButton size="sm" disabled={busy} onClick={() => void runRequisitionAction('submit')}>Submit</DsButton>}
        {['APPROVED', 'PARTIALLY_FULFILLED'].includes(reqStatus) && permissions.has('stock_requisitions.fulfill') && permissions.has('stock_requisition_items.update') && <DsButton size="sm" onClick={() => beginAction('fulfill')}>Fulfill</DsButton>}
      </>}>
      {drawerError}
      <div className="space-y-5">
        <DsStatusBadge status={reqStatus} />
        <DsFlow label="Requisition progress" steps={REQUISITION_STEPS.map((title, i) => ({ title, done: i <= requisitionStep(selectedReq), current: i === requisitionStep(selectedReq) + 1 && !['REJECTED', 'CANCELLED'].includes(reqStatus) }))} />
        {subRows('Requested items', 'No items.', ((selectedReq.items as Row[] | undefined) ?? []).map((line) => <DsListRow key={str(line, 'itemId', 'item_id')} title={str(line, 'itemName')}
          meta={[str(line, 'itemCode'), `Requested ${number(line, 'quantityRequested', 'quantity_requested')} ${str(line, 'unitOfMeasure')}`, `Approved ${String(get(line, 'quantityApproved') ?? get(line, 'quantity_approved') ?? '—')}`, `Issued ${number(line, 'quantityIssued', 'quantity_issued')}`]}
          action={<Quantity label="Source available" value={number(line, 'sourceAvailable')} />} />))}
      </div>
    </DsDrawer>}

    {reqCreate && <DsDrawer title={editingReqId ? 'Edit requisition' : 'Create stock requisition'} subtitle={editingReqId ? `Update priority, notes, or requested quantities while the requisition is ${label(reqStatus).toLowerCase()}.` : 'Creates a draft. Submit it afterwards for approval.'} onClose={closeRequisitionForm}>
      {drawerError}
      <form onSubmit={(event) => void createRequisition(event)} className="space-y-4">
        {editingReqId ? <p className="text-sm text-slate-700">{str(selectedReq, 'requestingDepartmentName')} · Source: {str(selectedReq, 'sourceLocationName')}</p> : <>
          <label className="ds-field"><span>Requesting department</span><select required value={reqDepartmentId} onChange={(event) => setReqDepartmentId(event.target.value)} className="ds-select"><option value="">Select department</option>{departmentOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label className="ds-field"><span>Source inventory location</span><select required value={reqLocationId} onChange={(event) => setReqLocationId(event.target.value)} className="ds-select"><option value="">Select location</option>{locOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        </>}
        <label className="ds-field"><span>Priority</span><select value={reqPriority} onChange={(event) => setReqPriority(event.target.value)} className="ds-select">{['LOW', 'NORMAL', 'HIGH'].map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
        <label className="ds-field"><span>Notes</span><textarea value={reqNotes} onChange={(event) => setReqNotes(event.target.value)} rows={2} className="ds-input" /></label>
        <div className="space-y-2 rounded-lg border border-slate-200 p-3">
          <p className="text-sm font-semibold">Requested items</p>
          <select aria-label="Item" value={reqLineItem} onChange={(event) => setReqLineItem(event.target.value)} className="ds-select"><option value="">Select item</option>{itemOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
          <div className="flex gap-2"><input aria-label="Quantity" type="number" min="0.000001" step="any" value={reqLineQuantity} onChange={(event) => setReqLineQuantity(event.target.value)} className="ds-input" />{secondary('Add item', addReqLine)}</div>
          {reqLines.length > 0 && <ul className="divide-y divide-slate-100">{reqLines.map((line, index) => <li key={`${line.itemId}-${index}`} className="flex justify-between gap-2 py-2 text-sm"><span>{itemOptions.find((option) => option.value === line.itemId)?.label}</span><span>{line.quantityRequested} <button type="button" onClick={() => setReqLines((current) => current.filter((_, lineIndex) => lineIndex !== index))} className="ml-2 text-rose-700">Remove</button></span></li>)}</ul>}
        </div>
        <DsButton type="submit" disabled={busy || reqLines.length === 0}>{busy ? 'Saving…' : editingReqId ? 'Save changes' : 'Create draft'}</DsButton>
      </form>
    </DsDrawer>}

    {dialog && <ClinicalFormDialog drawer title={dialog.kind === 'stock' ? `Record ${dialog.operation === 'receive' ? 'stock receipt' : dialog.operation === 'adjust' ? 'stock adjustment' : 'stock transfer'}` : `${dialog.row ? 'Update' : 'Create'} ${dialog.kind === 'item' ? 'inventory item' : dialog.kind === 'location' ? 'inventory location' : 'inventory batch'}`} description={dialog.kind === 'stock' ? 'Stock changes and audit history are committed together.' : ''} fields={fieldsForDialog()} initialValues={dialog.row ?? (dialog.kind === 'item' ? { itemType: 'OTHER', trackBatch: false, trackExpiry: false, active: true } : dialog.kind === 'location' ? { active: true } : {})} submitLabel="Save" busy={busy} onClose={() => setDialog(null)} onSubmit={saveDialog} />}

    {action && selectedReq && action !== 'reject' && action !== 'cancel' && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-3 sm:p-6"><section role="dialog" aria-modal="true" className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl"><header className="border-b border-slate-200 px-5 py-4"><h2 className="text-lg font-semibold">{action === 'approve' ? 'Approve requisition quantities' : 'Fulfill requisition'}</h2><p className="mt-1 text-sm text-slate-600">{action === 'fulfill' ? 'Issued quantities are transferred from the source to the department inventory location.' : 'Set an approved quantity for each requested item.'}</p></header><div className="space-y-3 p-5">{actionLines.map((line, index) => { const item = (selectedReq.items as Row[] ?? []).find((row) => str(row, 'itemId', 'item_id') === line.itemId); const choices = (lookups.inventoryItems ?? []).find((row) => str(row, 'id') === line.itemId); const canSelectBatch = get(choices ?? {}, 'trackBatch') === true || get(choices ?? {}, 'trackExpiry') === true; return <div key={line.itemId} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_130px_1fr]"><div><p className="text-sm font-semibold">{str(item, 'itemName')} <span className="font-normal text-slate-500">{str(item, 'unitOfMeasure')}</span></p><p className="mt-1 text-xs text-slate-500">Requested {number(item, 'quantityRequested', 'quantity_requested')} · Approved {number(item, 'quantityApproved', 'quantity_approved')} · Issued {number(item, 'quantityIssued', 'quantity_issued')}</p></div><label className="text-xs font-semibold text-slate-600">{action === 'approve' ? 'Approved quantity' : 'Issue quantity'}<input type="number" min="0" step="any" value={line.quantity} onChange={(event) => setActionLines((current) => current.map((row, i) => i === index ? { ...row, quantity: Number(event.target.value) } : row))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"/></label>{action === 'fulfill' && <div className="space-y-2"><label className="block text-xs font-semibold text-slate-600">Batch {canSelectBatch ? '(required)' : '(if applicable)'}<select value={line.batchId} onChange={(event) => setActionLines((current) => current.map((row, i) => i === index ? { ...row, batchId: event.target.value } : row))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm"><option value="">Select batch</option>{batchRows.filter((batch) => str(batch, 'itemId', 'item_id') === line.itemId).map((batch) => <option key={str(batch, 'id')} value={str(batch, 'id')}>{str(batch, 'batchNumber') || str(batch, 'lotNumber')} · exp {date(get(batch, 'expiryDate'))}</option>)}</select></label><input aria-label="Why not the oldest expiry first?" placeholder="Why not the oldest expiry first? (only if you chose a later batch)" value={line.reason} onChange={(event) => setActionLines((current) => current.map((row, i) => i === index ? { ...row, reason: event.target.value } : row))} className="min-h-10 w-full rounded-lg border border-slate-300 px-2 text-sm"/></div>}</div>; })}</div><footer className="flex justify-end gap-2 border-t border-slate-100 px-5 py-4"><button type="button" disabled={busy} onClick={() => setAction(null)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold btn-tone btn-danger">Cancel</button><button type="button" disabled={busy} onClick={() => void runRequisitionAction(action)} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Saving…' : action === 'approve' ? 'Approve' : 'Issue selected quantities'}</button></footer></section></div>}
    {(action === 'reject' || action === 'cancel') && <ClinicalFormDialog title={`${label(action)} requisition`} description="A reason is optional and will be included in the audit record." fields={[{ name: 'reason', label: 'Reason', type: 'textarea' }]} submitLabel={label(action)} busy={busy} onClose={() => setAction(null)} onSubmit={(values) => runRequisitionAction(action, values)}/>}
  </DsPage>;
}
