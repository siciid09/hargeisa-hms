'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { IcuSetup } from './icu-setup';
import { NewIcuStay } from './new-icu-stay';

import { DateField, DateTimeField } from '@/components/ui/date-field';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { StaffPickerField } from '@/components/ui/record-pickers';
import { Icon } from '@/components/ui/icon';
import { acknowledgeIcuHandover, createIcuAssessment, createIcuClinicalEvent, createIcuDischargeSummary, createIcuFluidRecord, createIcuHandover, createIcuMonitoringRecord, createIcuRound, createIcuVentilatorEvent, createIcuVentilatorSetting, finalizeIcuAssessment, getIcuBeds, getIcuStay, getIcuStayAssessments, getIcuStayClinicalEvents, getIcuStayDischargeSummaries, getIcuStayFluidRecords, getIcuStayHandovers, getIcuStayMonitoringRecords, getIcuStayRounds, getIcuStayVentilatorAssignments, getIcuStays, getIcuUnits, getIcuVentilatorEvents, getIcuVentilatorSettings, getIcuVentilators, IcuApiError, updateIcuAssessmentDraft, updateIcuStay, type IcuAssessment, type IcuBed, type IcuClinicalEvent, type IcuDischargeSummary, type IcuFluidRecord, type IcuHandover, type IcuMonitoringRecord, type IcuRoundRecord, type IcuStay, type IcuStayAction, type IcuStayDetail, type IcuUnit, type IcuVentilator, type IcuVentilatorAssignment, type IcuVentilatorEvent, type IcuVentilatorSetting } from './icu-api';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { RecordLink } from '@/components/ui/record-link';

type Resource<T> = {
  data: T[];
  state: 'loading' | 'ready' | 'error' | 'restricted';
  error: string;
};
type ResourceLoadResult<T> = { state: 'ready'; data: T[] } | { state: 'error'; error: string };

const initialResource = <T,>(): Resource<T> => ({ data: [], state: 'loading', error: '' });
const currentStayStatuses = new Set(['admitted', 'active', 'discharge_pending']);
// Listed stays also show those waiting to come in, so "Admit to ICU" can be pressed (guide walk 2026-11-25).
const listedStayStatuses = new Set([...currentStayStatuses, 'planned', 'awaiting_admission']);
const bedActionStatuses = new Set(['planned', 'awaiting_admission', 'admitted', 'active', 'discharge_pending']);

type LifecycleActionName = 'await-admission' | 'admit' | 'activate' | 'cancel' | 'request-discharge' | 'resume-care' | 'transfer-out' | 'discharge';
type LifecycleOption = { action: LifecycleActionName; label: string };
type StayDetailResource = { stayId: string; state: 'loading' | 'ready' | 'error'; data: IcuStayDetail | null; error: string };
type MutationFeedback = { tone: 'success' | 'warning' | 'error' | 'conflict'; message: string };

// The stay-action endpoint does not expose an allowed-actions list. Keep this
// small presentation map aligned with the server transition contract; the API
// remains authoritative and rejects stale or invalid actions.
function lifecycleOptions(stay: IcuStayDetail): LifecycleOption[] {
  switch (stay.status) {
    case 'planned': return [
      { action: 'await-admission', label: 'Move to awaiting admission' },
      { action: 'cancel', label: 'Cancel planned stay' },
    ];
    case 'awaiting_admission': return [
      ...(stay.admissionId ? [{ action: 'admit' as const, label: 'Admit to ICU' }] : []),
      { action: 'cancel', label: 'Cancel stay' },
    ];
    case 'admitted': return [{ action: 'activate', label: 'Activate ICU care' }, { action: 'cancel', label: 'Cancel stay' }];
    case 'active': return [
      { action: 'request-discharge', label: 'Request discharge' },
      { action: 'transfer-out', label: 'Complete linked transfer' },
    ];
    case 'discharge_pending': return [
      { action: 'resume-care', label: 'Resume active care' },
      { action: 'transfer-out', label: 'Complete linked transfer' },
      { action: 'discharge', label: 'Complete ICU discharge' },
    ];
    default: return [];
  }
}

function lifecycleActionPayload(
  action: LifecycleActionName,
  values: { reason: string; destination: string; transferId: string },
): IcuStayAction {
  switch (action) {
    case 'cancel': return { action, reason: values.reason.trim() };
    case 'transfer-out': return { action, at: new Date().toISOString(), reason: values.reason.trim(), destination: values.destination.trim(), transferId: values.transferId.trim() };
    case 'discharge': return { action, at: new Date().toISOString(), reason: values.reason.trim(), destination: values.destination.trim() };
    default: return { action };
  }
}

async function loadResource<T>(
  token: string,
  allowed: boolean,
  signal: AbortSignal,
  fetchRows: (accessToken: string, signal: AbortSignal) => Promise<T[]>,
) : Promise<ResourceLoadResult<T> | null> {
  if (!allowed || signal.aborted) return null;
  if (!token) return { state: 'error', error: 'Your authenticated session is unavailable.' };
  try {
    const data = await fetchRows(token, signal);
    if (signal.aborted) return null;
    return { state: 'ready', data };
  } catch (error) {
    if (signal.aborted) return null;
    return { state: 'error', error: error instanceof Error ? error.message : 'ICU information could not be loaded.' };
  }
}

function applyResourceLoad<T>(previous: Resource<T>, result: ResourceLoadResult<T>): Resource<T> {
  return result.state === 'ready'
    ? { data: result.data, state: 'ready', error: '' }
    : { ...previous, state: 'error', error: result.error };
}

function humanize(value: string | null | undefined): string {
  if (!value) return 'Not reported';
  return humanizeLabel(value, '');
}

function dateTime(value: string | null): string {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? 'Not recorded'
    : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function bedStatusTone(status: string | null): string {
  switch (status?.toLowerCase()) {
    case 'available': return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'occupied': return 'border-blue-200 bg-blue-50 text-blue-800';
    case 'reserved': return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'cleaning': return 'border-violet-200 bg-violet-50 text-violet-800';
    case 'maintenance': return 'border-orange-200 bg-orange-50 text-orange-800';
    case 'blocked': return 'border-rose-200 bg-rose-50 text-rose-800';
    case 'inactive': return 'border-slate-300 bg-slate-100 text-slate-700';
    default: return 'border-slate-200 bg-slate-50 text-slate-700';
  }
}

function Panel({ title, description, right, children }: { title: string; description?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
        </div>
        {right}
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

function ResourceMessage({ resource, label, retry }: { resource: Resource<unknown>; label: string; retry: () => void }) {
  if (resource.state === 'loading' && resource.data.length === 0) {
    return <div className="rounded-lg border border-slate-100 bg-slate-50 px-4 py-6 text-sm text-slate-500" role="status">Loading {label}…</div>;
  }
  if (resource.state === 'error' && resource.data.length === 0) {
    return <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert"><p>{resource.error}</p><button className="mt-2 font-semibold underline underline-offset-2" type="button" onClick={retry}>Try again</button></div>;
  }
  if (resource.state === 'restricted') {
    return <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">You do not have access to {label}.</div>;
  }
  return null;
}

function Metric({ label, value, hint }: { label: string; value: number | null; hint?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-4 py-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value === null ? '—' : value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

const monitoringNumberFields = [
  { name: 'heartRate', label: 'Heart rate' },
  { name: 'respiratoryRate', label: 'Respiratory rate' },
  { name: 'systolicBp', label: 'Systolic blood pressure' },
  { name: 'diastolicBp', label: 'Diastolic blood pressure' },
  { name: 'meanArterialPressure', label: 'Mean arterial pressure' },
  { name: 'oxygenSaturation', label: 'Oxygen saturation' },
  { name: 'temperature', label: 'Temperature' },
  { name: 'glucose', label: 'Glucose' },
  { name: 'painScore', label: 'Pain score' },
  { name: 'oxygenFlow', label: 'Oxygen flow' },
] as const;

const monitoringTextFields = [
  { name: 'consciousnessLevel', label: 'Consciousness level', rows: 1, maxLength: 50 },
  { name: 'oxygenSupport', label: 'Oxygen support', rows: 1, maxLength: 100 },
  { name: 'oxygenUnit', label: 'Oxygen flow unit', rows: 1, maxLength: 30 },
  { name: 'neurologicalStatus', label: 'Neurological status', rows: 2, maxLength: 5000 },
  { name: 'respiratoryStatus', label: 'Respiratory status', rows: 2, maxLength: 5000 },
  { name: 'cardiovascularStatus', label: 'Cardiovascular status', rows: 2, maxLength: 5000 },
  { name: 'otherFindings', label: 'Other findings', rows: 2, maxLength: 5000 },
] as const;

const assessmentFields = [
  { name: 'assessmentType', label: 'Assessment type', rows: 1, maxLength: 50 },
  { name: 'airwayStatus', label: 'Airway status', rows: 2, maxLength: 5000 },
  { name: 'breathingStatus', label: 'Breathing status', rows: 2, maxLength: 5000 },
  { name: 'circulationStatus', label: 'Circulation status', rows: 2, maxLength: 5000 },
  { name: 'neurologicalStatus', label: 'Neurological status', rows: 2, maxLength: 5000 },
  { name: 'renalStatus', label: 'Renal status', rows: 2, maxLength: 5000 },
  { name: 'gastrointestinalStatus', label: 'Gastrointestinal status', rows: 2, maxLength: 5000 },
  { name: 'infectionStatus', label: 'Infection status', rows: 2, maxLength: 5000 },
  { name: 'skinStatus', label: 'Skin status', rows: 2, maxLength: 5000 },
  { name: 'mobilityStatus', label: 'Mobility status', rows: 2, maxLength: 5000 },
  { name: 'nutritionStatus', label: 'Nutrition status', rows: 2, maxLength: 5000 },
  { name: 'fluidStatus', label: 'Fluid status', rows: 2, maxLength: 5000 },
  { name: 'assessmentSummary', label: 'Assessment summary', rows: 3, maxLength: 10000 },
  { name: 'clinicalPlan', label: 'Clinical plan', rows: 3, maxLength: 10000 },
] as const;

function localDateTime(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function formText(data: FormData, name: string): string | undefined {
  const value = data.get(name);
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function formDateTime(data: FormData, name: string): string | undefined {
  const value = formText(data, name);
  return value ? new Date(value).toISOString() : undefined;
}

function displayClinicalValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function clinicalFeedbackClass(tone: MutationFeedback['tone']): string {
  return tone === 'success'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
    : tone === 'conflict'
      ? 'border-amber-300 bg-amber-50 text-amber-950'
      : 'border-rose-200 bg-rose-50 text-rose-900';
}

function ClinicalTextInput({ label, name, maxLength, defaultValue, type = 'text', required = false }: { label: string; name: string; maxLength: number; defaultValue?: string | null; type?: string; required?: boolean }) {
  return <label className="grid min-w-0 gap-1 text-xs font-medium text-slate-700"><span>{label}{required && <span className="text-rose-700"> *</span>}</span>{type === 'date' ? <DateField name={name} required={required} defaultValue={defaultValue ?? ''} /> : type === 'datetime-local' ? <DateTimeField name={name} required={required} defaultValue={defaultValue ?? ''} /> : <input name={name} type={type} required={required} maxLength={maxLength} defaultValue={defaultValue ?? ''} className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" />}</label>;
}

function ClinicalTextArea({ label, name, maxLength, rows, defaultValue, required = false }: { label: string; name: string; maxLength: number; rows: number; defaultValue?: string | null; required?: boolean }) {
  return <label className="grid min-w-0 gap-1 text-xs font-medium text-slate-700"><span>{label}{required && <span className="text-rose-700"> *</span>}</span><textarea name={name} required={required} maxLength={maxLength} rows={rows} defaultValue={defaultValue ?? ''} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" /></label>;
}

function MonitoringSection({ token, stayId, canRead, canCreate, onConflict }: { token: string; stayId: string; canRead: boolean; canCreate: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [resource, setResource] = useState<Resource<IcuMonitoringRecord>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [correctionSource, setCorrectionSource] = useState<IcuMonitoringRecord | null>(null);
  const [formVersion, setFormVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void getIcuStayMonitoringRecords(token, stayId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResource({ data, state: 'ready', error: '' }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResource((previous) => ({ ...previous, state: 'error', error: error instanceof Error ? error.message : 'Monitoring records could not be loaded.' }));
      });
    return () => controller.abort();
  }, [canRead, reloadKey, stayId, token]);

  async function submitMonitoring(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { source: String(data.get('source') || 'manual') };
    const recordedAt = formDateTime(data, 'recordedAt');
    if (recordedAt) body.recordedAt = recordedAt;
    for (const field of monitoringNumberFields) {
      const raw = formText(data, field.name);
      if (raw !== undefined) body[field.name] = Number(raw);
    }
    for (const field of monitoringTextFields) {
      const value = formText(data, field.name);
      if (value !== undefined) body[field.name] = value;
    }
    if (correctionSource) {
      body.supersedesId = correctionSource.id;
      body.correctionReason = formText(data, 'correctionReason') ?? '';
    }
    try {
      await createIcuMonitoringRecord(token, stayId, body);
      setFeedback({ tone: 'success', message: correctionSource ? 'Monitoring correction added.' : 'Monitoring record added.' });
      setFormOpen(false);
      setCorrectionSource(null);
      setFormVersion((value) => value + 1);
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'The monitoring record could not be added because the current record state changed. The latest records are being refreshed; review them before submitting again.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The monitoring record could not be added.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const latest = resource.data[0];
  return <div className="space-y-4">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-slate-900">Recent monitoring</h3><p className="mt-1 text-xs text-slate-600">{canRead ? latest ? `Most recently recorded ${dateTime(latest.recordedAt)}${latest.source ? ` · ${humanize(latest.source)} source` : ''}.` : 'No recent monitoring record is available.' : 'Monitoring history is restricted for this role.'}</p></div>
        <div className="flex flex-wrap gap-2">
          {canRead && <button type="button" disabled={resource.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">{resource.state === 'loading' ? 'Refreshing…' : 'Refresh'}</button>}
          {canCreate && <button type="button" onClick={() => { setFormOpen((open) => !open); setCorrectionSource(null); setFeedback(null); }} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{formOpen && !correctionSource ? 'Close form' : 'Add monitoring record'}</button>}
        </div>
      </div>
    </section>

    {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}

    {formOpen && canCreate && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">{correctionSource ? 'Append monitoring correction' : 'New monitoring record'}</h3><p className="mt-1 text-xs text-slate-500">Values are saved as entered. No additional unit conversion or clinical classification is applied.</p></div>{correctionSource && <button type="button" disabled={pending} onClick={() => { setCorrectionSource(null); setFormVersion((value) => value + 1); }} className="text-xs font-semibold text-slate-600 underline">Cancel correction</button>}</div>
      {correctionSource && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">This adds a linked correction to record {correctionSource.id}; the original record remains unchanged.</p>}
      <form key={`${correctionSource?.id ?? 'new'}-${formVersion}`} onSubmit={(event) => void submitMonitoring(event)} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <ClinicalTextInput label="Recorded timestamp" name="recordedAt" type="datetime-local" maxLength={40} />
          {monitoringNumberFields.map((field) => <label key={field.name} className="grid min-w-0 gap-1 text-xs font-medium text-slate-700"><span>{field.label}</span><input name={field.name} type="number" step="any" min={field.name === 'oxygenSaturation' ? 0 : undefined} max={field.name === 'oxygenSaturation' ? 100 : undefined} inputMode="decimal" className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" /></label>)}
          {monitoringTextFields.map((field) => field.rows === 1
            ? <ClinicalTextInput key={field.name} label={field.label} name={field.name} maxLength={field.maxLength} />
            : <ClinicalTextArea key={field.name} label={field.label} name={field.name} maxLength={field.maxLength} rows={field.rows} />)}
          <label className="grid min-w-0 gap-1 text-xs font-medium text-slate-700"><span>Source</span><select name="source" defaultValue="manual" className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900"><option value="manual">Manual</option><option value="device">Device</option><option value="import">Import</option></select></label>
          {correctionSource && <ClinicalTextArea label="Correction reason" name="correctionReason" maxLength={2000} rows={2} required />}
        </div>
        <div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{pending ? 'Saving…' : correctionSource ? 'Add correction' : 'Save monitoring record'}</button><button type="button" disabled={pending} onClick={() => { setFormOpen(false); setCorrectionSource(null); }} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 btn-tone btn-danger">Cancel</button></div>
      </form>
    </section>}

    {!canRead && <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">You cannot see the record history.</p>}
    {canRead && resource.state === 'loading' && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading monitoring records…</p>}
    {canRead && resource.state === 'error' && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert"><p>{resource.error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-2 font-semibold underline">Retry</button></div>}
    {canRead && resource.state === 'ready' && resource.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">No monitoring records have been recorded for this ICU stay.</p>}
    {canRead && resource.data.length > 0 && <ol className="space-y-3" aria-label="Monitoring records, newest first">{resource.data.map((record) => {
      const values: Array<[string, unknown]> = [
        ...monitoringNumberFields.map((field) => [field.label, record[field.name]] as [string, unknown]),
        ...monitoringTextFields.map((field) => [field.label, record[field.name]] as [string, unknown]),
      ];
      const present = values.filter(([, value]) => displayClinicalValue(value) !== '');
      return <li key={record.id} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="text-sm font-semibold text-slate-900">Monitoring record</h4><p className="mt-1 text-xs text-slate-500">Recorded {dateTime(record.recordedAt)}{record.source ? ` · ${humanize(record.source)} source` : ''}</p></div>{record.supersedesId && <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-800">Correction</span>}</div>
        {present.length > 0 ? <dl className="mt-4 grid gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{present.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl> : <p className="mt-3 text-sm text-slate-500">No clinical values were returned for this record.</p>}
        {record.supersedesId && <p className="mt-3 text-xs text-slate-600">Corrects record {record.supersedesId}{record.correctionReason ? ` · ${record.correctionReason}` : ''}</p>}
        {canCreate && <button type="button" disabled={pending} onClick={() => { setCorrectionSource(record); setFormOpen(true); setFeedback(null); }} className="mt-3 min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Append correction</button>}
      </li>;
    })}</ol>}
    {canCreate && !canRead && <p className="text-xs text-slate-500">You may add a monitoring record, but this role cannot read the saved record history.</p>}
  </div>;
}

function AssessmentsSection({ token, stayId, canRead, canCreate, canUpdate, onConflict }: { token: string; stayId: string; canRead: boolean; canCreate: boolean; canUpdate: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [resource, setResource] = useState<Resource<IcuAssessment>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<IcuAssessment | null>(null);
  const [correctionSource, setCorrectionSource] = useState<IcuAssessment | null>(null);
  const [formVersion, setFormVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void getIcuStayAssessments(token, stayId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResource({ data, state: 'ready', error: '' }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResource((previous) => ({ ...previous, state: 'error', error: error instanceof Error ? error.message : 'Assessments could not be loaded.' }));
      });
    return () => controller.abort();
  }, [canRead, reloadKey, stayId, token]);

  function closeForm() {
    setFormOpen(false);
    setEditing(null);
    setCorrectionSource(null);
    setFormVersion((value) => value + 1);
  }

  async function submitAssessment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    if ((editing && !canUpdate) || (!editing && !canCreate)) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    const assessmentDatetime = formDateTime(data, 'assessmentDatetime');
    if (assessmentDatetime) body.assessmentDatetime = assessmentDatetime;
    for (const field of assessmentFields) {
      const value = data.get(field.name);
      const content = typeof value === 'string' ? value.trim() : '';
      if (editing) body[field.name] = content || null;
      else if (content) body[field.name] = content;
    }
    if (correctionSource) {
      body.supersedesId = correctionSource.id;
      body.correctionReason = formText(data, 'correctionReason') ?? '';
    }
    try {
      if (editing) await updateIcuAssessmentDraft(token, stayId, editing.id, body);
      else await createIcuAssessment(token, stayId, body);
      setFeedback({ tone: 'success', message: editing ? 'Draft assessment updated.' : correctionSource ? 'Linked correction draft created.' : 'Draft assessment created.' });
      closeForm();
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'The assessment changed before this action completed. The latest assessment history is being refreshed; review it before submitting again.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The assessment could not be saved.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function finalizeAssessment(assessment: IcuAssessment) {
    if (!canUpdate || assessment.assessmentStatus !== 'draft' || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await finalizeIcuAssessment(token, stayId, assessment.id);
      setFeedback({ tone: 'success', message: 'Assessment finalized. It is now read-only.' });
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'This assessment changed before finalization. The latest assessment history is being refreshed; review it before taking another action.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The assessment could not be finalized.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const latest = resource.data[0];
  return <div className="space-y-4">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">Assessment history</h3><p className="mt-1 text-xs text-slate-600">{canRead ? latest ? `Latest assessment ${dateTime(latest.assessmentDatetime)} · ${humanize(latest.assessmentStatus)}` : 'No assessment records are available for this stay.' : 'Assessment history is restricted for this role.'}</p></div><div className="flex flex-wrap gap-2">{canRead && <button type="button" disabled={resource.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">{resource.state === 'loading' ? 'Refreshing…' : 'Refresh'}</button>}{canCreate && <button type="button" onClick={() => { setEditing(null); setCorrectionSource(null); setFeedback(null); setFormOpen((open) => !open); }} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{formOpen && !editing && !correctionSource ? 'Close form' : 'Create assessment'}</button>}</div></div>
    </section>

    {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}

    {formOpen && ((editing && canUpdate) || (!editing && canCreate)) && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">{editing ? 'Edit draft assessment' : correctionSource ? 'Create linked correction draft' : 'Create draft assessment'}</h3><p className="mt-1 text-xs text-slate-500">Only fields in the dedicated ICU assessment contract are available here.</p></div><button type="button" disabled={pending} onClick={closeForm} className="text-xs font-semibold text-slate-600 underline">Cancel</button></div>
      {correctionSource && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">This creates a new draft linked to finalized assessment {correctionSource.id}. The finalized assessment remains unchanged.</p>}
      <form key={`${editing?.id ?? 'new'}-${correctionSource?.id ?? ''}-${formVersion}`} onSubmit={(event) => void submitAssessment(event)} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <ClinicalTextInput label="Assessment timestamp" name="assessmentDatetime" type="datetime-local" maxLength={40} defaultValue={editing ? localDateTime(editing.assessmentDatetime) : undefined} />
          {assessmentFields.map((field) => field.rows === 1
            ? <ClinicalTextInput key={field.name} label={field.label} name={field.name} maxLength={field.maxLength} defaultValue={editing?.[field.name]} />
            : <ClinicalTextArea key={field.name} label={field.label} name={field.name} maxLength={field.maxLength} rows={field.rows} defaultValue={editing?.[field.name]} />)}
          {correctionSource && <ClinicalTextArea label="Correction reason" name="correctionReason" maxLength={2000} rows={2} required />}
        </div>
        <div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{pending ? 'Saving…' : editing ? 'Save draft changes' : correctionSource ? 'Create correction draft' : 'Save draft'}</button><button type="button" disabled={pending} onClick={closeForm} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 btn-tone btn-danger">Cancel</button></div>
      </form>
    </section>}

    {!canRead && <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">You cannot see the assessment history.</p>}
    {canRead && resource.state === 'loading' && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading assessments…</p>}
    {canRead && resource.state === 'error' && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert"><p>{resource.error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-2 font-semibold underline">Retry</button></div>}
    {canRead && resource.state === 'ready' && resource.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">No assessments have been recorded for this ICU stay.</p>}
    {canRead && resource.data.length > 0 && <ol className="space-y-3" aria-label="Assessment history, newest first">{resource.data.map((assessment) => {
      const values: Array<[string, unknown]> = assessmentFields.map((field) => [field.label, assessment[field.name]]);
      const present = values.filter(([, value]) => displayClinicalValue(value) !== '');
      return <li key={assessment.id} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="text-sm font-semibold text-slate-900">{assessment.assessmentType ? humanize(assessment.assessmentType) : 'ICU assessment'}</h4><p className="mt-1 text-xs text-slate-500">Assessed {dateTime(assessment.assessmentDatetime)}{assessment.finalizedAt ? ` · Finalized ${dateTime(assessment.finalizedAt)}` : ''}</p></div><span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${assessment.assessmentStatus === 'finalized' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : assessment.assessmentStatus === 'draft' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>{assessment.assessmentStatus ? humanize(assessment.assessmentStatus) : 'Status not returned'}</span></div>
        {present.length > 0 ? <dl className="mt-4 grid gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{present.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl> : <p className="mt-3 text-sm text-slate-500">No clinical details were returned for this assessment.</p>}
        {assessment.supersedesId && <p className="mt-3 rounded-lg bg-violet-50 px-3 py-2 text-xs text-violet-900">Correction linked to assessment {assessment.supersedesId}{assessment.correctionReason ? ` · ${assessment.correctionReason}` : ''}</p>}
        {assessment.assessmentStatus === 'draft' && canUpdate && <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3"><button type="button" disabled={pending} onClick={() => { setCorrectionSource(null); setEditing(assessment); setFormOpen(true); setFeedback(null); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 btn-tone btn-view">Edit draft</button><button type="button" disabled={pending} onClick={() => void finalizeAssessment(assessment)} className="min-h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 btn-tone btn-confirm">{pending ? 'Saving…' : 'Finalize draft'}</button></div>}
        {assessment.assessmentStatus === 'finalized' && canCreate && <button type="button" disabled={pending} onClick={() => { setEditing(null); setCorrectionSource(assessment); setFormOpen(true); setFeedback(null); }} className="mt-4 min-h-9 rounded-lg border border-violet-300 px-3 text-xs font-semibold text-violet-900 hover:bg-violet-50 disabled:opacity-50 btn-tone btn-confirm">Create linked correction draft</button>}
        {assessment.assessmentStatus === 'finalized' && <p className="mt-3 text-xs text-slate-500">Finalized assessments are read-only. Any correction is recorded as a separate linked draft.</p>}
      </li>;
    })}</ol>}
    {canCreate && !canRead && <p className="text-xs text-slate-500">You may create an assessment, but this role cannot read saved assessment history.</p>}
  </div>;
}

type FluidSummaryRow = { unit: string; intake: number; output: number; hasIntake: boolean; hasOutput: boolean };

function summarizeFluidRecords(records: IcuFluidRecord[]): FluidSummaryRow[] {
  const correctionChildren = new Map<string, string[]>();
  const supersededIds = new Set<string>();
  for (const record of records) {
    if (!record.supersedesId) continue;
    supersededIds.add(record.supersedesId);
    const children = correctionChildren.get(record.supersedesId) ?? [];
    children.push(record.id);
    correctionChildren.set(record.supersedesId, children);
  }

  const ambiguousCorrections = new Set<string>();
  const markCorrectionBranch = (id: string) => {
    if (ambiguousCorrections.has(id)) return;
    ambiguousCorrections.add(id);
    for (const childId of correctionChildren.get(id) ?? []) markCorrectionBranch(childId);
  };
  for (const [parentId, children] of correctionChildren) {
    if (children.length > 1) {
      ambiguousCorrections.add(parentId);
      for (const childId of children) markCorrectionBranch(childId);
    }
  }

  const totals = new Map<string, FluidSummaryRow>();
  for (const record of records) {
    if (supersededIds.has(record.id) || ambiguousCorrections.has(record.id) || record.amount === null || !record.unit) continue;
    if (record.recordType !== 'intake' && record.recordType !== 'output') continue;
    const row = totals.get(record.unit) ?? { unit: record.unit, intake: 0, output: 0, hasIntake: false, hasOutput: false };
    if (record.recordType === 'intake') {
      row.intake += record.amount;
      row.hasIntake = true;
    } else {
      row.output += record.amount;
      row.hasOutput = true;
    }
    totals.set(record.unit, row);
  }
  return [...totals.values()].sort((left, right) => left.unit.localeCompare(right.unit));
}

function formatFluidAmount(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 10 }).format(value);
}

function FluidSection({ token, stayId, canRead, canCreate, onConflict }: { token: string; stayId: string; canRead: boolean; canCreate: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [resource, setResource] = useState<Resource<IcuFluidRecord>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [correctionSource, setCorrectionSource] = useState<IcuFluidRecord | null>(null);
  const [formVersion, setFormVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void getIcuStayFluidRecords(token, stayId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResource({ data, state: 'ready', error: '' }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResource((previous) => ({ ...previous, state: 'error', error: error instanceof Error ? error.message : 'Fluid records could not be loaded.' }));
      });
    return () => controller.abort();
  }, [canRead, reloadKey, stayId, token]);

  const correctionChildren = useMemo(() => {
    const children = new Map<string, IcuFluidRecord[]>();
    for (const record of resource.data) {
      if (!record.supersedesId) continue;
      const current = children.get(record.supersedesId) ?? [];
      current.push(record);
      children.set(record.supersedesId, current);
    }
    return children;
  }, [resource.data]);
  const summary = useMemo(() => summarizeFluidRecords(resource.data), [resource.data]);
  const latest = resource.data[0];

  async function submitFluidRecord(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    const data = new FormData(event.currentTarget);
    const amountValue = formText(data, 'amount');
    const amount = amountValue === undefined ? Number.NaN : Number(amountValue);
    const unit = formText(data, 'unit');
    const recordType = String(data.get('recordType') ?? '');
    const correctionReason = correctionSource ? formText(data, 'correctionReason') : undefined;
    if (!Number.isFinite(amount) || amount < 0 || !unit || (recordType !== 'intake' && recordType !== 'output') || (correctionSource && !correctionReason)) {
      setFeedback({ tone: 'error', message: 'Enter an intake or output amount, its unit, and a reason for any correction.' });
      pendingRef.current = false;
      setPending(false);
      return;
    }
    const body: Record<string, unknown> = { recordType, amount, unit };
    const recordDatetime = formDateTime(data, 'recordDatetime');
    if (recordDatetime) body.recordDatetime = recordDatetime;
    const category = formText(data, 'category');
    const sourceDescription = formText(data, 'sourceDescription');
    const notes = formText(data, 'notes');
    if (category) body.category = category;
    if (sourceDescription) body.sourceDescription = sourceDescription;
    if (notes) body.notes = notes;
    if (correctionSource && correctionReason) {
      body.supersedesId = correctionSource.id;
      body.correctionReason = correctionReason;
    }

    try {
      await createIcuFluidRecord(token, stayId, body);
      setFeedback({ tone: 'success', message: correctionSource ? 'Fluid correction appended to the record history.' : 'Fluid record added.' });
      setFormOpen(false);
      setCorrectionSource(null);
      setFormVersion((value) => value + 1);
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'The fluid record could not be added because the ICU state changed. Fluid history and stay details are being refreshed; review them before submitting again.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The fluid record could not be added.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function closeForm() {
    setFormOpen(false);
    setCorrectionSource(null);
    setFormVersion((value) => value + 1);
  }

  return <div className="space-y-4">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-slate-900">Fluids / intake and output</h3><p className="mt-1 text-xs text-slate-600">{canRead ? latest ? `Latest entry ${dateTime(latest.recordDatetime)}.` : 'No fluid entries are available for this ICU stay.' : 'Fluid history is restricted for this role.'}</p></div>
        <div className="flex flex-wrap gap-2">
          {canRead && <button type="button" disabled={resource.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">{resource.state === 'loading' ? 'Refreshing…' : 'Refresh'}</button>}
          {canCreate && <button type="button" onClick={() => { setCorrectionSource(null); setFeedback(null); setFormOpen((open) => !open); }} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{formOpen && !correctionSource ? 'Close form' : 'Add fluid record'}</button>}
        </div>
      </div>
    </section>

    {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}

    {formOpen && canCreate && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">{correctionSource ? 'Append fluid correction' : 'Add intake or output'}</h3><p className="mt-1 text-xs text-slate-500">Amounts are stored in the unit entered. The ICU fluid ledger does not convert units.</p></div><button type="button" disabled={pending} onClick={closeForm} className="text-xs font-semibold text-slate-600 underline">Cancel</button></div>
      {correctionSource && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">This adds a new record linked to {correctionSource.id}. The original remains in history.</p>}
      <form key={`${correctionSource?.id ?? 'new'}-${formVersion}`} onSubmit={(event) => void submitFluidRecord(event)} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="grid min-w-0 gap-1 text-xs font-medium text-slate-700"><span>Flow</span><select name="recordType" defaultValue={correctionSource?.recordType ?? 'intake'} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900"><option value="intake">Intake</option><option value="output">Output</option></select></label>
          <ClinicalTextInput label="Category / type (optional)" name="category" maxLength={100} defaultValue={correctionSource?.category} />
          <label className="grid min-w-0 gap-1 text-xs font-medium text-slate-700"><span>Amount</span><input name="amount" type="number" inputMode="decimal" step="any" min="0" required defaultValue={correctionSource?.amount ?? ''} className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" /></label>
          <ClinicalTextInput label="Unit" name="unit" maxLength={30} defaultValue={correctionSource?.unit ?? 'ml'} required />
          <ClinicalTextInput label="Recorded timestamp" name="recordDatetime" type="datetime-local" maxLength={40} defaultValue={correctionSource ? localDateTime(correctionSource.recordDatetime) : localDateTime(new Date().toISOString())} />
          <ClinicalTextArea label="Source / route (optional)" name="sourceDescription" maxLength={2000} rows={2} defaultValue={correctionSource?.sourceDescription} />
          <ClinicalTextArea label="Notes (optional)" name="notes" maxLength={5000} rows={2} defaultValue={correctionSource?.notes} />
          {correctionSource && <ClinicalTextArea label="Correction reason" name="correctionReason" maxLength={2000} rows={2} required />}
        </div>
        <div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{pending ? 'Saving…' : correctionSource ? 'Append correction' : 'Save fluid record'}</button><button type="button" disabled={pending} onClick={closeForm} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 btn-tone btn-danger">Cancel</button></div>
      </form>
    </section>}

    {canRead && resource.state === 'loading' && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading fluid records…</p>}
    {canRead && resource.state === 'error' && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert"><p>{resource.error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-2 font-semibold underline">Retry</button></div>}
    {canRead && resource.state === 'ready' && resource.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">No ICU fluid entries have been recorded for this stay.</p>}

    {canRead && resource.state === 'ready' && resource.data.length > 0 && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">Stay totals by exact unit</h3><p className="mt-1 text-xs text-slate-500">Cumulative entries for this ICU stay. Units are kept separate; no conversion is applied. Net balance appears only when intake and output share that exact unit.</p></div></div>
      {summary.length ? <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{summary.map((row) => <div key={row.unit} className="rounded-lg border border-slate-200 px-4 py-3"><p className="text-xs font-semibold text-slate-600">Unit: {row.unit}</p><dl className="mt-3 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-xs text-slate-500">Intake</dt><dd className="mt-1 font-semibold tabular-nums text-emerald-800">{row.hasIntake ? `${formatFluidAmount(row.intake)} ${row.unit}` : 'Not recorded'}</dd></div><div><dt className="text-xs text-slate-500">Output</dt><dd className="mt-1 font-semibold tabular-nums text-blue-800">{row.hasOutput ? `${formatFluidAmount(row.output)} ${row.unit}` : 'Not recorded'}</dd></div>{row.hasIntake && row.hasOutput && <div className="col-span-2 border-t border-slate-100 pt-2"><dt className="text-xs text-slate-500">Net balance</dt><dd className="mt-1 font-semibold tabular-nums text-slate-900">{formatFluidAmount(row.intake - row.output)} {row.unit}</dd></div>}</dl></div>)}</div> : <p className="mt-3 text-sm text-slate-600">Totals are unavailable because the current correction history is ambiguous or no supported intake/output amount and unit can be summarized.</p>}
    </section>}

    {!canRead && <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">You cannot see the fluid history.</p>}
    {canRead && resource.state === 'ready' && resource.data.length > 0 && <ol className="space-y-3" aria-label="ICU fluid history, newest first">{resource.data.map((record) => {
      const supersedingRecords = correctionChildren.get(record.id) ?? [];
      const flowIsIntake = record.recordType === 'intake';
      const knownFlow = flowIsIntake || record.recordType === 'output';
      return <li key={record.id} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${flowIsIntake ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : record.recordType === 'output' ? 'border-blue-200 bg-blue-50 text-blue-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>{knownFlow ? humanize(record.recordType) : `Unrecognized flow${record.recordType ? `: ${record.recordType}` : ''}`}</span><h4 className="text-sm font-semibold text-slate-900">{record.category ? humanize(record.category) : 'Fluid entry'}</h4></div><p className="text-xs text-slate-500">{dateTime(record.recordDatetime)}</p></div>
        <p className="mt-3 text-lg font-semibold tabular-nums text-slate-900">{record.amount === null ? 'Amount not returned' : `${formatFluidAmount(record.amount)} ${record.unit ?? 'Unit not returned'}`}</p>
        <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2">{record.sourceDescription && <div><dt className="text-xs font-medium text-slate-500">Source / route</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{record.sourceDescription}</dd></div>}{record.notes && <div><dt className="text-xs font-medium text-slate-500">Notes</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{record.notes}</dd></div>}{record.recordedBy && <div><dt className="text-xs font-medium text-slate-500">Recorded by (staff ID)</dt><dd className="mt-1 break-all text-sm text-slate-800">{record.recordedBy}</dd></div>}</dl>
        {record.supersedesId && <p className="mt-3 rounded-lg bg-violet-50 px-3 py-2 text-xs text-violet-900">Correction of fluid entry {record.supersedesId}{record.correctionReason ? ` · ${record.correctionReason}` : ''}</p>}
        {supersedingRecords.length > 0 && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Superseded by {supersedingRecords.length === 1 ? `fluid entry ${supersedingRecords[0].id}` : `${supersedingRecords.length} correction entries`}; the original is preserved in history.</p>}
        {canCreate && supersedingRecords.length === 0 && <button type="button" disabled={pending} onClick={() => { setCorrectionSource(record); setFormOpen(true); setFeedback(null); }} className="mt-3 min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Append correction</button>}
      </li>;
    })}</ol>}
    {canCreate && !canRead && <p className="text-xs text-slate-500">You may add a fluid entry, but this role cannot read saved fluid history.</p>}
  </div>;
}

function RoundsSection({ token, stayId, canRead, canCreate, onConflict }: { token: string; stayId: string; canRead: boolean; canCreate: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [resource, setResource] = useState<Resource<IcuRoundRecord>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void getIcuStayRounds(token, stayId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResource({ data, state: 'ready', error: '' }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResource((previous) => ({ ...previous, state: 'error', error: error instanceof Error ? error.message : 'ICU rounds could not be loaded.' }));
      });
    return () => controller.abort();
  }, [canRead, reloadKey, stayId, token]);

  async function submitRound(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { escalationRequired: data.get('escalationRequired') === 'on' };
    const roundDatetime = formDateTime(data, 'roundDatetime');
    if (roundDatetime) body.roundDatetime = roundDatetime;
    for (const name of ['roundType', 'participants', 'clinicalSummary', 'assessment', 'plan', 'pendingActions', 'escalationNotes']) {
      const value = formText(data, name);
      if (value) body[name] = value;
    }
    try {
      await createIcuRound(token, stayId, body);
      setFeedback({ tone: 'success', message: 'ICU round recorded.' });
      setFormOpen(false);
      setFormVersion((value) => value + 1);
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'The ICU round could not be recorded because the stay state changed. The latest round history and stay details are being refreshed; review them before submitting again.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The ICU round could not be recorded.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const latest = resource.data[0];
  return <div className="space-y-4">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">ICU rounds</h3><p className="mt-1 text-xs text-slate-600">{canRead ? latest ? `Latest round ${dateTime(latest.roundDatetime)}${latest.roundType ? ` · ${humanize(latest.roundType)}` : ''}.` : 'No round records are available for this ICU stay.' : 'Round history is restricted for this role.'}</p></div><div className="flex flex-wrap gap-2">{canRead && <button type="button" disabled={resource.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">{resource.state === 'loading' ? 'Refreshing…' : 'Refresh'}</button>}{canCreate && <button type="button" onClick={() => { setFeedback(null); setFormOpen((open) => !open); }} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{formOpen ? 'Close form' : 'Record ICU round'}</button>}</div></div>
    </section>

    {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}

    {formOpen && canCreate && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><div className="mb-4"><h3 className="text-sm font-semibold text-slate-900">New round record</h3><p className="mt-1 text-xs text-slate-500">The authenticated staff member is recorded by the server.</p></div>
      <form key={formVersion} onSubmit={(event) => void submitRound(event)} className="grid gap-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <ClinicalTextInput label="Round timestamp" name="roundDatetime" type="datetime-local" maxLength={40} defaultValue={localDateTime(new Date().toISOString())} />
        <ClinicalTextInput label="Round type" name="roundType" maxLength={50} />
        <ClinicalTextArea label="Participants" name="participants" maxLength={5000} rows={2} />
        <ClinicalTextArea label="Clinical summary" name="clinicalSummary" maxLength={10000} rows={3} />
        <ClinicalTextArea label="Assessment" name="assessment" maxLength={10000} rows={3} />
        <ClinicalTextArea label="Plan" name="plan" maxLength={10000} rows={3} />
        <ClinicalTextArea label="Pending actions" name="pendingActions" maxLength={5000} rows={2} />
        <label className="flex min-h-10 items-center gap-2 text-sm text-slate-700"><input name="escalationRequired" type="checkbox" className="size-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600" /><span>Escalation required</span></label>
        <ClinicalTextArea label="Escalation notes" name="escalationNotes" maxLength={5000} rows={2} />
      </div><div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{pending ? 'Saving…' : 'Save round'}</button><button type="button" disabled={pending} onClick={() => { setFormOpen(false); setFormVersion((value) => value + 1); }} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 btn-tone btn-danger">Cancel</button></div></form>
    </section>}

    {canRead && resource.state === 'loading' && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading round records…</p>}
    {canRead && resource.state === 'error' && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert"><p>{resource.error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-2 font-semibold underline">Retry</button></div>}
    {canRead && resource.state === 'ready' && resource.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">No ICU rounds have been recorded for this stay.</p>}
    {!canRead && <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">You cannot see the round history.</p>}
    {canRead && resource.state === 'ready' && resource.data.length > 0 && <ol className="space-y-3" aria-label="ICU rounds, newest first">{resource.data.map((round) => {
      const values: Array<[string, unknown]> = [
        ['Participants', round.participants], ['Clinical summary', round.clinicalSummary], ['Assessment', round.assessment],
        ['Plan', round.plan], ['Pending actions', round.pendingActions], ['Escalation notes', round.escalationNotes],
      ];
      const present = values.filter(([, value]) => displayClinicalValue(value) !== '');
      return <li key={round.id} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="text-sm font-semibold text-slate-900">{round.roundType ? humanize(round.roundType) : 'ICU round'}</h4><p className="mt-1 text-xs text-slate-500">{dateTime(round.roundDatetime)}</p></div>{round.leadStaffId && <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">Lead staff ID: {round.leadStaffId}</span>}</div>
        {round.escalationRequired === true && <p className="mt-3 text-xs font-medium text-slate-700">Escalation marked required in this round record.</p>}
        {present.length > 0 ? <dl className="mt-4 grid gap-x-5 gap-y-3 sm:grid-cols-2">{present.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl> : <p className="mt-3 text-sm text-slate-500">No additional round details were returned.</p>}
      </li>;
    })}</ol>}
    {canCreate && !canRead && <p className="text-xs text-slate-500">You may record an ICU round, but this role cannot read saved round history.</p>}
  </div>;
}

function ClinicalEventsSection({ token, stayId, canRead, canCreate, onConflict }: { token: string; stayId: string; canRead: boolean; canCreate: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [resource, setResource] = useState<Resource<IcuClinicalEvent>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void getIcuStayClinicalEvents(token, stayId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResource({ data, state: 'ready', error: '' }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResource((previous) => ({ ...previous, state: 'error', error: error instanceof Error ? error.message : 'ICU clinical events could not be loaded.' }));
      });
    return () => controller.abort();
  }, [canRead, reloadKey, stayId, token]);

  async function submitClinicalEvent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    const data = new FormData(event.currentTarget);
    const eventType = formText(data, 'eventType');
    if (!eventType) {
      setFeedback({ tone: 'error', message: 'Enter an event type.' });
      pendingRef.current = false;
      setPending(false);
      return;
    }
    const body: Record<string, unknown> = { eventType };
    const eventDatetime = formDateTime(data, 'eventDatetime');
    if (eventDatetime) body.eventDatetime = eventDatetime;
    for (const name of ['severity', 'description', 'intervention', 'outcome']) {
      const value = formText(data, name);
      if (value) body[name] = value;
    }
    try {
      await createIcuClinicalEvent(token, stayId, body);
      setFeedback({ tone: 'success', message: 'Clinical event recorded.' });
      setFormOpen(false);
      setFormVersion((value) => value + 1);
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'The clinical event could not be recorded because the stay state changed. The latest event history and stay details are being refreshed; review them before submitting again.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The clinical event could not be recorded.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const latest = resource.data[0];
  return <div className="space-y-4">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">Clinical events</h3><p className="mt-1 text-xs text-slate-600">{canRead ? latest ? `Latest event ${dateTime(latest.eventDatetime)}${latest.eventType ? ` · ${humanize(latest.eventType)}` : ''}.` : 'No clinical events are available for this ICU stay.' : 'Clinical event history is restricted for this role.'}</p></div><div className="flex flex-wrap gap-2">{canRead && <button type="button" disabled={resource.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">{resource.state === 'loading' ? 'Refreshing…' : 'Refresh'}</button>}{canCreate && <button type="button" onClick={() => { setFeedback(null); setFormOpen((open) => !open); }} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{formOpen ? 'Close form' : 'Record clinical event'}</button>}</div></div></section>

    {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}

    {formOpen && canCreate && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><div className="mb-4"><h3 className="text-sm font-semibold text-slate-900">New clinical event</h3><p className="mt-1 text-xs text-slate-500">The authenticated staff member is recorded by the server.</p></div>
      <form key={formVersion} onSubmit={(event) => void submitClinicalEvent(event)} className="grid gap-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <ClinicalTextInput label="Event timestamp" name="eventDatetime" type="datetime-local" maxLength={40} defaultValue={localDateTime(new Date().toISOString())} />
        <ClinicalTextInput label="Event type" name="eventType" maxLength={100} required />
        <ClinicalTextInput label="Severity (as recorded)" name="severity" maxLength={30} />
        <ClinicalTextArea label="Description" name="description" maxLength={10000} rows={3} />
        <ClinicalTextArea label="Intervention" name="intervention" maxLength={10000} rows={3} />
        <ClinicalTextArea label="Outcome" name="outcome" maxLength={10000} rows={3} />
      </div><div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{pending ? 'Saving…' : 'Save event'}</button><button type="button" disabled={pending} onClick={() => { setFormOpen(false); setFormVersion((value) => value + 1); }} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 btn-tone btn-danger">Cancel</button></div></form>
    </section>}

    {canRead && resource.state === 'loading' && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading clinical events…</p>}
    {canRead && resource.state === 'error' && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert"><p>{resource.error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-2 font-semibold underline">Retry</button></div>}
    {canRead && resource.state === 'ready' && resource.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">No clinical events have been recorded for this ICU stay.</p>}
    {!canRead && <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">You cannot see the event history.</p>}
    {canRead && resource.state === 'ready' && resource.data.length > 0 && <ol className="space-y-3" aria-label="ICU clinical events, newest first">{resource.data.map((clinicalEvent) => {
      const values: Array<[string, unknown]> = [['Description', clinicalEvent.description], ['Intervention', clinicalEvent.intervention], ['Outcome', clinicalEvent.outcome]];
      const present = values.filter(([, value]) => displayClinicalValue(value) !== '');
      return <li key={clinicalEvent.id} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="text-sm font-semibold text-slate-900">{clinicalEvent.eventType ? humanize(clinicalEvent.eventType) : 'Clinical event'}</h4><p className="mt-1 text-xs text-slate-500">{dateTime(clinicalEvent.eventDatetime)}</p></div><div className="flex flex-wrap gap-2">{clinicalEvent.severity && <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">Severity: {clinicalEvent.severity}</span>}{clinicalEvent.staffId && <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">Staff ID: {clinicalEvent.staffId}</span>}</div></div>
        {present.length > 0 ? <dl className="mt-4 grid gap-x-5 gap-y-3 sm:grid-cols-2">{present.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl> : <p className="mt-3 text-sm text-slate-500">No additional event details were returned.</p>}
      </li>;
    })}</ol>}
    {canCreate && !canRead && <p className="text-xs text-slate-500">You may record a clinical event, but this role cannot read saved event history.</p>}
  </div>;
}

function HandoversSection({ token, stayId, canRead, canCreate, canAcknowledge, onConflict }: { token: string; stayId: string; canRead: boolean; canCreate: boolean; canAcknowledge: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [resource, setResource] = useState<Resource<IcuHandover>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void getIcuStayHandovers(token, stayId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResource({ data, state: 'ready', error: '' }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResource((previous) => ({ ...previous, state: 'error', error: error instanceof Error ? error.message : 'ICU handovers could not be loaded.' }));
      });
    return () => controller.abort();
  }, [canRead, reloadKey, stayId, token]);

  async function submitHandover(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || pendingRef.current) return;
    const data = new FormData(event.currentTarget);
    const toStaffId = formText(data, 'toStaffId');
    if (!toStaffId) {
      setFeedback({ tone: 'error', message: 'Enter the recipient staff ID.' });
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    const body: Record<string, unknown> = { toStaffId };
    const handoverDatetime = formDateTime(data, 'handoverDatetime');
    if (handoverDatetime) body.handoverDatetime = handoverDatetime;
    for (const name of ['shift', 'clinicalSummary', 'currentCondition', 'activeProblems', 'medications', 'devices', 'pendingTasks', 'risks', 'escalationPlan', 'notes']) {
      const value = formText(data, name);
      if (value) body[name] = value;
    }
    try {
      await createIcuHandover(token, stayId, body);
      setFeedback({ tone: 'success', message: 'ICU handover recorded.' });
      setFormOpen(false);
      setFormVersion((value) => value + 1);
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'The handover could not be recorded because the ICU stay changed. The latest handover history and stay details are being refreshed; review them before submitting again.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The ICU handover could not be recorded.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function acknowledge(handover: IcuHandover) {
    if (!canAcknowledge || handover.acknowledgedAt || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await acknowledgeIcuHandover(token, stayId, handover.id);
      setFeedback({ tone: 'success', message: 'Handover acknowledged.' });
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'This handover may already have been acknowledged. The latest handover history and stay details are being refreshed.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The handover could not be acknowledged.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const latest = resource.data[0];
  return <div className="space-y-4">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">ICU handovers</h3><p className="mt-1 text-xs text-slate-600">{canRead ? latest ? `Latest handover ${dateTime(latest.handoverDatetime)}${latest.shift ? ` · ${latest.shift}` : ''}.` : 'No handovers are available for this ICU stay.' : 'Handover history is restricted for this role.'}</p></div><div className="flex flex-wrap gap-2">{canRead && <button type="button" disabled={resource.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">{resource.state === 'loading' ? 'Refreshing…' : 'Refresh'}</button>}{canCreate && <button type="button" onClick={() => { setFeedback(null); setFormOpen((open) => !open); }} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{formOpen ? 'Close form' : 'Create handover'}</button>}</div></div>
    </section>

    {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}

    {formOpen && canCreate && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><div className="mb-4"><h3 className="text-sm font-semibold text-slate-900">New handover</h3><p className="mt-1 text-xs text-slate-500">The authenticated staff member is recorded as sender by the server. Enter the recipient’s existing staff ID.</p></div>
      <form key={formVersion} onSubmit={(event) => void submitHandover(event)} className="grid gap-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <ClinicalTextInput label="Handover timestamp" name="handoverDatetime" type="datetime-local" maxLength={40} defaultValue={localDateTime(new Date().toISOString())} />
        <StaffPickerField token={token} label="Handing over to" name="toStaffId" />
        <ClinicalTextInput label="Shift" name="shift" maxLength={50} />
        <ClinicalTextArea label="Clinical summary" name="clinicalSummary" maxLength={10000} rows={3} />
        <ClinicalTextArea label="Current condition" name="currentCondition" maxLength={5000} rows={3} />
        <ClinicalTextArea label="Active problems" name="activeProblems" maxLength={5000} rows={3} />
        <ClinicalTextArea label="Medications" name="medications" maxLength={5000} rows={3} />
        <ClinicalTextArea label="Devices" name="devices" maxLength={5000} rows={3} />
        <ClinicalTextArea label="Pending tasks" name="pendingTasks" maxLength={5000} rows={3} />
        <ClinicalTextArea label="Risks" name="risks" maxLength={5000} rows={3} />
        <ClinicalTextArea label="Escalation plan" name="escalationPlan" maxLength={5000} rows={3} />
        <ClinicalTextArea label="Notes" name="notes" maxLength={5000} rows={3} />
      </div><div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{pending ? 'Saving…' : 'Save handover'}</button><button type="button" disabled={pending} onClick={() => { setFormOpen(false); setFormVersion((value) => value + 1); }} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 btn-tone btn-danger">Cancel</button></div></form>
    </section>}

    {canRead && resource.state === 'loading' && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading handovers…</p>}
    {canRead && resource.state === 'error' && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert"><p>{resource.error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-2 font-semibold underline">Retry</button></div>}
    {canRead && resource.state === 'ready' && resource.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">No handovers have been recorded for this stay.</p>}
    {!canRead && <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">You cannot see the handover history.</p>}
    {canRead && resource.state === 'ready' && resource.data.length > 0 && <ol className="space-y-3" aria-label="ICU handovers, newest first">{resource.data.map((handover) => {
      const values: Array<[string, unknown]> = [
        ['Clinical summary', handover.clinicalSummary], ['Current condition', handover.currentCondition], ['Active problems', handover.activeProblems],
        ['Medications', handover.medications], ['Devices', handover.devices], ['Pending tasks', handover.pendingTasks],
        ['Risks', handover.risks], ['Escalation plan', handover.escalationPlan], ['Notes', handover.notes],
      ];
      const present = values.filter(([, value]) => displayClinicalValue(value) !== '');
      return <li key={handover.id} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="text-sm font-semibold text-slate-900">Handover · {dateTime(handover.handoverDatetime)}</h4>{handover.shift && <p className="mt-1 text-sm text-slate-700">Shift: {handover.shift}</p>}</div><span className={`rounded-full border px-2.5 py-1 text-xs font-medium ${handover.acknowledgedAt ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>{handover.acknowledgedAt ? 'Acknowledged' : 'Awaiting acknowledgment'}</span></div>
        <dl className="mt-4 grid gap-x-5 gap-y-3 sm:grid-cols-2"><div><dt className="text-xs font-medium text-slate-500">From staff ID</dt><dd className="mt-1 break-all text-sm text-slate-800">{handover.fromStaffId ?? 'Not returned'}</dd></div><div><dt className="text-xs font-medium text-slate-500">To staff ID</dt><dd className="mt-1 break-all text-sm text-slate-800">{handover.toStaffId ?? 'Not returned'}</dd></div>{handover.acknowledgedAt && <><div><dt className="text-xs font-medium text-slate-500">Acknowledged by staff ID</dt><dd className="mt-1 break-all text-sm text-slate-800">{handover.acknowledgedByStaffId ?? 'Not returned'}</dd></div><div><dt className="text-xs font-medium text-slate-500">Acknowledged at</dt><dd className="mt-1 text-sm text-slate-800">{dateTime(handover.acknowledgedAt)}</dd></div></>}</dl>
        {present.length > 0 ? <dl className="mt-4 grid gap-x-5 gap-y-3 sm:grid-cols-2">{present.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl> : <p className="mt-4 text-sm text-slate-500">No additional handover details were returned.</p>}
        {!handover.acknowledgedAt && canAcknowledge && <button type="button" disabled={pending} onClick={() => void acknowledge(handover)} className="mt-4 min-h-10 rounded-lg border border-blue-700 px-4 text-sm font-semibold text-blue-800 hover:bg-blue-50 disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{pending ? 'Saving…' : 'Acknowledge handover'}</button>}
        {!handover.acknowledgedAt && !canAcknowledge && <p className="mt-4 text-xs text-slate-500">Only ICU nurses and doctors can acknowledge.</p>}
      </li>;
    })}</ol>}
    {canCreate && !canRead && <p className="text-xs text-slate-500">You may create a handover, but this role cannot read saved handover history.</p>}
  </div>;
}

function VentilatorAssignmentRecords({ token, stayId, stayStatus, assignment, canRead, canCreate, onConflict }: { token: string; stayId: string; stayStatus: string | null; assignment: IcuVentilatorAssignment; canRead: boolean; canCreate: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [settings, setSettings] = useState<Resource<IcuVentilatorSetting>>(initialResource);
  const [events, setEvents] = useState<Resource<IcuVentilatorEvent>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [settingFormOpen, setSettingFormOpen] = useState(false);
  const [eventFormOpen, setEventFormOpen] = useState(false);
  const [settingFormVersion, setSettingFormVersion] = useState(0);
  const [eventFormVersion, setEventFormVersion] = useState(0);
  const [settingCorrection, setSettingCorrection] = useState<IcuVentilatorSetting | null>(null);
  const [eventCorrection, setEventCorrection] = useState<IcuVentilatorEvent | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);
  const assignmentIsOpen = assignment.releasedAt === null;
  const stayAcceptsRecords = ['admitted', 'active', 'discharge_pending'].includes(stayStatus ?? '');
  const canRecord = canCreate && assignmentIsOpen && stayAcceptsRecords;

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void Promise.allSettled([
      getIcuVentilatorSettings(token, assignment.id, controller.signal),
      getIcuVentilatorEvents(token, assignment.id, controller.signal),
    ]).then(([settingsResult, eventsResult]) => {
      if (controller.signal.aborted) return;
      if (settingsResult.status === 'fulfilled') setSettings({ data: settingsResult.value, state: 'ready', error: '' });
      else setSettings((previous) => ({ ...previous, state: 'error', error: settingsResult.reason instanceof Error ? settingsResult.reason.message : 'Ventilator settings could not be loaded.' }));
      if (eventsResult.status === 'fulfilled') setEvents({ data: eventsResult.value, state: 'ready', error: '' });
      else setEvents((previous) => ({ ...previous, state: 'error', error: eventsResult.reason instanceof Error ? eventsResult.reason.message : 'Ventilator events could not be loaded.' }));
    });
    return () => controller.abort();
  }, [assignment.id, canRead, reloadKey, token]);

  async function finishMutation(message: string) {
    setFeedback({ tone: 'success', message });
    setSettingFormOpen(false);
    setEventFormOpen(false);
    setSettingCorrection(null);
    setEventCorrection(null);
    setSettingFormVersion((value) => value + 1);
    setEventFormVersion((value) => value + 1);
    setReloadKey((value) => value + 1);
  }

  async function handleMutationError(error: unknown, message: string) {
    if (error instanceof IcuApiError && error.status === 409) {
      setFeedback({ tone: 'conflict', message: `${message} The latest ventilator assignment, stay, and records are being refreshed; review them before submitting again.` });
      setReloadKey((value) => value + 1);
      await onConflict(stayId);
    } else {
      setFeedback({ tone: 'error', message: error instanceof Error ? error.message : message });
    }
  }

  async function submitSetting(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRecord || pendingRef.current) return;
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    const recordedAt = formDateTime(data, 'recordedAt');
    if (recordedAt) body.recordedAt = recordedAt;
    const mode = formText(data, 'mode');
    if (mode) body.mode = mode;
    for (const name of ['fio2', 'peep', 'pressureSupport', 'tidalVolume', 'respiratoryRate', 'inspiratoryPressure', 'inspiratoryTime', 'flowRate', 'targetSaturation', 'actualSaturation']) {
      const raw = data.get(name);
      if (typeof raw === 'string' && raw.trim()) {
        const value = Number(raw);
        if (!Number.isFinite(value)) {
          setFeedback({ tone: 'error', message: `Enter a valid numeric value for ${name}.` });
          return;
        }
        body[name] = value;
      }
    }
    const otherSettingsText = formText(data, 'otherSettings');
    if (otherSettingsText) {
      try {
        const parsed: unknown = JSON.parse(otherSettingsText);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Other settings must be a JSON object.');
        body.otherSettings = parsed;
      } catch (error) {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'Other settings must be valid JSON object text.' });
        return;
      }
    }
    for (const name of ['clinicalReason', 'notes']) {
      const value = formText(data, name);
      if (value) body[name] = value;
    }
    if (settingCorrection) {
      const correctionReason = formText(data, 'correctionReason');
      if (!correctionReason) {
        setFeedback({ tone: 'error', message: 'Enter a correction reason.' });
        return;
      }
      body.supersedesId = settingCorrection.id;
      body.correctionReason = correctionReason;
    }
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await createIcuVentilatorSetting(token, assignment.id, body);
      await finishMutation(settingCorrection ? 'Ventilator setting correction appended.' : 'Ventilator settings recorded.');
    } catch (error) {
      await handleMutationError(error, 'Ventilator settings could not be recorded.');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function submitEvent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRecord || pendingRef.current) return;
    const data = new FormData(event.currentTarget);
    const eventType = formText(data, 'eventType');
    if (!eventType) {
      setFeedback({ tone: 'error', message: 'Enter an event type.' });
      return;
    }
    const body: Record<string, unknown> = { eventType };
    const eventDatetime = formDateTime(data, 'eventDatetime');
    const resolvedAt = formDateTime(data, 'resolvedAt');
    if (eventDatetime) body.eventDatetime = eventDatetime;
    if (resolvedAt) body.resolvedAt = resolvedAt;
    for (const name of ['severity', 'description', 'actionTaken']) {
      const value = formText(data, name);
      if (value) body[name] = value;
    }
    if (eventCorrection) {
      const correctionReason = formText(data, 'correctionReason');
      if (!correctionReason) {
        setFeedback({ tone: 'error', message: 'Enter a correction reason.' });
        return;
      }
      body.supersedesId = eventCorrection.id;
      body.correctionReason = correctionReason;
    }
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await createIcuVentilatorEvent(token, assignment.id, body);
      await finishMutation(eventCorrection ? 'Ventilator event correction appended.' : 'Ventilator event recorded.');
    } catch (error) {
      await handleMutationError(error, 'Ventilator event could not be recorded.');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const settingFields: Array<[string, string]> = [
    ['fio2', 'FiO2'], ['peep', 'PEEP'], ['pressureSupport', 'Pressure support'], ['tidalVolume', 'Tidal volume'],
    ['respiratoryRate', 'Respiratory rate'], ['inspiratoryPressure', 'Inspiratory pressure'], ['inspiratoryTime', 'Inspiratory time'],
    ['flowRate', 'Flow rate'], ['targetSaturation', 'Target saturation'], ['actualSaturation', 'Actual saturation'],
  ];
  const settingValues = (setting: IcuVentilatorSetting) => [
    ['Mode', setting.mode], ...settingFields.map(([name, label]) => [label, setting[name as keyof IcuVentilatorSetting]] as [string, unknown]),
    ['Other settings', setting.otherSettings ? JSON.stringify(setting.otherSettings) : null], ['Clinical reason', setting.clinicalReason], ['Notes', setting.notes],
  ] as Array<[string, unknown]>;

  return <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="text-sm font-semibold text-slate-900">{assignment.equipmentCode || assignment.ventilatorId}</h4><p className="mt-1 text-xs text-slate-500">Assignment {assignment.id} · {assignment.releasedAt ? 'Released' : 'Currently assigned'}</p></div>{assignment.releasedAt && <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">Assignment history</span>}</div>
    {feedback && <p className={`mt-3 rounded-lg border px-3 py-2 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}

    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <section className="min-w-0 rounded-lg border border-slate-200 p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h5 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Settings history</h5><div className="flex gap-2">{canRead && <button type="button" disabled={settings.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">Refresh</button>}{canRecord && <button type="button" onClick={() => { setSettingCorrection(null); setSettingFormOpen((open) => !open); setFeedback(null); }} className="min-h-8 rounded-md bg-blue-700 px-2.5 text-xs font-semibold text-white btn-tone btn-confirm">{settingFormOpen && !settingCorrection ? 'Close' : 'Record settings'}</button>}</div></div>
        {canRead && settings.state === 'loading' && <p className="mt-3 text-sm text-slate-500" role="status">Loading settings…</p>}
        {canRead && settings.state === 'error' && <div className="mt-3 text-sm text-rose-800" role="alert"><p>{settings.error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-1 font-semibold underline">Retry</button></div>}
        {!canRead && <p className="mt-3 text-sm text-amber-800" role="status">Settings history is restricted for this role.</p>}
        {canRead && settings.state === 'ready' && settings.data.length === 0 && <p className="mt-3 text-sm text-slate-500">No ventilator settings have been recorded for this assignment.</p>}
        {settingFormOpen && canRecord && <form key={settingFormVersion} onSubmit={(event) => void submitSetting(event)} className="mt-4 grid gap-3 border-t border-slate-100 pt-4"><div className="grid gap-3 sm:grid-cols-2">
          <ClinicalTextInput label="Recorded at" name="recordedAt" type="datetime-local" maxLength={40} defaultValue={localDateTime(new Date().toISOString())} />
          <ClinicalTextInput label="Mode" name="mode" maxLength={100} />
          {settingFields.map(([name, label]) => <label key={name} className="grid min-w-0 gap-1 text-xs font-medium text-slate-700"><span>{label}</span><input name={name} type="number" step="any" className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" /></label>)}
          <ClinicalTextArea label="Other settings (JSON object)" name="otherSettings" maxLength={10000} rows={2} />
          <ClinicalTextArea label="Clinical reason" name="clinicalReason" maxLength={2000} rows={2} />
          <ClinicalTextArea label="Notes" name="notes" maxLength={5000} rows={2} />
          {settingCorrection && <ClinicalTextArea label={`Correction reason for setting ${settingCorrection.id}`} name="correctionReason" maxLength={2000} rows={2} required />}
        </div><p className="text-xs text-slate-500">The authenticated staff actor is recorded by the server. Empty setting values are left unset.</p><div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{pending ? 'Saving…' : settingCorrection ? 'Append correction' : 'Save settings'}</button><button type="button" disabled={pending} onClick={() => { setSettingFormOpen(false); setSettingCorrection(null); setSettingFormVersion((value) => value + 1); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-danger">Cancel</button></div></form>}
        {canRead && settings.state === 'ready' && settings.data.length > 0 && <ol className="mt-3 space-y-2" aria-label="Ventilator settings, newest first">{settings.data.map((setting) => {
          const values = settingValues(setting).filter(([, value]) => displayClinicalValue(value) !== '');
          const corrections = settings.data.filter((candidate) => candidate.supersedesId === setting.id);
          return <li key={setting.id} className="rounded-md bg-slate-50 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-semibold text-slate-800">{dateTime(setting.recordedAt)}</p><p className="mt-1 break-all text-xs text-slate-500">Setting ID: {setting.id}{setting.recordedBy ? ` · Staff ID: ${setting.recordedBy}` : ''}</p></div>{canRecord && corrections.length === 0 && <button type="button" onClick={() => { setSettingCorrection(setting); setSettingFormOpen(true); setFeedback(null); }} className="min-h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700">Append correction</button>}</div>{setting.supersedesId && <p className="mt-2 text-xs text-slate-600">Correction of setting {setting.supersedesId}{setting.correctionReason ? `: ${setting.correctionReason}` : ''}</p>}{corrections.length > 0 && <p className="mt-2 text-xs text-slate-600">Corrected by {corrections.map((item) => item.id).join(', ')}.</p>}{values.length > 0 && <dl className="mt-3 grid gap-2 sm:grid-cols-2">{values.map(([label, value]) => <div key={label}><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl>}</li>;
        })}</ol>}
      </section>

      <section className="min-w-0 rounded-lg border border-slate-200 p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h5 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Ventilator events</h5><div className="flex gap-2">{canRead && <button type="button" disabled={events.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-8 rounded-md border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">Refresh</button>}{canRecord && <button type="button" onClick={() => { setEventCorrection(null); setEventFormOpen((open) => !open); setFeedback(null); }} className="min-h-8 rounded-md bg-blue-700 px-2.5 text-xs font-semibold text-white btn-tone btn-confirm">{eventFormOpen && !eventCorrection ? 'Close' : 'Record event'}</button>}</div></div>
        {canRead && events.state === 'loading' && <p className="mt-3 text-sm text-slate-500" role="status">Loading events…</p>}
        {canRead && events.state === 'error' && <div className="mt-3 text-sm text-rose-800" role="alert"><p>{events.error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-1 font-semibold underline">Retry</button></div>}
        {!canRead && <p className="mt-3 text-sm text-amber-800" role="status">Ventilator event history is restricted for this role.</p>}
        {canRead && events.state === 'ready' && events.data.length === 0 && <p className="mt-3 text-sm text-slate-500">No events have been recorded for this assignment.</p>}
        {eventFormOpen && canRecord && <form key={eventFormVersion} onSubmit={(event) => void submitEvent(event)} className="mt-4 grid gap-3 border-t border-slate-100 pt-4"><div className="grid gap-3 sm:grid-cols-2">
          <ClinicalTextInput label="Event timestamp" name="eventDatetime" type="datetime-local" maxLength={40} defaultValue={localDateTime(new Date().toISOString())} />
          <ClinicalTextInput label="Event type" name="eventType" maxLength={60} required />
          <ClinicalTextInput label="Severity as recorded" name="severity" maxLength={30} />
          <ClinicalTextInput label="Resolved at" name="resolvedAt" type="datetime-local" maxLength={40} />
          <ClinicalTextArea label="Description" name="description" maxLength={10000} rows={3} />
          <ClinicalTextArea label="Action taken" name="actionTaken" maxLength={10000} rows={3} />
          {eventCorrection && <ClinicalTextArea label={`Correction reason for event ${eventCorrection.id}`} name="correctionReason" maxLength={2000} rows={2} required />}
        </div><p className="text-xs text-slate-500">Event type and severity use the backend’s free-text fields; no alarm thresholds are applied.</p><div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{pending ? 'Saving…' : eventCorrection ? 'Append correction' : 'Save event'}</button><button type="button" disabled={pending} onClick={() => { setEventFormOpen(false); setEventCorrection(null); setEventFormVersion((value) => value + 1); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-danger">Cancel</button></div></form>}
        {canRead && events.state === 'ready' && events.data.length > 0 && <ol className="mt-3 space-y-2" aria-label="Ventilator events, newest first">{events.data.map((ventEvent) => {
          const values: Array<[string, unknown]> = [['Severity as recorded', ventEvent.severity], ['Description', ventEvent.description], ['Action taken', ventEvent.actionTaken], ['Resolved at', ventEvent.resolvedAt ? dateTime(ventEvent.resolvedAt) : null]];
          const present = values.filter(([, value]) => displayClinicalValue(value) !== '');
          const corrections = events.data.filter((candidate) => candidate.supersedesId === ventEvent.id);
          return <li key={ventEvent.id} className="rounded-md bg-slate-50 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-semibold text-slate-800">{ventEvent.eventType || 'Event'} · {dateTime(ventEvent.eventDatetime)}</p><p className="mt-1 break-all text-xs text-slate-500">Event ID: {ventEvent.id}{ventEvent.staffId ? ` · Staff ID: ${ventEvent.staffId}` : ''}</p></div>{canRecord && corrections.length === 0 && <button type="button" onClick={() => { setEventCorrection(ventEvent); setEventFormOpen(true); setFeedback(null); }} className="min-h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700">Append correction</button>}</div>{ventEvent.supersedesId && <p className="mt-2 text-xs text-slate-600">Correction of event {ventEvent.supersedesId}{ventEvent.correctionReason ? `: ${ventEvent.correctionReason}` : ''}</p>}{corrections.length > 0 && <p className="mt-2 text-xs text-slate-600">Corrected by {corrections.map((item) => item.id).join(', ')}.</p>}{present.length > 0 && <dl className="mt-3 grid gap-2 sm:grid-cols-2">{present.map(([label, value]) => <div key={label}><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl>}</li>;
        })}</ol>}
      </section>
    </div>
    {!canRecord && canCreate && assignmentIsOpen && <p className="mt-3 text-xs text-slate-500">Settings and events can be added only to an open assignment on an admitted, active, or discharge-pending stay.</p>}
    {!assignmentIsOpen && <p className="mt-3 text-xs text-slate-500">This assignment is closed. Its records remain readable and immutable.</p>}
  </section>;
}

function DischargeSummarySection({ token, stayId, status, canRead, canCreate, onConflict }: { token: string; stayId: string; status: string | null; canRead: boolean; canCreate: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [resource, setResource] = useState<Resource<IcuDischargeSummary>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const idempotencyKeyRef = useRef('');
  const requestBodyRef = useRef('');
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);
  const canAddSummary = canCreate && (status === 'discharge_pending' || status === 'discharged');

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void getIcuStayDischargeSummaries(token, stayId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResource({ data, state: 'ready', error: '' }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResource((previous) => ({ ...previous, state: 'error', error: error instanceof Error ? error.message : 'Discharge summaries could not be loaded.' }));
      });
    return () => controller.abort();
  }, [canRead, reloadKey, stayId, token]);

  async function submitSummary(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAddSummary || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    const summaryDatetime = formDateTime(form, 'summaryDatetime');
    if (summaryDatetime) body.summaryDatetime = summaryDatetime;
    for (const field of ['admissionSummary', 'majorEvents', 'procedures', 'treatments', 'medications', 'clinicalCourse', 'conditionAtTransfer', 'outstandingIssues', 'followUpPlan', 'destination', 'notes']) {
      const value = formText(form, field);
      if (value !== undefined) body[field] = value;
    }
    const requestBody = JSON.stringify(body);
    if (requestBodyRef.current !== requestBody) {
      requestBodyRef.current = requestBody;
      idempotencyKeyRef.current = globalThis.crypto.randomUUID();
    }
    try {
      await createIcuDischargeSummary(token, stayId, body, idempotencyKeyRef.current);
      idempotencyKeyRef.current = '';
      requestBodyRef.current = '';
      setFeedback({ tone: 'success', message: 'Discharge summary saved. It is immutable after creation.' });
      setFormOpen(false);
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setFeedback({ tone: 'conflict', message: 'The stay or summary state changed. The latest stay and summary history are being refreshed.' });
        setReloadKey((value) => value + 1);
        await onConflict(stayId);
      } else {
        setFeedback({ tone: 'error', message: error instanceof Error ? error.message : 'The discharge summary could not be saved.' });
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const summaryFields: Array<[string, string | null]> = [
    ['Admission summary', 'admissionSummary'], ['Major events', 'majorEvents'], ['Procedures', 'procedures'],
    ['Treatments', 'treatments'], ['Medications', 'medications'], ['Clinical course', 'clinicalCourse'],
    ['Condition at transfer', 'conditionAtTransfer'], ['Outstanding issues', 'outstandingIssues'],
    ['Follow-up plan', 'followUpPlan'], ['Destination', 'destination'], ['Notes', 'notes'],
  ];

  return <div className="space-y-4">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-slate-900">ICU discharge summary</h3><p className="mt-1 text-xs text-slate-600">Optional, append-only, and immutable. The hospital admission remains separate from this ICU discharge.</p></div>
        <div className="flex gap-2">
          {canRead && <button type="button" disabled={resource.state === 'loading'} onClick={() => setReloadKey((value) => value + 1)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">Refresh</button>}
          {canAddSummary && <button type="button" onClick={() => { setFormOpen((open) => !open); setFeedback(null); }} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{formOpen ? 'Close form' : 'Create summary'}</button>}
        </div>
      </div>
      {!canCreate && <p className="mt-3 text-xs text-slate-500">Only ICU staff can write a summary.</p>}
      {canCreate && !canAddSummary && <p className="mt-3 text-xs text-slate-500">A summary can be created while discharge is pending or after the ICU stay is discharged.</p>}
    </section>

    {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}
    <ResourceMessage resource={resource} label="ICU discharge summary history" retry={() => setReloadKey((value) => value + 1)} />
    {canRead && resource.state === 'ready' && resource.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 px-4 py-5 text-sm text-slate-500">No ICU discharge summary has been recorded.</p>}
    {canRead && resource.state === 'ready' && resource.data.length > 0 && <ol className="space-y-3" aria-label="ICU discharge summary history">{resource.data.map((summary) => {
      const values = summaryFields.map(([label, field]) => [label, field ? summary[field as keyof IcuDischargeSummary] as string | null : null] as [string, string | null]);
      const present = values.filter(([, value]) => value?.trim());
      return <li key={summary.id} className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h4 className="text-sm font-semibold text-slate-900">Summary recorded {dateTime(summary.summaryDatetime)}</h4><p className="mt-1 break-all text-xs text-slate-500">Summary ID: {summary.id}{summary.preparedBy ? ` · Prepared by staff ${summary.preparedBy}` : ''}</p></div><p className="text-xs text-slate-500">Created {dateTime(summary.createdAt)}</p></div>
        {present.length > 0 ? <dl className="mt-4 grid gap-3 sm:grid-cols-2">{present.map(([label, value]) => <div key={label}><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{value}</dd></div>)}</dl> : <p className="mt-3 text-sm text-slate-500">No narrative fields were provided.</p>}
      </li>;
    })}</ol>}

    {formOpen && canAddSummary && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-4"><h3 className="text-sm font-semibold text-slate-900">Create immutable ICU discharge summary</h3><p className="mt-1 text-xs text-slate-500">Only fields supported by the existing ICU summary schema are shown. A saved summary cannot be edited, deleted, or replaced.</p></div>
      <form onSubmit={(event) => void submitSummary(event)} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <ClinicalTextInput label="Summary timestamp" name="summaryDatetime" type="datetime-local" maxLength={40} />
          <ClinicalTextInput label="Destination" name="destination" maxLength={100} />
          {summaryFields.filter(([, field]) => field && field !== 'destination').map(([label, field]) => <ClinicalTextArea key={field} label={label} name={field!} maxLength={10000} rows={3} />)}
        </div>
        <div className="flex flex-wrap gap-2"><button type="submit" disabled={pending} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{pending ? 'Saving…' : 'Save discharge summary'}</button><button type="button" disabled={pending} onClick={() => setFormOpen(false)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-danger">Cancel</button></div>
      </form>
    </section>}
  </div>;
}

function VentilatorsSection({ token, stay, canRead, canManage, canCreateRecords, onConflict }: { token: string; stay: IcuStayDetail; canRead: boolean; canManage: boolean; canCreateRecords: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [inventory, setInventory] = useState<Resource<IcuVentilator>>(initialResource);
  const [assignments, setAssignments] = useState<Resource<IcuVentilatorAssignment>>(initialResource);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedVentilatorId, setSelectedVentilatorId] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [assignNotes, setAssignNotes] = useState('');
  const [releaseAssignmentId, setReleaseAssignmentId] = useState('');
  const [releaseReason, setReleaseReason] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [feedback, setFeedback] = useState<MutationFeedback | null>(null);

  useEffect(() => {
    if (!canRead) return;
    if (!stay.facilityId) return;
    const controller = new AbortController();
    void Promise.allSettled([
      getIcuVentilators(token, stay.facilityId, controller.signal),
      getIcuStayVentilatorAssignments(token, stay.id, controller.signal),
    ]).then(([inventoryResult, assignmentsResult]) => {
      if (controller.signal.aborted) return;
      if (inventoryResult.status === 'fulfilled') setInventory({ data: inventoryResult.value, state: 'ready', error: '' });
      else setInventory((previous) => ({ ...previous, state: 'error', error: inventoryResult.reason instanceof Error ? inventoryResult.reason.message : 'Ventilator inventory could not be loaded.' }));
      if (assignmentsResult.status === 'fulfilled') setAssignments({ data: assignmentsResult.value, state: 'ready', error: '' });
      else setAssignments((previous) => ({ ...previous, state: 'error', error: assignmentsResult.reason instanceof Error ? assignmentsResult.reason.message : 'Ventilator assignments could not be loaded.' }));
    });
    return () => controller.abort();
  }, [canRead, reloadKey, stay.facilityId, stay.id, token]);

  const activeAssignments = assignments.data.filter((assignment) => assignment.releasedAt === null);
  const assignedVentilatorIds = new Set(activeAssignments.map((assignment) => assignment.ventilatorId));
  const availableVentilators = inventory.data.filter((ventilator) =>
    ['available', 'ready'].includes(ventilator.status ?? '') && !assignedVentilatorIds.has(ventilator.id),
  );
  const inventoryState = stay.facilityId ? inventory.state : 'error';
  const inventoryError = stay.facilityId ? inventory.error : 'The selected ICU stay has no facility ID.';
  const assignmentsState = stay.facilityId ? assignments.state : 'error';
  const assignmentsError = stay.facilityId ? assignments.error : 'The selected ICU stay has no facility ID.';
  const canAssign = canRead && canManage && Boolean(stay.facilityId) && ['admitted', 'active'].includes(stay.status ?? '') && stay.version !== null && inventoryState === 'ready' && assignmentsState === 'ready';

  async function refresh(stayData = false) {
    if (canRead && stay.facilityId) {
      setInventory((previous) => ({ ...previous, state: 'loading', error: '' }));
      setAssignments((previous) => ({ ...previous, state: 'loading', error: '' }));
    }
    setReloadKey((value) => value + 1);
    if (stayData) await onConflict(stay.id);
  }

  async function handleMutationError(error: unknown, message: string) {
    if (error instanceof IcuApiError && error.status === 409) {
      setFeedback({ tone: 'conflict', message: `${message} The latest stay and ventilator data are being refreshed; review them before submitting again.` });
      await refresh(true);
    } else {
      setFeedback({ tone: 'error', message: error instanceof Error ? error.message : message });
    }
  }

  async function submitAssignment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAssign || pendingRef.current || stay.version === null) return;
    const reason = assignReason.trim();
    if (!reason || !selectedVentilatorId) {
      setFeedback({ tone: 'error', message: 'Choose a ventilator and enter an assignment reason.' });
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await updateIcuStay(token, stay.id, stay.version, { action: 'assign-ventilator', ventilatorId: selectedVentilatorId, reason, ...(assignNotes.trim() ? { notes: assignNotes.trim() } : {}) });
      setFeedback({ tone: 'success', message: 'Ventilator assigned to this ICU stay.' });
      setSelectedVentilatorId('');
      setAssignReason('');
      setAssignNotes('');
      await refresh(true);
    } catch (error) {
      await handleMutationError(error, 'The ventilator could not be assigned.');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function submitRelease(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || pendingRef.current || stay.version === null || !releaseAssignmentId) return;
    const reason = releaseReason.trim();
    if (!reason) {
      setFeedback({ tone: 'error', message: 'Enter a release reason.' });
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await updateIcuStay(token, stay.id, stay.version, { action: 'release-ventilator', assignmentId: releaseAssignmentId, reason, ...(releaseNotes.trim() ? { notes: releaseNotes.trim() } : {}) });
      setFeedback({ tone: 'success', message: 'Ventilator assignment released; assignment history was preserved.' });
      setReleaseAssignmentId('');
      setReleaseReason('');
      setReleaseNotes('');
      await refresh(true);
    } catch (error) {
      await handleMutationError(error, 'The ventilator assignment could not be released.');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return <div className="space-y-4">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">Ventilators / Devices</h3><p className="mt-1 text-xs text-slate-600">ICU ventilators and assignment history for this stay.</p></div><button type="button" disabled={inventoryState === 'loading' || assignmentsState === 'loading'} onClick={() => void refresh(true)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-secondary">{inventoryState === 'loading' || assignmentsState === 'loading' ? 'Refreshing…' : 'Refresh'}</button></div></section>
    {feedback && <p className={`rounded-lg border px-4 py-3 text-sm ${clinicalFeedbackClass(feedback.tone)}`} role={feedback.tone === 'error' || feedback.tone === 'conflict' ? 'alert' : 'status'}>{feedback.message}</p>}
    {!canRead && <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">You cannot see ventilators.</p>}
    {canRead && inventoryState === 'loading' && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading facility ventilator inventory…</p>}
    {canRead && inventoryState === 'error' && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert"><p>{inventoryError}</p><button type="button" onClick={() => void refresh()} className="mt-2 font-semibold underline">Retry</button></div>}
    {canRead && inventoryState === 'ready' && inventory.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-center text-sm text-slate-600">No ventilators are registered for this facility.</p>}
    {canRead && inventoryState === 'ready' && inventory.data.length > 0 && <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><h4 className="text-sm font-semibold text-slate-900">Facility inventory</h4><ul className="mt-3 grid gap-3 md:grid-cols-2">{inventory.data.map((ventilator) => <li key={ventilator.id} className="min-w-0 rounded-lg border border-slate-200 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><h5 className="break-all text-sm font-semibold text-slate-900">{ventilator.equipmentCode || ventilator.id}</h5><span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700">{ventilator.status ?? 'Status not returned'}</span></div><dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">{[['Ventilator ID', ventilator.id], ['Asset ID', ventilator.assetId], ['Manufacturer', ventilator.manufacturer], ['Model', ventilator.model], ['Serial number', ventilator.serialNumber], ['Type', ventilator.ventilatorType], ['Current ICU bed ID', ventilator.currentIcuBedId]].filter(([, value]) => displayClinicalValue(value) !== '').map(([label, value]) => <div key={String(label)} className="min-w-0"><dt className="font-medium text-slate-500">{label}</dt><dd className="mt-0.5 break-all text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl></li>)}</ul></section>}
    {canRead && assignmentsState === 'loading' && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading assignment history…</p>}
    {canRead && assignmentsState === 'error' && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert"><p>{assignmentsError}</p><button type="button" onClick={() => void refresh()} className="mt-2 font-semibold underline">Retry</button></div>}
    {canRead && assignmentsState === 'ready' && assignments.data.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-center text-sm text-slate-600">No ventilator assignments have been recorded for this stay.</p>}
    {canRead && assignmentsState === 'ready' && assignments.data.length > 0 && <section className="space-y-3"><h4 className="text-sm font-semibold text-slate-900">Current assignments and history</h4>{assignments.data.map((assignment) => <div key={assignment.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]"><div><h5 className="text-sm font-semibold text-slate-900">{assignment.equipmentCode || assignment.ventilatorId}</h5><p className="mt-1 text-xs text-slate-600">{assignment.releasedAt ? 'Released' : 'Current assignment'} · Assigned {dateTime(assignment.assignedAt)}{assignment.releasedAt ? ` · Released ${dateTime(assignment.releasedAt)}` : ''}</p></div>{!assignment.releasedAt && canManage && <button type="button" disabled={pending || stay.version === null} onClick={() => { setReleaseAssignmentId(assignment.id); setFeedback(null); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 btn-tone btn-confirm">Release assignment</button>}</div><dl className="grid gap-2 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-2 lg:grid-cols-3">{[['Ventilator ID', assignment.ventilatorId], ['Asset name', assignment.assetName], ['Asset number', assignment.assetNumber], ['Asset ID', assignment.assetId], ['Ventilator status', assignment.ventilatorStatus], ['Type', assignment.ventilatorType], ['Model', assignment.model], ['Manufacturer', assignment.manufacturer], ['Serial number', assignment.serialNumber], ['Assigned by staff ID', assignment.assignedBy], ['Released by staff ID', assignment.releasedBy], ['Assignment reason', assignment.reason], ['Assignment notes / release context', assignment.notes]].filter(([, value]) => displayClinicalValue(value) !== '').map(([label, value]) => <div key={String(label)} className="min-w-0"><dt className="font-medium text-slate-500">{label}</dt><dd className="mt-0.5 break-all whitespace-pre-wrap text-slate-800">{displayClinicalValue(value)}</dd></div>)}</dl>
      {releaseAssignmentId === assignment.id && <form onSubmit={(event) => void submitRelease(event)} className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:max-w-2xl"><ClinicalTextArea label="Release reason" name="releaseReason" maxLength={2000} rows={2} required defaultValue={releaseReason} /><ClinicalTextArea label="Additional notes" name="releaseNotes" maxLength={5000} rows={2} defaultValue={releaseNotes} /><div className="flex flex-wrap gap-2"><button type="submit" disabled={pending || stay.version === null} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{pending ? 'Saving…' : 'Confirm release'}</button><button type="button" disabled={pending} onClick={() => { setReleaseAssignmentId(''); setReleaseReason(''); setReleaseNotes(''); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 btn-tone btn-danger">Cancel</button></div></form>}
      <VentilatorAssignmentRecords token={token} stayId={stay.id} stayStatus={stay.status} assignment={assignment} canRead={canRead} canCreate={canCreateRecords} onConflict={onConflict} />
    </div>)}</section>}
    {canRead && canManage && stay.version === null && <p className="text-sm text-amber-800">A stay version was not returned, so ventilator assignment changes are unavailable.</p>}
    {canManage && !['admitted', 'active'].includes(stay.status ?? '') && <p className="text-sm text-slate-600">A ventilator can be assigned only to an admitted or active ICU stay.</p>}
    {canAssign && <form onSubmit={(event) => void submitAssignment(event)} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:max-w-2xl sm:p-5"><h4 className="text-sm font-semibold text-slate-900">Assign a ventilator</h4><label className="grid gap-1 text-xs font-medium text-slate-700"><span>Available ventilator <span className="text-rose-700">*</span></span><select required value={selectedVentilatorId} onChange={(event) => setSelectedVentilatorId(event.target.value)} disabled={pending || availableVentilators.length === 0} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900"><option value="">{availableVentilators.length ? 'Choose a ventilator' : 'No available ventilators in this facility'}</option>{availableVentilators.map((ventilator) => <option key={ventilator.id} value={ventilator.id}>{[ventilator.equipmentCode || ventilator.id, ventilator.model, ventilator.status].filter(Boolean).join(' · ')}</option>)}</select></label><ClinicalTextArea label="Assignment reason" name="assignReason" maxLength={2000} rows={2} required defaultValue={assignReason} /><ClinicalTextArea label="Notes" name="assignNotes" maxLength={5000} rows={2} defaultValue={assignNotes} /><button type="submit" disabled={pending || !selectedVentilatorId || !assignReason.trim()} className="min-h-10 w-fit rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{pending ? 'Saving…' : 'Assign ventilator'}</button></form>}
    {canRead && canManage && inventoryState === 'ready' && availableVentilators.length === 0 && ['admitted', 'active'].includes(stay.status ?? '') && <p className="text-sm text-slate-600">No ventilators with an assignable status are available in this facility.</p>}
    {canManage && !canRead && <p className="text-sm text-amber-800">You cannot choose a ventilator.</p>}
  </div>;
}

export function IcuWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const canReadUnitsAndBeds = permissions.has('icu_beds.read');
  const canReadStays = permissions.has('icu_admissions.read');
  const canUpdateStay = permissions.has('icu_admissions.update');
  const canReadMonitoring = permissions.has('icu_monitoring.read');
  const canCreateMonitoring = permissions.has('icu_monitoring.create');
  const canReadAssessments = permissions.has('icu_care.read');
  const canCreateAssessments = permissions.has('icu_care.create');
  const canUpdateAssessments = permissions.has('icu_care.update');
  const canReadFluids = permissions.has('icu_care.read');
  const canCreateFluids = permissions.has('icu_care.create');
  const canReadRounds = permissions.has('icu_care.read');
  const canCreateRounds = permissions.has('icu_care.create');
  const canReadClinicalEvents = permissions.has('icu_care.read');
  const canCreateClinicalEvents = permissions.has('icu_care.create');
  const canReadHandovers = permissions.has('icu_care.read');
  const canCreateHandovers = permissions.has('icu_care.create');
  const canAcknowledgeHandovers = permissions.has('icu_care.update');
  const canReadDischargeSummaries = permissions.has('icu_care.read');
  const canCreateDischargeSummaries = permissions.has('icu_care.create');
  const canReadVentilators = permissions.has('icu_care.read');
  const canCreateVentilatorRecords = permissions.has('icu_care.create');
  const canManageVentilators = permissions.has('icu_admissions.update');

  const [units, setUnits] = useState<Resource<IcuUnit>>(initialResource);
  const [beds, setBeds] = useState<Resource<IcuBed>>(initialResource);
  const [stays, setStays] = useState<Resource<IcuStay>>(initialResource);
  const [selectedUnitId, setSelectedUnitId] = useState('');
  const [selectedStayId, setSelectedStayId] = useState('');
  const [selectedStayTab, setSelectedStayTab] = useState<'Overview' | 'Transfer / Discharge' | 'Monitoring' | 'Assessments' | 'Fluids' | 'Rounds' | 'Clinical Events' | 'Handovers' | 'Ventilators / Devices'>('Overview');
  const [selectedStayDetail, setSelectedStayDetail] = useState<StayDetailResource | null>(null);
  const [detailRetryKey, setDetailRetryKey] = useState(0);
  const [activeLifecycleAction, setActiveLifecycleAction] = useState<LifecycleActionName | null>(null);
  const [lifecycleFields, setLifecycleFields] = useState({ reason: '', destination: '', transferId: '' });
  const [selectedBedId, setSelectedBedId] = useState('');
  const [bedAssignmentReason, setBedAssignmentReason] = useState('');
  const [bedReleaseReason, setBedReleaseReason] = useState('');
  const [mutationPending, setMutationPending] = useState(false);
  const mutationPendingRef = useRef(false);
  const [mutationFeedback, setMutationFeedback] = useState<MutationFeedback | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [newStayOpen, setNewStayOpen] = useState(false);
  const [newStayNotice, setNewStayNotice] = useState('');
  const canCreateStay = permissions.has('icu_admissions.create');
  const [refreshing, setRefreshing] = useState(true);

  const load = useCallback((signal: AbortSignal) => Promise.all([
    loadResource(token, canReadUnitsAndBeds, signal, getIcuUnits),
    loadResource(token, canReadUnitsAndBeds, signal, getIcuBeds),
    loadResource(token, canReadStays, signal, getIcuStays),
  ]), [canReadStays, canReadUnitsAndBeds, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(([unitsResult, bedsResult, staysResult]) => {
      if (controller.signal.aborted) return;
      if (unitsResult) setUnits((previous) => applyResourceLoad(previous, unitsResult));
      if (bedsResult) setBeds((previous) => applyResourceLoad(previous, bedsResult));
      if (staysResult) setStays((previous) => applyResourceLoad(previous, staysResult));
      setRefreshing(false);
    });
    return () => controller.abort();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!selectedStayId || !canReadStays || !token) {
      return;
    }
    const controller = new AbortController();
    void getIcuStay(token, selectedStayId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setSelectedStayDetail({ stayId: selectedStayId, state: 'ready', data, error: '' });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setSelectedStayDetail({ stayId: selectedStayId, state: 'error', data: null, error: error instanceof Error ? error.message : 'The ICU stay could not be loaded.' });
      });
    return () => controller.abort();
  }, [canReadStays, detailRetryKey, selectedStayId, token]);

  const selectedUnitIdForDisplay = units.state === 'ready'
    ? (units.data.some((unit) => unit.id === selectedUnitId)
      ? selectedUnitId
      : (units.data.find((unit) => unit.isActive === true) ?? units.data[0])?.id ?? '')
    : selectedUnitId;
  const selectedUnit = units.data.find((unit) => unit.id === selectedUnitIdForDisplay) ?? null;
  const hasEmptyUnitConfiguration = units.state === 'ready' && units.data.length === 0;
  const canShowUnfilteredStays = hasEmptyUnitConfiguration || !canReadUnitsAndBeds;
  const currentStays = useMemo(
    () => stays.data.filter((stay) => currentStayStatuses.has((stay.status ?? '').toLowerCase()) && (selectedUnitIdForDisplay ? stay.icuUnitId === selectedUnitIdForDisplay : canShowUnfilteredStays)),
    [canShowUnfilteredStays, selectedUnitIdForDisplay, stays.data],
  );
  const listedStays = useMemo(
    () => stays.data.filter((stay) => listedStayStatuses.has((stay.status ?? '').toLowerCase()) && (selectedUnitIdForDisplay ? stay.icuUnitId === selectedUnitIdForDisplay : canShowUnfilteredStays)),
    [canShowUnfilteredStays, selectedUnitIdForDisplay, stays.data],
  );
  const unitBeds = useMemo(
    () => selectedUnitIdForDisplay ? beds.data.filter((bed) => bed.icuUnitId === selectedUnitIdForDisplay) : [],
    [beds.data, selectedUnitIdForDisplay],
  );
  const stayMetricsReady = (stays.state === 'ready' || stays.data.length > 0) && (selectedUnitIdForDisplay !== '' || canShowUnfilteredStays);
  const occupiedCount = unitBeds.filter((bed) => bed.status?.toLowerCase() === 'occupied').length;
  const availableCount = unitBeds.filter((bed) =>
    bed.status?.toLowerCase() === 'available' && bed.isActive === true && bed.physicalActive === true && bed.operationalStatus?.toLowerCase() === 'available',
  ).length;
  const bedCensusReady = selectedUnitIdForDisplay !== '' && units.state === 'ready' && beds.state === 'ready';
  const hasAnyError = [units, beds, stays].some((resource) => resource.state === 'error');
  const retry = useCallback(() => {
    setRefreshing(true);
    setUnits((previous) => ({ ...previous, state: 'loading', error: '' }));
    setBeds((previous) => ({ ...previous, state: 'loading', error: '' }));
    setStays((previous) => ({ ...previous, state: 'loading', error: '' }));
    setRefreshKey((current) => current + 1);
  }, []);
  const selectStay = useCallback((stayId: string) => {
    setSelectedStayId(stayId);
    setSelectedStayTab('Overview');
    setActiveLifecycleAction(null);
    setLifecycleFields({ reason: '', destination: '', transferId: '' });
    setSelectedBedId('');
    setBedAssignmentReason('');
    setBedReleaseReason('');
    setMutationFeedback(null);
  }, []);

  const bedById = useMemo(() => new Map(unitBeds.map((bed) => [bed.id, bed])), [unitBeds]);
  const unitById = useMemo(() => new Map(units.data.map((unit) => [unit.id, unit])), [units.data]);
  const currentStayDetail = canReadStays && token && selectedStayDetail?.stayId === selectedStayId ? selectedStayDetail : null;
  const selectedStay = currentStayDetail?.state === 'ready'
    ? currentStayDetail.data
    : null;
  const selectedStayLoading = canReadStays && Boolean(selectedStayId) && (!currentStayDetail || currentStayDetail.state === 'loading');
  const selectedStayError = currentStayDetail?.state === 'error'
    ? currentStayDetail.error
    : '';
  const selectedStayLifecycleActions = useMemo(() => selectedStay ? lifecycleOptions(selectedStay) : [], [selectedStay]);
  const selectedStayGeneralActions = selectedStayLifecycleActions.filter((option) => !['request-discharge', 'transfer-out', 'discharge'].includes(option.action));
  const selectedStayDispositionActions = selectedStayLifecycleActions.filter((option) => ['request-discharge', 'transfer-out', 'discharge'].includes(option.action));
  const stayTabs = [
    { id: 'Overview' as const, available: true },
    { id: 'Transfer / Discharge' as const, available: canUpdateStay || canReadDischargeSummaries || canCreateDischargeSummaries },
    { id: 'Monitoring' as const, available: canReadMonitoring || canCreateMonitoring },
    { id: 'Assessments' as const, available: canReadAssessments || canCreateAssessments || canUpdateAssessments },
    { id: 'Fluids' as const, available: canReadFluids || canCreateFluids },
    { id: 'Rounds' as const, available: canReadRounds || canCreateRounds },
    { id: 'Clinical Events' as const, available: canReadClinicalEvents || canCreateClinicalEvents },
    { id: 'Handovers' as const, available: canReadHandovers || canCreateHandovers || canAcknowledgeHandovers },
    { id: 'Ventilators / Devices' as const, available: canReadVentilators || canManageVentilators || canCreateVentilatorRecords },
  ].filter((tab) => tab.available);
  const activeStayTab = stayTabs.some((tab) => tab.id === selectedStayTab) ? selectedStayTab : 'Overview';
  const bedActionsAllowed = Boolean(
    selectedStay && canUpdateStay && selectedStay.version !== null &&
    bedActionStatuses.has(selectedStay.status ?? ''),
  );
  const availableBedsForStay = useMemo(() => {
    if (!selectedStay || beds.state !== 'ready') return [];
    return beds.data.filter((bed) => {
      const unit = bed.icuUnitId ? unitById.get(bed.icuUnitId) : undefined;
      return unit?.facilityId === selectedStay.facilityId && bed.id !== selectedStay.icuBedId &&
        bed.status?.toLowerCase() === 'available' && bed.isActive === true &&
        bed.physicalActive === true && bed.operationalStatus?.toLowerCase() === 'available';
    });
  }, [beds.data, beds.state, selectedStay, unitById]);

  const refreshSelectedRecords = useCallback(async (stayId: string) => {
    setSelectedStayDetail({ stayId, state: 'loading', data: null, error: '' });
    setBeds((previous) => ({ ...previous, state: 'loading', error: '' }));
    setStays((previous) => ({ ...previous, state: 'loading', error: '' }));
    const [detailResult, bedResult, staysResult] = await Promise.allSettled([
      getIcuStay(token, stayId),
      getIcuBeds(token),
      getIcuStays(token),
    ]);

    const detailConfirmed = detailResult.status === 'fulfilled' && detailResult.value.id === stayId;
    if (detailConfirmed) {
      setSelectedStayDetail({ stayId, state: 'ready', data: detailResult.value, error: '' });
      if (detailResult.value.icuUnitId) setSelectedUnitId(detailResult.value.icuUnitId);
    } else {
      const error = detailResult.status === 'rejected' ? detailResult.reason : new Error('The refreshed ICU stay did not match the selected stay.');
      setSelectedStayDetail({ stayId, state: 'error', data: null, error: error instanceof Error ? error.message : 'The ICU stay could not be confirmed.' });
    }

    if (bedResult.status === 'fulfilled') setBeds({ data: bedResult.value, state: 'ready', error: '' });
    else setBeds((previous) => ({ ...previous, state: 'error', error: bedResult.reason instanceof Error ? bedResult.reason.message : 'ICU beds could not be refreshed.' }));

    if (staysResult.status === 'fulfilled') setStays({ data: staysResult.value, state: 'ready', error: '' });
    else setStays((previous) => ({ ...previous, state: 'error', error: staysResult.reason instanceof Error ? staysResult.reason.message : 'ICU stays could not be refreshed.' }));

    return {
      detailConfirmed,
      bedsRefreshed: bedResult.status === 'fulfilled',
      staysRefreshed: staysResult.status === 'fulfilled',
    };
  }, [token]);

  const refreshStayAfterClinicalConflict = useCallback(async (stayId: string): Promise<boolean> => {
    if (selectedStayId !== stayId) return false;
    try {
      const refreshed = await getIcuStay(token, stayId);
      if (selectedStayId !== stayId || refreshed.id !== stayId) return false;
      setSelectedStayDetail({ stayId, state: 'ready', data: refreshed, error: '' });
      if (refreshed.icuUnitId) setSelectedUnitId(refreshed.icuUnitId);
      return true;
    } catch {
      return false;
    }
  }, [selectedStayId, token]);

  const applyStayAction = useCallback(async (action: IcuStayAction, successLabel: string) => {
    if (!selectedStay || selectedStay.version === null || !canUpdateStay || mutationPendingRef.current) return;
    const stayId = selectedStay.id;
    mutationPendingRef.current = true;
    setMutationPending(true);
    setMutationFeedback(null);
    try {
      const result = await updateIcuStay(token, stayId, selectedStay.version, action);
      if (result.id !== stayId) throw new Error('The ICU action response did not identify the selected stay.');
      const refreshed = await refreshSelectedRecords(stayId);
      if (!refreshed.detailConfirmed) {
        setMutationFeedback({ tone: 'warning', message: 'The action response was received, but the current stay could not be verified. Refresh before taking another action.' });
        return;
      }
      setActiveLifecycleAction(null);
      setLifecycleFields({ reason: '', destination: '', transferId: '' });
      setSelectedBedId('');
      setBedAssignmentReason('');
      setBedReleaseReason('');
      setMutationFeedback({
        tone: refreshed.bedsRefreshed && refreshed.staysRefreshed ? 'success' : 'warning',
        message: refreshed.bedsRefreshed && refreshed.staysRefreshed
          ? `${successLabel} confirmed. Stay and bed data refreshed.`
          : `${successLabel} confirmed, but some list data could not be refreshed. Use Refresh before the next action.`,
      });
    } catch (error) {
      if (error instanceof IcuApiError && error.status === 409) {
        setActiveLifecycleAction(null);
        setMutationFeedback({ tone: 'conflict', message: 'This stay changed while you were working. The latest stay and bed data is being loaded; review it before submitting another action.' });
        await refreshSelectedRecords(stayId);
      } else {
        const message = error instanceof Error ? error.message : 'The ICU action could not be completed.';
        setMutationFeedback({ tone: error instanceof IcuApiError && error.status === 403 ? 'error' : 'error', message });
      }
    } finally {
      mutationPendingRef.current = false;
      setMutationPending(false);
    }
  }, [canUpdateStay, refreshSelectedRecords, selectedStay, token]);

  const submitLifecycleAction = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeLifecycleAction) return;
    const payload = lifecycleActionPayload(activeLifecycleAction, lifecycleFields);
    await applyStayAction(payload, selectedStayLifecycleActions.find((item) => item.action === activeLifecycleAction)?.label ?? 'ICU lifecycle action');
  }, [activeLifecycleAction, applyStayAction, lifecycleFields, selectedStayLifecycleActions]);

  const submitBedAssignment = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedBedId) return;
    await applyStayAction({ action: 'assign-bed', icuBedId: selectedBedId, ...(bedAssignmentReason.trim() ? { reason: bedAssignmentReason.trim() } : {}) }, 'Bed assignment');
  }, [applyStayAction, bedAssignmentReason, selectedBedId]);

  const submitBedRelease = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await applyStayAction({ action: 'release-bed', reason: bedReleaseReason.trim() }, 'Bed release');
  }, [applyStayAction, bedReleaseReason]);

  return (
    <DsPage area="clinical" className="mx-auto w-full max-w-[1500px] space-y-5 px-4 py-5 sm:px-6 lg:px-8">
      <DsPageHeader title="ICU workspace" description="Unit census, bed availability, and current ICU stays." icon="heart-monitor" meta={<>{shell?.context.organizationName && <p className="mt-1 text-xs text-slate-500">{shell.context.organizationName}</p>}</>} actions={<><div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          {canReadUnitsAndBeds && (
            <label className="grid min-w-0 gap-1 text-xs font-medium text-slate-600 sm:min-w-64">
              <span>ICU unit</span>
              <select
                className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50"
                value={selectedUnitIdForDisplay}
                onChange={(event) => { setSelectedUnitId(event.target.value); selectStay(''); }}
                disabled={units.state !== 'ready' || units.data.length === 0 || mutationPending}
              >
                {units.state === 'loading' && units.data.length === 0 && <option value="">Loading units…</option>}
                {units.state === 'error' && units.data.length === 0 && <option value="">Units unavailable</option>}
                {units.state === 'ready' && units.data.length === 0 && <option value="">No ICU units configured</option>}
                {units.data.map((unit) => {
                  const parts = [unit.name, unit.code, unit.icuType, unit.capacity === null ? null : `Capacity ${unit.capacity}`].filter(Boolean);
                  return <option key={unit.id} value={unit.id}>{parts.join(' · ') || unit.id}{unit.isActive === false ? ' · Inactive' : ''}</option>;
                })}
              </select>
            </label>
          )}
          <button
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60 btn-tone btn-secondary"
            type="button"
            onClick={retry}
            disabled={refreshing || mutationPending}
            aria-label={refreshing ? 'Refreshing ICU data' : 'Refresh ICU data'}
          >
            <Icon name="clock" size={16}/>{refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          {canCreateStay && selectedUnit && <button type="button" onClick={() => { setNewStayNotice(''); setNewStayOpen(true); }} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-white px-4 text-sm font-bold text-emerald-900 shadow-sm hover:bg-emerald-50">New ICU stay</button>}
        </div></>} />
      {newStayNotice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{newStayNotice}</p>}
      {newStayOpen && selectedUnit && <NewIcuStay token={token} unit={{ id: selectedUnit.id, name: selectedUnit.name ?? 'ICU', facilityId: selectedUnit.facilityId ?? '' }}
        beds={unitBeds.map((bed) => ({ id: bed.id, bedNumber: bed.bedNumber ?? 'Bed', operationalStatus: bed.operationalStatus, occupied: bed.status?.toLowerCase() === 'occupied' || bed.physicalActive === false || bed.isActive === false }))}
        onClose={() => setNewStayOpen(false)} onCreated={(message) => { setNewStayOpen(false); setNewStayNotice(message); retry(); }} />}

      {hasAnyError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="status">Some ICU data could not be loaded. See the affected section for details; previously loaded data remains visible.</div>}

      {permissions.has('icu_beds.create') && <IcuSetup token={token} units={units.data.map((u) => ({ id: u.id, code: u.code, name: u.name, icuType: u.icuType, capacity: u.capacity, facilityId: u.facilityId }))} onChanged={retry} />}
      {canReadUnitsAndBeds && <section aria-label="ICU census" className={`grid grid-cols-2 gap-3 ${canReadStays ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <Metric label="ICU beds" value={bedCensusReady ? unitBeds.length : null} hint={bedCensusReady ? selectedUnit?.name ?? 'Selected unit' : 'Waiting for bed data'}/>
        <Metric label="Occupied beds" value={bedCensusReady ? occupiedCount : null}/>
        <Metric label="Available beds" value={bedCensusReady ? availableCount : null} hint={bedCensusReady ? 'Active overlay and physical bed' : 'Waiting for bed data'}/>
        {canReadStays && <Metric label="Patients in ICU" value={stayMetricsReady ? currentStays.length : null}/>}
      </section>}

      {units.state === 'error' && units.data.length > 0 && <p className="-mt-3 text-sm text-amber-800" role="status">The ICU unit list could not be refreshed; the last loaded selection remains in use.</p>}

      {hasEmptyUnitConfiguration && <div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center" role="status">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600"><Icon name="hospital" size={21}/></div>
        <h2 className="mt-3 text-base font-semibold text-slate-900">No ICU units configured</h2>
        <p className="mx-auto mt-1 max-w-lg text-sm text-slate-600">There are no ICU units available for this organization yet. Unit beds and stays will appear here once an ICU unit is configured.</p>
      </div>}

      {canReadUnitsAndBeds && !hasEmptyUnitConfiguration && <Panel title="ICU bed board" description={selectedUnit ? `${selectedUnit.name ?? selectedUnit.code ?? 'Selected unit'}${selectedUnit.isActive === false ? ' · Inactive unit' : ''}` : 'Dedicated ICU beds'} right={<span className="text-xs text-slate-500">{selectedUnitIdForDisplay ? `${unitBeds.length} beds` : 'Unit view'}</span>}>
        {units.state === 'error' && units.data.length === 0 && <ResourceMessage resource={units} label="ICU units" retry={retry}/>}
        {units.state === 'restricted' && <ResourceMessage resource={units} label="ICU units" retry={retry}/>}
        {units.state === 'ready' && units.data.length > 0 && <>
          <ResourceMessage resource={beds} label="the ICU bed board" retry={retry}/>
          {beds.data.length > 0 && beds.state === 'error' && <p className="mb-3 text-xs text-amber-800">Showing the last loaded bed data.</p>}
          {beds.state === 'ready' && unitBeds.length === 0 && <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">No ICU beds are listed for this unit.</div>}
          {unitBeds.length > 0 && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {unitBeds.map((bed) => {
              const assignedStay = listedStays.find((stay) => stay.icuBedId === bed.id);
              const equipment = [
                bed.hasCardiacMonitor === true ? 'Cardiac monitor' : null,
                bed.hasVentilator === true ? 'Ventilator' : null,
                bed.hasOxygen === true ? 'Oxygen' : null,
                bed.hasSuction === true ? 'Suction' : null,
              ].filter((item): item is string => item !== null);
              return <article key={bed.id} className="min-w-0 rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-semibold text-slate-950">Bed {bed.bedNumber ?? bed.id}</h3>
                    <p className="mt-0.5 text-xs text-slate-500">{[bed.bedType, bed.monitoringLevel].filter(Boolean).map(humanize).join(' · ') || 'Bed type not recorded'}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                    <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${bedStatusTone(bed.status)}`}>{humanize(bed.status)}</span>
                    {bed.isActive === false && <span className="rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">Inactive</span>}
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-slate-100 pt-3 text-xs">
                  {bed.operationalStatus && <div><dt className="text-slate-500">Operational state</dt><dd className="mt-0.5 font-medium text-slate-800">{humanize(bed.operationalStatus)}</dd></div>}
                  {bed.physicalActive !== null && <div><dt className="text-slate-500">Physical bed</dt><dd className="mt-0.5 font-medium text-slate-800">{bed.physicalActive ? 'Active' : 'Inactive'}</dd></div>}
                  
                  {bed.roomId && <div><dt className="text-slate-500">Room</dt><dd className="mt-0.5 truncate font-medium text-slate-800">{bed.roomId}</dd></div>}
                  {bed.locationId && <div><dt className="text-slate-500">Location</dt><dd className="mt-0.5 truncate font-medium text-slate-800">{bed.locationId}</dd></div>}
                </dl>
                {equipment.length > 0 && <p className="mt-3 text-xs text-slate-600"><span className="font-medium text-slate-700">Equipment:</span> {equipment.join(' · ')}</p>}
                {assignedStay && <div className="mt-3 rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900"><span className="font-semibold">Current stay:</span> {assignedStay.stayNumber ?? assignedStay.id}<span className="block mt-0.5 break-all text-blue-800">{assignedStay.patientName || assignedStay.medicalRecordNumber || 'Patient'}</span></div>}
              </article>;
            })}
          </div>}
          {beds.state === 'ready' && unitBeds.length > 0 && <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
            {['available', 'occupied', 'reserved', 'cleaning', 'maintenance', 'blocked'].filter((status) => unitBeds.some((bed) => bed.status?.toLowerCase() === status)).map((status) => <span key={status} className="inline-flex items-center gap-1.5"><i className={`h-2.5 w-2.5 rounded-full ${status === 'available' ? 'bg-emerald-500' : status === 'occupied' ? 'bg-blue-500' : status === 'reserved' ? 'bg-amber-500' : status === 'cleaning' ? 'bg-violet-500' : status === 'maintenance' ? 'bg-orange-500' : 'bg-rose-500'}`} aria-hidden="true"/>{humanize(status)}</span>)}
            {unitBeds.some((bed) => bed.isActive === false || bed.status?.toLowerCase() === 'inactive') && <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-slate-500" aria-hidden="true"/>Inactive</span>}
          </div>}
        </>}
      </Panel>}

      {canReadStays && <Panel title="ICU stays" description={selectedUnit ? `Current stays in ${selectedUnit.name ?? selectedUnit.code ?? 'the selected unit'}` : canShowUnfilteredStays ? 'Current stays across the organization' : 'Current stays in the selected unit'} right={<span className="text-xs text-slate-500">{stayMetricsReady ? `${currentStays.length} stays` : 'Loading'}</span>}>
        <ResourceMessage resource={stays} label="active ICU stays" retry={retry}/>
        {stays.state === 'error' && stays.data.length > 0 && <p className="mb-3 text-xs text-amber-800">Showing the last loaded stay data.</p>}
        {stays.state === 'ready' && listedStays.length === 0 && (selectedUnitIdForDisplay !== '' || canShowUnfilteredStays) && <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">No current ICU stays are listed for this unit.</div>}
        {listedStays.length > 0 && <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[700px] border-collapse text-left text-sm">
              <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500"><th className="pb-3 pr-4 font-semibold">Stay</th><th className="pb-3 pr-4 font-semibold">Patient</th><th className="pb-3 pr-4 font-semibold">Bed</th><th className="pb-3 pr-4 font-semibold">Acuity</th><th className="pb-3 pr-4 font-semibold">Admitted</th><th className="pb-3 font-semibold">Status</th></tr></thead>
              <tbody>{listedStays.map((stay) => {
                const matchedBed = stay.icuBedId ? bedById.get(stay.icuBedId) : undefined;
                const selected = selectedStayId === stay.id;
                return <tr className={`border-b border-slate-100 last:border-0 ${selected ? 'bg-blue-50/70' : ''}`} key={stay.id} aria-selected={selected}>
                  <td className="py-3 pr-4 font-semibold text-slate-900"><button type="button" className={`rounded px-1 py-0.5 text-left hover:text-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-600 ${selected ? 'bg-blue-50 text-blue-900' : ''}`} aria-pressed={selected} disabled={mutationPending} onClick={() => selectStay(stay.id)}>{stay.stayNumber ?? stay.id}{selected && <span className="ml-2 text-xs font-medium text-blue-700">Selected</span>}</button></td>
                  <td className="max-w-48 py-3 pr-4 text-slate-700"><strong className="block text-slate-900">{stay.patientName || 'Patient'}</strong><span className="text-xs text-slate-500">{stay.medicalRecordNumber || 'No MRN'}</span></td>
                  <td className="py-3 pr-4 text-slate-700">{stay.bedNumber ?? matchedBed?.bedNumber ?? (stay.icuBedId ? 'Assigned' : 'Not assigned')}</td>
                  <td className="py-3 pr-4 text-slate-700">{stay.acuityLevel ? humanize(stay.acuityLevel) : 'Not recorded'}</td>
                  <td className="py-3 pr-4 text-slate-700">{dateTime(stay.admissionDatetime)}</td>
                  <td className="py-3"><span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">{humanize(stay.status)}</span></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <ul className="space-y-3 md:hidden">{listedStays.map((stay) => {
            const matchedBed = stay.icuBedId ? bedById.get(stay.icuBedId) : undefined;
            const selected = selectedStayId === stay.id;
            return <li className="rounded-lg border border-slate-200 p-4" key={stay.id}>
              <button type="button" className={`w-full rounded text-left focus:outline-none focus:ring-2 focus:ring-blue-600 ${selected ? 'ring-2 ring-blue-600 ring-offset-2' : ''}`} aria-pressed={selected} disabled={mutationPending} onClick={() => selectStay(stay.id)}>
                <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="break-all text-sm font-semibold text-slate-900">{stay.stayNumber ?? stay.id}{selected && <span className="ml-2 text-xs font-medium text-blue-700">Selected</span>}</h3><span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">{humanize(stay.status)}</span></div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs"><div><dt className="text-slate-500">Patient</dt><dd className="mt-0.5 font-medium text-slate-800">{stay.patientName || stay.medicalRecordNumber || 'Not returned'}</dd></div><div><dt className="text-slate-500">Bed</dt><dd className="mt-0.5 font-medium text-slate-800">{stay.bedNumber ?? matchedBed?.bedNumber ?? (stay.icuBedId ? 'Assigned' : 'Not assigned')}</dd></div><div><dt className="text-slate-500">Acuity</dt><dd className="mt-0.5 font-medium text-slate-800">{stay.acuityLevel ? humanize(stay.acuityLevel) : 'Not recorded'}</dd></div><div><dt className="text-slate-500">Admitted</dt><dd className="mt-0.5 font-medium text-slate-800">{dateTime(stay.admissionDatetime)}</dd></div></dl>
              </button>
            </li>;
          })}</ul>
        </>}
      </Panel>}

      {canReadStays && <Panel title="Selected ICU stay" description="Patient identity, hospital admission, ICU stay, and current placement" right={selectedStay && <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800">{humanize(selectedStay.status)}</span>}>
        <RevealMarker openKey={selectedStayId}/>{!selectedStayId && <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-7 text-center text-sm text-slate-600">Select a current ICU stay from the list to review its patient and placement details.</div>}
        {selectedStayId && selectedStayLoading && <div className="rounded-lg border border-slate-100 bg-slate-50 px-4 py-6 text-sm text-slate-500" role="status">Loading the selected ICU stay…</div>}
        {selectedStayId && selectedStayError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert"><p>{selectedStayError}</p><button className="mt-2 font-semibold underline underline-offset-2" type="button" onClick={() => setDetailRetryKey((value) => value + 1)}>Reload stay details</button></div>}
        {selectedStay && <>
          <nav className="mb-4 flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-1" aria-label="Selected ICU stay sections">
            {stayTabs.map((tab) => <button key={tab.id} type="button" onClick={() => setSelectedStayTab(tab.id)} aria-current={activeStayTab === tab.id ? 'page' : undefined} className={`min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold ${activeStayTab === tab.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-white'}`}>{tab.id}</button>)}
          </nav>
          {activeStayTab === 'Overview' && <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Patient</p>
              <p className="mt-1 text-lg font-semibold text-slate-950">{selectedStay.patientName || listedStays.find((item) => item.id === selectedStay.id)?.patientName || 'Patient'}</p>
              <p className="mt-1 break-all text-sm text-slate-600">{selectedStay.patientName || selectedStay.medicalRecordNumber || 'Patient'}</p>
              <p className="mt-0.5 text-xs text-slate-500">MRN not returned by the ICU stay API</p>
            </div>
            <span className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${selectedStay.status === 'active' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>{humanize(selectedStay.status)}</span>
          </div>

          <section className="py-4">
            <h3 className="text-sm font-semibold text-slate-900">Patient and stay</h3>
            <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
              <div><dt className="text-xs font-medium text-slate-500">ICU stay</dt><dd className="mt-1 break-all text-sm font-medium text-slate-900">{selectedStay.stayNumber ?? selectedStay.id}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Shared hospital admission</dt><dd className="mt-1 break-all text-sm font-medium text-slate-900">{selectedStay.admissionId ? <RecordLink kind="admission" id={selectedStay.admissionId}>{selectedStay.admissionNumber ?? 'Open admission'}</RecordLink> : 'Not linked'}</dd><p className="mt-0.5 text-xs text-slate-500">Separate from this ICU stay</p></div>
              <div><dt className="text-xs font-medium text-slate-500">ICU unit</dt><dd className="mt-1 text-sm font-medium text-slate-900">{selectedStay.unitName ?? unitById.get(selectedStay.icuUnitId ?? '')?.name ?? selectedStay.icuUnitId ?? 'Not returned'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Current ICU bed</dt><dd className="mt-1 text-sm font-medium text-slate-900">{selectedStay.icuBedId ? selectedStay.bedNumber ? `Bed ${selectedStay.bedNumber}` : `Bed ID ${selectedStay.icuBedId}` : 'Not assigned'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">ICU admission time</dt><dd className="mt-1 text-sm font-medium text-slate-900">{dateTime(selectedStay.admissionDatetime)}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Admission source</dt><dd className="mt-1 text-sm font-medium text-slate-900">{selectedStay.admissionSource ? humanize(selectedStay.admissionSource) : 'Not returned'}</dd></div>
              <div className="sm:col-span-2 xl:col-span-3"><dt className="text-xs font-medium text-slate-500">Admission reason</dt><dd className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{selectedStay.admissionReason ?? 'Not returned'}</dd></div>
              <div className="sm:col-span-2 xl:col-span-3"><dt className="text-xs font-medium text-slate-500">Primary diagnosis</dt><dd className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{selectedStay.primaryDiagnosis ?? 'Not returned'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Acuity</dt><dd className="mt-1 text-sm font-medium text-slate-900">{selectedStay.acuityLevel ? humanize(selectedStay.acuityLevel) : 'Not returned'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Attending staff ID</dt><dd className="mt-1 break-all text-sm font-medium text-slate-900">{selectedStay.attendingStaffId ?? 'Not returned'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Admitting staff ID</dt><dd className="mt-1 break-all text-sm font-medium text-slate-900">{selectedStay.admittingStaffId ?? 'Not returned'}</dd></div>
              {selectedStay.createdAt && <div><dt className="text-xs font-medium text-slate-500">Stay record created</dt><dd className="mt-1 text-sm font-medium text-slate-900">{dateTime(selectedStay.createdAt)}</dd></div>}
              {selectedStay.updatedAt && <div><dt className="text-xs font-medium text-slate-500">Stay record updated</dt><dd className="mt-1 text-sm font-medium text-slate-900">{dateTime(selectedStay.updatedAt)}</dd></div>}
            </dl>
          </section>

          <section className="border-t border-slate-100 py-4">
            <h3 className="text-sm font-semibold text-slate-900">Current placement</h3>
            <dl className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
              <div><dt className="text-xs font-medium text-slate-500">ICU unit</dt><dd className="mt-1 text-sm font-medium text-slate-900">{selectedStay.unitName ?? unitById.get(selectedStay.icuUnitId ?? '')?.name ?? selectedStay.icuUnitId ?? 'Not returned'}</dd></div>
              <div><dt className="text-xs font-medium text-slate-500">Current ICU bed</dt><dd className="mt-1 text-sm font-medium text-slate-900">{selectedStay.icuBedId ? selectedStay.bedNumber ?? selectedStay.icuBedId : 'No ICU bed assigned'}</dd></div>
              {selectedStay.icuBedId && beds.data.find((bed) => bed.id === selectedStay.icuBedId) && <>
                <div><dt className="text-xs font-medium text-slate-500">Bed status</dt><dd className="mt-1 text-sm font-medium text-slate-900">{humanize(beds.data.find((bed) => bed.id === selectedStay.icuBedId)?.status)}</dd></div>
                <div><dt className="text-xs font-medium text-slate-500">ICU bed active</dt><dd className="mt-1 text-sm font-medium text-slate-900">{beds.data.find((bed) => bed.id === selectedStay.icuBedId)?.isActive === true ? 'Yes' : 'No'}</dd></div>
                <div><dt className="text-xs font-medium text-slate-500">Physical bed</dt><dd className="mt-1 text-sm font-medium text-slate-900">{beds.data.find((bed) => bed.id === selectedStay.icuBedId)?.physicalActive === true ? 'Active' : 'Inactive'}</dd></div>
              </>}
            </dl>
          </section>

          {mutationFeedback && <div className={`mb-4 rounded-lg border px-4 py-3 text-sm ${mutationFeedback.tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : mutationFeedback.tone === 'conflict' ? 'border-amber-300 bg-amber-50 text-amber-950' : mutationFeedback.tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`} role={mutationFeedback.tone === 'error' || mutationFeedback.tone === 'conflict' ? 'alert' : 'status'}>{mutationFeedback.message}</div>}

          <section className="border-t border-slate-100 pt-4">
            <h3 className="text-sm font-semibold text-slate-900">Lifecycle actions</h3>
            {!canUpdateStay && <p className="mt-2 text-sm text-slate-600">Your role can view this ICU stay but cannot update it.</p>}
            {canUpdateStay && selectedStayGeneralActions.length === 0 && <p className="mt-2 text-sm text-slate-600">No general lifecycle action is available here. Discharge and linked transfer actions are on the Transfer / Discharge tab.</p>}
            {canUpdateStay && selectedStay.status === 'awaiting_admission' && !selectedStay.admissionId && <p className="mt-2 text-sm text-amber-800">A shared hospital admission link is required before this stay can be admitted.</p>}
            {canUpdateStay && <div className="mt-3 flex flex-wrap gap-2">{selectedStayGeneralActions.map((option) => <button key={option.action} type="button" disabled={mutationPending || selectedStay.version === null} onClick={() => { setActiveLifecycleAction(option.action); setLifecycleFields({ reason: '', destination: '', transferId: '' }); setMutationFeedback(null); }} className={`min-h-10 rounded-lg border px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${activeLifecycleAction === option.action ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{option.label}</button>)}</div>}
            {canUpdateStay && activeLifecycleAction && selectedStayGeneralActions.some((option) => option.action === activeLifecycleAction) && <form className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:max-w-2xl" onSubmit={(event) => void submitLifecycleAction(event)}>
              {activeLifecycleAction === 'cancel' && <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Reason <span className="text-rose-700">*</span></span><textarea required maxLength={2000} rows={2} value={lifecycleFields.reason} onChange={(event) => setLifecycleFields((previous) => ({ ...previous, reason: event.target.value }))} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/></label>}
              <p className="text-xs text-slate-500">Submitting with ICU stay version {selectedStay.version ?? 'unavailable'}. The server checks the lifecycle transition and version.</p>
              <div className="flex flex-wrap gap-2"><button type="submit" disabled={mutationPending || selectedStay.version === null} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60">{mutationPending ? 'Saving…' : `Confirm ${selectedStayLifecycleActions.find((option) => option.action === activeLifecycleAction)?.label ?? 'action'}`}</button><button type="button" disabled={mutationPending} onClick={() => setActiveLifecycleAction(null)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 btn-tone btn-danger">Cancel</button></div>
            </form>}
          </section>

          <section className="mt-4 border-t border-slate-100 pt-4">
            <h3 className="text-sm font-semibold text-slate-900">ICU bed assignment</h3>
            {selectedStay.icuBedId ? <p className="mt-2 text-sm text-slate-700">Current assignment: <span className="font-semibold">{selectedStay.bedNumber ?? selectedStay.icuBedId}</span></p> : <p className="mt-2 text-sm text-slate-600">This ICU stay has no current bed assignment.</p>}
            {!canReadUnitsAndBeds && <p className="mt-2 text-sm text-amber-800">You cannot see ICU beds.</p>}
            {canReadUnitsAndBeds && !canUpdateStay && <p className="mt-2 text-sm text-slate-600">Only ICU staff can assign beds.</p>}
            {canUpdateStay && selectedStay.version === null && <p className="mt-2 text-sm text-amber-800">A stay version was not returned, so bed actions are unavailable. Reload the stay details.</p>}
            {canUpdateStay && !bedActionStatuses.has(selectedStay.status ?? '') && <p className="mt-2 text-sm text-slate-600">Bed changes are unavailable for a terminal or unrecognized ICU stay status.</p>}
            {canReadUnitsAndBeds && beds.state === 'loading' && <p className="mt-2 text-sm text-slate-500" role="status">Loading current bed availability…</p>}
            {canReadUnitsAndBeds && beds.state === 'error' && <p className="mt-2 text-sm text-rose-800" role="alert">{beds.error || 'ICU bed availability could not be loaded.'}</p>}
            {bedActionsAllowed && <div className="mt-3 grid gap-4 lg:grid-cols-2">
              {canReadUnitsAndBeds && beds.state === 'ready' && <>
              <form className="grid content-start gap-3 rounded-lg border border-slate-200 p-4" onSubmit={(event) => void submitBedAssignment(event)}>
                <label className="grid gap-1 text-xs font-medium text-slate-700"><span>{selectedStay.icuBedId ? 'Transfer to available ICU bed' : 'Assign available ICU bed'}</span><select required value={selectedBedId} onChange={(event) => setSelectedBedId(event.target.value)} disabled={mutationPending || availableBedsForStay.length === 0} className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50"><option value="">{availableBedsForStay.length ? 'Choose a bed' : 'No available beds in this facility'}</option>{availableBedsForStay.map((bed) => <option key={bed.id} value={bed.id}>{[unitById.get(bed.icuUnitId ?? '')?.name, bed.bedNumber ? `Bed ${bed.bedNumber}` : bed.id, bed.bedType ? humanize(bed.bedType) : null].filter(Boolean).join(' · ')}</option>)}</select></label>
                <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Reason (optional)</span><input maxLength={2000} value={bedAssignmentReason} onChange={(event) => setBedAssignmentReason(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/></label>
                <p className="text-xs text-slate-500">Choices require ICU status available, active overlay, active physical bed, and operational status available.</p>
                <button type="submit" disabled={mutationPending || !selectedBedId || selectedStay.version === null} className="min-h-10 w-fit rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{mutationPending ? 'Saving…' : selectedStay.icuBedId ? 'Transfer bed assignment' : 'Assign bed'}</button>
              </form>
              </>}
              {selectedStay.icuBedId && <form className="grid content-start gap-3 rounded-lg border border-slate-200 p-4" onSubmit={(event) => void submitBedRelease(event)}><label className="grid gap-1 text-xs font-medium text-slate-700"><span>Release reason <span className="text-rose-700">*</span></span><textarea required maxLength={2000} rows={2} value={bedReleaseReason} onChange={(event) => setBedReleaseReason(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/></label><p className="text-xs text-slate-500">The current assignment will be released and the ICU bed marked available by the server.</p><button type="submit" disabled={mutationPending || selectedStay.version === null} className="min-h-10 w-fit rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60 btn-tone btn-confirm">{mutationPending ? 'Saving…' : 'Release bed'}</button></form>}
            </div>}
            {canReadUnitsAndBeds && beds.state === 'ready' && bedActionsAllowed && availableBedsForStay.length === 0 && !selectedStay.icuBedId && <p className="mt-3 text-sm text-slate-600">No available ICU beds meet the required unit, overlay, physical, and operational conditions.</p>}
          </section>
          </>}
          {activeStayTab === 'Transfer / Discharge' && <div className="space-y-4">
            <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-slate-900">ICU transfer and discharge</h3>
              <dl className="mt-3 grid gap-3 sm:grid-cols-2"><div><dt className="text-xs font-medium text-slate-500">Current ICU stay state</dt><dd className="mt-1 text-sm font-semibold text-slate-900">{selectedStay.status ? humanize(selectedStay.status) : 'Not returned'} · version {selectedStay.version ?? 'unavailable'}</dd></div><div><dt className="text-xs font-medium text-slate-500">Shared hospital admission</dt><dd className="mt-1 break-all text-sm font-medium text-slate-900">{selectedStay.admissionId ? <RecordLink kind="admission" id={selectedStay.admissionId}>{selectedStay.admissionNumber ?? 'Open admission'}</RecordLink> : 'Not linked'}</dd><p className="mt-0.5 text-xs text-slate-500">ICU discharge does not discharge or otherwise change the shared hospital admission.</p></div></dl>
              {!canUpdateStay && <p className="mt-3 text-sm text-slate-600">Your role can review this stay but cannot request discharge, complete discharge, or close ICU placement after a shared transfer.</p>}
              {canUpdateStay && selectedStay.version === null && <p className="mt-3 text-sm text-amber-800">The current stay version is unavailable. Refresh before attempting a disposition action.</p>}
              {canUpdateStay && selectedStayDispositionActions.length === 0 && <p className="mt-3 text-sm text-slate-600">No discharge or linked transfer action is available for this ICU stay state.</p>}
              {canUpdateStay && <div className="mt-3 flex flex-wrap gap-2">{selectedStayDispositionActions.map((option) => <button key={option.action} type="button" disabled={mutationPending || selectedStay.version === null} onClick={() => { setActiveLifecycleAction(option.action); setLifecycleFields({ reason: '', destination: '', transferId: '' }); setMutationFeedback(null); }} className={`min-h-10 rounded-lg border px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${activeLifecycleAction === option.action ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{option.label}</button>)}</div>}
              {canUpdateStay && activeLifecycleAction && selectedStayDispositionActions.some((option) => option.action === activeLifecycleAction) && <form className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:max-w-2xl" onSubmit={(event) => void submitLifecycleAction(event)}>
                {(activeLifecycleAction === 'transfer-out' || activeLifecycleAction === 'discharge') && <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Reason <span className="text-rose-700">*</span></span><textarea required maxLength={2000} value={lifecycleFields.reason} onChange={(event) => setLifecycleFields((previous) => ({ ...previous, reason: event.target.value }))} rows={2} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/></label>}
                {(activeLifecycleAction === 'transfer-out' || activeLifecycleAction === 'discharge') && <label className="grid gap-1 text-xs font-medium text-slate-700"><span>{activeLifecycleAction === 'transfer-out' ? 'Destination from linked shared transfer' : 'ICU discharge destination'} <span className="text-rose-700">*</span></span><input required maxLength={100} value={lifecycleFields.destination} onChange={(event) => setLifecycleFields((previous) => ({ ...previous, destination: event.target.value }))} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/>{activeLifecycleAction === 'transfer-out' && <span className="font-normal text-slate-500">Enter the exact facility, department, location, bed ID, or external destination name recorded on the completed transfer.</span>}</label>}
                {activeLifecycleAction === 'transfer-out' && <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Completed shared patient transfer ID <span className="text-rose-700">*</span></span><input required value={lifecycleFields.transferId} onChange={(event) => setLifecycleFields((previous) => ({ ...previous, transferId: event.target.value }))} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/><span className="font-normal text-slate-500">The shared transfer must already be completed. This ICU action runs separately; if it fails, ICU placement remains open until the ICU action succeeds.</span></label>}
                <p className="text-xs text-slate-500">Submitting with ICU stay version {selectedStay.version ?? 'unavailable'}. The server checks the lifecycle transition and version.</p>
                <div className="flex flex-wrap gap-2"><button type="submit" disabled={mutationPending || selectedStay.version === null} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60">{mutationPending ? 'Saving…' : `Confirm ${selectedStayDispositionActions.find((option) => option.action === activeLifecycleAction)?.label ?? 'action'}`}</button><button type="button" disabled={mutationPending} onClick={() => setActiveLifecycleAction(null)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60 btn-tone btn-danger">Cancel</button></div>
              </form>}
              {mutationFeedback && <p className={`mt-4 rounded-lg border px-4 py-3 text-sm ${mutationFeedback.tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : mutationFeedback.tone === 'conflict' ? 'border-amber-300 bg-amber-50 text-amber-950' : mutationFeedback.tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`} role={mutationFeedback.tone === 'error' || mutationFeedback.tone === 'conflict' ? 'alert' : 'status'}>{mutationFeedback.message}</p>}
            </section>
            <section className="grid gap-3 sm:grid-cols-2">
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Death completion is unavailable here because the repository has no authoritative shared patient-death workflow. This workspace will not mark the shared patient deceased.</p>
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Theatre transfer is unavailable because no ICU bed-hold, temporary-transfer, or return-to-ICU workflow exists.</p>
            </section>
            <DischargeSummarySection key={selectedStay.id} token={token} stayId={selectedStay.id} status={selectedStay.status} canRead={canReadDischargeSummaries} canCreate={canCreateDischargeSummaries} onConflict={refreshSelectedRecords} />
          </div>}
          {activeStayTab === 'Monitoring' && <MonitoringSection key={selectedStay.id} token={token} stayId={selectedStay.id} canRead={canReadMonitoring} canCreate={canCreateMonitoring} onConflict={refreshSelectedRecords} />}
          {activeStayTab === 'Assessments' && <AssessmentsSection key={selectedStay.id} token={token} stayId={selectedStay.id} canRead={canReadAssessments} canCreate={canCreateAssessments} canUpdate={canUpdateAssessments} onConflict={refreshSelectedRecords} />}
          {activeStayTab === 'Fluids' && <FluidSection key={selectedStay.id} token={token} stayId={selectedStay.id} canRead={canReadFluids} canCreate={canCreateFluids} onConflict={refreshStayAfterClinicalConflict} />}
          {activeStayTab === 'Rounds' && <RoundsSection key={selectedStay.id} token={token} stayId={selectedStay.id} canRead={canReadRounds} canCreate={canCreateRounds} onConflict={refreshSelectedRecords} />}
          {activeStayTab === 'Clinical Events' && <ClinicalEventsSection key={selectedStay.id} token={token} stayId={selectedStay.id} canRead={canReadClinicalEvents} canCreate={canCreateClinicalEvents} onConflict={refreshSelectedRecords} />}
          {activeStayTab === 'Handovers' && <HandoversSection key={selectedStay.id} token={token} stayId={selectedStay.id} canRead={canReadHandovers} canCreate={canCreateHandovers} canAcknowledge={canAcknowledgeHandovers} onConflict={refreshSelectedRecords} />}
          {activeStayTab === 'Ventilators / Devices' && <VentilatorsSection key={selectedStay.id} token={token} stay={selectedStay} canRead={canReadVentilators} canManage={canManageVentilators} canCreateRecords={canCreateVentilatorRecords} onConflict={refreshSelectedRecords} />}
        </>}
      </Panel>}

      {units.state === 'restricted' && beds.state === 'restricted' && stays.state === 'restricted' && <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">Your current role does not have read access to ICU units, beds, or stays.</div>}
      {!canReadUnitsAndBeds && !canReadStays && units.state !== 'restricted' && <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">Your current role does not have ICU read access.</div>}
    </DsPage>
  );
}
