'use client';
import { DateTimeField } from '@/components/ui/date-field';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import {
  INCIDENT_RULES,
  INCIDENT_SEVERITIES,
  INCIDENT_TYPES,
  type IncidentAction,
  type IncidentReviews,
} from '@/modules/incidents/incident.workflow';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { useOpenFromUrl, RecordLink } from '@/components/ui/record-link';

type Incident = {
  id: string; incidentNumber: string; incidentType: string; severity: string | null; status: string; description: string;
  occurredAt: string | null; reportedAt: string | null; closedAt: string | null; facilityName: string | null; departmentName: string | null;
  patientId: string | null; patientName: string | null; patientMrn: string | null; reporterName: string | null; assigneeName: string | null;
  isMine: boolean; immediateAction: string | null; investigationSummary: string | null; correctiveAction: string | null;
  reviews: IncidentReviews; availableActions: IncidentAction[];
};
type Facility = { id: string; name: string };
type Department = { id: string; name: string; facilityId: string };
type Envelope<T> = { success: boolean; data?: T; meta?: { total: number; totalPages: number; scope?: string }; error?: { message?: string } };

const TABS: Array<{ label: string; params: Record<string, string> }> = [
  { label: 'Open', params: { status: 'open' } }, { label: 'Serious (major/critical)', params: { status: 'open', serious: 'true' } },
  { label: 'Awaiting department head', params: { awaiting: 'department_review' } }, { label: 'Awaiting quality officer', params: { awaiting: 'quality_review' } },
  { label: 'My reports', params: { mine: 'true' } }, { label: 'Closed', params: { status: 'closed' } }, { label: 'All', params: {} },
];
const ACTION_PERMISSION: Record<IncidentAction, string[]> = {
  assign: ['incidents.assign'], resolve: ['incidents.update'], department_review: ['incidents.department_review'],
  quality_review: ['incidents.quality_review'], return: ['incidents.department_review', 'incidents.quality_review'], close: ['incidents.close'],
};
const SEVERITY_STYLE: Record<string, string> = {
  critical: 'bg-rose-700 text-white', major: 'bg-rose-100 text-rose-900', moderate: 'bg-amber-100 text-amber-900', minor: 'bg-slate-100 text-slate-700', near_miss: 'bg-sky-100 text-sky-900',
};
const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const buttonClass = 'inline-flex min-h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

async function read<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let result: Envelope<T>;
  try { result = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !result.success || result.data === undefined) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again.' : result.error?.message || fallback);
  return result;
}
function human(value: string | null | undefined) { return value ? humanizeLabel(value, '') : '—'; }
function when(value: string | null | undefined) { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.valueOf()) ? '—' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(d); }
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>{children}</label>;
}
function SeverityBadge({ severity }: { severity: string | null }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold uppercase ${SEVERITY_STYLE[severity ?? ''] ?? 'bg-slate-100 text-slate-700'}`}>{human(severity)}</span>;
}

export function IncidentsWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canReport = permissions.has('incidents.create');
  const canReadAll = permissions.has('incidents.read');
  const tabs = useMemo(() => (canReadAll ? TABS : TABS.filter((item) => item.label === 'My reports')), [canReadAll]);

  const [tab, setTab] = useState(0);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Incident[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0 });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Incidents could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) headers.set('Content-Type', 'application/json');
    return read<T>(await fetch(path, { ...init, headers, cache: 'no-store' }), fallback);
  }, [token]);

  const requestKey = `${tab}|${page}|${reload}`;
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    if (!token || (!canReport && !canReadAll)) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '20', ...(tabs[tab]?.params ?? {}) });
    api<Incident[]>(`/api/v1/incidents?${params}`, { signal: controller.signal })
      .then((result) => { setRows(result.data ?? []); setMeta({ total: result.meta?.total ?? 0, totalPages: result.meta?.totalPages ?? 0 }); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Incidents could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoadedKey(requestKey); });
    return () => controller.abort();
  }, [api, token, canReport, canReadAll, tab, page, reload, requestKey, tabs]);

  // Deep link from another page (?open=<id>): open that record even if it is not on this page of the list.
  const [opened, setOpened] = useState<Incident | null>(null);
  useOpenFromUrl((id) => {
    setSelectedId(id);
    api<Incident>(`/api/v1/incidents/${encodeURIComponent(id)}`).then((result) => setOpened(result.data ?? null)).catch(() => setOpened(null));
  });
  const selected = rows.find((row) => row.id === selectedId) ?? (opened?.id === selectedId ? opened : null);
  if (!canReport && !canReadAll) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account cannot report or view incidents.</p>;

  return <div className="space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Patient &amp; staff safety</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-950">Incidents</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">Report anything that harmed or could have harmed a patient, visitor or colleague. Reports are reviewed by the department head and the quality officer before closing.</p>
      </div>
      {canReport && <button type="button" onClick={() => setReporting(true)} className={`${buttonClass} bg-rose-700 text-white hover:bg-rose-800 btn-tone btn-confirm`}>Report an incident</button>}
    </header>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}
    {!canReadAll && <p className="text-sm text-slate-600">You can see the incidents you reported. Reviewers see all incidents.</p>}
    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Incident filter">
      {tabs.map((item, index) => <button key={item.label} type="button" role="tab" aria-selected={tab === index} onClick={() => { setTab(index); setPage(1); setSelectedId(null); }}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition ${tab === index ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{item.label}</button>)}
    </div>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_440px]">
      <section aria-label="Incident list" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? <p className="p-6 text-sm text-slate-500">Loading incidents…</p>
          : error ? <div className="p-6"><p role="alert" className="text-sm text-rose-800">{error}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 text-sm font-semibold text-blue-700">Try again</button></div>
          : rows.length === 0 ? <p className="p-6 text-sm text-slate-500">No incidents match this view.</p>
          : <ul className="divide-y divide-slate-100">{rows.map((row) => <li key={row.id}>
              <button type="button" onClick={() => setSelectedId(row.id)} className={`flex w-full flex-col gap-1.5 px-5 py-4 text-left transition hover:bg-slate-50 ${row.id === selectedId ? 'bg-blue-50/60' : ''}`}>
                <span className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm font-semibold text-slate-900">{row.incidentNumber}</span><SeverityBadge severity={row.severity} /><span className="text-xs text-slate-500">{human(row.status)}</span></span>
                <span className="line-clamp-2 text-sm text-slate-700">{human(row.incidentType)} — {row.description}</span>
                <span className="text-xs text-slate-500">{[row.facilityName, row.departmentName].filter(Boolean).join(' · ')} · reported {when(row.reportedAt)}{row.reporterName ? ` by ${row.reporterName}` : ''}</span>
              </button>
            </li>)}</ul>}
        {meta.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
          <span className="text-slate-500">{meta.total} incidents · page {page} of {meta.totalPages}</span>
          <span className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Previous</button><button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((value) => value + 1)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Next</button></span>
        </div>}
      </section>
      <aside aria-label="Incident details" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-4 lg:self-start"><RevealMarker openKey={selectedId}/>
        {selected ? <IncidentDetail key={`${selected.id}:${selected.status}:${Object.keys(selected.reviews).join()}`} incident={selected} api={api} permissions={permissions}
          onChanged={(message) => { setNotice(message); setReload((value) => value + 1); }} />
          : <p className="text-sm text-slate-500">Select an incident to see details and next steps.</p>}
      </aside>
    </div>
    {reporting && <ReportDialog api={api} onClose={() => setReporting(false)} onReported={(incident) => { setReporting(false); setNotice(`Incident ${incident.incidentNumber} reported. Thank you — reporting keeps patients safe.`); setReload((value) => value + 1); }} />}
  </div>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<Envelope<T>>;

function IncidentDetail({ incident, api, permissions, onChanged }: { incident: Incident; api: Api; permissions: Set<string>; onChanged: (message: string) => void }) {
  const [pending, setPending] = useState<IncidentAction | null>(null);
  const [form, setForm] = useState({ investigationSummary: incident.investigationSummary ?? '', correctiveAction: incident.correctiveAction ?? '', notes: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const actions = incident.availableActions.filter((action) => ACTION_PERMISSION[action].some((code) => permissions.has(code)));

  async function run(action: IncidentAction) {
    setBusy(true); setError('');
    const body: Record<string, string> = {};
    if (action === 'resolve') { body.investigationSummary = form.investigationSummary.trim(); body.correctiveAction = form.correctiveAction.trim(); }
    if ((action === 'department_review' || action === 'quality_review') && form.notes.trim()) body.notes = form.notes.trim();
    if (action === 'return') body.reason = form.reason.trim();
    try {
      await api(`/api/v1/incidents/${encodeURIComponent(incident.id)}/actions/${action}`, { method: 'POST', body: JSON.stringify(body) }, 'The incident could not be updated.');
      onChanged(`${incident.incidentNumber}: ${INCIDENT_RULES[action].label.toLowerCase()} recorded.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The incident could not be updated.'); setBusy(false); }
  }
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLTextAreaElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const review = (label: string, value: IncidentReviews['department']) => <div className="flex justify-between gap-3 text-sm"><span className="text-slate-500">{label}</span>
    <span className={value ? 'text-emerald-800' : 'text-slate-500'}>{value ? `✓ ${value.byName ?? 'Signed'} · ${when(value.at)}` : 'Pending'}</span></div>;

  return <div className="space-y-4">
    <div className="flex items-start justify-between gap-3"><div><h2 className="font-mono text-lg font-semibold text-slate-950">{incident.incidentNumber}</h2><p className="text-sm text-slate-600">{human(incident.incidentType)} · {human(incident.status)}</p></div><SeverityBadge severity={incident.severity} /></div>
    <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm">
      <dt className="text-slate-500">Where</dt><dd className="text-slate-900">{[incident.facilityName, incident.departmentName].filter(Boolean).join(' · ') || '—'}</dd>
      <dt className="text-slate-500">Occurred</dt><dd className="text-slate-900">{when(incident.occurredAt)}</dd>
      <dt className="text-slate-500">Reported</dt><dd className="text-slate-900">{when(incident.reportedAt)}{incident.reporterName ? ` by ${incident.reporterName}` : ''}</dd>
      <dt className="text-slate-500">Patient</dt><dd className="text-slate-900">{incident.patientName ? <><RecordLink kind="patient" id={incident.patientId}>{incident.patientName}</RecordLink> · MRN <RecordLink kind="patient" id={incident.patientId}>{incident.patientMrn ?? '—'}</RecordLink></> : 'None recorded'}</dd>
      <dt className="text-slate-500">Investigator</dt><dd className="text-slate-900">{incident.assigneeName || 'Not assigned'}</dd>
    </dl>
    <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">What happened</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{incident.description}</p></div>
    {incident.immediateAction && <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Immediate action taken</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{incident.immediateAction}</p></div>}
    {incident.investigationSummary && <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Findings</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{incident.investigationSummary}</p></div>}
    {incident.correctiveAction && <div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Corrective action</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{incident.correctiveAction}</p></div>}
    {(incident.status === 'resolved' || incident.status === 'closed') && <div className="space-y-1 rounded-xl bg-slate-50 p-3">{review('Department head', incident.reviews.department)}{review('Quality officer', incident.reviews.quality)}</div>}
    {actions.length > 0 && <div className="space-y-3 border-t border-slate-100 pt-4">
      {pending === 'resolve' && <><Field label="Investigation summary"><textarea className={`${inputClass} min-h-24 py-2`} maxLength={5000} value={form.investigationSummary} onChange={set('investigationSummary')} /></Field>
        <Field label="Corrective action"><textarea className={`${inputClass} min-h-20 py-2`} maxLength={5000} value={form.correctiveAction} onChange={set('correctiveAction')} /></Field></>}
      {(pending === 'department_review' || pending === 'quality_review') && <Field label="Sign-off notes (optional)"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={2000} value={form.notes} onChange={set('notes')} /></Field>}
      {pending === 'return' && <Field label="What still needs doing (required)"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={2000} value={form.reason} onChange={set('reason')} /></Field>}
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      {pending ? <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void run(pending)} className={`${buttonClass} bg-blue-700 text-white hover:bg-blue-800`}>{busy ? 'Saving…' : `Confirm: ${INCIDENT_RULES[pending].label.toLowerCase()}`}</button>
        <button type="button" disabled={busy} onClick={() => { setPending(null); setError(''); }} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-secondary`}>Back</button>
      </div> : <div className="flex flex-wrap gap-2">{actions.map((action) => <button key={action} type="button"
        onClick={() => { if (action === 'assign' || action === 'close') void run(action); else setPending(action); }}
        className={`${buttonClass} ${action === 'return' ? 'border border-slate-300 bg-white text-slate-800' : 'bg-blue-700 text-white hover:bg-blue-800'}`}>{action === 'assign' ? 'Take on investigation' : INCIDENT_RULES[action].label}</button>)}</div>}
    </div>}
  </div>;
}

function ReportDialog({ api, onClose, onReported }: { api: Api; onClose: () => void; onReported: (incident: Incident) => void }) {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [form, setForm] = useState({ facilityId: '', departmentId: '', incidentType: 'patient_safety', severity: 'minor', occurredAt: '', description: '', immediateAction: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Facility[]>('/api/v1/facilities?page=1&limit=100').then((result) => setFacilities(result.data ?? [])).catch(() => setFacilities([]));
    api<Department[]>('/api/v1/departments?page=1&limit=100&active=true').then((result) => setDepartments(result.data ?? [])).catch(() => setDepartments([]));
  }, [api]);
  const facilityId = form.facilityId || facilities[0]?.id || '';
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!facilityId) { setError('Choose the facility.'); return; }
    if (form.description.trim().length < 10) { setError('Describe what happened (at least 10 characters).'); return; }
    setSaving(true); setError('');
    try {
      const result = await api<Incident>('/api/v1/incidents', { method: 'POST', body: JSON.stringify({
        facilityId, departmentId: form.departmentId || null, incidentType: form.incidentType, severity: form.severity,
        description: form.description.trim(), immediateAction: form.immediateAction.trim() || null,
        occurredAt: form.occurredAt ? new Date(form.occurredAt).toISOString() : null,
      }) }, 'The incident could not be reported.');
      onReported(result.data as Incident);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The incident could not be reported.'); setSaving(false); }
  }

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="report-incident-title" className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-7">
      <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-rose-700">Safety report</p><h2 id="report-incident-title" className="mt-1 text-xl font-semibold text-slate-950">Report an incident</h2><p className="mt-1 text-sm text-slate-600">Report facts, not blame. Near-misses count too.</p></div>
        <button type="button" disabled={saving} onClick={onClose} aria-label="Close incident form" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><span aria-hidden="true">×</span></button></div>
      <form onSubmit={submit} className="mt-5 space-y-4">
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">{error}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Facility"><select className={inputClass} value={facilityId} onChange={set('facilityId')} disabled={!facilities.length}>{!facilities.length && <option value="">Loading facilities…</option>}{facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name}</option>)}</select></Field>
          <Field label="Department (optional)"><select className={inputClass} value={form.departmentId} onChange={set('departmentId')}><option value="">Not specific</option>{departments.filter((d) => !facilityId || d.facilityId === facilityId).map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></Field>
          <Field label="Type"><select className={inputClass} value={form.incidentType} onChange={set('incidentType')}>{INCIDENT_TYPES.map((type) => <option key={type} value={type}>{human(type)}</option>)}</select></Field>
          <Field label="Severity"><select className={inputClass} value={form.severity} onChange={set('severity')}>{INCIDENT_SEVERITIES.map((severity) => <option key={severity} value={severity}>{human(severity)}</option>)}</select></Field>
          <Field label="When did it happen?"><DateTimeField value={form.occurredAt} onChange={(nextDate) => setForm((current) => ({ ...current, occurredAt: nextDate }))} /></Field>
        </div>
        <Field label="What happened?"><textarea className={`${inputClass} min-h-28 py-2`} maxLength={5000} value={form.description} onChange={set('description')} /></Field>
        <Field label="Immediate action taken (optional)"><textarea className={`${inputClass} min-h-16 py-2`} maxLength={2000} value={form.immediateAction} onChange={set('immediateAction')} /></Field>
        <div className="flex justify-end gap-2"><button type="button" disabled={saving} onClick={onClose} className={`${buttonClass} border border-slate-300 bg-white text-slate-700 btn-tone btn-danger`}>Cancel</button><button type="submit" disabled={saving || !facilityId} className={`${buttonClass} bg-rose-700 text-white hover:bg-rose-800 btn-tone btn-confirm`}>{saving ? 'Submitting…' : 'Submit report'}</button></div>
      </form>
    </section>
  </div>;
}
