'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { RevealMarker } from '@/components/ui/use-reveal';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { CURRENCIES } from '@/lib/form-options';
import { toneClassFor } from '@/lib/button-tone';

type Row = Record<string, unknown>;
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type PageData = { items: Row[]; total: number; limit: number; offset: number };
type Lookups = { suppliers: Row[]; facilities: Row[]; departments: Row[]; items: Row[]; locations: Row[] };
type Line = { itemId: string; quantity: string; unitCost: string; discountAmount: string; taxAmount: string };
type ReceiptLine = { purchaseOrderItemId: string; quantityReceived: string; quantityRejected: string; rejectionReason: string; batchNumber: string; lotNumber: string; manufacturedDate: string; expiryDate: string };

function text(row: Row | undefined, key: string, fallback = '—') {
  const value = row?.[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

function date(value: unknown) {
  if (typeof value !== 'string') return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
}

function money(value: unknown, currency = 'USD') {
  if (typeof value !== 'string' && typeof value !== 'number') return '—';
  const [whole, fraction = '00'] = String(value).split('.');
  try { return `${currency} ${new Intl.NumberFormat().format(BigInt(whole))}.${fraction.padEnd(2, '0').slice(0, 2)}`; }
  catch { return `${currency} ${whole}.${fraction.padEnd(2, '0').slice(0, 2)}`; }
}

function remainingQuantity(orderedValue: unknown, receivedValue: unknown) {
  const milli = (value: unknown) => {
    const stringValue = typeof value === 'string' || typeof value === 'number' ? String(value) : '0';
    const [whole, fraction = ''] = stringValue.split('.');
    return BigInt(whole || '0') * BigInt(1000) + BigInt(fraction.padEnd(3, '0').slice(0, 3));
  };
  const remaining = milli(orderedValue) - milli(receivedValue);
  const safe = remaining > BigInt(0) ? remaining : BigInt(0);
  return `${safe / BigInt(1000)}.${String(safe % BigInt(1000)).padStart(3, '0')}`;
}

async function api<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  let envelope: Envelope<T>;
  try { envelope = await response.json() as Envelope<T>; }
  catch { throw new Error('Procurement returned an unreadable response.'); }
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    throw new Error(envelope.error?.message || (response.status === 403 ? 'Your role cannot perform this Procurement action.' : 'The Procurement request could not be completed.'));
  }
  return envelope.data;
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-900">{title}</h2>{action}</header><div className="p-4">{children}</div></section>;
}

function Button({ children, onClick, disabled = false, tone = 'primary', type = 'button' }: { children: ReactNode; onClick?: () => void; disabled?: boolean; tone?: 'primary' | 'quiet' | 'danger'; type?: 'button' | 'submit' }) {
  const colors = tone === 'danger' ? 'border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100' : tone === 'quiet' ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50' : 'bg-blue-700 text-white hover:bg-blue-800';
  return <button type={type} onClick={onClick} disabled={disabled} className={`min-h-9 rounded-md px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${colors} ${toneClassFor(children, tone)}`}>{children}</button>;
}

function Status({ value }: { value: string }) {
  const tone = ['approved', 'received', 'posted'].includes(value) ? 'bg-emerald-50 text-emerald-800' : ['rejected', 'cancelled'].includes(value) ? 'bg-rose-50 text-rose-800' : ['submitted', 'partially_received'].includes(value) ? 'bg-blue-50 text-blue-800' : 'bg-slate-100 text-slate-700';
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${tone}`}>{value.replaceAll('_', ' ')}</span>;
}

function Field({ label, children, required = false }: { label: string; children: ReactNode; required?: boolean }) {
  return <label className="grid gap-1 text-xs font-medium text-slate-700"><span>{label}{required ? ' *' : ''}</span>{children}</label>;
}

const control = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';

export function ProcurementWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const can = (permission: string) => permissions.has(permission);
  const canReadPO = can('purchase_orders.read');
  const canReadGR = can('goods_receipts.read');
  const canCreatePO = can('purchase_orders.create');
  const canCreateGR = can('goods_receipts.create');
  const [tab, setTab] = useState<'orders' | 'receipts'>('orders');
  const [orders, setOrders] = useState<PageData>({ items: [], total: 0, limit: 25, offset: 0 });
  const [receipts, setReceipts] = useState<PageData>({ items: [], total: 0, limit: 25, offset: 0 });
  const [summary, setSummary] = useState<Row | null>(null);
  const [lookups, setLookups] = useState<Lookups>({ suppliers: [], facilities: [], departments: [], items: [], locations: [] });
  const [selected, setSelected] = useState<{ kind: 'order' | 'receipt'; data: Row } | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'order' | 'receipt' | null>(null);
  const [editId, setEditId] = useState('');
  const [reasonAction, setReasonAction] = useState<{ kind: 'order' | 'receipt'; id: string; action: 'reject' | 'cancel' } | null>(null);
  const [reason, setReason] = useState('');
  const [selectedPoId, setSelectedPoId] = useState('');
  const [receiptPo, setReceiptPo] = useState<Row | null>(null);
  const [poFields, setPoFields] = useState({ supplierId: '', facilityId: '', departmentId: '', currency: 'USD', expectedAt: '', notes: '' });
  const [poLines, setPoLines] = useState<Line[]>([{ itemId: '', quantity: '1.000', unitCost: '0.00', discountAmount: '0.00', taxAmount: '0.00' }]);
  const [receiptFields, setReceiptFields] = useState({ locationId: '', notes: '' });
  const [receiptLines, setReceiptLines] = useState<ReceiptLine[]>([]);
  const [receivableOrders, setReceivableOrders] = useState<Row[]>([]);
  const reload = useCallback(() => setRefresh((value) => value + 1), []);

  useEffect(() => {
    if (!token) return;
    let live = true;
    const load = async () => {
      setLoading(true); setError('');
      try {
        const params = new URLSearchParams({ limit: '25', offset: String(offset) });
        if (search.trim()) params.set('search', search.trim());
        if (status) params.set('status', status);
        const requests: Promise<unknown>[] = [];
        const indexes: { orders?: number; receipts?: number; summary?: number; lookups?: number } = {};
        if (canReadPO && tab === 'orders') { indexes.orders = requests.length; requests.push(api<PageData>(token, `/api/v1/purchase-orders?${params}`)); }
        if (canReadGR && tab === 'receipts') { indexes.receipts = requests.length; requests.push(api<PageData>(token, `/api/v1/goods-receipts?${params}`)); }
        if (canReadPO && canReadGR) { indexes.summary = requests.length; requests.push(api<Row>(token, '/api/v1/procurement/summary')); }
        if (canCreatePO || canCreateGR || canReadPO || canReadGR) { indexes.lookups = requests.length; requests.push(api<Lookups>(token, '/api/v1/procurement/lookups')); }
        const values = await Promise.all(requests);
        if (!live) return;
        if (indexes.orders !== undefined) setOrders(values[indexes.orders] as PageData);
        if (indexes.receipts !== undefined) setReceipts(values[indexes.receipts] as PageData);
        if (indexes.summary !== undefined) setSummary(values[indexes.summary] as Row);
        if (indexes.lookups !== undefined) setLookups(values[indexes.lookups] as Lookups);
      } catch (cause) { if (live) setError(cause instanceof Error ? cause.message : 'Procurement data could not be loaded.'); }
      finally { if (live) setLoading(false); }
    };
    void load();
    return () => { live = false; };
  }, [token, canReadPO, canReadGR, canCreatePO, canCreateGR, tab, offset, search, status, refresh]);

  const showDetail = async (kind: 'order' | 'receipt', id: string) => {
    setActionError('');
    try {
      const data = await api<Row>(token, kind === 'order' ? `/api/v1/purchase-orders/${encodeURIComponent(id)}` : `/api/v1/goods-receipts/${encodeURIComponent(id)}`);
      setSelected({ kind, data });
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'Record details could not be loaded.'); }
  };

  const perform = async (kind: 'order' | 'receipt', id: string, action: string, body: Row = {}): Promise<boolean> => {
    const noun = kind === 'order' ? 'Purchase Order' : 'Goods Receipt';
    const endpoint = kind === 'order' ? `/api/v1/purchase-orders/${encodeURIComponent(id)}/actions/${action}` : `/api/v1/goods-receipts/${encodeURIComponent(id)}/actions/${action}`;
    if (['approve', 'post', 'cancel'].includes(action) && !window.confirm(`${action === 'post' ? 'Post this Goods Receipt and increase Inventory stock?' : `${action[0]?.toUpperCase()}${action.slice(1)} this ${noun}?`}`)) return false;
    setBusy(true); setActionError(''); setNotice('');
    try {
      const data = await api<Row>(token, endpoint, { method: 'POST', body: JSON.stringify(body) });
      setSelected({ kind, data }); setNotice(`${noun} ${action} action completed.`); reload();
      return true;
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : `${noun} action failed.`); return false; }
    finally { setBusy(false); }
  };

  const startCreateOrder = () => {
    setEditId(''); setPoFields({ supplierId: '', facilityId: '', departmentId: '', currency: 'USD', expectedAt: '', notes: '' });
    setPoLines([{ itemId: '', quantity: '1.000', unitCost: '0.00', discountAmount: '0.00', taxAmount: '0.00' }]); setDialog('order');
  };

  const editOrder = (data: Row) => {
    setEditId(text(data, 'id', ''));
    setPoFields({ supplierId: text(data, 'supplier_id', ''), facilityId: text(data, 'facility_id', ''), departmentId: text(data, 'department_id', ''), currency: text(data, 'currency', 'USD'), expectedAt: typeof data.expected_at === 'string' ? String(data.expected_at).slice(0, 10) : '', notes: text(data, 'notes', '') === '—' ? '' : text(data, 'notes', '') });
    const rows = Array.isArray(data.items) ? data.items as Row[] : [];
    setPoLines(rows.map((row) => ({ itemId: text(row, 'item_id', ''), quantity: text(row, 'quantity', '1.000'), unitCost: text(row, 'unit_cost', '0.00'), discountAmount: text(row, 'discount_amount', '0.00'), taxAmount: text(row, 'tax_amount', '0.00') })));
    setDialog('order');
  };

  const loadPOForReceipt = async (purchaseOrderId: string): Promise<Row | null> => {
    setSelectedPoId(purchaseOrderId); setReceiptPo(null); setReceiptLines([]);
    if (!purchaseOrderId) return null;
    try {
      const data = await api<Row>(token, `/api/v1/purchase-orders/${encodeURIComponent(purchaseOrderId)}`);
      setReceiptPo(data);
      const lines = Array.isArray(data.items) ? data.items as Row[] : [];
      setReceiptLines(lines.map((line) => ({ purchaseOrderItemId: text(line, 'id', ''), quantityReceived: '0.000', quantityRejected: '0.000', rejectionReason: '', batchNumber: '', lotNumber: '', manufacturedDate: '', expiryDate: '' })));
      return data;
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'Purchase Order items could not be loaded.'); return null; }
  };

  const startCreateReceipt = async () => {
    setEditId(''); setSelectedPoId(''); setReceiptPo(null); setReceiptFields({ locationId: '', notes: '' }); setReceiptLines([]); setReceivableOrders([]); setDialog('receipt'); setBusy(true); setActionError('');
    try {
      const [approved, partial] = await Promise.all(['approved','partially_received'].map((workflowStatus) => {
        const params = new URLSearchParams({ status: workflowStatus, limit: '100', offset: '0' });
        return api<PageData>(token, `/api/v1/purchase-orders?${params}`);
      }));
      setReceivableOrders([...approved.items,...partial.items]);
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'Approved Purchase Orders could not be loaded.'); }
    finally { setBusy(false); }
  };

  const editReceipt = async (data: Row) => {
    setEditId(text(data, 'id', '')); setSelectedPoId(text(data, 'purchase_order_id', ''));
    setReceiptFields({ locationId: text(data, 'inventory_location_id', ''), notes: text(data, 'notes', '') === '—' ? '' : text(data, 'notes', '') });
    const order = await loadPOForReceipt(text(data, 'purchase_order_id', ''));
    if (order) setReceivableOrders([order]);
    const rows = Array.isArray(data.items) ? data.items as Row[] : [];
    setReceiptLines(rows.map((line) => ({ purchaseOrderItemId: text(line, 'purchase_order_item_id', ''), quantityReceived: text(line, 'quantity_received', '0.000'), quantityRejected: text(line, 'quantity_rejected', '0.000'), rejectionReason: text(line, 'rejection_reason', '') === '—' ? '' : text(line, 'rejection_reason', ''), batchNumber: text(line, 'batch_number', '') === '—' ? '' : text(line, 'batch_number', ''), lotNumber: text(line, 'lot_number', '') === '—' ? '' : text(line, 'lot_number', ''), manufacturedDate: text(line, 'manufactured_date', '').slice(0, 10), expiryDate: text(line, 'expiry_date', '').slice(0, 10) })));
    setDialog('receipt');
  };

  const saveOrder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setActionError('');
    const payload = { ...poFields, departmentId: poFields.departmentId || null, expectedAt: poFields.expectedAt || null, items: poLines };
    try {
      const data = await api<Row>(token, editId ? `/api/v1/purchase-orders/${editId}` : '/api/v1/purchase-orders', { method: editId ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      setSelected({ kind: 'order', data }); setDialog(null); setNotice(editId ? 'Draft Purchase Order updated.' : 'Draft Purchase Order created.'); reload();
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'Purchase Order could not be saved.'); }
    finally { setBusy(false); }
  };

  const saveReceipt = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setActionError('');
    const items = receiptLines.filter((line) => line.quantityReceived !== '0.000' || line.quantityRejected !== '0.000').map((line) => ({
      ...line, rejectionReason: line.rejectionReason || null, batchNumber: line.batchNumber || null, lotNumber: line.lotNumber || null,
      manufacturedDate: line.manufacturedDate || null, expiryDate: line.expiryDate || null,
    }));
    const payload = { purchaseOrderId: selectedPoId, locationId: receiptFields.locationId, notes: receiptFields.notes || null, items };
    try {
      const data = await api<Row>(token, editId ? `/api/v1/goods-receipts/${editId}` : '/api/v1/goods-receipts', { method: editId ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      setSelected({ kind: 'receipt', data }); setDialog(null); setNotice(editId ? 'Draft Goods Receipt updated.' : 'Draft Goods Receipt created.'); reload();
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'Goods Receipt could not be saved.'); }
    finally { setBusy(false); }
  };

  const reasonSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reasonAction) return;
    const { kind, id, action } = reasonAction;
    const succeeded = await perform(kind, id, action, { reason });
    if (succeeded) { setReasonAction(null); setReason(''); }
  };

  const detailItems = selected && Array.isArray(selected.data.items) ? selected.data.items as Row[] : [];
  const page = tab === 'orders' ? orders : receipts;
  const pageCount = Math.max(1, Math.ceil(page.total / 25));
  const currentPage = Math.floor(offset / 25) + 1;
  const canEditSelected = selected?.kind === 'order' ? can('purchase_orders.update') && selected.data.status === 'draft' : selected?.kind === 'receipt' ? can('goods_receipts.update') && selected.data.status === 'draft' : false;
  if (!canReadPO && !canReadGR) return <main className="mx-auto max-w-4xl p-6"><div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your role does not have permission to read Procurement records.</div></main>;

  return <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">Operations / Supply chain</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">Procurement</h1><p className="mt-1 max-w-2xl text-sm text-slate-600">Purchase Orders, approval history, and controlled goods receiving into Inventory.</p></div><div className="flex gap-2">{tab === 'orders' && canCreatePO && <Button onClick={startCreateOrder}>New Purchase Order</Button>}{tab === 'receipts' && canCreateGR && <Button onClick={startCreateReceipt}>New Goods Receipt</Button>}</div></header>

    {summary && <section aria-label="Procurement summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[
      ['Purchase Orders', text(summary.purchaseOrders as Row, 'total', '0')], ['Awaiting approval', text(summary.purchaseOrders as Row, 'submitted', '0')],
      ['Awaiting receipt', text(summary.purchaseOrders as Row, 'approved', '0')], ['Goods Receipts', text(summary.goodsReceipts as Row, 'total', '0')],
    ].map(([label, value]) => <article key={label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"><p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{value}</p></article>)}</section>}

    {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
    {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {actionError && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{actionError}</div>}

    <div className="flex gap-2 border-b border-slate-200" role="tablist" aria-label="Procurement records">
      <button role="tab" aria-selected={tab === 'orders'} onClick={() => { setTab('orders'); setOffset(0); setStatus(''); }} className={`min-h-10 border-b-2 px-3 text-sm font-semibold ${tab === 'orders' ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600'}`}>Purchase Orders</button>
      <button role="tab" aria-selected={tab === 'receipts'} disabled={!canReadGR} onClick={() => { setTab('receipts'); setOffset(0); setStatus(''); }} className={`min-h-10 border-b-2 px-3 text-sm font-semibold disabled:opacity-40 ${tab === 'receipts' ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600'}`}>Goods Receipts</button>
    </div>

    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,0.85fr)]">
      <Panel title={tab === 'orders' ? 'Purchase Order register' : 'Goods Receipt register'} action={<span className="text-xs text-slate-500">{page.total} records</span>}>
        <div className="mb-4 flex flex-wrap gap-2"><label className="sr-only" htmlFor="procurement-search">Search Procurement records</label><input id="procurement-search" className={`${control} min-w-56 flex-1`} value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0); }} placeholder="Search document, Supplier"/><select aria-label="Filter by workflow status" className={`${control} w-auto min-w-40`} value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0); }}><option value="">All statuses</option>{(tab === 'orders' ? ['draft','submitted','approved','partially_received','received','rejected','cancelled'] : ['draft','posted','cancelled']).map((value) => <option key={value} value={value}>{value.replaceAll('_',' ')}</option>)}</select></div>
        {loading ? <div className="py-12 text-center text-sm text-slate-500">Loading Procurement records…</div> : page.items.length === 0 ? <div className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center"><p className="text-sm font-semibold text-slate-800">No records found</p><p className="mt-1 text-sm text-slate-500">Create a Purchase Order or adjust your search and status filters.</p></div> : <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead><tr className="border-b text-xs uppercase tracking-wide text-slate-500">{(tab === 'orders' ? ['Document','Supplier','Facility','Date','Total','Status'] : ['Receipt','Purchase Order','Supplier','Location','Date','Status']).map((heading) => <th key={heading} className="px-3 py-2 font-semibold">{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{page.items.map((row) => { const id = text(row,'id',''); return <tr key={id} onClick={() => void showDetail(tab === 'orders' ? 'order' : 'receipt',id)} className={`cursor-pointer hover:bg-blue-50 ${selected?.data.id === id ? 'bg-blue-50' : ''}`}>
          <td className="px-3 py-3 font-semibold text-slate-900">{text(row,tab === 'orders' ? 'po_number' : 'receipt_number')}</td>{tab === 'orders' ? <><td className="px-3 py-3 text-slate-700">{text(row,'supplier_name')}</td><td className="px-3 py-3 text-slate-700">{text(row,'facility_name')}</td><td className="px-3 py-3 text-slate-700">{date(row.ordered_at)}</td><td className="px-3 py-3 text-slate-700">{money(row.total_amount,text(row,'currency','USD'))}</td></> : <><td className="px-3 py-3 text-slate-700">{text(row,'po_number')}</td><td className="px-3 py-3 text-slate-700">{text(row,'supplier_name')}</td><td className="px-3 py-3 text-slate-700">{text(row,'location_name')}</td><td className="px-3 py-3 text-slate-700">{date(row.received_at)}</td></>}<td className="px-3 py-3"><Status value={text(row,'status','unknown')}/></td>
        </tr>; })}</tbody></table></div>}
        <div className="mt-4 flex items-center justify-between text-xs text-slate-500"><span>Page {currentPage} of {pageCount}</span><div className="flex gap-2"><Button tone="quiet" disabled={offset === 0} onClick={() => setOffset(Math.max(0,offset-25))}>Previous</Button><Button tone="quiet" disabled={offset+25 >= page.total} onClick={() => setOffset(offset+25)}>Next</Button></div></div>
      </Panel>

      <Panel title={selected ? (selected.kind === 'order' ? 'Purchase Order details' : 'Goods Receipt details') : 'Workflow details'} action={selected && <Status value={text(selected.data,'status','unknown')}/> }>
        <RevealMarker openKey={selected ? `${selected.kind}:${text(selected.data, 'id', '')}` : null}/>{!selected ? <div className="py-8 text-sm text-slate-500">Select a record to review its lines and available workflow actions.</div> : <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-sm"><div><p className="text-xs text-slate-500">Document</p><p className="mt-1 font-semibold">{text(selected.data,selected.kind==='order'?'po_number':'receipt_number')}</p></div><div><p className="text-xs text-slate-500">Supplier</p><p className="mt-1">{text(selected.data,'supplier_name')}</p></div><div><p className="text-xs text-slate-500">Facility / location</p><p className="mt-1">{text(selected.data,selected.kind==='order'?'facility_name':'location_name')}</p></div><div><p className="text-xs text-slate-500">Total / date</p><p className="mt-1">{selected.kind==='order'?money(selected.data.total_amount,text(selected.data,'currency','USD')):date(selected.data.received_at)}</p></div></div>
          {selected.kind==='order' && <div className="grid grid-cols-2 gap-2 text-xs"><div className="rounded-md border border-slate-200 p-2"><span className="text-slate-500">Subtotal</span><p className="mt-1 font-semibold">{money(selected.data.subtotal,text(selected.data,'currency','USD'))}</p></div><div className="rounded-md border border-slate-200 p-2"><span className="text-slate-500">Discount / tax</span><p className="mt-1 font-semibold">{money(selected.data.discount_amount,text(selected.data,'currency','USD'))} / {money(selected.data.tax_amount,text(selected.data,'currency','USD'))}</p></div></div>}
          <div><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{selected.kind==='order'?'Ordered items':'Received items'}</h3>{detailItems.length===0?<p className="text-sm text-slate-500">No line items.</p>:<div className="space-y-2">{detailItems.map((line,index)=><div key={text(line,'id',String(index))} className="rounded-lg border border-slate-200 p-3 text-xs"><p className="font-semibold text-slate-900">{text(line,'item_name_snapshot',text(line,'item_id'))} <span className="font-normal text-slate-500">{text(line,'item_code_snapshot','')}</span></p>{selected.kind==='order'?<p className="mt-1 text-slate-600">{text(line,'quantity')} {text(line,'unit_snapshot')} × {money(line.unit_cost,text(selected.data,'currency','USD'))} · line total {money(line.line_total,text(selected.data,'currency','USD'))}</p>:<p className="mt-1 text-slate-600">Accepted {text(line,'quantity_received')} · rejected {text(line,'quantity_rejected')} · {text(line,'batch_number','No batch')}</p>}</div>)}</div>}</div>
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {canEditSelected && <Button tone="quiet" onClick={() => selected.kind==='order'?editOrder(selected.data):void editReceipt(selected.data)}>Edit draft</Button>}
            {selected.kind==='order' && selected.data.status==='draft' && can('purchase_orders.submit') && <Button disabled={busy} onClick={() => void perform('order',text(selected.data,'id'), 'submit')}>Submit for approval</Button>}
            {selected.kind==='order' && selected.data.status==='submitted' && can('purchase_orders.approve') && <Button disabled={busy} onClick={() => void perform('order',text(selected.data,'id'),'approve')}>Approve</Button>}
            {selected.kind==='order' && selected.data.status==='submitted' && can('purchase_orders.reject') && <Button tone="danger" disabled={busy} onClick={() => {setReasonAction({kind:'order',id:text(selected.data,'id'),action:'reject'});setReason('');}}>Reject</Button>}
            {selected.kind==='order' && ['draft','submitted','approved'].includes(text(selected.data,'status')) && can('purchase_orders.cancel') && <Button tone="danger" disabled={busy} onClick={() => {setReasonAction({kind:'order',id:text(selected.data,'id'),action:'cancel'});setReason('');}}>Cancel</Button>}
            {selected.kind==='receipt' && selected.data.status==='draft' && can('goods_receipts.post') && <Button disabled={busy} onClick={() => void perform('receipt',text(selected.data,'id'),'post')}>Post to Inventory</Button>}
            {selected.kind==='receipt' && selected.data.status==='draft' && can('goods_receipts.cancel') && <Button tone="danger" disabled={busy} onClick={() => {setReasonAction({kind:'receipt',id:text(selected.data,'id'),action:'cancel'});setReason('');}}>Cancel draft</Button>}
          </div>
        </div>}
      </Panel>
    </div>

    {dialog==='order' && <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-3"><section role="dialog" aria-modal="true" aria-labelledby="po-dialog-title" className="max-h-[95vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl"><div className="flex items-start justify-between gap-3"><div><h2 id="po-dialog-title" className="text-lg font-semibold text-slate-950">{editId?'Edit draft Purchase Order':'Create Purchase Order'}</h2><p className="mt-1 text-sm text-slate-600">Prices and totals are validated and calculated by the server and PostgreSQL.</p></div><Button tone="quiet" onClick={()=>setDialog(null)}>Close</Button></div>
      <form className="mt-4 space-y-4" onSubmit={(event)=>void saveOrder(event)}><div className="grid gap-3 sm:grid-cols-2"><Field label="Supplier" required><select className={control} required value={poFields.supplierId} onChange={(event)=>setPoFields({...poFields,supplierId:event.target.value})}><option value="">Select active Supplier</option>{lookups.suppliers.map((row)=><option key={text(row,'id')} value={text(row,'id')}>{text(row,'name')}</option>)}</select></Field><Field label="Facility" required><select className={control} required value={poFields.facilityId} onChange={(event)=>setPoFields({...poFields,facilityId:event.target.value,departmentId:''})}><option value="">Select facility</option>{lookups.facilities.map((row)=><option key={text(row,'id')} value={text(row,'id')}>{text(row,'name')}</option>)}</select></Field><Field label="Department"><select className={control} value={poFields.departmentId} onChange={(event)=>setPoFields({...poFields,departmentId:event.target.value})}><option value="">No department</option>{lookups.departments.filter((row)=>text(row,'facility_id')===poFields.facilityId).map((row)=><option key={text(row,'id')} value={text(row,'id')}>{text(row,'name')}</option>)}</select></Field><Field label="Currency"><ChoiceSelect className={control} required options={CURRENCIES} value={poFields.currency} onChange={(value)=>setPoFields({...poFields,currency:value})}/></Field><Field label="Expected delivery"><input type="date" className={control} value={poFields.expectedAt} onChange={(event)=>setPoFields({...poFields,expectedAt:event.target.value})}/></Field><Field label="Notes"><input className={control} maxLength={4000} value={poFields.notes} onChange={(event)=>setPoFields({...poFields,notes:event.target.value})}/></Field></div>
      <div className="rounded-lg border border-slate-200"><div className="flex items-center justify-between border-b border-slate-100 px-3 py-2"><h3 className="text-sm font-semibold">Line items</h3><Button tone="quiet" onClick={()=>setPoLines([...poLines,{itemId:'',quantity:'1.000',unitCost:'0.00',discountAmount:'0.00',taxAmount:'0.00'}])}>Add line</Button></div><div className="space-y-3 p-3">{poLines.map((line,index)=><div key={index} className="grid gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-6"><Field label="Inventory item" required><select className={control} required value={line.itemId} onChange={(event)=>setPoLines(poLines.map((row,i)=>i===index?{...row,itemId:event.target.value}:row))}><option value="">Select item</option>{lookups.items.map((row)=><option key={text(row,'id')} value={text(row,'id')}>{text(row,'code')} · {text(row,'name')}</option>)}</select></Field>{(['quantity','unitCost','discountAmount','taxAmount'] as const).map((key)=><Field key={key} label={key==='quantity'?'Quantity':key==='unitCost'?'Unit cost':key==='discountAmount'?'Discount':'Tax'} required><input className={control} inputMode="decimal" min="0" step={key==='quantity'?'0.001':'0.01'} required value={line[key]} onChange={(event)=>setPoLines(poLines.map((row,i)=>i===index?{...row,[key]:event.target.value}:row))}/></Field>)}<div className="flex items-end"><Button tone="quiet" disabled={poLines.length===1} onClick={()=>setPoLines(poLines.filter((_,i)=>i!==index))}>Remove</Button></div></div>)}</div></div>
      {actionError&&<div role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-800">{actionError}</div>}<div className="flex justify-end gap-2"><Button tone="quiet" onClick={()=>setDialog(null)}>Close</Button><Button type="submit" disabled={busy}>{busy?'Saving…':editId?'Save draft':'Create draft'}</Button></div></form></section></div>}

    {dialog==='receipt' && <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-3"><section role="dialog" aria-modal="true" aria-labelledby="gr-dialog-title" className="max-h-[95vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl"><div className="flex items-start justify-between gap-3"><div><h2 id="gr-dialog-title" className="text-lg font-semibold text-slate-950">{editId?'Edit draft Goods Receipt':'Create Goods Receipt'}</h2><p className="mt-1 text-sm text-slate-600">Posting will atomically record accepted stock and update the Purchase Order.</p></div><Button tone="quiet" onClick={()=>setDialog(null)}>Close</Button></div>
      <form className="mt-4 space-y-4" onSubmit={(event)=>void saveReceipt(event)}><div className="grid gap-3 sm:grid-cols-2"><Field label="Approved Purchase Order" required><select className={control} required value={selectedPoId} disabled={!!editId} onChange={(event)=>void loadPOForReceipt(event.target.value)}><option value="">Select Purchase Order</option>{receivableOrders.map((row)=><option key={text(row,'id')} value={text(row,'id')}>{text(row,'po_number')} · {text(row,'supplier_name')}</option>)}</select></Field><Field label="Receiving Inventory location" required><select className={control} required value={receiptFields.locationId} onChange={(event)=>setReceiptFields({...receiptFields,locationId:event.target.value})}><option value="">Select location</option>{lookups.locations.filter((row)=>!receiptPo||text(row,'facility_id')===text(receiptPo,'facility_id')).map((row)=><option key={text(row,'id')} value={text(row,'id')}>{text(row,'name')}</option>)}</select></Field><Field label="Receipt notes"><input className={control} value={receiptFields.notes} maxLength={4000} onChange={(event)=>setReceiptFields({...receiptFields,notes:event.target.value})}/></Field></div>
      {receiptPo&&<div className="space-y-3">{receiptLines.map((line,index)=>{const poLine=(Array.isArray(receiptPo.items)?receiptPo.items as Row[]:[]).find((row)=>text(row,'id')===line.purchaseOrderItemId);return <div key={line.purchaseOrderItemId} className="rounded-lg border border-slate-200 p-3"><div className="mb-2 flex flex-wrap justify-between gap-2 text-sm"><span className="font-semibold">{text(poLine,'item_name_snapshot',text(poLine,'item_id'))}</span><span className="text-xs text-slate-500">Remaining {poLine?remainingQuantity(poLine.quantity,poLine.quantity_received):'—'} {text(poLine,'unit_snapshot','')}</span></div><div className="grid gap-2 sm:grid-cols-4"><Field label="Accepted quantity"><input className={control} inputMode="decimal" min="0" step="0.001" value={line.quantityReceived} onChange={(event)=>setReceiptLines(receiptLines.map((row,i)=>i===index?{...row,quantityReceived:event.target.value}:row))}/></Field><Field label="Rejected quantity"><input className={control} inputMode="decimal" min="0" step="0.001" value={line.quantityRejected} onChange={(event)=>setReceiptLines(receiptLines.map((row,i)=>i===index?{...row,quantityRejected:event.target.value}:row))}/></Field><Field label="Rejection reason"><input className={control} value={line.rejectionReason} onChange={(event)=>setReceiptLines(receiptLines.map((row,i)=>i===index?{...row,rejectionReason:event.target.value}:row))}/></Field><Field label="Batch number"><input className={control} value={line.batchNumber} onChange={(event)=>setReceiptLines(receiptLines.map((row,i)=>i===index?{...row,batchNumber:event.target.value}:row))}/></Field><Field label="Lot number"><input className={control} value={line.lotNumber} onChange={(event)=>setReceiptLines(receiptLines.map((row,i)=>i===index?{...row,lotNumber:event.target.value}:row))}/></Field><Field label="Manufactured date"><input type="date" className={control} value={line.manufacturedDate} onChange={(event)=>setReceiptLines(receiptLines.map((row,i)=>i===index?{...row,manufacturedDate:event.target.value}:row))}/></Field><Field label="Expiry date"><input type="date" className={control} value={line.expiryDate} onChange={(event)=>setReceiptLines(receiptLines.map((row,i)=>i===index?{...row,expiryDate:event.target.value}:row))}/></Field></div></div>;})}</div>}
      {actionError&&<div role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-800">{actionError}</div>}<div className="flex justify-end gap-2"><Button tone="quiet" onClick={()=>setDialog(null)}>Close</Button><Button type="submit" disabled={busy||!receiptPo}>{busy?'Saving…':editId?'Save draft':'Create draft'}</Button></div></form></section></div>}

    {reasonAction && <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-3"><section role="dialog" aria-modal="true" aria-labelledby="reason-dialog-title" className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl"><h2 id="reason-dialog-title" className="text-lg font-semibold">{reasonAction.action==='reject'?'Reject Purchase Order':'Cancel record'}</h2><p className="mt-1 text-sm text-slate-600">Enter a reason. It will be retained in the workflow audit history.</p><form className="mt-4 space-y-3" onSubmit={(event)=>void reasonSubmit(event)}><Field label="Reason" required><textarea required minLength={2} maxLength={1000} className={`${control} min-h-24 py-2`} value={reason} onChange={(event)=>setReason(event.target.value)}/></Field>{actionError&&<p role="alert" className="text-sm text-rose-700">{actionError}</p>}<div className="flex justify-end gap-2"><Button tone="quiet" onClick={()=>setReasonAction(null)}>Close</Button><Button type="submit" tone="danger" disabled={busy||!reason.trim()}>{busy?'Saving…':'Confirm'}</Button></div></form></section></div>}
  </main>;
}
