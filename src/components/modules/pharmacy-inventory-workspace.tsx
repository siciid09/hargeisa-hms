'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
  return Number.isNaN(parsed.valueOf()) ? String(input) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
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

  const loadRows = useCallback(async () => {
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
      setRows(data.items);
      setTotal(data.total);
    } catch (cause) {
      setRows([]); setTotal(0); setError(cause instanceof Error ? cause.message : 'Inventory could not be loaded.');
    } finally { setLoading(false); }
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
      ...(operation !== 'receive' ? [{ name: 'fefoOverrideReason', label: 'FEFO override reason', type: 'textarea' as const, help: 'Required when selecting a later-expiry batch instead of the earliest valid batch.' }] : []),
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

  return <main className="mx-auto max-w-7xl space-y-5 p-4 pb-12 sm:p-6 lg:p-8">
    {reqCreate && editingReqId && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-3 sm:p-6"><section role="dialog" aria-modal="true" className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl"><header className="border-b border-slate-200 px-5 py-4"><h2 className="text-lg font-semibold">Edit requisition</h2><p className="mt-1 text-sm text-slate-600">Update priority, notes, or requested quantities while the requisition is {label(str(selectedReq, 'status')).toLowerCase()}.</p></header><form onSubmit={(event) => void createRequisition(event)} className="space-y-4 p-5"><p className="text-sm text-slate-700">{str(selectedReq, 'requestingDepartmentName')} · Source: {str(selectedReq, 'sourceLocationName')}</p><div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium">Priority<select value={reqPriority} onChange={(event) => setReqPriority(event.target.value)} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">{['LOW', 'NORMAL', 'HIGH'].map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label><label className="text-sm font-medium sm:col-span-2">Notes<textarea value={reqNotes} onChange={(event) => setReqNotes(event.target.value)} rows={2} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" /></label></div><div className="rounded-lg border border-slate-200 p-3"><p className="text-sm font-semibold">Requested items</p><div className="mt-2 grid gap-2 sm:grid-cols-[1fr_140px_auto]"><select value={reqLineItem} onChange={(event) => setReqLineItem(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3"><option value="">Select item</option>{itemOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><input type="number" min="0.000001" step="any" value={reqLineQuantity} onChange={(event) => setReqLineQuantity(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 px-3" /><button type="button" onClick={addReqLine} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold btn-tone btn-confirm">Add item</button></div>{reqLines.length > 0 && <ul className="mt-3 divide-y divide-slate-100">{reqLines.map((line, index) => <li key={`${line.itemId}-${index}`} className="flex justify-between py-2 text-sm"><span>{itemOptions.find((option) => option.value === line.itemId)?.label}</span><span>{line.quantityRequested} <button type="button" onClick={() => setReqLines((current) => current.filter((_, lineIndex) => lineIndex !== index))} className="ml-2 text-rose-700">Remove</button></span></li>)}</ul>}</div>{error && <p role="alert" className="text-sm text-rose-800">{error}</p>}<footer className="flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => { setReqCreate(false); setEditingReqId(''); }} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold btn-tone btn-secondary">Close</button><button disabled={busy || reqLines.length === 0} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Saving…' : 'Save changes'}</button></footer></form></section></div>}
    <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-blue-800">Pharmacy operations</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Inventory &amp; requisitions</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Organization stock, item and location records, traceable movements, and department requisitions.</p></div>
      <Link href="/pharmacy" className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Back to Pharmacy</Link>
    </header>
    {!token ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-semibold text-amber-950">Sign in to use inventory</h2></section> : visibleTabs.length === 0 ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-semibold text-amber-950">Inventory access is unavailable</h2><p className="mt-1 text-sm text-amber-900">Your account does not have inventory read permissions.</p></section> : <>
      <nav aria-label="Inventory sections" className="flex gap-2 overflow-x-auto border-b border-slate-200 pb-2">{visibleTabs.map((tab) => <button key={tab.id} type="button" onClick={() => { setActiveTab(tab.id); setSelectedReq(null); setSelectedItem(null); setError(''); }} aria-current={activeTab === tab.id ? 'page' : undefined} className={`shrink-0 rounded-lg px-3.5 py-2.5 text-sm font-semibold ${activeTab === tab.id ? 'bg-blue-50 text-blue-900 ring-1 ring-blue-200' : 'text-slate-600 hover:bg-slate-100'}`}>{tab.label}</button>)}</nav>
      {toast && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">{toast}</p>}
      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-900">{error}</p>}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5"><div><h2 className="font-semibold text-slate-950">{tabs.find((tab) => tab.id === activeTab)?.label}</h2><p className="mt-0.5 text-xs text-slate-500">{total} matching records</p></div><div className="flex flex-wrap gap-2">
          {activeTab === 'items' && canCreateItem && <button onClick={() => setDialog({ kind: 'item' })} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">Add item</button>}
          {activeTab === 'locations' && canCreateLocation && <button onClick={() => setDialog({ kind: 'location' })} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">Add location</button>}
          {activeTab === 'batches' && canCreateBatch && <button onClick={() => setDialog({ kind: 'batch' })} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">Add batch</button>}
          {activeTab === 'balances' && <>{canReceive && <button onClick={() => setDialog({ kind: 'stock', operation: 'receive' })} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">Receive stock</button>}{canAdjust && <button onClick={() => setDialog({ kind: 'stock', operation: 'adjust' })} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700">Adjust stock</button>}{canTransfer && <button onClick={() => setDialog({ kind: 'stock', operation: 'transfer' })} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-warn">Transfer stock</button>}</>}
          {activeTab === 'requisitions' && permissions.has('stock_requisitions.create') && permissions.has('stock_requisition_items.create') && <button onClick={() => setReqCreate(true)} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">New requisition</button>}
        </div></header>
        <form onSubmit={(event) => { event.preventDefault(); setPage(0); setAppliedFilters(filters); }} className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/60 p-4 lg:flex-row lg:flex-wrap lg:items-end">
          <label className="min-w-48 flex-1 text-xs font-semibold uppercase tracking-wide text-slate-600">{activeTab === 'transactions' ? 'Reference / reason' : activeTab === 'requisitions' ? 'Search requisitions' : 'Search'}
            <input value={filters.q} onChange={(event) => setFilters((current) => ({ ...current, q: event.target.value }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900" placeholder={activeTab === 'items' ? 'Name, code, category, medication' : 'Search records'} />
          </label>
          {activeTab === 'items' && <>
            <label className="min-w-40 text-xs font-semibold uppercase tracking-wide text-slate-600">Item type<select value={filters.itemType} onChange={(event) => setFilters((current) => ({ ...current, itemType: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All types</option>{itemTypes.map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
            <label className="min-w-40 text-xs font-semibold uppercase tracking-wide text-slate-600">Category<input value={filters.category} onChange={(event) => setFilters((current) => ({ ...current, category: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900" placeholder="Category contains" /></label>
            <label className="min-w-36 text-xs font-semibold uppercase tracking-wide text-slate-600">Active<select value={filters.active} onChange={(event) => setFilters((current) => ({ ...current, active: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All</option><option value="true">Active</option><option value="false">Inactive</option></select></label>
            <label className="min-w-40 text-xs font-semibold uppercase tracking-wide text-slate-600">Medication link<select value={filters.medicationLinked} onChange={(event) => setFilters((current) => ({ ...current, medicationLinked: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All items</option><option value="true">Linked</option><option value="false">Not linked</option></select></label>
          </>}
          {activeTab === 'batches' && <label className="min-w-40 text-xs font-semibold uppercase tracking-wide text-slate-600">Expiring by<input type="date" value={filters.expiringBefore} onChange={(event) => setFilters((current) => ({ ...current, expiringBefore: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900" /></label>}
          {activeTab === 'transactions' && <>
            <label className="min-w-40 text-xs font-semibold uppercase tracking-wide text-slate-600">Transaction type<select value={filters.transactionType} onChange={(event) => setFilters((current) => ({ ...current, transactionType: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All types</option>{['RECEIVE','ADJUSTMENT_IN','ADJUSTMENT_OUT','TRANSFER','REQUISITION_ISSUE','DISPENSE'].map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
            <label className="min-w-44 text-xs font-semibold uppercase tracking-wide text-slate-600">Item<select value={filters.itemId} onChange={(event) => setFilters((current) => ({ ...current, itemId: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All items</option>{itemOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="min-w-44 text-xs font-semibold uppercase tracking-wide text-slate-600">Location<select value={filters.locationId} onChange={(event) => setFilters((current) => ({ ...current, locationId: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All locations</option>{locOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="min-w-44 text-xs font-semibold uppercase tracking-wide text-slate-600">Batch<select value={filters.batchId} onChange={(event) => setFilters((current) => ({ ...current, batchId: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All batches</option>{batchOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="min-w-36 text-xs font-semibold uppercase tracking-wide text-slate-600">From date<input type="date" value={filters.dateFrom} onChange={(event) => setFilters((current) => ({ ...current, dateFrom: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900" /></label>
            <label className="min-w-36 text-xs font-semibold uppercase tracking-wide text-slate-600">To date<input type="date" value={filters.dateTo} onChange={(event) => setFilters((current) => ({ ...current, dateTo: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900" /></label>
          </>}
          {activeTab === 'requisitions' && <><label className="min-w-40 text-xs font-semibold uppercase tracking-wide text-slate-600">Status<select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All statuses</option>{['DRAFT','SUBMITTED','APPROVED','PARTIALLY_FULFILLED','FULFILLED','REJECTED','CANCELLED'].map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label><label className="min-w-32 text-xs font-semibold uppercase tracking-wide text-slate-600">Priority<select value={filters.priority} onChange={(event) => setFilters((current) => ({ ...current, priority: event.target.value }))} className="mt-1.5 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal normal-case tracking-normal text-slate-900"><option value="">All</option>{['LOW','NORMAL','HIGH'].map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label></>}
          <button type="submit" className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white btn-tone btn-secondary">Apply filters</button>
        </form>
        {loading ? <div className="p-8 text-sm text-slate-500">Loading inventory…</div> : rows.length === 0 ? <div className="px-5 py-12 text-center"><p className="text-sm font-semibold text-slate-800">No records found</p><p className="mt-1 text-sm text-slate-500">Add an inventory record or adjust your filters.</p></div> : <div className="overflow-x-auto"><table className="w-full min-w-[740px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>{(activeTab === 'items' ? ['Item', 'Type', 'Unit', 'On hand', 'Reserved', 'Available', 'Status', ''] : activeTab === 'locations' ? ['Location', 'Facility', 'Department', 'Type', 'Status', ''] : activeTab === 'batches' ? ['Item', 'Batch / lot', 'Expiry', 'On hand', 'Supplier', ''] : activeTab === 'balances' ? ['Item', 'Location', 'Batch', 'On hand', 'Reserved', 'Available', 'Expiry'] : activeTab === 'requisitions' ? ['Department', 'Status', 'Priority', 'Items', 'Requested', ''] : ['Transaction', 'Item', 'Quantity', 'From', 'To', 'Performed']).map((heading) => <th key={heading} className="px-4 py-3 font-semibold">{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{rows.map((row, index) => {
          const rowId = str(row, 'id') || String(index);
          if (activeTab === 'items') return <tr key={rowId} className={str(selectedItem, 'id') === rowId ? 'bg-blue-50' : ''}><td className="px-4 py-3"><span className="font-semibold text-slate-900">{str(row, 'name')}</span><span className="block text-xs text-slate-500">{str(row, 'code')} · {str(row, 'category')}</span></td><td className="px-4 py-3">{label(str(row, 'itemType'))}</td><td className="px-4 py-3">{str(row, 'unitOfMeasure')}</td><td className="px-4 py-3">{number(row, 'totalOnHand')}</td><td className="px-4 py-3">{number(row, 'totalReserved')}</td><td className="px-4 py-3">{number(row, 'totalAvailable')}</td><td className="px-4 py-3">{get(row, 'active') === false ? 'Inactive' : 'Active'}</td><td className="px-4 py-3"><div className="flex gap-3">{permissions.has('inventory_items.read') && <button onClick={() => void chooseItem(row)} className="text-xs font-semibold text-blue-800">Details</button>}{permissions.has('inventory_items.update') && <button onClick={() => setDialog({ kind: 'item', row })} className="text-xs font-semibold text-slate-700">Edit</button>}</div></td></tr>;
          if (activeTab === 'locations') return <tr key={rowId}><td className="px-4 py-3 font-semibold text-slate-900">{str(row, 'name')}<span className="block text-xs font-normal text-slate-500">{str(row, 'code')}</span></td><td className="px-4 py-3">{str(row, 'facilityName')}<span className="block text-xs text-slate-500">Hospital location: {str(row, 'locationName') || '—'}</span></td><td className="px-4 py-3">{str(row, 'departmentName') || '—'}</td><td className="px-4 py-3">{label(str(row, 'inventoryLocationType'))}</td><td className="px-4 py-3">{get(row, 'active') === false ? 'Inactive' : 'Active'}</td><td className="px-4 py-3">{permissions.has('inventory_locations.update') && <button onClick={() => setDialog({ kind: 'location', row })} className="text-xs font-semibold text-blue-800">Edit</button>}</td></tr>;
          if (activeTab === 'batches') return <tr key={rowId}><td className="px-4 py-3 font-semibold">{str(row, 'itemName')}<span className="block text-xs font-normal text-slate-500">{str(row, 'itemCode')}</span></td><td className="px-4 py-3">{str(row, 'batchNumber') || '—'} / {str(row, 'lotNumber') || '—'}</td><td className="px-4 py-3">{date(get(row, 'expiryDate'))}</td><td className="px-4 py-3">{number(row, 'totalOnHand')}</td><td className="px-4 py-3">{str(row, 'supplierName') || '—'}</td><td className="px-4 py-3">{permissions.has('inventory_batches.update') && <button onClick={() => setDialog({ kind: 'batch', row })} className="text-xs font-semibold text-blue-800">Edit</button>}</td></tr>;
          if (activeTab === 'balances') return <tr key={rowId}><td className="px-4 py-3 font-semibold">{str(row, 'itemName')}<span className="block text-xs font-normal text-slate-500">{str(row, 'itemCode')}</span></td><td className="px-4 py-3">{str(row, 'inventoryLocationName')}</td><td className="px-4 py-3">{str(row, 'batchNumber') || str(row, 'lotNumber') || '—'}</td><td className="px-4 py-3">{number(row, 'quantityOnHand')}</td><td className="px-4 py-3">{number(row, 'quantityReserved')}</td><td className="px-4 py-3 font-semibold">{number(row, 'availableQuantity')}</td><td className="px-4 py-3">{date(get(row, 'expiryDate'))}</td></tr>;
          if (activeTab === 'requisitions') return <tr key={rowId} className={str(selectedReq, 'id') === rowId ? 'bg-blue-50' : ''}><td className="px-4 py-3 font-semibold">{str(row, 'requestingDepartmentName')}</td><td className="px-4 py-3">{label(str(row, 'status'))}</td><td className="px-4 py-3">{label(str(row, 'priority'))}</td><td className="px-4 py-3">{number(row, 'itemCount')}</td><td className="px-4 py-3">{date(get(row, 'requestedAt'))}</td><td className="px-4 py-3"><button onClick={() => void chooseRequisition(row)} className="text-xs font-semibold text-blue-800">Open</button></td></tr>;
          return <tr key={rowId}><td className="px-4 py-3 font-semibold">{label(str(row, 'transactionType'))}</td><td className="px-4 py-3">{str(row, 'itemName')}</td><td className="px-4 py-3">{number(row, 'quantity')}</td><td className="px-4 py-3">{str(row, 'fromLocationName') || '—'}</td><td className="px-4 py-3">{str(row, 'toLocationName') || '—'}</td><td className="px-4 py-3">{str(row, 'performedByName') || date(get(row, 'performedAt'))}</td></tr>;
        })}</tbody></table></div>}
        {!loading && total > 20 && <footer className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3"><p className="text-xs text-slate-500">Showing {page * 20 + 1}–{Math.min((page + 1) * 20, total)} of {total}</p><div className="flex gap-2"><button type="button" disabled={page === 0} onClick={() => setPage((current) => Math.max(0, current - 1))} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-40 btn-tone btn-secondary">Previous</button><button type="button" disabled={(page + 1) * 20 >= total} onClick={() => setPage((current) => current + 1)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-40 btn-tone btn-secondary">Next</button></div></footer>}
      </section>

      {activeTab === 'items' && itemDetailLoading && <section role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Loading inventory item details…</section>}
      {activeTab === 'items' && selectedItem && <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-blue-800">Inventory item details</p><h2 className="mt-1 text-lg font-semibold text-slate-950">{str(selectedItem, 'name')} <span className="text-sm font-normal text-slate-500">{str(selectedItem, 'code')}</span></h2></div>
          <div className="flex gap-2"><button type="button" onClick={viewItemTransactions} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-view">View transaction history</button>{permissions.has('inventory_items.update') && <button type="button" onClick={() => setDialog({ kind: 'item', row: selectedItem })} className="min-h-9 rounded-lg border border-blue-300 px-3 text-xs font-semibold text-blue-800 btn-tone btn-view">Edit item</button>}</div>
        </header>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[
          ['Type / category', `${label(str(selectedItem, 'itemType'))}${str(selectedItem, 'category') ? ` · ${str(selectedItem, 'category')}` : ''}`],
          ['Unit', str(selectedItem, 'unitOfMeasure') || '—'],
          ['Linked medication', [str(selectedItem, 'medicationGenericName'), str(selectedItem, 'medicationBrandName')].filter(Boolean).join(' · ') || 'None'],
          ['Tracking', `Batch ${get(selectedItem, 'trackBatch') === true ? 'on' : 'off'} · Expiry ${get(selectedItem, 'trackExpiry') === true ? 'on' : 'off'}`],
          ['Reorder level', str(selectedItem, 'reorderLevel') || 'Not set'],
          ['Minimum / maximum', `${str(selectedItem, 'minimumLevel') || '—'} / ${str(selectedItem, 'maximumLevel') || '—'}`],
          ['Status', get(selectedItem, 'active') === false ? 'Inactive' : 'Active'],
        ].map(([name, value]) => <div key={name}><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{name}</dt><dd className="mt-1 text-sm text-slate-800">{value}</dd></div>)}</dl>
        <div className="grid gap-3 sm:grid-cols-3">{[['Total on hand', 'totalOnHand'], ['Total reserved', 'totalReserved'], ['Total available', 'totalAvailable']].map(([name, key]) => <div key={key} className="rounded-lg border border-slate-200 px-4 py-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{name}</p><p className="mt-1 text-lg font-semibold text-slate-950">{number(selectedItem, key)}</p></div>)}</div>
        <div className="grid gap-5 xl:grid-cols-2">
          <div><h3 className="text-sm font-semibold text-slate-900">Location balances</h3>{((selectedItem.locations as Row[] | undefined) ?? []).length === 0 ? <p className="mt-2 text-sm text-slate-500">No stock balances are recorded for this item.</p> : <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs"><thead className="text-slate-500"><tr>{['Location / facility', 'Batch', 'On hand', 'Reserved', 'Available'].map((name) => <th key={name} className="px-2 py-2 font-semibold">{name}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{((selectedItem.locations as Row[]) ?? []).map((balance) => <tr key={str(balance, 'id')}><td className="px-2 py-2">{str(balance, 'facilityName')} · {str(balance, 'inventoryLocationName')}</td><td className="px-2 py-2">{str(balance, 'batchNumber') || str(balance, 'lotNumber') || '—'}</td><td className="px-2 py-2">{number(balance, 'quantityOnHand')}</td><td className="px-2 py-2">{number(balance, 'quantityReserved')}</td><td className="px-2 py-2 font-semibold">{number(balance, 'availableQuantity')}</td></tr>)}</tbody></table></div>}</div>
          <div><h3 className="text-sm font-semibold text-slate-900">Batches and expiry</h3>{((selectedItem.batches as Row[] | undefined) ?? []).length === 0 ? <p className="mt-2 text-sm text-slate-500">No batches are recorded for this item.</p> : <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[420px] text-left text-xs"><thead className="text-slate-500"><tr>{['Batch / lot', 'Expiry', 'Supplier', 'On hand'].map((name) => <th key={name} className="px-2 py-2 font-semibold">{name}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{((selectedItem.batches as Row[]) ?? []).map((batch) => <tr key={str(batch, 'id')}><td className="px-2 py-2">{str(batch, 'batchNumber') || '—'} / {str(batch, 'lotNumber') || '—'}</td><td className="px-2 py-2">{date(get(batch, 'expiryDate'))}</td><td className="px-2 py-2">{str(batch, 'supplierName') || '—'}</td><td className="px-2 py-2">{number(batch, 'totalOnHand')}</td></tr>)}</tbody></table></div>}</div>
        </div>
        <div><h3 className="text-sm font-semibold text-slate-900">Recent transactions</h3>{((selectedItem.recentTransactions as Row[] | undefined) ?? []).length === 0 ? <p className="mt-2 text-sm text-slate-500">No stock transactions are recorded for this item.</p> : <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead className="text-slate-500"><tr>{['Date', 'Type', 'Quantity', 'From', 'To', 'Performed by'].map((name) => <th key={name} className="px-2 py-2 font-semibold">{name}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{((selectedItem.recentTransactions as Row[]) ?? []).map((transaction) => <tr key={str(transaction, 'id')}><td className="px-2 py-2">{date(get(transaction, 'performedAt'))}</td><td className="px-2 py-2">{label(str(transaction, 'transactionType'))}</td><td className="px-2 py-2">{number(transaction, 'quantity')}</td><td className="px-2 py-2">{str(transaction, 'fromLocationName') || '—'}</td><td className="px-2 py-2">{str(transaction, 'toLocationName') || '—'}</td><td className="px-2 py-2">{str(transaction, 'performedByName') || str(transaction, 'performedByUsername') || '—'}</td></tr>)}</tbody></table></div>}</div>
      </section>}

      {activeTab === 'requisitions' && selectedReq && ['DRAFT', 'SUBMITTED'].includes(str(selectedReq, 'status')) && permissions.has('stock_requisitions.update') && permissions.has('stock_requisition_items.update') && <div className="flex justify-end"><button type="button" onClick={editRequisition} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-view">Edit requisition</button></div>}
      {activeTab === 'requisitions' && selectedReq && <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-800">Requisition details</p><h2 className="mt-1 text-lg font-semibold">{str(selectedReq, 'requestingDepartmentName')} · {label(str(selectedReq, 'status'))}</h2><p className="mt-1 text-xs text-slate-500">Source: {str(selectedReq, 'sourceLocationName')} · Priority: {label(str(selectedReq, 'priority'))}</p></div><div className="flex flex-wrap gap-2">{str(selectedReq, 'status') === 'DRAFT' && permissions.has('stock_requisitions.update') && <button onClick={() => void runRequisitionAction('submit')} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">Submit</button>}{str(selectedReq, 'status') === 'SUBMITTED' && permissions.has('stock_requisitions.approve') && permissions.has('stock_requisition_items.update') && <><button onClick={() => beginAction('approve')} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white btn-tone btn-confirm">Approve</button><button onClick={() => beginAction('reject')} className="min-h-9 rounded-lg border border-rose-300 px-3 text-xs font-semibold text-rose-800 btn-tone btn-danger">Reject</button></>}{['APPROVED', 'PARTIALLY_FULFILLED'].includes(str(selectedReq, 'status')) && permissions.has('stock_requisitions.fulfill') && permissions.has('stock_requisition_items.update') && <button onClick={() => beginAction('fulfill')} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white">Fulfill</button>}{['DRAFT', 'SUBMITTED', 'APPROVED'].includes(str(selectedReq, 'status')) && permissions.has('stock_requisitions.update') && <button onClick={() => beginAction('cancel')} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-danger">Cancel</button>}</div></div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2">Item</th><th className="py-2">Requested</th><th className="py-2">Approved</th><th className="py-2">Issued</th><th className="py-2">Source available</th></tr></thead><tbody className="divide-y divide-slate-100">{(selectedReq.items as Row[] ?? []).map((line) => <tr key={str(line, 'itemId', 'item_id')}><td className="py-2 font-medium">{str(line, 'itemName')} <span className="text-xs text-slate-500">{str(line, 'itemCode')}</span></td><td className="py-2">{number(line, 'quantityRequested', 'quantity_requested')} {str(line, 'unitOfMeasure')}</td><td className="py-2">{String(get(line, 'quantityApproved') ?? get(line, 'quantity_approved') ?? '—')}</td><td className="py-2">{number(line, 'quantityIssued', 'quantity_issued')}</td><td className="py-2">{number(line, 'sourceAvailable')}</td></tr>)}</tbody></table></div></section>}
    </>}

    {dialog && <ClinicalFormDialog title={dialog.kind === 'stock' ? `Record ${dialog.operation === 'receive' ? 'stock receipt' : dialog.operation === 'adjust' ? 'stock adjustment' : 'stock transfer'}` : `${dialog.row ? 'Update' : 'Create'} ${dialog.kind === 'item' ? 'inventory item' : dialog.kind === 'location' ? 'inventory location' : 'inventory batch'}`} description={dialog.kind === 'stock' ? 'Stock changes and audit history are committed together.' : 'Changes are scoped to your active organization.'} fields={fieldsForDialog()} initialValues={dialog.row ?? (dialog.kind === 'item' ? { itemType: 'OTHER', trackBatch: false, trackExpiry: false, active: true } : dialog.kind === 'location' ? { active: true } : {})} submitLabel="Save" busy={busy} onClose={() => setDialog(null)} onSubmit={saveDialog}/ >}

    {reqCreate && !editingReqId && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-3 sm:p-6"><section role="dialog" aria-modal="true" className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl"><header className="border-b border-slate-200 px-5 py-4"><h2 className="text-lg font-semibold">Create stock requisition</h2><p className="mt-1 text-sm text-slate-600">Creates a draft; submission and approval happen through the requisition lifecycle.</p></header><form onSubmit={(event) => void createRequisition(event)} className="space-y-4 p-5"><div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium">Requesting department<select required value={reqDepartmentId} onChange={(event) => setReqDepartmentId(event.target.value)} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">{[<option key="" value="">Select department</option>, ...departmentOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)]}</select></label><label className="text-sm font-medium">Source inventory location<select required value={reqLocationId} onChange={(event) => setReqLocationId(event.target.value)} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">{[<option key="" value="">Select location</option>, ...locOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)]}</select></label><label className="text-sm font-medium">Priority<select value={reqPriority} onChange={(event) => setReqPriority(event.target.value)} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">{['LOW', 'NORMAL', 'HIGH'].map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label><label className="text-sm font-medium sm:col-span-2">Notes<textarea value={reqNotes} onChange={(event) => setReqNotes(event.target.value)} rows={2} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2"/></label></div><div className="rounded-lg border border-slate-200 p-3"><p className="text-sm font-semibold">Requested items</p><div className="mt-2 grid gap-2 sm:grid-cols-[1fr_140px_auto]"><select value={reqLineItem} onChange={(event) => setReqLineItem(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3"><option value="">Select item</option>{itemOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><input type="number" min="0.000001" step="any" value={reqLineQuantity} onChange={(event) => setReqLineQuantity(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 px-3"/><button type="button" onClick={addReqLine} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold btn-tone btn-confirm">Add item</button></div>{reqLines.length > 0 && <ul className="mt-3 divide-y divide-slate-100">{reqLines.map((line, index) => <li key={`${line.itemId}-${index}`} className="flex justify-between py-2 text-sm"><span>{itemOptions.find((option) => option.value === line.itemId)?.label}</span><span>{line.quantityRequested} <button type="button" onClick={() => setReqLines((current) => current.filter((_, lineIndex) => lineIndex !== index))} className="ml-2 text-rose-700">Remove</button></span></li>)}</ul>}</div>{error && <p role="alert" className="text-sm text-rose-800">{error}</p>}<footer className="flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => setReqCreate(false)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold btn-tone btn-secondary">Close</button><button disabled={busy || reqLines.length === 0} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Creating…' : 'Create draft'}</button></footer></form></section></div>}

    {action && selectedReq && action !== 'reject' && action !== 'cancel' && <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-3 sm:p-6"><section role="dialog" aria-modal="true" className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl"><header className="border-b border-slate-200 px-5 py-4"><h2 className="text-lg font-semibold">{action === 'approve' ? 'Approve requisition quantities' : 'Fulfill requisition'}</h2><p className="mt-1 text-sm text-slate-600">{action === 'fulfill' ? 'Issued quantities are transferred from the source to the department inventory location.' : 'Set an approved quantity for each requested item.'}</p></header><div className="space-y-3 p-5">{actionLines.map((line, index) => { const item = (selectedReq.items as Row[] ?? []).find((row) => str(row, 'itemId', 'item_id') === line.itemId); const choices = (lookups.inventoryItems ?? []).find((row) => str(row, 'id') === line.itemId); const canSelectBatch = get(choices ?? {}, 'trackBatch') === true || get(choices ?? {}, 'trackExpiry') === true; return <div key={line.itemId} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_130px_1fr]"><div><p className="text-sm font-semibold">{str(item, 'itemName')} <span className="font-normal text-slate-500">{str(item, 'unitOfMeasure')}</span></p><p className="mt-1 text-xs text-slate-500">Requested {number(item, 'quantityRequested', 'quantity_requested')} · Approved {number(item, 'quantityApproved', 'quantity_approved')} · Issued {number(item, 'quantityIssued', 'quantity_issued')}</p></div><label className="text-xs font-semibold text-slate-600">{action === 'approve' ? 'Approved quantity' : 'Issue quantity'}<input type="number" min="0" step="any" value={line.quantity} onChange={(event) => setActionLines((current) => current.map((row, i) => i === index ? { ...row, quantity: Number(event.target.value) } : row))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"/></label>{action === 'fulfill' && <div className="space-y-2"><label className="block text-xs font-semibold text-slate-600">Batch {canSelectBatch ? '(required)' : '(if applicable)'}<select value={line.batchId} onChange={(event) => setActionLines((current) => current.map((row, i) => i === index ? { ...row, batchId: event.target.value } : row))} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm"><option value="">Select batch</option>{batchRows.filter((batch) => str(batch, 'itemId', 'item_id') === line.itemId).map((batch) => <option key={str(batch, 'id')} value={str(batch, 'id')}>{str(batch, 'batchNumber') || str(batch, 'lotNumber')} · exp {date(get(batch, 'expiryDate'))}</option>)}</select></label><input aria-label="FEFO override reason" placeholder="FEFO override reason, if needed" value={line.reason} onChange={(event) => setActionLines((current) => current.map((row, i) => i === index ? { ...row, reason: event.target.value } : row))} className="min-h-10 w-full rounded-lg border border-slate-300 px-2 text-sm"/></div>}</div>; })}</div><footer className="flex justify-end gap-2 border-t border-slate-100 px-5 py-4"><button type="button" disabled={busy} onClick={() => setAction(null)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold btn-tone btn-danger">Cancel</button><button type="button" disabled={busy} onClick={() => void runRequisitionAction(action)} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Saving…' : action === 'approve' ? 'Approve' : 'Issue selected quantities'}</button></footer></section></div>}
    {(action === 'reject' || action === 'cancel') && <ClinicalFormDialog title={`${label(action)} requisition`} description="A reason is optional and will be included in the audit record." fields={[{ name: 'reason', label: 'Reason', type: 'textarea' }]} submitLabel={label(action)} busy={busy} onClose={() => setAction(null)} onSubmit={(values) => runRequisitionAction(action, values)}/>}
  </main>;
}
