'use client';
import { DsPage, DsPageHeader, DsSteps } from '@/components/ui/ds';
import { DateField } from '@/components/ui/date-field';

// Medical Gas (backlog 2026-11-21 item 10): redesigned after a professional review.
// - Plain language instead of engineering jargon and state codes.
// - Step-by-step setup: 1 gases & services -> 2 systems -> 3 components -> 4 inspection checklists,
//   then daily work: inspections, faults & alarms, cylinders, maintenance.
// - Structured checklists and readings (no raw JSON), and the same input rules as the API
//   (medical-gas-validation.ts) so junk like "sgfs" or "aaaa" is refused before saving.
// This page records assurance and traceability; it does not read alarm panels or control plant.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { GasTypesPanel } from './gas-types-panel';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { AssetSearchField } from '@/components/ui/record-pickers';
import {
  GasValidationError, asChecklist, checkChecklist, checkChecklistCode, checkCode, checkDescription, checkProcedureVersion, checkName, checkObservedValues, checkOptionalCode, outOfRange,
  type CheckKind, type Checklist,
} from '@/modules/medical-gas/medical-gas-validation';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Facility = { id: string; name: string; code?: string };
type Row = Record<string, unknown>;
type Snapshot = { facilityId: string; configurationState: string; services: Row[]; systems: Row[]; components: Row[]; templates: Row[]; inspections: Row[]; faults: Row[]; cylinders: Row[]; maintenance: Row[] };
type Location = { id: string; name: string; code?: string };
type Tab = 'gases' | 'systems' | 'components' | 'checklists' | 'inspections' | 'faults' | 'cylinders' | 'maintenance';

const val = (value: unknown) => (value === null || value === undefined || value === '' ? '—' : String(value));
const id = (value: unknown) => String(value ?? '');
const message = (value: unknown, fallback: string) => (value instanceof Error ? value.message : fallback);
const when = (value: unknown) => { if (!value) return '—'; const d = new Date(String(value)); return Number.isNaN(d.valueOf()) ? String(value) : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(d); };

// Plain words for stored codes.
const SERVICE_KINDS: Record<string, string> = { medical_gas: 'Piped medical gas', vacuum: 'Medical vacuum (suction)', agss: 'Anaesthetic gas scavenging (AGSS)', other: 'Other service' };
const STATES: Record<string, string> = { commissioning: 'Being set up', active: 'In use', out_of_service: 'Out of service', maintenance: 'Under maintenance', isolated: 'Shut off (isolated)', decommissioned: 'Removed' };
const STATE_TONE: Record<string, string> = { commissioning: 'bg-sky-100 text-sky-900', active: 'bg-emerald-100 text-emerald-900', out_of_service: 'bg-rose-100 text-rose-900', maintenance: 'bg-amber-100 text-amber-900', isolated: 'bg-orange-100 text-orange-900', decommissioned: 'bg-slate-200 text-slate-700' };
const STATE_ACTIONS: Record<string, string> = { activate: 'Put into use', 'take-out-of-service': 'Take out of service', 'start-maintenance': 'Start maintenance', isolate: 'Shut off (isolate)', decommission: 'Remove permanently' };
const COMPONENT_TYPES: Record<string, string> = { source: 'Supply source (tank, concentrator, plant)', storage: 'Storage / cylinder bank', manifold: 'Manifold', distribution: 'Pipeline', zone: 'Zone (ward or area)', valve_control: 'Zone valve box', terminal: 'Terminal unit', outlet: 'Wall outlet', alarm_point: 'Alarm panel', other: 'Other' };
const SYSTEM_ROLES = ['Main supply', 'Back-up supply', 'Emergency reserve', 'Distribution', 'Other'];
const OUTCOMES: Record<string, string> = { passed: 'Passed', failed: 'Failed', requires_action: 'Needs action', not_applicable: 'Not applicable', cancelled: 'Cancelled' };
const FAULT_STATES: Record<string, string> = { reported: 'Reported', acknowledged: 'Acknowledged', work_open: 'Work in progress', resolved: 'Fixed', closed: 'Closed' };
const CYLINDER_STATES: Record<string, string> = { unverified: 'Not yet checked', available: 'Available', issued: 'Issued', in_use: 'In use', quarantined: 'Held for checking', out_of_service: 'Out of service', retired: 'Retired' };
const COMMON_GASES = [
  { code: 'O2', name: 'Medical oxygen', unit: 'L' }, { code: 'N2O', name: 'Nitrous oxide', unit: 'L' }, { code: 'MA4', name: 'Medical air (4 bar)', unit: 'L' },
  { code: 'SA7', name: 'Surgical air (7 bar)', unit: 'L' }, { code: 'CO2', name: 'Carbon dioxide', unit: 'L' }, { code: 'N2', name: 'Nitrogen', unit: 'L' },
  { code: 'O2-N2O', name: 'Entonox (oxygen / nitrous oxide 50:50)', unit: 'L' },
];

const input = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-100';
const btn = 'inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-bold btn-tone';

/** Readings keyed by the checklist keys (the snapshot API camel-cases JSON keys: pipeline_pressure -> pipelinePressure). */
function readingsFor(raw: unknown, checklist: Checklist | null): Record<string, unknown> {
  const values = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!checklist) return values;
  const camel = (key: string) => key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
  return Object.fromEntries(checklist.checks.map((check) => [check.key, values[check.key] ?? values[camel(check.key)]]).filter(([, value]) => value !== undefined));
}

/** Runs a rule check in the browser; returns the message instead of throwing. */
function problem(check: () => unknown): string | null {
  try { check(); return null; } catch (error) { return error instanceof GasValidationError ? error.message : 'Check the entered values.'; }
}

export function MedicalGasWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const sessionRef = useRef<Session>({});
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [facilityId, setFacilityId] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [gasTypes, setGasTypes] = useState<Row[]>([]);
  const [allGasTypes, setAllGasTypes] = useState<Row[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState<Tab>('gases');
  const stepBody = useRef<HTMLDivElement>(null);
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
        const data = await read<Snapshot>(await apiFetch(`/api/v1/medical-gas/snapshot${query}`, { signal: controller.signal }), 'Medical Gas data could not be loaded.');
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
    // Day 3 walk: Facilities / Maintenance (medical_gas.configure, no gas_types.read) saw an empty Gas list and
    // could not add a service. The server gives this list to anyone who may read Medical Gas.
    if (can('gas_types.read') || can('medical_gas.configure') || can('medical_gas.read')) void apiFetch(`/api/v1/medical-gas/gas-types?facilityId=${encodeURIComponent(facilityId)}`).then((response) => read<Row[]>(response, 'Gas types could not be loaded.')).then((data) => { if (live) setGasTypes(data); }).catch(() => {});
    // FIX-LIST 2: administrators also see switched-off gases, to switch them on again.
    if (can('gas_types.update')) void apiFetch('/api/v1/gas-types?limit=100').then((response) => read<Row[] | { items?: Row[]; data?: Row[] }>(response, 'Gas types could not be loaded.')).then((data) => { if (live) setAllGasTypes(Array.isArray(data) ? data : (data.items ?? data.data ?? [])); }).catch(() => {});
    if (can('locations.read') && (can('medical_gas.record') || can('medical_gas.report_fault'))) void apiFetch(`/api/v1/locations?${params}`).then((response) => read<Location[] | { data?: Location[] }>(response, 'Facility locations could not be loaded.')).then((data) => { if (live) setLocations(Array.isArray(data) ? data : data.data ?? []); }).catch(() => {});
    return () => { live = false; };
  }, [apiFetch, can, facilityId, read, token, reload]);

  const mutate = useCallback(async (path: string, payload: Row, method: 'POST' | 'PATCH' = 'POST', success = 'Saved.') => {
    if (!facilityId) return undefined;
    setBusy(true); setError(''); setNotice('');
    const requestSignature = `${method}:${facilityId}:${path}:${JSON.stringify(payload)}`;
    let idempotencyKey = idempotencyKeysRef.current.get(requestSignature);
    if (!idempotencyKey) { idempotencyKey = globalThis.crypto.randomUUID(); idempotencyKeysRef.current.set(requestSignature, idempotencyKey); }
    try {
      const target = path.startsWith('/') ? path : `/api/v1/medical-gas/${path}${path.includes('?') ? '&' : '?'}facilityId=${encodeURIComponent(facilityId)}`;
      const result = await read<Row>(await apiFetch(target, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(payload) }), 'The change could not be saved.');
      idempotencyKeysRef.current.delete(requestSignature);
      setNotice(success); setReload((value) => value + 1); return result;
    } catch (cause) { setError(message(cause, 'The change could not be saved.')); return undefined; }
    finally { setBusy(false); }
  }, [apiFetch, facilityId, read]);

  if (!shell) return <DsPage area="auto" aria-busy="true" className="p-6 text-base text-slate-600">Loading…</DsPage>;
  if (!can('medical_gas.read')) return <DsPage area="auto" className="mx-auto max-w-5xl p-5 sm:p-8"><h1 className="text-2xl font-bold text-slate-950">Medical Gas</h1><p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-base text-amber-900">Your role does not include Medical Gas. Ask an administrator if you need it.</p></DsPage>;

  const s = snapshot;
  const counts = { gases: s?.services.length ?? 0, systems: s?.systems.length ?? 0, components: s?.components.length ?? 0, checklists: s?.templates.length ?? 0 };
  const steps: { tab: Tab; n: number; title: string; done: boolean; hint: string }[] = [
    { tab: 'gases', n: 1, title: 'Gases & services', done: counts.gases > 0, hint: 'Which piped gases this site has' },
    { tab: 'systems', n: 2, title: 'Systems', done: counts.systems > 0, hint: 'Plant and pipelines that supply them' },
    { tab: 'components', n: 3, title: 'Components', done: counts.components > 0, hint: 'Valves, outlets, alarm panels…' },
    { tab: 'checklists', n: 4, title: 'Inspection checklists', done: counts.checklists > 0, hint: 'What to check, with units' },
  ];
  const nextStep = steps.find((step) => !step.done);
  const openFaults = s?.faults.filter((fault) => !['closed', 'resolved'].includes(String(fault.status))).length ?? 0;
  const drafts = s?.inspections.filter((inspection) => inspection.status === 'draft').length ?? 0;
  const workTabs: { tab: Tab; label: string; badge?: number }[] = [
    { tab: 'inspections', label: 'Inspections', badge: drafts }, { tab: 'faults', label: 'Faults & alarms', badge: openFaults },
    { tab: 'cylinders', label: 'Cylinders' }, { tab: 'maintenance', label: 'Maintenance' },
  ];

  return <DsPage area="clinical" className="space-y-5 text-slate-800">
    <DsPageHeader title="Medical Gas" description="Record this site&rsquo;s piped gases, check them regularly, and report faults. This page keeps the records only: it does not read alarm panels or control any equipment, so always follow the alarms on the wall and your local procedures." icon="cylinder" actions={<><label className="grid min-w-64 gap-1 text-sm font-semibold text-slate-700">Facility<select value={facilityId} onChange={(event) => { setFacilityId(event.target.value); setSnapshot(null); }} className={input}><option value="">Choose a facility</option>{facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name}{facility.code ? ` · ${facility.code}` : ''}</option>)}</select></label></>} />

    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-base font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-base text-red-800">{error}</p>}
    {!facilityId && <Empty>No facility is available to your account.</Empty>}
    {loading && facilityId && !s && <div className="space-y-3" aria-label="Loading Medical Gas records">{[0, 1, 2].map((n) => <div key={n} className="h-24 animate-pulse rounded-xl bg-slate-100" />)}</div>}

    {s && <>
      {/* Notes 128 and 143: the four steps are buttons that look like buttons; opening one scrolls to it. */}
      {can('medical_gas.configure') && <DsSteps label="Setup steps" value={tab} onChange={(next) => { setTab(next); window.setTimeout(() => stepBody.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }}
        steps={steps.map((step, i) => ({ value: step.tab, title: step.title, detail: step.done ? `${step.hint}. ${counts[step.tab as keyof typeof counts]} recorded` : step.hint,
          state: step.done ? 'done' : step === nextStep ? (i > 0 && !steps[i - 1].done && step.tab !== 'checklists' ? 'locked' : 'next') : 'todo' }))} />}

      <nav aria-label="Medical gas sections" className="flex flex-wrap gap-2">
        {workTabs.map((item) => <button key={item.tab} type="button" aria-current={tab === item.tab ? 'page' : undefined} onClick={() => setTab(item.tab)}>{item.label}{item.badge ? ` (${item.badge})` : ''}</button>)}
      </nav>

      <div ref={stepBody} className="scroll-mt-20" />
      {tab === 'gases' && <GasesStep s={s} gasTypes={gasTypes} allGasTypes={allGasTypes} can={can} busy={busy} mutate={mutate} />}
      {tab === 'systems' && <SystemsStep s={s} can={can} busy={busy} mutate={mutate} goBack={() => setTab('gases')} />}
      {tab === 'components' && <ComponentsStep s={s} token={token} can={can} busy={busy} mutate={mutate} goBack={() => setTab('systems')} />}
      {tab === 'checklists' && <ChecklistsStep s={s} can={can} busy={busy} mutate={mutate} goBack={() => setTab('gases')} />}
      {tab === 'inspections' && <InspectionsTab s={s} can={can} busy={busy} mutate={mutate} />}
      {tab === 'faults' && <FaultsTab s={s} can={can} busy={busy} mutate={mutate} />}
      {tab === 'cylinders' && <CylindersTab s={s} gasTypes={gasTypes} locations={locations} can={can} busy={busy} mutate={mutate} />}
      {tab === 'maintenance' && <MaintenanceTab s={s} token={token} can={can} busy={busy} mutate={mutate} />}
    </>}
  </DsPage>;
}

type Mutate = (path: string, payload: Row, method?: 'POST' | 'PATCH', success?: string) => Promise<Row | undefined>;
type StepProps = { s: Snapshot; can: (permission: string) => boolean; busy: boolean; mutate: Mutate };

function Panel({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"><div><h2 className="text-xl font-bold text-slate-950">{title}</h2><p className="mt-1 max-w-3xl text-base text-slate-600">{intro}</p></div>{children}</section>;
}
function Empty({ children }: { children: ReactNode }) { return <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-base text-slate-600">{children}</div>; }
function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return <label className={`grid gap-1 text-sm font-semibold text-slate-700 ${wide ? 'sm:col-span-2' : ''}`}>{label}{children}{hint && <span className="text-sm font-normal text-slate-500">{hint}</span>}</label>;
}
function FormCard({ title, onSubmit, error, children, submit, busy }: { title: string; onSubmit: (event: FormEvent<HTMLFormElement>) => void; error: string; children: ReactNode; submit: string; busy: boolean }) {
  return <form onSubmit={onSubmit} aria-label={title} className="grid gap-3 rounded-xl border border-sky-100 bg-sky-50/60 p-4 sm:grid-cols-2">
    <h3 className="text-lg font-bold text-slate-900 sm:col-span-2">{title}</h3>
    {children}
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800 sm:col-span-2">{error}</p>}
    <div className="sm:col-span-2"><button disabled={busy} className={`${btn} btn-confirm`}>{busy ? 'Saving…' : submit}</button></div>
  </form>;
}
function StateChip({ state, labels = STATES, tones = STATE_TONE }: { state: unknown; labels?: Record<string, string>; tones?: Record<string, string> }) {
  const key = String(state ?? '');
  return <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-bold ${tones[key] ?? 'bg-slate-100 text-slate-700'}`}>{labels[key] ?? key.replaceAll('_', ' ')}</span>;
}
function Locked({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  return <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-base text-amber-950">{children} <button type="button" onClick={onBack} className={`${btn} btn-warn ml-2 mt-2`}>Go to the previous step</button></div>;
}
const formValues = (form: HTMLFormElement) => Object.fromEntries([...new FormData(form).entries()].map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])) as Record<string, string>;

/** Expandable action with visible labels (state changes, verification, approvals). */
function Action({ title, fields, onSubmit, busy, tone = 'btn-secondary' }: { title: string; busy: boolean; tone?: string; onSubmit: (values: Record<string, string>) => Promise<unknown>; fields: { name: string; label: string; options?: Record<string, string>; required?: boolean; hint?: string }[] }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`${btn} ${tone} min-h-9`}>{title}</button>;
  return <form className="mt-2 grid w-full gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2" aria-label={title} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; void onSubmit(formValues(form)).then((result) => { if (result) { form.reset(); setOpen(false); } }); }}>
    <p className="text-sm font-bold text-slate-900 sm:col-span-2">{title}</p>
    {fields.map((field) => <Field key={field.name} label={field.label} hint={field.hint}>{field.options
      ? <select name={field.name} required className={input}><option value="">Choose…</option>{Object.entries(field.options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      : <input name={field.name} required={field.required ?? false} minLength={field.required ? 3 : undefined} maxLength={1000} className={input} />}</Field>)}
    <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={`${btn} btn-confirm`}>Save</button><button type="button" onClick={() => setOpen(false)} className={`${btn} btn-secondary`}>Cancel</button></div>
  </form>;
}

// ---- 1. Gases & services ------------------------------------------------------------------
function GasesStep({ s, gasTypes, allGasTypes, can, busy, mutate }: StepProps & { gasTypes: Row[]; allGasTypes: Row[] }) {
  const [kind, setKind] = useState('medical_gas');
  const [gasTypeId, setGasTypeId] = useState('');
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [error, setError] = useState('');
  const gas = gasTypes.find((g) => g.id === gasTypeId);
  const suggested = kind === 'medical_gas' ? (gas ? `${String(gas.code).toUpperCase()}-MAIN` : '') : kind === 'vacuum' ? 'VAC-MAIN' : kind === 'agss' ? 'AGSS-MAIN' : '';
  const codeValue = codeEdited ? code : suggested;
  const missing = COMMON_GASES.filter((c) => !gasTypes.some((g) => String(g.code).toUpperCase() === c.code));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const v = formValues(form);
    const issue = problem(() => checkCode(codeValue, 'Service code')) ?? problem(() => checkName(v.serviceName, 'Service name')) ?? (kind === 'medical_gas' && !gasTypeId ? 'Choose which gas this service carries.' : null);
    if (issue) { setError(issue); return; }
    setError('');
    void mutate('services', { serviceKind: kind, gasTypeId: kind === 'medical_gas' ? gasTypeId : null, serviceCode: codeValue, serviceName: v.serviceName, engineeringReference: v.engineeringReference || null }, 'POST', 'Service added.')
      .then((result) => { if (result) { form.reset(); setCodeEdited(false); setCode(''); } });
  }

  return <Panel title="Step 1 · Gases and services" intro="List each piped service at this site: for example the oxygen pipeline, medical air, suction (vacuum) and anaesthetic gas scavenging. Nothing is filled in for you, so only what really exists is recorded.">
    <div>
      <h3 className="text-base font-bold text-slate-900">Gases known to the hospital</h3>
      <div className="mt-2 flex flex-wrap gap-2">{gasTypes.length ? gasTypes.map((g) => <span key={id(g.id)} className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-800">{val(g.name)} · {val(g.code)}</span>) : <span className="text-base text-slate-600">None yet.</span>}</div>
      {can('gas_types.create') && missing.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-sm text-slate-600">Add a common gas:</span>
        {missing.map((c) => <button key={c.code} type="button" disabled={busy} onClick={() => void mutate('/api/v1/gas-types', { code: c.code, name: c.name, unit: c.unit, active: true }, 'POST', `${c.name} added.`)} className={`${btn} btn-secondary min-h-9`}>+ {c.name}</button>)}</div>}
    </div>
    {(can('gas_types.create') || can('gas_types.update')) && <GasTypesPanel all={allGasTypes.length ? allGasTypes : gasTypes} canCreate={can('gas_types.create')} canUpdate={can('gas_types.update')} busy={busy} mutate={mutate} />}
    {can('medical_gas.configure') && <FormCard title="Add a service" onSubmit={submit} error={error} submit="Add service" busy={busy}>
      <Field label="Type of service"><select value={kind} onChange={(e) => { setKind(e.target.value); setCodeEdited(false); }} className={input}>{Object.entries(SERVICE_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      {kind === 'medical_gas' && <Field label="Gas"><select value={gasTypeId} onChange={(e) => { setGasTypeId(e.target.value); setCodeEdited(false); }} className={input} required><option value="">Choose the gas…</option>{gasTypes.map((g) => <option key={id(g.id)} value={id(g.id)}>{val(g.name)}</option>)}</select></Field>}
      <Field label="Service name" hint="As staff know it."><input name="serviceName" required maxLength={200} placeholder="e.g. Oxygen pipeline, main hospital" className={input} /></Field>
      <Field label="Service code" hint="Short and unique. Suggested from the gas; you can change it."><input value={codeValue} onChange={(e) => { setCode(e.target.value.toUpperCase()); setCodeEdited(true); }} maxLength={40} placeholder="e.g. O2-MAIN" className={input} required /></Field>
      <Field label="Drawing or document reference (optional)" wide><input name="engineeringReference" maxLength={500} placeholder="e.g. MGPS drawing 12, rev C" className={input} /></Field>
    </FormCard>}
    {s.services.length ? <ServiceList services={s.services} allGasTypes={allGasTypes.length ? allGasTypes : gasTypes} canApprove={can('medical_gas.approve')} busy={busy} mutate={mutate} /> : <Empty>No services yet. Add the first one above.</Empty>}
  </Panel>;
}

// ---- 2. Systems ---------------------------------------------------------------------------
function SystemsStep({ s, can, busy, mutate, goBack }: StepProps & { goBack: () => void }) {
  const [error, setError] = useState('');
  if (!s.services.length) return <Panel title="Step 2 · Systems" intro="A system is one installation that supplies a service."><Locked onBack={goBack}>Add a gas or service first (step 1).</Locked></Panel>;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const v = formValues(form);
    const issue = problem(() => checkName(v.systemName, 'System name')) ?? problem(() => checkOptionalCode(v.engineeringIdentifier, 'Equipment tag'));
    if (issue) { setError(issue); return; }
    setError('');
    void mutate('systems', { serviceId: v.serviceId, systemName: v.systemName, systemRole: v.systemRole || null, engineeringIdentifier: v.engineeringIdentifier || null, locationLabel: v.locationLabel || null, documentationReference: v.documentationReference || null }, 'POST', 'System added. It starts as "Being set up" until someone puts it into use.').then((r) => { if (r) form.reset(); });
  }
  return <Panel title="Step 2 · Systems" intro="A system is one installation that supplies a service, for example the oxygen plant room and its main pipeline, or the back-up cylinder manifold. New systems start as “Being set up”.">
    {can('medical_gas.configure') && <FormCard title="Add a system" onSubmit={submit} error={error} submit="Add system" busy={busy}>
      <Field label="Service it supplies"><select name="serviceId" required className={input}><option value="">Choose…</option>{s.services.map((service) => <option key={id(service.id)} value={id(service.id)}>{val(service.serviceName)}</option>)}</select></Field>
      <Field label="System name"><input name="systemName" required maxLength={200} placeholder="e.g. Oxygen plant room, Block A" className={input} /></Field>
      <Field label="Role"><select name="systemRole" className={input}><option value="">Choose…</option>{SYSTEM_ROLES.map((role) => <option key={role}>{role}</option>)}</select></Field>
      <Field label="Equipment tag (optional)" hint="The label on the equipment."><input name="engineeringIdentifier" maxLength={40} placeholder="e.g. VIE-01" className={input} /></Field>
      <Field label="Where is it?"><input name="locationLabel" maxLength={200} placeholder="e.g. Plant room behind theatre" className={input} /></Field>
      <Field label="Drawing or commissioning reference (optional)"><input name="documentationReference" maxLength={1000} placeholder="e.g. Commissioning report 2024-07" className={input} /></Field>
    </FormCard>}
    {s.systems.length ? <ul className="grid items-start gap-2 lg:grid-cols-2">{s.systems.map((system) => <li key={id(system.id)} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-base font-bold text-slate-900">{val(system.systemName)}</p><p className="text-sm text-slate-600">{val(system.serviceName)}{system.systemRole ? ` · ${val(system.systemRole)}` : ''}{system.locationLabel ? ` · ${val(system.locationLabel)}` : ''}{system.engineeringIdentifier ? ` · tag ${val(system.engineeringIdentifier)}` : ''}</p>
        <p className="mt-1 text-sm text-slate-500">Last inspection: {system.lastFinalizedAt ? `${when(system.lastFinalizedAt)} · ${OUTCOMES[String(system.lastOutcome)] ?? val(system.lastOutcome)}` : 'none yet'}</p></div><StateChip state={system.operationalState} /></div>
      {can('medical_gas.approve') && system.operationalState !== 'decommissioned' && <div className="mt-2"><StateAction busy={busy} onSubmit={(v) => mutate(`systems/${id(system.id)}/actions/${v.action}`, { expectedVersion: Number(system.version), reason: v.reason, documentationReference: v.reference || null }, 'POST', 'System status updated.')} /></div>}
    </li>)}</ul> : <Empty>No systems yet.</Empty>}
  </Panel>;
}

function StateAction({ busy, onSubmit }: { busy: boolean; onSubmit: (values: Record<string, string>) => Promise<unknown> }) {
  return <Action title="Change status" busy={busy} onSubmit={onSubmit} fields={[
    { name: 'action', label: 'New status', options: STATE_ACTIONS },
    { name: 'reason', label: 'Reason', required: true },
    { name: 'reference', label: 'Evidence (needed to put into use)', hint: 'Certificate or test report number.' },
  ]} />;
}

// ---- 3. Components ------------------------------------------------------------------------
function ComponentsStep({ s, token, can, busy, mutate, goBack }: StepProps & { token: string; goBack: () => void }) {
  const [error, setError] = useState('');
  if (!s.systems.length) return <Panel title="Step 3 · Components" intro="The parts of each system."><Locked onBack={goBack}>Add a system first (step 2).</Locked></Panel>;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const v = formValues(form);
    const issue = problem(() => checkOptionalCode(v.engineeringIdentifier, 'Equipment tag')) ?? (!v.locationLabel || v.locationLabel.length < 3 ? 'Say where the component is (at least 3 characters).' : null);
    if (issue) { setError(issue); return; }
    setError('');
    void mutate('components', { systemId: v.systemId, componentType: v.componentType, engineeringIdentifier: v.engineeringIdentifier || null, assetId: v.assetId || null, locationLabel: v.locationLabel, documentationReference: v.documentationReference || null }, 'POST', 'Component added.').then((r) => { if (r) form.reset(); });
  }
  return <Panel title="Step 3 · Components" intro="Record the important parts of each system: supply sources, manifolds, zone valve boxes, wall outlets and alarm panels. An empty list does not mean nothing is installed.">
    {can('medical_gas.configure') && <FormCard title="Add a component" onSubmit={submit} error={error} submit="Add component" busy={busy}>
      <Field label="System"><select name="systemId" required className={input}><option value="">Choose…</option>{s.systems.map((system) => <option key={id(system.id)} value={id(system.id)}>{val(system.systemName)}</option>)}</select></Field>
      <Field label="What is it?"><select name="componentType" required className={input}><option value="">Choose…</option>{Object.entries(COMPONENT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      <Field label="Where is it?"><input name="locationLabel" required maxLength={200} placeholder="e.g. Ward 3 corridor" className={input} /></Field>
      <Field label="Equipment tag (optional)"><input name="engineeringIdentifier" maxLength={40} placeholder="e.g. ZVB-W3" className={input} /></Field>
      <div className="sm:col-span-2"><AssetSearchField token={token} label="Linked equipment record (optional)" /></div>
      <Field label="Drawing reference (optional)" wide><input name="documentationReference" maxLength={1000} placeholder="e.g. Drawing 12, zone 3" className={input} /></Field>
    </FormCard>}
    {s.components.length ? <ul className="grid items-start gap-2 lg:grid-cols-2">{s.components.map((component) => <li key={id(component.id)} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-base font-bold text-slate-900">{COMPONENT_TYPES[String(component.componentType)] ?? val(component.componentType)}</p><p className="text-sm text-slate-600">{val(s.systems.find((system) => system.id === component.systemId)?.systemName)} · {val(component.locationLabel)}{component.engineeringIdentifier ? ` · tag ${val(component.engineeringIdentifier)}` : ''}</p></div><StateChip state={component.operationalState} /></div>
      {can('medical_gas.approve') && component.operationalState !== 'decommissioned' && <div className="mt-2"><StateAction busy={busy} onSubmit={(v) => mutate(`components/${id(component.id)}/actions/${v.action}`, { expectedVersion: Number(component.version), reason: v.reason, documentationReference: v.reference || null }, 'POST', 'Component status updated.')} /></div>}
    </li>)}</ul> : <Empty>No components yet.</Empty>}
  </Panel>;
}

// ---- 4. Checklists ------------------------------------------------------------------------
type DraftCheck = { label: string; kind: CheckKind; unit: string; min: string; max: string; required: boolean };
const blankCheck = (): DraftCheck => ({ label: '', kind: 'number', unit: '', min: '', max: '', required: true });

function ChecklistsStep({ s, can, busy, mutate, goBack }: StepProps & { goBack: () => void }) {
  const [checks, setChecks] = useState<DraftCheck[]>([blankCheck()]);
  const [error, setError] = useState('');
  if (!s.services.length) return <Panel title="Step 4 · Inspection checklists" intro="What to check on each inspection."><Locked onBack={goBack}>Add a gas or service first (step 1).</Locked></Panel>;
  const update = (index: number, patch: Partial<DraftCheck>) => setChecks((list) => list.map((check, i) => (i === index ? { ...check, ...patch } : check)));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const v = formValues(form);
    const configuration = { checks: checks.map((c) => ({ label: c.label, kind: c.kind, unit: c.kind === 'number' ? c.unit : undefined, min: c.kind === 'number' ? c.min : undefined, max: c.kind === 'number' ? c.max : undefined, required: c.required })) };
    const issue = problem(() => checkName(v.templateName, 'Checklist name')) ?? problem(() => checkChecklistCode(v.templateCode)) ?? problem(() => checkProcedureVersion(v.revision)) ?? problem(() => checkChecklist(configuration)); // note 146
    if (issue) { setError(issue); return; }
    setError('');
    void mutate('templates', { serviceId: v.serviceId, templateCode: v.templateCode, templateName: v.templateName, revision: v.revision, configuration }, 'POST', 'Checklist saved.').then((r) => { if (r) { form.reset(); setChecks([blankCheck()]); } });
  }
  return <Panel title="Step 4 · Inspection checklists" intro="Write down what your engineers check on each inspection, with the unit for every reading and, if your procedure gives them, the acceptable limits. HMS never decides pass or fail; it shows readings outside your limits to the reviewer.">
    {can('medical_gas.configure') && <FormCard title="New checklist" onSubmit={submit} error={error} submit="Save checklist" busy={busy}>
      <Field label="For which service"><select name="serviceId" required className={input}><option value="">Choose…</option>{s.services.map((service) => <option key={id(service.id)} value={id(service.id)}>{val(service.serviceName)}</option>)}</select></Field>
      <Field label="Checklist name"><input name="templateName" required maxLength={200} placeholder="e.g. Weekly oxygen plant check" className={input} /></Field>
      <Field label="Checklist code"><input name="templateCode" required maxLength={40} placeholder="e.g. O2-WEEKLY" className={input} /></Field>
      <Field label="Version of your procedure"><input name="revision" required maxLength={80} placeholder="e.g. 2025 v1" className={input} /></Field>
      <fieldset className="space-y-2 sm:col-span-2"><legend className="text-sm font-bold text-slate-800">Checks</legend>
        {/* Note 145: every box of a check has a visible label on the same row; the unit is marked required. */}
        {checks.map((check, index) => <div key={index} className="grid items-end gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto]" aria-label={`Check ${index + 1}`}>
          <label className="grid gap-1 text-xs font-semibold text-slate-700">Check {index + 1} *<input aria-label={`Check ${index + 1} name`} value={check.label} onChange={(e) => update(index, { label: e.target.value })} placeholder="e.g. Pipeline pressure" className={input} /></label>
          <label className="grid gap-1 text-xs font-semibold text-slate-700">Kind<select aria-label={`Check ${index + 1} kind`} value={check.kind} onChange={(e) => update(index, { kind: e.target.value as CheckKind })} className={input}><option value="number">Number</option><option value="yes_no">Yes / No</option><option value="text">Short text</option></select></label>
          {check.kind === 'number' ? <>
            <label className="grid gap-1 text-xs font-semibold text-slate-700">Unit *<input aria-label={`Check ${index + 1} unit`} value={check.unit} onChange={(e) => update(index, { unit: e.target.value })} placeholder="e.g. kPa" className={input} /></label>
            <label className="grid gap-1 text-xs font-semibold text-slate-700">Lowest OK<input aria-label={`Check ${index + 1} lowest`} type="number" step="any" value={check.min} onChange={(e) => update(index, { min: e.target.value })} placeholder="e.g. 380" className={input} /></label>
            <label className="grid gap-1 text-xs font-semibold text-slate-700">Highest OK<input aria-label={`Check ${index + 1} highest`} type="number" step="any" value={check.max} onChange={(e) => update(index, { max: e.target.value })} placeholder="e.g. 420" className={input} /></label>
          </> : <span className="self-center text-sm text-slate-500 sm:col-span-3">{check.kind === 'yes_no' ? 'Answered yes or no.' : 'Up to 200 characters.'}</span>}
          <div className="flex items-center gap-2"><label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={check.required} onChange={(e) => update(index, { required: e.target.checked })} />Required</label>
            {checks.length > 1 && <button type="button" onClick={() => setChecks((list) => list.filter((_, i) => i !== index))} className={`${btn} btn-secondary min-h-9`} aria-label={`Remove check ${index + 1}`}>✕</button>}</div>
        </div>)}
        <button type="button" onClick={() => setChecks((list) => [...list, blankCheck()])} className={`${btn} btn-secondary min-h-9`}>+ Add a check</button>
      </fieldset>
    </FormCard>}
    {s.templates.length ? <ChecklistList templates={s.templates} services={s.services} /> : <Empty>No checklists yet.</Empty>}
  </Panel>;
}

// ---- Inspections --------------------------------------------------------------------------
function InspectionsTab({ s, can, busy, mutate }: StepProps) {
  const [systemId, setSystemId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [readings, setReadings] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [outcomes, setOutcomes] = useState<Record<string, string>>({});
  const system = s.systems.find((item) => item.id === systemId);
  const templates = s.templates.filter((template) => template.active && (!system || template.serviceId === system.serviceId));
  const template = s.templates.find((item) => item.id === templateId);
  const checklist = asChecklist(template?.configuration);

  function observed(): Record<string, unknown> {
    if (!checklist) return {};
    return Object.fromEntries(checklist.checks.filter((check) => readings[check.key] !== undefined && readings[check.key] !== '').map((check) => [check.key,
      check.kind === 'number' ? Number(readings[check.key]) : check.kind === 'yes_no' ? readings[check.key] === 'yes' : readings[check.key]]));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const v = formValues(form);
    const values = observed();
    const issue = problem(() => checkName(v.inspectionType || String(template?.templateName ?? ''), 'Inspection type', 160)) ?? problem(() => checkObservedValues(values, checklist));
    if (issue) { setError(issue); return; }
    setError('');
    void mutate('inspections', { systemId, templateId: templateId || null, inspectionType: v.inspectionType || template?.templateName, observedValues: values, documentationReference: v.documentationReference || null, notes: v.notes || null, nextDueAt: v.nextDueAt || null }, 'POST', 'Inspection saved as a draft. A reviewer finalizes it.')
      .then((r) => { if (r) { form.reset(); setReadings({}); } });
  }
  return <Panel title="Inspections" intro="Record each inspection or test. It is saved as a draft; someone with review rights then records the result (passed, failed, needs action). Readings outside your checklist limits are highlighted for the reviewer.">
    {can('medical_gas.record') && (s.systems.length ? <FormCard title="Record an inspection" onSubmit={submit} error={error} submit="Save draft" busy={busy}>
      <Field label="System"><select value={systemId} onChange={(e) => { setSystemId(e.target.value); setTemplateId(''); setReadings({}); }} required className={input}><option value="">Choose…</option>{s.systems.map((item) => <option key={id(item.id)} value={id(item.id)}>{val(item.systemName)}</option>)}</select></Field>
      <Field label="Checklist"><select value={templateId} onChange={(e) => { setTemplateId(e.target.value); setReadings({}); }} className={input} disabled={!systemId}><option value="">No checklist (notes only)</option>{templates.map((item) => <option key={id(item.id)} value={id(item.id)}>{val(item.templateName)} · {val(item.revision)}</option>)}</select></Field>
      {!checklist && <Field label="Type of inspection" wide><input name="inspectionType" maxLength={160} placeholder="e.g. Quarterly alarm test" className={input} /></Field>}
      {checklist && <fieldset className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:col-span-2 sm:grid-cols-2"><legend className="px-1 text-sm font-bold text-slate-800">Readings</legend>
        {checklist.checks.map((check) => <Field key={check.key} label={`${check.label}${check.required ? '' : ' (optional)'}`} hint={check.kind === 'number' && (check.min !== null && check.min !== undefined || check.max !== null && check.max !== undefined) ? `Your limits: ${check.min ?? '—'} to ${check.max ?? '—'} ${check.unit}` : undefined}>
          {check.kind === 'number' ? <span className="flex items-center gap-2"><input type="number" step="any" value={readings[check.key] ?? ''} onChange={(e) => setReadings((r) => ({ ...r, [check.key]: e.target.value }))} className={input} /><span className="text-base font-semibold">{check.unit}</span></span>
            : check.kind === 'yes_no' ? <select value={readings[check.key] ?? ''} onChange={(e) => setReadings((r) => ({ ...r, [check.key]: e.target.value }))} className={input}><option value="">Not answered</option><option value="yes">Yes</option><option value="no">No</option></select>
              : <input value={readings[check.key] ?? ''} maxLength={200} onChange={(e) => setReadings((r) => ({ ...r, [check.key]: e.target.value }))} className={input} />}
        </Field>)}
      </fieldset>}
      <Field label="Certificate or report reference (optional)"><input name="documentationReference" maxLength={1000} placeholder="e.g. Report 2025-031" className={input} /></Field>
      <Field label="Next inspection due (optional)"><DateField name="nextDueAt" /></Field>
      <Field label="Notes (optional)" wide><input name="notes" maxLength={4000} className={input} /></Field>
    </FormCard> : <Empty>Add a system first (setup step 2).</Empty>)}
    {s.inspections.length ? <ul className="space-y-3">{s.inspections.map((inspection) => {
      const list = asChecklist(s.templates.find((item) => item.id === inspection.templateId)?.configuration) as Checklist | null;
      const readings = readingsFor(inspection.observedValues, list);
      const flags = outOfRange(readings, list);
      return <li key={id(inspection.id)} className="rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-base font-bold text-slate-900">{val(inspection.inspectionType)} · {val(inspection.systemName)}</p><p className="text-sm text-slate-600">{when(inspection.performedAt)}{inspection.documentationReference ? ` · ${val(inspection.documentationReference)}` : ''}</p></div>
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${inspection.status === 'draft' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900'}`}>{inspection.status === 'draft' ? 'Draft — waiting for review' : `Final: ${OUTCOMES[String(inspection.outcome)] ?? val(inspection.outcome)}`}</span></div>
        {list && <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">{list.checks.map((check) => { const value = readings[check.key]; return <li key={check.key}><span className="text-slate-600">{check.label}:</span> <strong>{value === undefined ? '—' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : `${String(value)}${check.unit ? ` ${check.unit}` : ''}`}</strong></li>; })}</ul>}
        {flags.length > 0 && <p className="mt-2 rounded-lg bg-rose-50 p-2 text-sm font-semibold text-rose-800">Outside your limits: {flags.join(' · ')}</p>}
        {inspection.status === 'draft' && can('medical_gas.inspect') && <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold text-slate-700">Result<select aria-label="Inspection result" value={outcomes[id(inspection.id)] ?? ''} onChange={(e) => setOutcomes((o) => ({ ...o, [id(inspection.id)]: e.target.value }))} className={`${input} mt-1 min-w-48`}><option value="">Choose…</option>{Object.entries(OUTCOMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <button type="button" disabled={busy || !outcomes[id(inspection.id)]} onClick={() => void mutate(`inspections/${id(inspection.id)}/actions/finalize`, { expectedVersion: Number(inspection.version), outcome: outcomes[id(inspection.id)], reason: 'Reviewed and finalized' }, 'POST', 'Inspection finalized.')} className={`${btn} btn-confirm`}>Finalize</button>
        </div>}
        {inspection.status === 'finalized' && can('medical_gas.inspect') && <div className="mt-2"><Action title="Correct this record" busy={busy} onSubmit={(v) => mutate(`inspections/${id(inspection.id)}/actions/amend`, { correctionReason: v.correctionReason }, 'POST', 'Correction draft created.')} fields={[{ name: 'correctionReason', label: 'What was wrong', required: true }]} /></div>}
      </li>;
    })}</ul> : <Empty>No inspections recorded yet.</Empty>}
  </Panel>;
}

// ---- Faults -------------------------------------------------------------------------------
function FaultsTab({ s, can, busy, mutate }: StepProps) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const v = formValues(form);
    const issue = problem(() => checkName(v.faultType, 'Fault or alarm', 100)) ?? problem(() => checkDescription(v.description, 'What you saw'));
    if (issue) { setError(issue); return; }
    setError('');
    void mutate('faults', { systemId: v.systemId, faultType: v.faultType, locationLabel: v.locationLabel || null, description: v.description, documentationReference: v.documentationReference || null }, 'POST', 'Fault reported.').then((r) => { if (r) form.reset(); });
  }
  return <Panel title="Faults and alarms" intro="Report a fault or an alarm that someone saw. This page is not connected to the alarm panels; in an emergency follow your hospital's emergency procedure first.">
    {(can('medical_gas.record') || can('medical_gas.report_fault')) && (s.systems.length ? <FormCard title="Report a fault or alarm" onSubmit={submit} error={error} submit="Report" busy={busy}>
      <Field label="Affected system"><select name="systemId" required className={input}><option value="">Choose…</option>{s.systems.map((item) => <option key={id(item.id)} value={id(item.id)}>{val(item.systemName)}</option>)}</select></Field>
      <Field label="Fault or alarm"><input name="faultType" required maxLength={100} placeholder="e.g. Low pressure alarm" className={input} /></Field>
      <Field label="Where (optional)"><input name="locationLabel" maxLength={200} placeholder="e.g. ICU alarm panel" className={input} /></Field>
      <Field label="Evidence (optional)"><input name="documentationReference" maxLength={1000} placeholder="Photo or log number" className={input} /></Field>
      <Field label="What you saw" wide><textarea name="description" required rows={3} maxLength={4000} placeholder="e.g. Amber light on the ICU panel at 08:15; pressure gauge reading low." className={`${input} py-2`} /></Field>
    </FormCard> : <Empty>{can('medical_gas.configure') ? 'Add a system first (setup step 2).' : 'No gas systems are set up for this facility yet, so a fault cannot be linked. Ask facilities / maintenance.'}</Empty>)}
    {s.faults.length ? <ul className="space-y-3">{s.faults.map((fault) => <li key={id(fault.id)} className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-base font-bold text-slate-900">{val(fault.faultType)} · {val(fault.systemName)}</p><p className="text-sm text-slate-600">{val(fault.locationLabel)} · {when(fault.observedAt)}</p><p className="mt-1 text-base">{val(fault.description)}</p></div>
        <StateChip state={fault.status} labels={FAULT_STATES} tones={{ reported: 'bg-rose-100 text-rose-900', acknowledged: 'bg-amber-100 text-amber-900', work_open: 'bg-amber-100 text-amber-900', resolved: 'bg-emerald-100 text-emerald-900', closed: 'bg-slate-200 text-slate-700' }} /></div>
      {can('medical_gas.acknowledge') && fault.status !== 'closed' && <div className="mt-2">
        {fault.status === 'reported' && <Action title="Acknowledge" busy={busy} tone="btn-warn" onSubmit={(v) => mutate(`faults/${id(fault.id)}/actions/acknowledge`, { expectedVersion: Number(fault.version), reason: v.reason }, 'POST', 'Fault acknowledged.')} fields={[{ name: 'reason', label: 'Who is dealing with it', required: true }]} />}
        {['acknowledged', 'work_open'].includes(String(fault.status)) && <Action title="Mark as fixed" busy={busy} tone="btn-confirm" onSubmit={(v) => mutate(`faults/${id(fault.id)}/actions/resolve`, { expectedVersion: Number(fault.version), resolution: v.reason, documentationReference: v.reference || null }, 'POST', 'Fault marked fixed.')} fields={[{ name: 'reason', label: 'What was done', required: true }, { name: 'reference', label: 'Evidence (optional)' }]} />}
        {fault.status === 'resolved' && <Action title="Close" busy={busy} onSubmit={(v) => mutate(`faults/${id(fault.id)}/actions/close`, { expectedVersion: Number(fault.version), reason: v.reason }, 'POST', 'Fault closed.')} fields={[{ name: 'reason', label: 'Reason for closing', required: true }]} />}
      </div>}
    </li>)}</ul> : <Empty>No faults or alarms reported.</Empty>}
  </Panel>;
}

// ---- Cylinders ----------------------------------------------------------------------------
function CylindersTab({ s, gasTypes, locations, can, busy, mutate }: StepProps & { gasTypes: Row[]; locations: Location[] }) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const v = formValues(form);
    const issue = problem(() => checkCode(v.cylinderNumber, 'Cylinder number'));
    if (issue) { setError(issue); return; }
    setError('');
    void mutate('cylinders', { gasTypeId: v.gasTypeId, cylinderNumber: v.cylinderNumber, serialNumber: v.serialNumber || null }, 'POST', 'Cylinder registered as "Not yet checked".').then((r) => { if (r) form.reset(); });
  }
  const actionsFor = (status: string): Record<string, string> => status === 'available' ? { issue: 'Issue to a ward', quarantine: 'Hold for checking', 'take-out-of-service': 'Take out of service' }
    : status === 'issued' ? { 'mark-in-use': 'Mark in use', return: 'Returned', quarantine: 'Hold for checking' }
      : status === 'in_use' ? { return: 'Returned', quarantine: 'Hold for checking' } : { quarantine: 'Hold for checking', 'take-out-of-service': 'Take out of service' };
  return <Panel title="Cylinders" intro="Track each gas cylinder: where it is and whether it can be used. New cylinders start as “Not yet checked”.">
    {can('medical_gas.record') && <FormCard title="Register a cylinder" onSubmit={submit} error={error} submit="Register" busy={busy}>
      <Field label="Gas"><select name="gasTypeId" required className={input}><option value="">Choose…</option>{gasTypes.map((g) => <option key={id(g.id)} value={id(g.id)}>{val(g.name)}</option>)}</select></Field>
      <Field label="Cylinder number"><input name="cylinderNumber" required maxLength={40} placeholder="e.g. OX-0123" className={input} /></Field>
      <Field label="Serial number (optional)"><input name="serialNumber" maxLength={120} className={input} /></Field>
    </FormCard>}
    {s.cylinders.length ? <ul className="grid gap-3 lg:grid-cols-2">{s.cylinders.map((cylinder) => <li key={id(cylinder.id)} className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-base font-bold text-slate-900">{val(cylinder.cylinderNumber)} · {val(cylinder.gasTypeName)}</p><p className="text-sm text-slate-600">{cylinder.serialNumber ? `Serial ${val(cylinder.serialNumber)} · ` : ''}{val(cylinder.currentLocationName)}</p></div>
        <StateChip state={cylinder.status} labels={CYLINDER_STATES} tones={{ available: 'bg-emerald-100 text-emerald-900', unverified: 'bg-amber-100 text-amber-900', quarantined: 'bg-amber-100 text-amber-900', out_of_service: 'bg-rose-100 text-rose-900', retired: 'bg-slate-200 text-slate-700' }} /></div>
      <div className="mt-2 flex flex-wrap gap-2">
        {can('medical_gas.record') && locations.length > 0 && cylinder.status !== 'retired' && <Action title="Move" busy={busy} onSubmit={(v) => mutate(`cylinders/${id(cylinder.id)}/move`, { expectedVersion: Number(cylinder.version), toLocationId: v.locationId, movementType: v.movementType, reason: v.reason }, 'POST', 'Movement recorded.')}
          fields={[{ name: 'locationId', label: 'To', options: Object.fromEntries(locations.map((l) => [l.id, l.name])) }, { name: 'movementType', label: 'Why', options: { initial_placement: 'First placement', relocation: 'Moved', issue: 'Issued', return: 'Returned', service: 'Sent for service' } }, { name: 'reason', label: 'Note', required: true }]} />}
        {can('medical_gas.record') && ['available', 'issued', 'in_use', 'unverified'].includes(String(cylinder.status)) && <Action title="Change status" busy={busy} onSubmit={(v) => mutate(`cylinders/${id(cylinder.id)}/actions/${v.action}`, { expectedVersion: Number(cylinder.version), reason: v.reason, evidenceReference: v.evidenceReference || null }, 'POST', 'Cylinder status updated.')}
          fields={[{ name: 'action', label: 'New status', options: actionsFor(String(cylinder.status)) }, { name: 'reason', label: 'Reason', required: true }, { name: 'evidenceReference', label: 'Evidence (optional)' }]} />}
        {can('medical_gas.approve') && ['quarantined', 'out_of_service'].includes(String(cylinder.status)) && <Action title="Release or retire" busy={busy} tone="btn-warn" onSubmit={(v) => mutate(`cylinders/${id(cylinder.id)}/actions/${v.action}`, { expectedVersion: Number(cylinder.version), reason: v.reason, evidenceReference: v.evidenceReference || null }, 'POST', 'Cylinder updated.')}
          fields={[{ name: 'action', label: 'Decision', options: cylinder.status === 'quarantined' ? { release: 'Release for use', retire: 'Retire' } : { retire: 'Retire' } }, { name: 'reason', label: 'Reason', required: true }, { name: 'evidenceReference', label: 'Evidence (needed to release)' }]} />}
      </div>
    </li>)}</ul> : <Empty>No cylinders registered.</Empty>}
  </Panel>;
}

// ---- Maintenance --------------------------------------------------------------------------
function MaintenanceTab({ s, token, can, busy, mutate }: StepProps & { token: string }) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const v = formValues(form);
    const issue = problem(() => checkName(v.maintenanceType, 'Type of work', 200)) ?? problem(() => checkDescription(v.details, 'What needs doing'));
    if (issue) { setError(issue); return; }
    setError('');
    void mutate('maintenance-requirements', { systemId: v.systemId, assetId: v.assetId, maintenanceType: v.maintenanceType, details: v.details }, 'POST', 'Maintenance need reported.').then((r) => { if (r) form.reset(); });
  }
  return <Panel title="Maintenance" intro="Report work that a system needs. The work itself is planned and recorded on the shared Asset Maintenance page once it is approved here.">
    {can('medical_gas.record') && (s.systems.length ? <FormCard title="Report maintenance needed" onSubmit={submit} error={error} submit="Report" busy={busy}>
      <Field label="System"><select name="systemId" required className={input}><option value="">Choose…</option>{s.systems.map((item) => <option key={id(item.id)} value={id(item.id)}>{val(item.systemName)}</option>)}</select></Field>
      <div><AssetSearchField token={token} label="Equipment record" required /></div>
      <Field label="Type of work"><input name="maintenanceType" required maxLength={200} placeholder="e.g. Replace zone valve" className={input} /></Field>
      <Field label="What needs doing"><input name="details" required maxLength={4000} placeholder="e.g. Valve leaks when closed" className={input} /></Field>
    </FormCard> : <Empty>Add a system first (setup step 2).</Empty>)}
    {s.maintenance.length ? <ul className="space-y-3">{s.maintenance.map((item) => <li key={id(item.id)} className="rounded-xl border border-slate-200 p-4">
      <p className="text-base font-bold text-slate-900">{val(item.maintenanceType)} · {val(item.systemName)}</p>
      <p className="text-sm text-slate-600">{item.requirementState === 'reported' ? 'Waiting for approval' : val(item.requirementState).replaceAll('_', ' ')}{item.workStatus ? ` · work: ${val(item.workStatus).replaceAll('_', ' ')}` : ''}</p>
      {can('medical_gas.approve') && item.requirementState === 'reported' && <div className="mt-2"><Action title="Approve the work" busy={busy} tone="btn-confirm" onSubmit={(v) => mutate(`maintenance-requirements/${id(item.id)}/actions/authorize`, { expectedVersion: Number(item.version), authorizationReason: v.authorizationReason }, 'POST', 'Maintenance approved.')} fields={[{ name: 'authorizationReason', label: 'Reason for approval', required: true }]} /></div>}
    </li>)}</ul> : <Empty>No maintenance needs reported.</Empty>}
  </Panel>;
}

// ---- Notes 144 and 147: compact lists with search and filters ---------------------------------
const listInput = 'min-h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-100';
function ListFilters<T extends string>({ label, query, setQuery, value, setValue, options }: { label: string; query: string; setQuery: (v: string) => void; value: T; setValue: (v: T) => void; options: { value: T; label: string; count: number }[] }) {
  return <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
    <div role="group" aria-label={`Show ${label}`} className="ds-chips">{options.map((o) => <button key={o.value} type="button" className="ds-chip" aria-pressed={value === o.value} onClick={() => setValue(o.value)}>{o.label} ({o.count})</button>)}</div>
    <label className="sm:w-72"><span className="sr-only">Search {label}</span><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${label}`} className={listInput} /></label>
  </div>;
}
const matches = (q: string, ...parts: unknown[]) => !q.trim() || parts.some((x) => String(x ?? '').toLowerCase().includes(q.trim().toLowerCase()));

function ServiceList({ services, allGasTypes, canApprove, busy, mutate }: { services: Row[]; allGasTypes: Row[]; canApprove: boolean; busy: boolean; mutate: StepProps['mutate'] }) {
  const off = (service: Row) => Boolean(service.gasTypeId && allGasTypes.some((g) => g.id === service.gasTypeId && g.active === false));
  const groups = { unverified: services.filter((x) => x.verificationState !== 'verified' && !off(x)), verified: services.filter((x) => x.verificationState === 'verified' && !off(x)), off: services.filter(off) };
  const [show, setShow] = useState<'unverified' | 'verified' | 'off'>(groups.unverified.length ? 'unverified' : 'verified');
  const [query, setQuery] = useState('');
  const shown = groups[show].filter((x) => matches(query, x.serviceName, x.serviceCode, x.engineeringReference));
  return <div className="space-y-3">
    <ListFilters label="services" query={query} setQuery={setQuery} value={show} setValue={setShow} options={[{ value: 'unverified', label: 'Not confirmed', count: groups.unverified.length }, { value: 'verified', label: 'Confirmed', count: groups.verified.length }, { value: 'off', label: 'Switched off', count: groups.off.length }]} />
    {shown.length ? <ul className="grid items-start gap-2 lg:grid-cols-2">{shown.map((service) => <li key={id(service.id)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="min-w-0"><p className="font-bold text-slate-900">{val(service.serviceName)}</p><p className="text-sm text-slate-600">{SERVICE_KINDS[String(service.serviceKind)] ?? val(service.serviceKind)}, code {val(service.serviceCode)}{service.engineeringReference ? `, drawing ${val(service.engineeringReference)}` : ''}</p></div>
      <div className="flex flex-wrap items-center gap-2">{off(service) ? <span className="ds-badge ds-badge-neutral">Gas switched off</span> : <StateChip state={service.verificationState} labels={{ verified: 'Confirmed on site', unverified: 'Not yet confirmed' }} tones={{ verified: 'bg-emerald-100 text-emerald-900', unverified: 'bg-amber-100 text-amber-900' }} />}
        {canApprove && service.verificationState !== 'verified' && !off(service) && <Action title="Confirm this service exists" busy={busy} tone="btn-confirm" onSubmit={(v) => mutate(`services/${id(service.id)}/actions/verify`, { expectedVersion: Number(service.version), verificationReference: v.reference, reason: v.reason }, 'POST', 'Service confirmed.')}
          fields={[{ name: 'reference', label: 'Evidence', hint: 'Commissioning certificate or inspection report number.', required: true }, { name: 'reason', label: 'Who checked it and when', required: true }]} />}</div>
    </li>)}</ul> : <Empty>{query ? 'No service matches the search.' : show === 'unverified' ? 'Every service is confirmed.' : show === 'off' ? 'No service is switched off.' : 'No confirmed service yet.'}</Empty>}
  </div>;
}

function ChecklistList({ templates, services }: { templates: Row[]; services: Row[] }) {
  const [show, setShow] = useState<'on' | 'off'>('on');
  const [query, setQuery] = useState('');
  const serviceName = (template: Row) => val(services.find((service) => service.id === template.serviceId)?.serviceName);
  const on = templates.filter((x) => x.active !== false); const offList = templates.filter((x) => x.active === false);
  const shown = (show === 'on' ? on : offList).filter((x) => matches(query, x.templateName, x.templateCode, x.revision, serviceName(x)));
  return <div className="space-y-3">
    <ListFilters label="checklists" query={query} setQuery={setQuery} value={show} setValue={setShow} options={[{ value: 'on', label: 'In use', count: on.length }, { value: 'off', label: 'Switched off', count: offList.length }]} />
    {shown.length ? <ul className="grid items-start gap-2 lg:grid-cols-2">{shown.map((template) => {
      const checklist = asChecklist(template.configuration);
      return <li key={id(template.id)} className="rounded-xl border border-slate-200 bg-white px-4 py-3"><details className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2"><span className="min-w-0"><span className="block font-bold text-slate-900">{val(template.templateName)}</span><span className="block text-sm text-slate-600">{serviceName(template)}, code {val(template.templateCode)}, version {val(template.revision)}</span></span>
          <span className="text-sm font-semibold text-sky-800">{checklist ? `${checklist.checks.length} check${checklist.checks.length === 1 ? '' : 's'}` : 'Older checklist'} <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">›</span></span></summary>
        {checklist ? <ul className="mt-2 list-inside list-disc text-sm text-slate-700">{checklist.checks.map((check) => <li key={check.key}>{check.label}{check.kind === 'number' ? ` (${check.unit}${check.min !== null && check.min !== undefined ? `, from ${check.min}` : ''}${check.max !== null && check.max !== undefined ? ` to ${check.max}` : ''})` : check.kind === 'yes_no' ? ' (yes/no)' : ''}{check.required ? '' : ', optional'}</li>)}</ul>
          : <p className="mt-2 text-sm text-amber-800">Older checklist without structured checks.</p>}
      </details></li>;
    })}</ul> : <Empty>{query ? 'No checklist matches the search.' : show === 'off' ? 'No checklist is switched off.' : 'No checklist in use.'}</Empty>}
  </div>;
}
