'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { AssetSearchField } from '@/components/ui/record-pickers';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Facility = { id: string; name: string; code?: string };
type Row = Record<string, unknown>;
type Snapshot = { facilityId: string; configurationState: string; services: Row[]; systems: Row[]; components: Row[]; templates: Row[]; inspections: Row[]; faults: Row[]; cylinders: Row[]; maintenance: Row[] };
type Location = { id: string; name: string; code?: string };

function val(value: unknown) { return value === null || value === undefined || value === '' ? '—' : String(value); }
function id(value: unknown) { return String(value ?? ''); }
function message(value: unknown, fallback: string) { return value instanceof Error ? value.message : fallback; }

export function MedicalGasWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const sessionRef = useRef<Session>({});
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilityId, setFacilityId] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [gasTypes, setGasTypes] = useState<Row[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [inspectionOutcomes, setInspectionOutcomes] = useState<Record<string, string>>({});
  const idempotencyKeysRef = useRef(new Map<string, string>());

  useEffect(() => { sessionRef.current = { ...sessionRef.current, ...shell?.session, accessToken: token }; }, [shell?.session, token]);

  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    const current = sessionRef.current;
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${current.accessToken || token}`);
    let response = await fetch(path, { ...init, headers, cache: 'no-store' });
    if (response.status === 401 && current.refreshToken) {
      const refreshed = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: current.refreshToken }), cache: 'no-store' });
      const envelope = await refreshed.json() as Envelope<Session>;
      if (!refreshed.ok || !envelope.success || !envelope.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const next = { ...current, ...envelope.data, refreshToken: envelope.data.refreshToken || current.refreshToken };
      sessionRef.current = next;
      try { sessionStorage.setItem('hms-session', JSON.stringify(next)); } catch { /* Keep the refreshed session in memory. */ }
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
  const can = useCallback((permission: string) => shell?.context.permissions.includes(permission) ?? false, [shell?.context.permissions]);
  const query = useMemo(() => facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : '', [facilityId]);

  useEffect(() => {
    if (!token) return;
    let live = true;
    void apiFetch('/api/v1/facilities?page=1&limit=100&active=true').then((response) => read<Facility[] | { items?: Facility[]; data?: Facility[] }>(response, 'Facilities could not be loaded.'))
      .then((result) => {
        const items = Array.isArray(result) ? result : result.items ?? result.data ?? [];
        if (live) { setFacilities(items); setFacilityId((current) => items.some((item) => item.id === current) ? current : items[0]?.id ?? ''); }
      }).catch((cause: unknown) => { if (live) setError(message(cause, 'Facility access could not be loaded.')); });
    return () => { live = false; };
  }, [apiFetch, read, token]);

  useEffect(() => {
    if (!facilityId || !can('medical_gas.read')) return;
    let live = true; const controller = new AbortController();
    const load = async () => {
      setLoading(true); setError('');
      try {
        const response = await apiFetch(`/api/v1/medical-gas/snapshot${query}`, { signal: controller.signal });
        const data = await read<Snapshot>(response, 'Medical Gas data could not be loaded.');
        if (live) setSnapshot(data);
      } catch (cause) { if (live && !(cause instanceof DOMException && cause.name === 'AbortError')) setError(message(cause, 'Medical Gas data could not be loaded.')); }
      finally { if (live) setLoading(false); }
    };
    void load(); return () => { live = false; controller.abort(); };
  }, [apiFetch, can, facilityId, query, read, reload]);

  useEffect(() => {
    if (!facilityId || !token) return;
    let live = true;
    const params = new URLSearchParams({ facilityId, page: '1', limit: '100', active: 'true' });
    const loads: Promise<void>[] = [];
    if (can('gas_types.read') && can('medical_gas.configure')) loads.push(apiFetch(`/api/v1/medical-gas/gas-types?facilityId=${encodeURIComponent(facilityId)}`).then((response) => read<Row[]>(response, 'Gas types could not be loaded.')).then((data) => { if (live) setGasTypes(data); }).catch(() => {}));
    if (can('locations.read') && can('medical_gas.record')) loads.push(apiFetch(`/api/v1/locations?${params}`).then((response) => read<Location[] | { data?: Location[] }>(response, 'Facility locations could not be loaded.')).then((data) => { if (live) setLocations(Array.isArray(data) ? data : data.data ?? []); }).catch(() => {}));
    void Promise.all(loads); return () => { live = false; };
  }, [apiFetch, can, facilityId, read, token]);

  const mutate = useCallback(async (path: string, payload: Row, method: 'POST' | 'PATCH' = 'POST') => {
    if (!facilityId) return;
    setBusy(true); setError(''); setNotice('');
    const requestSignature = `${method}:${facilityId}:${path}:${JSON.stringify(payload)}`;
    let idempotencyKey = idempotencyKeysRef.current.get(requestSignature);
    if (!idempotencyKey) {
      idempotencyKey = globalThis.crypto.randomUUID();
      idempotencyKeysRef.current.set(requestSignature, idempotencyKey);
    }
    try {
      const response = await apiFetch(`/api/v1/medical-gas/${path}${path.includes('?') ? '&' : '?'}facilityId=${encodeURIComponent(facilityId)}`, {
        method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(payload),
      });
      const result = await read<Row>(response, 'Medical Gas action could not be completed.');
      idempotencyKeysRef.current.delete(requestSignature);
      setNotice(`Saved ${val(result.resourceType).replaceAll('_', ' ')}.`); setReload((value) => value + 1); return result;
    } catch (cause) { setError(message(cause, 'Medical Gas action could not be completed.')); }
    finally { setBusy(false); }
    return undefined;
  }, [apiFetch, facilityId, read]);

  const submit = (path: string, event: FormEvent<HTMLFormElement>, transform: (data: FormData) => Row = (data) => Object.fromEntries(data.entries()) as Row) => {
    event.preventDefault(); const form = event.currentTarget;
    try { const values = transform(new FormData(form)); void mutate(path, values).then((result) => { if (result) form.reset(); }); }
    catch (cause) { setError(message(cause, 'Review the entered configuration.')); }
  };

  if (!shell) return <main className="p-6 text-sm text-slate-600">Loading authenticated workspace…</main>;
  if (!can('medical_gas.read')) return <main className="mx-auto max-w-5xl p-5 sm:p-8"><h1 className="text-2xl font-semibold text-slate-950">Medical Gas</h1><p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your account does not have Medical Gas read access.</p></main>;

  return <main className="mx-auto max-w-[1500px] space-y-5 p-4 text-slate-800 sm:p-7">
    <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-sky-800">Facilities · Infrastructure assurance</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">Medical Gas</h1><p className="mt-1 max-w-2xl text-sm text-slate-600">Record verified site configuration, inspections and reported faults. Physical alarm panels and approved local procedures remain authoritative.</p></div>
      <label className="grid min-w-56 gap-1 text-xs font-semibold text-slate-600">Facility<select value={facilityId} onChange={(event) => setFacilityId(event.target.value)} className={input}><option value="">Select facility</option>{facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name}{facility.code ? ` · ${facility.code}` : ''}</option>)}</select></label>
    </header>

    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm"><div><strong className="text-sky-950">{snapshot?.configurationState ?? 'UNKNOWN'}</strong><span className="ml-2 text-sky-900">{snapshot?.systems.length ? `${snapshot.systems.length} registered systems · ${snapshot.systems.filter((item) => item.operationalState === 'active').length} marked active` : 'No system has been configured for this facility.'}</span></div><button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading || !facilityId} className="rounded-md border border-sky-300 bg-white px-3 py-1.5 text-xs font-semibold text-sky-900 disabled:opacity-50 btn-tone btn-secondary">Refresh</button></div>
    {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {!facilityId && <Empty>No facility is available to this account.</Empty>}
    {loading && facilityId && <div className="space-y-3" aria-label="Loading Medical Gas records">{[0,1,2].map((n) => <div key={n} className="h-24 animate-pulse rounded-lg bg-slate-100" />)}</div>}

    {!loading && snapshot && <>
      <section className="grid gap-5 xl:grid-cols-2">
        <Panel title="Facility services" hint="Only configured records appear. No gas service is preselected." count={snapshot.services.length}>
          {can('medical_gas.configure') && <form onSubmit={(event) => submit('services', event)} className="mb-4 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <input name="serviceCode" required maxLength={80} placeholder="Site service code" aria-label="Site service code" className={input} />
            <input name="serviceName" required maxLength={200} placeholder="Confirmed service name" aria-label="Confirmed service name" className={input} />
            <select name="serviceKind" required className={input}><option value="">Service classification</option><option value="medical_gas">Medical gas</option><option value="vacuum">Vacuum</option><option value="agss">AGSS</option><option value="other">Other configured service</option></select>
            <select name="gasTypeId" className={input}><option value="">Existing gas type (if applicable)</option>{gasTypes.map((gas) => <option key={id(gas.id)} value={id(gas.id)}>{val(gas.name)} · {val(gas.code)}</option>)}</select>
            <input name="engineeringReference" maxLength={500} placeholder="Engineering reference (optional)" className={`${input} sm:col-span-2`} /><button disabled={busy} className={primary}>Configure service</button>
          </form>}
          {snapshot.services.length ? <Table headers={['Service','Classification','Verification','Reference']} rows={snapshot.services.map((service) => [val(service.serviceName),val(service.serviceKind),val(service.verificationState).replaceAll('_',' '),val(service.engineeringReference)])} /> : <Empty>NOT CONFIGURED · Facility service inventory has not been entered.</Empty>}
          {can('medical_gas.approve') && snapshot.services.filter((service) => service.verificationState !== 'verified').map((service) => <InlineAction key={id(service.id)} title={`Verify ${val(service.serviceName)}`} busy={busy} onSubmit={(values) => mutate(`services/${id(service.id)}/actions/verify`, { expectedVersion: Number(service.version), verificationReference: values.reference, reason: values.reason })} fields={[['reference','Evidence/document reference'],['reason','Reason']]} />)}
        </Panel>

        <Panel title="System registry" hint="Active means recorded as active by an authorized user; HMS does not monitor or control the plant." count={snapshot.systems.length}>
          {can('medical_gas.configure') && snapshot.services.length > 0 && <form onSubmit={(event) => submit('systems', event)} className="mb-4 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <select name="serviceId" required className={input}><option value="">Configured service</option>{snapshot.services.map((service) => <option key={id(service.id)} value={id(service.id)}>{val(service.serviceName)}</option>)}</select>
            <input name="systemName" required maxLength={200} placeholder="Confirmed system name" className={input} /><input name="systemRole" maxLength={120} placeholder="System role (optional)" className={input} />
            <input name="engineeringIdentifier" maxLength={160} placeholder="Engineering identifier (optional)" className={input} /><input name="locationLabel" maxLength={200} placeholder="Area/location label (optional)" className={input} />
            <input name="documentationReference" maxLength={1000} placeholder="Drawing or commissioning reference" className={input} /><button disabled={busy} className={`${primary} btn-tone btn-confirm`}>Add system in commissioning</button>
          </form>}
          {snapshot.systems.length ? <div className="space-y-3">{snapshot.systems.map((system) => <article key={id(system.id)} className="rounded-lg border border-slate-200 p-3"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-900">{val(system.systemName)}</h3><p className="mt-1 text-xs text-slate-600">{val(system.serviceName)} · {val(system.locationLabel)} · ID {val(system.engineeringIdentifier)}</p><p className="mt-1 text-xs"><span className="rounded bg-slate-100 px-2 py-1 font-medium">{val(system.operationalState).replaceAll('_',' ')}</span><span className="ml-2 text-slate-500">Last verification: {val(system.lastFinalizedAt)}{system.lastOutcome ? ` · ${val(system.lastOutcome)}` : ''}</span></p></div>
              {can('medical_gas.approve') && system.operationalState !== 'decommissioned' && <InlineAction title="Record state action" busy={busy} onSubmit={(values) => mutate(`systems/${id(system.id)}/actions/${values.action}`, { expectedVersion: Number(system.version), reason: values.reason, documentationReference: values.reference })} fields={[['action','Action','select:activate,take-out-of-service,start-maintenance,isolate,decommission'],['reason','Reason'],['reference','Evidence reference (required for activate)']]} />}</div></article>)}</div> : <Empty>NOT CONFIGURED · No Medical Gas system is registered.</Empty>}
        </Panel>

        <Panel title="Infrastructure components" hint="Components reference existing assets; an empty register does not mean there are no installed components." count={snapshot.components.length}>
          {can('medical_gas.configure') && snapshot.systems.length > 0 && <form onSubmit={(event) => submit('components', event)} className="mb-4 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <select name="systemId" required className={input}><option value="">System</option>{snapshot.systems.map((system) => <option key={id(system.id)} value={id(system.id)}>{val(system.systemName)}</option>)}</select>
            <select name="componentType" required className={input}><option value="">Component type</option>{['source','storage','manifold','distribution','zone','valve_control','terminal','outlet','alarm_point','other'].map((type) => <option key={type} value={type}>{type.replaceAll('_',' ')}</option>)}</select>
            <input name="engineeringIdentifier" maxLength={160} placeholder="Engineering identifier (optional)" className={input} /><AssetSearchField token={token} label="Linked shared asset" />
            <input name="locationLabel" maxLength={200} placeholder="Confirmed area/location" className={input} /><input name="documentationReference" maxLength={1000} placeholder="Drawing reference" className={input} /><button disabled={busy} className={`${primary} btn-tone btn-confirm`}>Add component in commissioning</button>
          </form>}
          {snapshot.components.length ? <div className="space-y-2">{snapshot.components.map((component) => <article key={id(component.id)} className="rounded-lg border border-slate-200 p-3"><p className="font-medium text-slate-900">{val(snapshot.systems.find((system) => system.id === component.systemId)?.systemName)} · {val(component.componentType).replaceAll('_',' ')}</p><p className="mt-1 text-xs text-slate-600">{val(component.engineeringIdentifier)} · {val(component.locationLabel)} · asset {val(component.assetId)} · {val(component.operationalState).replaceAll('_',' ')}</p>{can('medical_gas.approve') && component.operationalState !== 'decommissioned' && <InlineAction title="Record component state action" busy={busy} onSubmit={(values) => mutate(`components/${id(component.id)}/actions/${values.action}`, { expectedVersion: Number(component.version), reason: values.reason, documentationReference: values.reference })} fields={[[`action`,'Action','select:activate,take-out-of-service,start-maintenance,isolate,decommission'],['reason','Reason'],['reference','Evidence reference (required for activate)']]} />}</article>)}</div> : <Empty>NOT CONFIGURED · No infrastructure components have been registered.</Empty>}
        </Panel>

        <Panel title="Inspection templates" hint="Site-owned configuration only. No engineering acceptance values or intervals are prefilled." count={snapshot.templates.length}>
          {can('medical_gas.configure') && snapshot.services.length > 0 && <form onSubmit={(event) => submit('templates', event, (form) => ({ ...Object.fromEntries(form.entries()), configuration: JSON.parse(String(form.get('configuration') || '{}')) }))} className="mb-4 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <select name="serviceId" required className={input}><option value="">Facility service</option>{snapshot.services.map((service) => <option key={id(service.id)} value={id(service.id)}>{val(service.serviceName)}</option>)}</select><input name="templateCode" required maxLength={100} placeholder="Site template code" className={input} />
            <input name="templateName" required maxLength={200} placeholder="Template name" className={input} /><input name="revision" required maxLength={80} placeholder="Document/configuration revision" className={input} />
            <textarea name="configuration" rows={3} defaultValue="{}" aria-label="Site approved template configuration JSON" className={`${input} sm:col-span-2`} /><button disabled={busy} className={`${primary} btn-tone btn-confirm`}>Add template revision</button>
          </form>}
          {snapshot.templates.length ? <Table headers={['Service','Template','Revision','Active','Configuration']} rows={snapshot.templates.map((template) => [val(snapshot.services.find((service) => service.id === template.serviceId)?.serviceName),val(template.templateName),val(template.revision),val(template.active),JSON.stringify(template.configuration ?? {})])} /> : <Empty>No site inspection templates are configured.</Empty>}
        </Panel>

        <Panel title="Faults and alarm reports" hint="Manual reports only. This page is not connected to alarm hardware." count={snapshot.faults.filter((fault) => !['closed','resolved'].includes(String(fault.status))).length}>
          {can('medical_gas.record') && snapshot.systems.length > 0 && <form onSubmit={(event) => submit('faults', event)} className="mb-4 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <select name="systemId" required className={input}><option value="">Affected system</option>{snapshot.systems.map((system) => <option key={id(system.id)} value={id(system.id)}>{val(system.systemName)}</option>)}</select>
            <input name="faultType" required maxLength={100} placeholder="Reported fault/alarm label" className={input} /><input name="locationLabel" maxLength={200} placeholder="Observed location (optional)" className={input} />
            <input name="description" required maxLength={4000} placeholder="What was observed?" className={input} /><input name="documentationReference" maxLength={1000} placeholder="Evidence reference (optional)" className={input} /><button disabled={busy} className={`${primary} btn-tone btn-confirm`}>Record manual report</button>
          </form>}
          {snapshot.faults.length ? <div className="space-y-3">{snapshot.faults.map((fault) => <article key={id(fault.id)} className="rounded-lg border border-slate-200 p-3"><div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold text-slate-900">{val(fault.faultType)} · {val(fault.systemName)}</h3><p className="mt-1 text-xs text-slate-600">{val(fault.locationLabel)} · {val(fault.observedAt)}</p><p className="mt-2 text-sm">{val(fault.description)}</p></div><span className="h-fit rounded bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">{val(fault.status).replaceAll('_',' ')}</span></div>
              {can('medical_gas.acknowledge') && fault.status !== 'closed' && <InlineAction title="Fault action" busy={busy} onSubmit={(values) => mutate(`faults/${id(fault.id)}/actions/${values.action}`, values.action === 'resolve' ? { expectedVersion: Number(fault.version), resolution: values.reason, documentationReference: values.reference } : { expectedVersion: Number(fault.version), reason: values.reason })} fields={fault.status === 'reported' ? [['action','Action','select:acknowledge'],['reason','Acknowledgement note']] : fault.status === 'resolved' ? [['action','Action','select:close'],['reason','Close reason']] : [['action','Action','select:resolve'],['reason','Resolution record'],['reference','Evidence reference']]} />}</article>)}</div> : <Empty>No fault or alarm reports have been recorded.</Empty>}
        </Panel>

        <Panel title="Inspection and test records" hint="Outcomes are recorded by the user; no limit or pass/fail calculation is configured by HMS." count={snapshot.inspections.length}>
          {can('medical_gas.record') && snapshot.systems.length > 0 && <form onSubmit={(event) => submit('inspections', event, (form) => ({ ...Object.fromEntries(form.entries()), observedValues: JSON.parse(String(form.get('observedValues') || '{}')) }))} className="mb-4 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <select name="systemId" required className={input}><option value="">System</option>{snapshot.systems.map((system) => <option key={id(system.id)} value={id(system.id)}>{val(system.systemName)}</option>)}</select>
            <select name="templateId" className={input}><option value="">Site inspection template (optional)</option>{snapshot.templates.filter((template) => template.active).map((template) => <option key={id(template.id)} value={id(template.id)}>{val(template.templateName)} · {val(template.revision)}</option>)}</select>
            <input name="inspectionType" required maxLength={160} placeholder="Site-defined inspection/test type" className={input} /><input name="documentationReference" maxLength={1000} placeholder="Evidence/certificate reference" className={input} />
            <textarea name="observedValues" rows={3} defaultValue="{}" aria-label="Observed values with explicit units in site-defined JSON" className={`${input} sm:col-span-2`} /><input name="notes" maxLength={4000} placeholder="Notes (optional)" className={input} /><button disabled={busy} className={`${primary} btn-tone btn-confirm`}>Create draft record</button>
          </form>}
          {snapshot.inspections.length ? <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr>{['System','Type','Date','Outcome','State','Action'].map((heading) => <th key={heading} className="px-2 py-2">{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{snapshot.inspections.map((inspection) => <tr key={id(inspection.id)}><td className="px-2 py-2">{val(inspection.systemName)}</td><td className="px-2 py-2">{val(inspection.inspectionType)}</td><td className="px-2 py-2">{val(inspection.performedAt)}</td><td className="px-2 py-2">{val(inspection.outcome)}</td><td className="px-2 py-2">{val(inspection.status)}</td><td className="px-2 py-2">{inspection.status === 'draft' && can('medical_gas.inspect') && <div className="flex gap-1"><select aria-label="Inspection outcome" value={inspectionOutcomes[id(inspection.id)] ?? ''} onChange={(event) => setInspectionOutcomes((current) => ({ ...current, [id(inspection.id)]: event.target.value }))} className="rounded border border-slate-300 px-1 py-1 text-xs"><option value="">Outcome</option>{['passed','failed','requires_action','not_applicable','cancelled'].map((value) => <option key={value}>{value}</option>)}</select><button disabled={busy || !inspectionOutcomes[id(inspection.id)]} onClick={() => void mutate(`inspections/${id(inspection.id)}/actions/finalize`, { expectedVersion: Number(inspection.version), outcome: inspectionOutcomes[id(inspection.id)], reason: 'Finalized by authorized operator' })} className={`${smallButton} btn-tone btn-confirm`}>Finalize</button></div>}</td></tr>)}</tbody></table></div> : <Empty>No inspection or test records have been entered.</Empty>}
          {can('medical_gas.record') && snapshot.inspections.filter((inspection) => inspection.status === 'draft').map((inspection) => <InlineAction key={id(inspection.id)} title={`Update draft · ${val(inspection.inspectionType)}`} busy={busy} onSubmit={(values) => { try { return mutate(`inspections/${id(inspection.id)}`, { expectedVersion: Number(inspection.version), notes: values.notes || null, observedValues: JSON.parse(values.observedValues || '{}') }, 'PATCH'); } catch (cause) { setError(message(cause, 'Observed values must be valid JSON.')); return Promise.resolve(undefined); } }} fields={[[`observedValues`,'Observed values JSON'],['notes','Notes (optional)']]} />)}
          {can('medical_gas.inspect') && snapshot.inspections.filter((inspection) => inspection.status === 'finalized').map((inspection) => <InlineAction key={id(inspection.id)} title={`Create correction draft · ${val(inspection.inspectionType)}`} busy={busy} onSubmit={(values) => mutate(`inspections/${id(inspection.id)}/actions/amend`, { correctionReason: values.correctionReason })} fields={[[`correctionReason`,'Correction reason']]} />)}
        </Panel>

        <Panel title="Cylinder traceability" hint="Historical statuses were migrated to UNVERIFIED; no fill state is inferred." count={snapshot.cylinders.length}>
          {can('medical_gas.record') && <form onSubmit={(event) => submit('cylinders', event)} className="mb-4 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <select name="gasTypeId" required className={input}><option value="">Existing gas type</option>{gasTypes.map((gas) => <option key={id(gas.id)} value={id(gas.id)}>{val(gas.name)} · {val(gas.code)}</option>)}</select><input name="cylinderNumber" required maxLength={120} placeholder="Cylinder number" className={input} />
            <input name="serialNumber" maxLength={120} placeholder="Serial number (optional)" className={input} /><button disabled={busy} className={`${primary} btn-tone btn-confirm`}>Register as unverified</button>
          </form>}
          {snapshot.cylinders.length ? <div className="space-y-3">{snapshot.cylinders.map((cylinder) => <article key={id(cylinder.id)} className="grid gap-3 rounded-lg border border-slate-200 p-3 lg:grid-cols-[1fr_1.1fr]"><div><h3 className="font-semibold text-slate-900">{val(cylinder.cylinderNumber)} · {val(cylinder.gasTypeName)}</h3><p className="mt-1 text-xs text-slate-600">Serial {val(cylinder.serialNumber)} · {val(cylinder.currentLocationName)} · {val(cylinder.status)} · version {val(cylinder.version)}</p></div>
            <div>{can('medical_gas.record') && locations.length > 0 && cylinder.status !== 'retired' && <InlineAction title="Record location movement" busy={busy} onSubmit={(values) => mutate(`cylinders/${id(cylinder.id)}/move`, { expectedVersion: Number(cylinder.version), toLocationId: values.locationId, movementType: values.movementType, reason: values.reason })} fields={[[`locationId`,'Destination','select-locations'],['movementType','Movement type','select:initial_placement,relocation,issue,return,service'],['reason','Reason']]} options={locations.map((location) => ({ value: location.id, label: location.name }))} />}
            {can('medical_gas.record') && ['available','issued','in_use','unverified'].includes(String(cylinder.status)) && <InlineAction title="Record cylinder status action" busy={busy} onSubmit={(values) => mutate(`cylinders/${id(cylinder.id)}/actions/${values.action}`, { expectedVersion: Number(cylinder.version), reason: values.reason, evidenceReference: values.evidenceReference })} fields={[[`action`,'Action',`select:${cylinder.status === 'available' ? 'issue,quarantine,take-out-of-service' : cylinder.status === 'issued' ? 'mark-in-use,return,quarantine' : cylinder.status === 'in_use' ? 'return,quarantine' : 'quarantine,take-out-of-service'}`],['reason','Reason'],['evidenceReference','Evidence reference (optional)']]} />}
            {can('medical_gas.approve') && ['quarantined','out_of_service'].includes(String(cylinder.status)) && <InlineAction title="Approve cylinder release or retirement" busy={busy} onSubmit={(values) => mutate(`cylinders/${id(cylinder.id)}/actions/${values.action}`, { expectedVersion: Number(cylinder.version), reason: values.reason, evidenceReference: values.evidenceReference })} fields={[[`action`,'Action',`select:${cylinder.status === 'quarantined' ? 'release,retire' : 'retire'}`],['reason','Reason'],['evidenceReference','Evidence reference (required for release)']]} />}</div>
          </article>)}</div> : <Empty>No cylinders are registered at this facility.</Empty>}
        </Panel>

        <Panel title="Maintenance links" hint="Maintenance execution remains in the shared Asset Maintenance module." count={snapshot.maintenance.length}>
          {can('medical_gas.record') && snapshot.systems.length > 0 && <form onSubmit={(event) => submit('maintenance-requirements', event)} className="mb-4 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <select name="systemId" required className={input}><option value="">System</option>{snapshot.systems.map((system) => <option key={id(system.id)} value={id(system.id)}>{val(system.systemName)}</option>)}</select><AssetSearchField token={token} label="Shared asset" required />
            <input name="maintenanceType" required maxLength={200} placeholder="Maintenance type" className={input} /><input name="details" required maxLength={4000} placeholder="Reported technical requirement" className={input} /><button disabled={busy} className={`${primary} btn-tone btn-confirm`}>Report requirement</button>
          </form>}
          {snapshot.maintenance.length ? <Table headers={['System','Requirement','State','Shared work status','Asset']} rows={snapshot.maintenance.map((item) => [val(item.systemName),val(item.maintenanceType),val(item.requirementState),val(item.workStatus),val(item.assetId)])} /> : <Empty>No Medical Gas maintenance requirements are linked.</Empty>}
          {can('medical_gas.approve') && snapshot.maintenance.filter((item) => item.requirementState === 'reported').map((item) => <InlineAction key={id(item.id)} title={`Authorize ${val(item.maintenanceType)}`} busy={busy} onSubmit={(values) => mutate(`maintenance-requirements/${id(item.id)}/actions/authorize`, { expectedVersion: Number(item.version), authorizationReason: values.reason })} fields={[[`authorizationReason`,'Authorization reason']]} />)}
        </Panel>
      </section>
      <footer className="border-t border-slate-200 pt-3 text-xs text-slate-500">This workspace records assurance and traceability. It does not monitor or control gas equipment, assert safety from missing records, or provide clinical or emergency-response instructions.</footer>
    </>}
  </main>;
}

const input = 'min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-100';
const primary = 'rounded-md bg-sky-800 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-900 disabled:opacity-50';
const smallButton = 'rounded border border-sky-300 bg-white px-2 py-1 font-semibold text-sky-900 disabled:opacity-50';

function Panel({ title, hint, count, children }: { title: string; hint: string; count: number; children: ReactNode }) {
  return <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="mb-4 flex items-start justify-between gap-3"><div><h2 className="font-semibold text-slate-950">{title}</h2><p className="mt-1 text-xs leading-relaxed text-slate-500">{hint}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-600">{count}</span></div>{children}</section>;
}
function Empty({ children }: { children: ReactNode }) { return <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">{children}</div>; }
function Table({ headers, rows }: { headers: string[]; rows: string[][] }) { return <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500"><tr>{headers.map((header) => <th key={header} scope="col" className="whitespace-nowrap px-3 py-2">{header}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{rows.map((items, index) => <tr key={index}>{items.map((item, cell) => <td key={cell} className="max-w-64 px-3 py-2.5 text-slate-700">{item}</td>)}</tr>)}</tbody></table></div>; }

function InlineAction({ title, fields, onSubmit, busy, options = [] }: { title: string; fields: [string,string,string?][]; onSubmit: (values: Record<string,string>) => Promise<unknown>; busy: boolean; options?: { value: string; label: string }[] }) {
  return <details className="mt-3 rounded-md bg-slate-50 p-2"><summary className="cursor-pointer text-xs font-semibold text-sky-800">{title}</summary><form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const values = Object.fromEntries(new FormData(form).entries()) as Record<string,string>; void onSubmit(values).then(() => form.reset()); }}>
    {fields.map(([name,label,type]) => type === 'select-locations' ? <select key={name} name={name} required className={input}><option value="">{label}</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : type?.startsWith('select:') ? <select key={name} name={name} required className={input}><option value="">{label}</option>{type.slice(7).split(',').map((option) => <option key={option} value={option}>{option.replaceAll('-',' ').replaceAll('_',' ')}</option>)}</select> : <input key={name} name={name} required={(label.toLowerCase().includes('reason') || label.toLowerCase().includes('resolution record')) && !label.toLowerCase().includes('optional')} placeholder={label} aria-label={label} className={input} />)}
    <button disabled={busy} className={`${primary} btn-tone btn-confirm`}>Save</button>
  </form></details>;
}
