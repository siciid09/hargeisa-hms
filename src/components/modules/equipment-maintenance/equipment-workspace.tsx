'use client';
import { DateTimeField } from '@/components/ui/date-field';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { equipmentRequest } from './equipment-api';
import { RevealMarker } from '@/components/ui/use-reveal';

type Row = Record<string, unknown>;
type Page<T> = { items: T[]; total: number; limit: number; offset: number; summary?: Record<string, number> };
type Facility = { id: string; name: string; code?: string };
type Department = { id: string; name: string; code?: string };
type Location = { id: string; name: string; code?: string };
type UiAction = { key: string; action?: string; label: string; permission: string; reason?: boolean; evidence?: boolean; work?: boolean; decision?: 'verified' | 'returned_for_rework' };
type Props = { mode: 'equipment' | 'maintenance' };
const lifecycleLabels: Record<string, string> = {
  legacy_review: 'Legacy review', registered: 'Registered', commissioning: 'Commissioning', in_service: 'In service',
  out_of_service: 'Out of service', under_maintenance: 'Under maintenance', return_review: 'Return review', decommissioned: 'Decommissioned', disposed: 'Disposed',
};
const workLabels: Record<string, string> = {
  legacy_review: 'Legacy review', reported: 'Reported', triaged: 'Triaged', authorized: 'Authorized', scheduled: 'Scheduled',
  in_progress: 'In progress', work_completed: 'Work completed', returned_for_rework: 'Returned for rework', verified: 'Verified', closed: 'Closed', rejected: 'Rejected', cancelled: 'Cancelled', work_aborted: 'Work aborted',
};
const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100';
const buttonClass = 'rounded-lg bg-sky-800 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-900 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
function text(row: Row | null, key: string, fallback = '—') { const value = row?.[key]; return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback; }
function listValue<T>(value: unknown): T[] { if (Array.isArray(value)) return value as T[]; if (value && typeof value === 'object') { const row = value as { items?: T[]; data?: T[] }; return row.items ?? row.data ?? []; } return []; }
function date(value: unknown) { if (typeof value !== 'string') return '—'; const parsed = new Date(value); return Number.isNaN(parsed.valueOf()) ? value : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(parsed); }
function errorText(cause: unknown) { return cause instanceof Error ? cause.message : 'The request could not be completed.'; }

export function EquipmentWorkspace({ mode }: Props) {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canRead = permissions.has(mode === 'equipment' ? 'assets.read' : 'asset_maintenance.read');
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [assetOptions, setAssetOptions] = useState<Row[]>([]);
  const [technicians, setTechnicians] = useState<Row[]>([]);
  const [facilityId, setFacilityId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [targetFacilityId, setTargetFacilityId] = useState('');
  const [targetDepartmentId, setTargetDepartmentId] = useState('');
  const [targetLocationId, setTargetLocationId] = useState('');
  const [targetDepartments, setTargetDepartments] = useState<Department[]>([]);
  const [targetLocations, setTargetLocations] = useState<Location[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<Row | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [assetTypeFilter, setAssetTypeFilter] = useState('');
  const [criticalityFilter, setCriticalityFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!token || !canRead) return;
    let live = true;
    void equipmentRequest<Facility[] | Page<Facility>>(token, '/api/v1/facilities?page=1&limit=100&active=true')
      .then((value) => { if (live) { const items = listValue<Facility>(value); setFacilities(items); setFacilityId((current) => items.some((row) => row.id === current) ? current : items[0]?.id ?? ''); } })
      .catch((cause: unknown) => { if (live) setError(errorText(cause)); });
    return () => { live = false; };
  }, [canRead, token]);

  useEffect(() => {
    if (!token || !facilityId || !canRead) { let live = true; void Promise.resolve().then(() => { if (live) setDepartments([]); }); return () => { live = false; }; }
    let live = true;
    void equipmentRequest<Department[] | Page<Department>>(token, `/api/v1/departments?facilityId=${encodeURIComponent(facilityId)}&limit=100`)
      .then((value) => { if (live) setDepartments(listValue<Department>(value)); })
      .catch(() => { if (live) setDepartments([]); });
    return () => { live = false; };
  }, [canRead, facilityId, token]);

  useEffect(() => {
    if (!token || !facilityId || !permissions.has('locations.read')) { let live = true; void Promise.resolve().then(() => { if (live) setLocations([]); }); return () => { live = false; }; }
    let live = true;
    void equipmentRequest<Location[] | Page<Location>>(token, `/api/v1/locations?facilityId=${encodeURIComponent(facilityId)}&limit=100`)
      .then((value) => { if (live) setLocations(listValue<Location>(value)); })
      .catch(() => { if (live) setLocations([]); });
    return () => { live = false; };
  }, [facilityId, permissions, token]);

  useEffect(() => {
    if (!token || mode !== 'equipment' || !targetFacilityId || !canRead) return;
    let live = true;
    const departmentRequest = equipmentRequest<Department[] | Page<Department>>(token, `/api/v1/departments?facilityId=${encodeURIComponent(targetFacilityId)}&limit=100`);
    const locationRequest = permissions.has('locations.read')
      ? equipmentRequest<Location[] | Page<Location>>(token, `/api/v1/locations?facilityId=${encodeURIComponent(targetFacilityId)}&limit=100`)
      : Promise.resolve([] as Location[]);
    void Promise.all([departmentRequest, locationRequest]).then(([departmentValue, locationValue]) => {
      if (!live) return;
      const departmentRows = listValue<Department>(departmentValue);
      setTargetDepartments(departmentRows);
      setTargetLocations(listValue<Location>(locationValue));
      setTargetDepartmentId((current) => departmentRows.some((row) => row.id === current) ? current : departmentRows[0]?.id ?? '');
    }).catch(() => { if (live) { setTargetDepartments([]); setTargetLocations([]); } });
    return () => { live = false; };
  }, [canRead, mode, permissions, targetFacilityId, token]);

  useEffect(() => {
    if (!token || !facilityId || mode !== 'maintenance' || !permissions.has('asset_maintenance.create')) { let live = true; void Promise.resolve().then(() => { if (live) setAssetOptions([]); }); return () => { live = false; }; }
    let live = true;
    void equipmentRequest<Page<Row>>(token, `/api/v1/assets?facilityId=${encodeURIComponent(facilityId)}&limit=100&offset=0`)
      .then((value) => { if (live) setAssetOptions(value.items ?? []); })
      .catch(() => { if (live) setAssetOptions([]); });
    return () => { live = false; };
  }, [facilityId, mode, permissions, token]);

  useEffect(() => {
    if (!token || mode !== 'maintenance' || !detail?.assetId || !detail?.facilityId || !detail?.departmentId || !permissions.has('asset_maintenance.update')) { let live = true; void Promise.resolve().then(() => { if (live) setTechnicians([]); }); return () => { live = false; }; }
    let live = true;
    const params = new URLSearchParams({ facilityId: String(detail.facilityId), departmentId: String(detail.departmentId) });
    void equipmentRequest<Row[]>(token, `/api/v1/asset-maintenance/technicians?${params}`).then((value) => { if (live) setTechnicians(value); }).catch(() => { if (live) setTechnicians([]); });
    return () => { live = false; };
  }, [detail, mode, permissions, token]);

  const refresh = useCallback(() => setReload((value) => value + 1), []);
  useEffect(() => {
    if (!token || !canRead || !facilityId) return;
    let live = true;
    const load = async () => {
      setLoading(true); setError('');
      try {
        const params = new URLSearchParams({ facilityId, limit: '25', offset: String(offset) });
        if (departmentId) params.set('departmentId', departmentId);
        if (search.trim()) params.set(mode === 'equipment' ? 'q' : 'maintenanceType', search.trim());
        if (status) params.set('status', status);
        if (mode === 'equipment' && assetTypeFilter.trim()) params.set('assetType', assetTypeFilter.trim());
        if (mode === 'equipment' && criticalityFilter.trim()) params.set('criticality', criticalityFilter.trim());
        if (mode === 'equipment' && locationFilter) params.set('locationId', locationFilter);
        const result = await equipmentRequest<Page<Row>>(token, `/api/v1/${mode === 'equipment' ? 'assets' : 'asset-maintenance'}?${params}`);
        if (live) { setRows(result.items ?? []); setTotal(result.total ?? 0); setSummary(result.summary ?? {}); }
      } catch (cause) { if (live) { setRows([]); setError(errorText(cause)); } }
      finally { if (live) setLoading(false); }
    };
    void Promise.resolve().then(load);
    return () => { live = false; };
  }, [assetTypeFilter, canRead, criticalityFilter, departmentId, facilityId, locationFilter, mode, offset, reload, search, status, token]);

  useEffect(() => {
    if (!token || !canRead || !selectedId) { let live = true; void Promise.resolve().then(() => { if (live) setDetail(null); }); return () => { live = false; }; }
    let live = true;
    const path = mode === 'equipment' ? `/api/v1/assets/${encodeURIComponent(selectedId)}` : `/api/v1/asset-maintenance/${encodeURIComponent(selectedId)}`;
    void equipmentRequest<Row>(token, path).then((value) => { if (live) { setDetail(value); if (mode === 'equipment') { setTargetFacilityId(String(value.facilityId ?? '')); setTargetDepartmentId(String(value.departmentId ?? '')); setTargetLocationId(String(value.locationId ?? '')); } } }).catch((cause: unknown) => { if (live) setError(errorText(cause)); });
    return () => { live = false; };
  }, [canRead, mode, selectedId, token, reload]);

  const mutate = useCallback(async (path: string, payload: Row, method: 'POST' | 'PATCH' = 'POST') => {
    setBusy(true); setError(''); setNotice('');
    try {
      const value = await equipmentRequest<Row>(token, path, { method, body: JSON.stringify(payload) });
      if (value.id && (path === '/api/v1/assets' || path === '/api/v1/asset-maintenance' || path.includes('/actions/'))) setSelectedId(String(value.id));
      setNotice('Equipment record saved.'); refresh();
      return value;
    } catch (cause) { setError(errorText(cause)); return undefined; }
    finally { setBusy(false); }
  }, [refresh, token]);

  const handleRegister = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const payload: Row = { facilityId, departmentId: String(form.get('departmentId') ?? ''), assetNumber: String(form.get('assetNumber') ?? '').trim(), assetType: String(form.get('assetType') ?? '').trim(), name: String(form.get('name') ?? '').trim(), manufacturer: String(form.get('manufacturer') ?? '').trim() || null, model: String(form.get('model') ?? '').trim() || null, serialNumber: String(form.get('serialNumber') ?? '').trim() || null, purchaseDate: String(form.get('purchaseDate') ?? '') || null, warrantyExpiryDate: String(form.get('warrantyExpiryDate') ?? '') || null };
    const formElement = event.currentTarget;
    void mutate('/api/v1/assets', payload).then((value) => { if (value) formElement.reset(); });
  };

  const runAssetAction = (action: string, values: Row = {}) => {
    if (!detail) return;
    void mutate(`/api/v1/assets/${encodeURIComponent(String(detail.id))}/actions/${action}`, { expectedVersion: Number(detail.version), ...values }).then((value) => {
      if (value && action === 'relocate' && typeof values.facilityId === 'string') setFacilityId(values.facilityId);
    });
  };
  const runWorkAction = (action: string, values: Row = {}) => {
    if (!detail) return;
    void mutate(`/api/v1/asset-maintenance/${encodeURIComponent(String(detail.id))}/actions/${action}`, { expectedVersion: Number(detail.version), ...values });
  };

  if (!shell) return <main className="p-6 text-sm text-slate-600">Loading authenticated workspace…</main>;
  if (!canRead) return <main className="mx-auto max-w-5xl p-5 sm:p-8"><h1 className="text-2xl font-semibold text-slate-950">{mode === 'equipment' ? 'Equipment' : 'Asset Maintenance'}</h1><p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your account does not have permission to view this workspace.</p></main>;

  const lifecycle = text(detail, 'lifecycleStatus');
  const workStatus = text(detail, 'workflowStatus');
  const field = (name: string, label: string, required = false, type = 'text') => <label key={name} className="grid gap-1 text-xs font-semibold text-slate-600">{label}<input className={inputClass} name={name} type={type} required={required} /></label>;
  const summaryTiles: [string, number][] = mode === 'equipment'
    ? [['Equipment', summary.total ?? total], ['In service', summary.inService ?? 0], ['Out of service', summary.outOfService ?? 0], ['Under maintenance', summary.underMaintenance ?? 0], ['Return review', summary.returnReview ?? 0]]
    : [['Work orders', summary.total ?? total], ['Reported', summary.reported ?? 0], ['Authorized', summary.authorized ?? 0], ['In progress', summary.inProgress ?? 0], ['Awaiting verification', summary.awaitingVerification ?? 0], ['Return review', summary.returnServicePending ?? 0], ['Overdue PM', summary.overdue ?? 0]];

  return <main className="mx-auto max-w-[1500px] space-y-5 p-4 text-slate-800 sm:p-7">
    <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-sky-800">Facilities · Equipment services</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">{mode === 'equipment' ? 'Equipment Register' : 'Asset Maintenance'}</h1><p className="mt-1 max-w-2xl text-sm text-slate-600">{mode === 'equipment' ? 'Track equipment ownership, recorded operational state, inspections and maintenance history.' : 'Report faults, authorize work, record execution and verify maintenance with an auditable history.'}</p></div>
      <label className="grid min-w-56 gap-1 text-xs font-semibold text-slate-600">Facility<select className={inputClass} value={facilityId} onChange={(event) => { setFacilityId(event.target.value); setOffset(0); setSelectedId(''); }}><option value="">Select facility</option>{facilities.map((row) => <option key={row.id} value={row.id}>{row.name}{row.code ? ` · ${row.code}` : ''}</option>)}</select></label>
    </header>

    {(error || notice) && <div role={error ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm ${error ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{error || notice}</div>}
    <section aria-label="Facility summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-7">{summaryTiles.map(([label,value])=><article key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold tracking-tight text-slate-950">{loading?'—':value}</p></article>)}<button type="button" onClick={refresh} disabled={loading || !facilityId} className={`${secondaryButton} min-h-20 btn-tone btn-secondary`}>Refresh data</button></section>

    <div className="grid gap-5 xl:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.5fr)]">
      <section className="space-y-4">
        {mode === 'equipment' && permissions.has('assets.create') && <form onSubmit={handleRegister} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="text-sm font-semibold text-slate-900">Register equipment</h2><div className="grid gap-3 sm:grid-cols-2">{field('assetNumber','Asset number',true)}{field('assetType','Equipment type',true)}<div className="sm:col-span-2">{field('name','Equipment name',true)}</div>{field('manufacturer','Manufacturer')}{field('model','Model')}{field('serialNumber','Serial number')}<label className="grid gap-1 text-xs font-semibold text-slate-600">Responsible department<select className={inputClass} name="departmentId" required><option value="">Select department</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}{d.code ? ` · ${d.code}` : ''}</option>)}</select></label>{field('purchaseDate','Purchase date',false,'date')}{field('warrantyExpiryDate','Warranty expiry',false,'date')}</div><button className={`${buttonClass} btn-tone btn-confirm`} disabled={busy || !facilityId}>Register as registered</button></form>}
        {mode === 'maintenance' && permissions.has('asset_maintenance.create') && <form onSubmit={(event)=>{event.preventDefault();const data=new FormData(event.currentTarget);void mutate('/api/v1/asset-maintenance',{assetId:String(data.get('assetId')),maintenanceType:String(data.get('maintenanceType')).trim(),findings:String(data.get('findings')||'').trim()||null});}} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="text-sm font-semibold text-slate-900">Report equipment fault</h2><label className="grid gap-1 text-xs font-semibold text-slate-600">Equipment<select className={inputClass} name="assetId" required><option value="">Select equipment</option>{assetOptions.map((row)=><option key={String(row.id)} value={String(row.id)}>{text(row,'assetNumber')} · {text(row,'name')}</option>)}</select></label><label className="grid gap-1 text-xs font-semibold text-slate-600">Maintenance type<input className={inputClass} name="maintenanceType" placeholder="Maintenance type" required /></label><textarea className={inputClass} name="findings" placeholder="Fault or reported finding" /><button className={`${buttonClass} btn-tone btn-confirm`} disabled={busy || !facilityId || !assetOptions.length}>Create report</button><p className="text-xs text-slate-500">Reporting a fault does not automatically change the equipment operational state.</p></form>}

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><header className="border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-900">{mode === 'equipment' ? 'Equipment list' : 'Work-order queue'}</h2><div className="mt-3 grid gap-2 sm:grid-cols-2"><input className={inputClass} aria-label="Search" placeholder={mode === 'equipment' ? 'Search name, type, serial…' : 'Search maintenance type…'} value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0); }} />{mode === 'maintenance' ? <select aria-label="Work-order state" className={inputClass} value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0); }}><option value="">All states</option>{Object.entries(workLabels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select> : <select aria-label="Department filter" className={inputClass} value={departmentId} onChange={(event) => { setDepartmentId(event.target.value); setOffset(0); }}><option value="">All departments</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</div>{mode === 'equipment' && <div className="mt-2 grid gap-2 sm:grid-cols-3"><input className={inputClass} aria-label="Equipment type filter" placeholder="Equipment type" value={assetTypeFilter} onChange={(event) => { setAssetTypeFilter(event.target.value); setOffset(0); }} /><input className={inputClass} aria-label="Criticality filter" placeholder="Criticality" value={criticalityFilter} onChange={(event) => { setCriticalityFilter(event.target.value); setOffset(0); }} /><select className={inputClass} aria-label="Location filter" value={locationFilter} onChange={(event) => { setLocationFilter(event.target.value); setOffset(0); }}><option value="">All locations</option>{locations.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>}</header>
          <div className="divide-y divide-slate-100">{loading ? <p className="p-5 text-sm text-slate-500">Loading records…</p> : error && rows.length === 0 ? <p className="p-5 text-sm text-rose-700">Could not load records.</p> : rows.length === 0 ? <p className="p-5 text-sm text-slate-500">No matching records for this facility.</p> : rows.map((row) => <button key={String(row.id)} type="button" onClick={() => setSelectedId(String(row.id))} className={`block w-full px-4 py-3 text-left hover:bg-slate-50 ${selectedId === row.id ? 'bg-sky-50' : ''}`}><div className="flex items-start justify-between gap-3"><span className="font-semibold text-slate-900">{mode === 'equipment' ? text(row,'name') : text(row,'assetName',text(row,'maintenanceType'))}</span><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{mode === 'equipment' ? lifecycleLabels[text(row,'lifecycleStatus')] ?? text(row,'lifecycleStatus') : workLabels[text(row,'workflowStatus')] ?? text(row,'workflowStatus')}</span></div><p className="mt-1 text-xs text-slate-600">{mode === 'equipment' ? `${text(row,'assetNumber')} · ${text(row,'assetType')}` : `${text(row,'maintenanceType')} · ${text(row,'assetNumber')}`}</p><p className="mt-1 text-xs text-slate-500">{mode === 'equipment' ? `Legacy status: ${text(row,'status')}` : `Reported ${date(row.createdAt)} · v${text(row,'version')}`}</p></button>)}</div>
          <footer className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500"><span>{total ? `${offset + 1}–${Math.min(offset + 25,total)} of ${total}` : '0 records'}</span><span className="flex gap-2"><button className={`${secondaryButton} btn-tone btn-secondary`} disabled={offset===0||loading} onClick={()=>setOffset((v)=>Math.max(0,v-25))}>Previous</button><button className={`${secondaryButton} btn-tone btn-secondary`} disabled={offset+25>=total||loading} onClick={()=>setOffset((v)=>v+25)}>Next</button></span></footer>
        </section>
      </section>

      <section className="min-h-[480px] space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <RevealMarker openKey={selectedId}/>{!detail ? <div className="grid min-h-[420px] place-items-center text-center"><div><p className="font-semibold text-slate-800">Select a record</p><p className="mt-1 text-sm text-slate-500">Details, lifecycle actions and history appear here.</p></div></div> : mode === 'equipment' ? <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-sky-800">{text(detail,'assetNumber')} · {text(detail,'assetType')}</p><h2 className="mt-1 text-xl font-semibold text-slate-950">{text(detail,'name')}</h2><p className="mt-1 text-sm text-slate-600">{lifecycleLabels[lifecycle] ?? lifecycle} · version {text(detail,'version')} · legacy status {text(detail,'status')}</p></div><button type="button" onClick={refresh} className={`${secondaryButton} btn-tone btn-secondary`}>Refresh detail</button></div>
          <div className="grid gap-3 sm:grid-cols-2"><Info label="Facility" value={text(detail,'facilityId')} /><Info label="Responsible department" value={text(detail,'departmentId')} /><Info label="Location" value={text(detail,'locationId')} /><Info label="Serial / model" value={`${text(detail,'serialNumber')} · ${text(detail,'model')}`} /><Info label="Warranty expiry" value={date(detail.warrantyExpiryDate)} /><Info label="Preventive maintenance" value={text(detail,'preventiveMaintenanceState','NOT_CONFIGURED')} /></div>
          {permissions.has('assets.update') && <form className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2" onSubmit={(event)=>{event.preventDefault();const form=new FormData(event.currentTarget);runAssetAction('relocate',{facilityId:targetFacilityId,departmentId:targetDepartmentId,locationId:String(form.get('locationId')||'')||null,reason:String(form.get('reason')||'').trim()});}}><strong className="text-xs text-slate-800 sm:col-span-2">Transfer equipment facility / department / location</strong><select className={inputClass} name="facilityId" value={targetFacilityId} onChange={(event)=>{setTargetFacilityId(event.target.value);setTargetDepartmentId('');setTargetLocationId('');setTargetDepartments([]);setTargetLocations([]);}} required><option value="">Select destination facility</option>{facilities.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}</select><select className={inputClass} name="departmentId" value={targetDepartmentId} onChange={(event)=>setTargetDepartmentId(event.target.value)} required><option value="">Select destination department</option>{targetDepartments.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}</select>{permissions.has('locations.read')?<select className={inputClass} name="locationId" value={targetLocationId} onChange={(event)=>setTargetLocationId(event.target.value)}><option value="">No assigned location</option>{targetLocations.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}</select>:<input className={inputClass} name="locationId" placeholder="Destination location ID (optional)" value={targetLocationId} onChange={(event)=>setTargetLocationId(event.target.value)} />}<input className={inputClass} name="reason" placeholder="Reason for transfer" required /><p className="text-xs text-slate-500 sm:col-span-2">The destination facility, department, and location are checked again by the server. The previous and new assignments are recorded.</p><button disabled={busy||!targetDepartments.length} className={`${secondaryButton} btn-tone btn-confirm`}>Save transfer</button></form>}
          <div className="flex flex-wrap gap-2">{assetActions(lifecycle).map((action)=><button key={action.key} type="button" disabled={busy||!permissions.has(action.permission)} onClick={()=>{const reason=action.reason?window.prompt('Reason (required)')??'':undefined;const evidence=action.evidence?window.prompt('Record descriptive evidence (required)')??'':undefined;if((action.reason&&!reason)||(action.evidence&&!evidence))return;const verification=(detail.maintenanceHistory as Row[]|undefined)?.find((row)=>['verified','closed'].includes(text(row,'workflowStatus'))&&text(row,'latestVerificationDecision')==='verified'&&typeof row.latestVerificationId==='string');if(action.key==='return_to_service'&&!verification){setError('A latest successful verification record is required before return to service.');return;}runAssetAction(action.key,{...(reason?{reason}:{}),...(evidence?{evidence}:{}),...(action.key==='return_to_service'&&verification?{verificationId:verification.latestVerificationId}:{}),...(action.key==='reconcile'?{targetStatus:'registered',facilityId,departmentId:(departmentId||departments[0]?.id)??null}:{} )});}} className={secondaryButton}>{action.label}</button>)}</div>
          {permissions.has('assets.update') && <form className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-3" onSubmit={(event)=>{event.preventDefault();const form=new FormData(event.currentTarget);let evidence:Record<string,unknown>={};try{evidence=JSON.parse(String(form.get('evidence')||'{}')) as Record<string,unknown>;}catch{setError('Evidence must be valid JSON.');return;}void mutate('/api/v1/equipment-inspections',{assetId:detail.id,recordType:String(form.get('recordType')),notes:String(form.get('notes')||'')||null,evidence});}}><strong className="text-xs text-slate-800 sm:col-span-3">Record inspection / calibration evidence</strong><select className={inputClass} name="recordType"><option value="inspection">Inspection</option><option value="calibration">Calibration</option></select><input className={inputClass} name="notes" placeholder="Notes" /><input className={inputClass} name="evidence" placeholder="Evidence JSON (optional)" /><button className={`${secondaryButton} btn-tone btn-confirm`} disabled={busy}>Save record</button><p className="text-xs text-slate-500 sm:col-span-2">No calibration interval, tolerance, checklist or pass/fail rule is assumed.</p></form>}
          {permissions.has('asset_maintenance.configure') && <div className="grid gap-3 lg:grid-cols-2"><form className="grid gap-2 rounded-lg border border-slate-200 p-3" onSubmit={(event)=>{event.preventDefault();const form=new FormData(event.currentTarget);const interval=String(form.get('intervalValue')||'');const firstDue=String(form.get('firstDueAt')||'');void mutate('/api/v1/asset-maintenance/plans',{facilityId:detail.facilityId,departmentId:detail.departmentId||null,assetId:detail.id,assetType:null,maintenanceType:String(form.get('maintenanceType')||'Preventive maintenance'),intervalValue:interval?Number(interval):null,intervalUnit:interval?String(form.get('intervalUnit')):null,firstDueAt:firstDue?new Date(firstDue).toISOString():null});}}><strong className="text-xs text-slate-800">Configure preventive maintenance</strong><input className={inputClass} name="maintenanceType" defaultValue="Preventive maintenance" required /><div className="grid grid-cols-2 gap-2"><input className={inputClass} name="intervalValue" type="number" min="1" placeholder="Interval (optional)" /><select className={inputClass} name="intervalUnit"><option value="">Unit</option><option value="day">Days</option><option value="week">Weeks</option><option value="month">Months</option><option value="year">Years</option></select></div><label className="grid gap-1 text-xs font-semibold text-slate-600">First due date/time (required with interval)<DateTimeField name="firstDueAt" /></label><p className="text-xs text-slate-500">Without a locally chosen interval and first due time, this remains NOT_CONFIGURED.</p><button className={`${secondaryButton} btn-tone btn-confirm`} disabled={busy}>Save PM plan</button></form><form className="grid gap-2 rounded-lg border border-slate-200 p-3" onSubmit={(event)=>{event.preventDefault();const form=new FormData(event.currentTarget);let configuration:Record<string,unknown>={};try{configuration=JSON.parse(String(form.get('configuration')||'{}')) as Record<string,unknown>;}catch{setError('Configuration must be valid JSON.');return;}void mutate('/api/v1/equipment-inspection-requirements',{facilityId:detail.facilityId,assetId:detail.id,assetType:null,recordType:String(form.get('recordType')),requirementName:String(form.get('requirementName')).trim(),configuration});}}><strong className="text-xs text-slate-800">Configure inspection / calibration record type</strong><select className={inputClass} name="recordType"><option value="inspection">Inspection</option><option value="calibration">Calibration</option></select><input className={inputClass} name="requirementName" placeholder="Requirement name" required /><textarea className={inputClass} name="configuration" placeholder="Locally approved configuration JSON (optional)" /><p className="text-xs text-slate-500">No checklist, frequency, tolerance or acceptance threshold is prefilled.</p><button className={`${secondaryButton} btn-tone btn-confirm`} disabled={busy}>Save requirement</button></form></div>}
          <div className="grid gap-4 lg:grid-cols-2"><History title="Maintenance history" rows={detail.maintenanceHistory as Row[]} labelKey="maintenanceType" statusKey="workflowStatus" /><History title="Assignment history" rows={detail.assignmentHistory as Row[]} labelKey="reason" statusKey="effectiveAt" /><History title="Inspection records" rows={detail.inspections as Row[]} labelKey="recordType" statusKey="recordedAt" /><History title="Audit history" rows={detail.auditHistory as Row[]} labelKey="action" statusKey="createdAt" /></div>
          <section className="rounded-lg border border-slate-200 p-3"><h3 className="text-xs font-semibold text-slate-900">Inspection requirements</h3>{Array.isArray(detail.inspectionRequirements)&&detail.inspectionRequirements.length?(detail.inspectionRequirements as Row[]).map((row)=><p key={String(row.id)} className="mt-2 text-xs text-slate-600">{text(row,'requirementName')} · {text(row,'recordType')} · {JSON.stringify(row.configuration??{})}</p>):<p className="mt-2 text-xs text-slate-500">NOT_CONFIGURED</p>}</section>
          <section className="rounded-lg border border-slate-200 p-3"><h3 className="text-xs font-semibold text-slate-900">Preventive maintenance occurrences</h3>{Array.isArray(detail.maintenanceOccurrences)&&(detail.maintenanceOccurrences as Row[]).length?(detail.maintenanceOccurrences as Row[]).map((row)=><div key={String(row.id)} className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 p-2 text-xs"><span>{text(row,'maintenanceType')} · due {date(row.dueAt)} · {text(row,'occurrenceStatus')}</span>{text(row,'occurrenceStatus')==='planned'&&permissions.has('asset_maintenance.create')&&<button type="button" className={`${secondaryButton} btn-tone btn-confirm`} disabled={busy} onClick={()=>void mutate('/api/v1/asset-maintenance',{assetId:detail.id,maintenanceType:text(row,'maintenanceType'),maintenanceOccurrenceId:row.id})}>Create work order</button>}</div>):<p className="mt-2 text-xs text-slate-500">NOT_CONFIGURED</p>}</section>
        </> : <>
          <div className="border-b border-slate-100 pb-4"><p className="text-xs font-semibold uppercase tracking-wide text-sky-800">Maintenance work order</p><h2 className="mt-1 text-xl font-semibold text-slate-950">{text(detail,'maintenanceType')} · {text(detail,'assetNumber')}</h2><p className="mt-1 text-sm text-slate-600">{workLabels[workStatus] ?? workStatus} · version {text(detail,'version')} · {text(detail,'assetName')}</p></div>
          <div className="grid gap-3 sm:grid-cols-2"><Info label="Assigned technician" value={text(detail,'assignedTechnicianStaffId','Unassigned')} /><Info label="Supplier" value={text(detail,'supplierId',text(detail,'vendorName'))} /><Info label="Scheduled" value={date(detail.scheduledAt)} /><Info label="Operational cost" value={text(detail,'cost','Not recorded')} /><Info label="Findings" value={text(detail,'findings')} /><Info label="Work performed" value={text(detail,'workPerformed')} /></div>
          {permissions.has('asset_maintenance.update') && !['work_completed','verified','closed','rejected','cancelled','work_aborted'].includes(workStatus) && <form className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2" onSubmit={(event)=>{event.preventDefault();const form=new FormData(event.currentTarget);void mutate(`/api/v1/asset-maintenance/${encodeURIComponent(String(detail.id))}`,{expectedVersion:Number(detail.version),findings:String(form.get('findings')||'')||null,workPerformed:String(form.get('workPerformed')||'')||null,cost:form.get('cost')?Number(form.get('cost')):null},'PATCH');}}><strong className="text-xs text-slate-800 sm:col-span-2">Work order details</strong><input className={inputClass} name="cost" placeholder="Operational cost" type="number" min="0" step="0.01" defaultValue={text(detail,'cost','')} /><textarea className={inputClass} name="findings" placeholder="Findings" defaultValue={text(detail,'findings','')} /><textarea className={inputClass} name="workPerformed" placeholder="Work performed (used when completing)" defaultValue={text(detail,'workPerformed','')} /><button className={`${secondaryButton} btn-tone btn-confirm`} disabled={busy}>Save work details</button></form>}
          {permissions.has('asset_maintenance.update') && ['reported','triaged','authorized','scheduled','returned_for_rework'].includes(workStatus) && <form className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_1.5fr_auto]" onSubmit={(event)=>{event.preventDefault();const form=new FormData(event.currentTarget);runWorkAction('assign',{assignedTechnicianStaffId:String(form.get('technician')||'')||null,reason:String(form.get('reason')||'').trim()});}}><strong className="text-xs font-semibold text-slate-800 sm:col-span-3">Assign technician - tracked in assignment history</strong><select className={inputClass} name="technician" defaultValue={text(detail,'assignedTechnicianStaffId','')} ><option value="">Clear assignment</option>{technicians.map((row)=><option key={String(row.id)} value={String(row.id)}>{text(row,'displayName')} / {text(row,'id')}</option>)}</select><input className={inputClass} name="reason" placeholder="Assignment reason" required /><button className={`${secondaryButton} btn-tone btn-confirm`} disabled={busy}>Save assignment</button></form>}
          {permissions.has('asset_maintenance.create') && <form className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-3" onSubmit={(event)=>{event.preventDefault();const form=new FormData(event.currentTarget);void mutate('/api/v1/asset-maintenance',{assetId:detail.assetId,maintenanceType:String(form.get('maintenanceType')||'').trim(),findings:String(form.get('findings')||'')||null,reworkOfId:detail.id});}}><strong className="text-xs text-slate-800 sm:col-span-3">Create linked rework order</strong><input className={inputClass} name="maintenanceType" placeholder="Maintenance type" required /><input className={inputClass} name="findings" placeholder="Reason / findings" /><button className={`${secondaryButton} btn-tone btn-confirm`} disabled={busy}>Create rework</button></form>}
          <div className="flex flex-wrap gap-2">{workActions(workStatus).map((action)=><button key={action.key} type="button" disabled={busy||!permissions.has(action.permission)} onClick={()=>{const reason=action.reason?window.prompt('Reason (required)')??'':undefined;const evidence=action.evidence?window.prompt('Record verification evidence (required)')??'':undefined;const workPerformed=action.work?window.prompt('Record work performed (required)')??'':undefined;const scheduledAt=action.key==='schedule'?window.prompt('Schedule date/time (ISO 8601)')??'':undefined;const transitionAction=action.action??action.key;const decision=action.decision;if((action.reason&&!reason)||(action.evidence&&!evidence)||(action.work&&!workPerformed)||(action.key==='schedule'&&!scheduledAt)||(transitionAction==='verify'&&!decision))return;runWorkAction(transitionAction,{...(reason?{reason}:{}),...(evidence?{evidence}:{}),...(workPerformed?{workPerformed}:{}),...(scheduledAt?{scheduledAt}:{}),...(decision?{decision}:{})});}} className={secondaryButton}>{action.label}</button>)}</div>
          <History title="Audit / action history" rows={detail.history as Row[]} labelKey="action" statusKey="createdAt" /><History title="Technician assignment history" rows={detail.assignmentHistory as Row[]} labelKey="reason" statusKey="assignedAt" /><History title="Verification decisions" rows={detail.verifications as Row[]} labelKey="decision" statusKey="verifiedAt" />
        </>}
      </section>
    </div>
  </main>;
}

function Info({label,value}:{label:string;value:string}){return <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 break-words text-sm text-slate-800">{value}</p></div>;}
function History({title,rows,labelKey,statusKey}:{title:string;rows?:Row[];labelKey:string;statusKey:string}){return <section className="rounded-lg border border-slate-200 p-3"><h3 className="text-xs font-semibold text-slate-900">{title}</h3>{rows?.length?rows.slice(0,8).map((row,index)=><p key={String(row.id??index)} className="mt-2 flex justify-between gap-2 text-xs text-slate-600"><span>{text(row,labelKey)}</span><span>{date(row[statusKey])}</span></p>):<p className="mt-2 text-xs text-slate-500">No records.</p>}</section>;}
function assetActions(status:string):UiAction[]{const common='assets.update';switch(status){case'legacy_review':return[{key:'reconcile',label:'Reconcile legacy equipment',permission:common,reason:true}];case'registered':return[{key:'begin_commissioning',label:'Begin commissioning',permission:common},{key:'mark_out_of_service',label:'Mark out of service',permission:common,reason:true},{key:'decommission',label:'Decommission',permission:'assets.decommission',reason:true}];case'commissioning':return[{key:'activate',label:'Record commissioning and move in service',permission:common,evidence:true},{key:'mark_out_of_service',label:'Mark out of service',permission:common,reason:true}];case'in_service':return[{key:'mark_out_of_service',label:'Mark out of service',permission:common,reason:true},{key:'decommission',label:'Decommission',permission:'assets.decommission',reason:true}];case'out_of_service':return[{key:'decommission',label:'Decommission',permission:'assets.decommission',reason:true}];case'return_review':return[{key:'return_to_service',label:'Authorize return to service',permission:'asset_maintenance.verify',evidence:true}];case'decommissioned':return[{key:'dispose',label:'Record disposal',permission:'assets.decommission',reason:true}];default:return[];}}
function workActions(status:string):UiAction[]{const common='asset_maintenance.update';switch(status){case'reported':return[{key:'triage',label:'Triage',permission:common},{key:'reject',label:'Reject',permission:'asset_maintenance.authorize',reason:true}];case'triaged':return[{key:'authorize',label:'Authorize work',permission:'asset_maintenance.authorize',reason:true},{key:'reject',label:'Reject',permission:'asset_maintenance.authorize',reason:true}];case'authorized':return[{key:'schedule',label:'Schedule',permission:common},{key:'start',label:'Start work',permission:common},{key:'cancel',label:'Cancel',permission:common,reason:true}];case'scheduled':return[{key:'start',label:'Start work',permission:common},{key:'cancel',label:'Cancel',permission:common,reason:true}];case'in_progress':return[{key:'complete',label:'Record work completed',permission:common,work:true},{key:'abort',label:'Abort work',permission:common,reason:true}];case'work_completed':return[{key:'verify',action:'verify',label:'Verify completed work',permission:'asset_maintenance.verify',evidence:true,decision:'verified'},{key:'return_for_rework',action:'verify',label:'Return for rework',permission:'asset_maintenance.verify',reason:true,evidence:true,decision:'returned_for_rework'}];case'returned_for_rework':return[{key:'rework',label:'Resume rework',permission:common,reason:true}];case'verified':return[{key:'close',label:'Close work order',permission:'asset_maintenance.verify'}];default:return[];}}
