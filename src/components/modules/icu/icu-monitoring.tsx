'use client';

// ICU monitoring (hand test notes 53 and 54): latest values as coloured cards, a grouped form with the unit
// next to each box, no future time, no impossible values, and a red check step for dangerous values.
// Limits and colours come from lib/vitals, the same as everywhere else in the HMS.
import { useEffect, useRef, useState } from 'react';
import { DateTimeField } from '@/components/ui/date-field';
import { formatDateTime, nowLocalInput } from '@/lib/dates';
import { humanizeLabel } from '@/lib/labels';
import { bloodPressureProblem, icuFlag, icuLimits, icuValueProblem } from '@/lib/vitals';
import { createIcuMonitoringRecord, getIcuStayMonitoringRecords, IcuApiError, type IcuMonitoringRecord } from './icu-api';

type NumberField = 'heartRate' | 'respiratoryRate' | 'systolicBp' | 'diastolicBp' | 'meanArterialPressure' | 'oxygenSaturation' | 'temperature' | 'glucose' | 'painScore' | 'oxygenFlow';
const LABEL: Record<NumberField, string> = { heartRate: 'Heart rate', systolicBp: 'Systolic blood pressure', diastolicBp: 'Diastolic blood pressure', meanArterialPressure: 'Mean arterial pressure', temperature: 'Temperature', glucose: 'Glucose', respiratoryRate: 'Respiratory rate', oxygenSaturation: 'Oxygen saturation', oxygenFlow: 'Oxygen flow', painScore: 'Pain score' };
const VITAL_FIELDS: NumberField[] = ['heartRate', 'systolicBp', 'diastolicBp', 'meanArterialPressure', 'temperature', 'glucose'];
const OXYGEN_FIELDS: NumberField[] = ['respiratoryRate', 'oxygenSaturation', 'oxygenFlow'];
const ALL_NUMBERS = Object.keys(LABEL) as NumberField[];
const OXYGEN_SUPPORT = ['Room air', 'Nasal cannula', 'Face mask', 'Non-rebreather mask', 'High-flow nasal oxygen', 'CPAP', 'BiPAP', 'Ventilator'];
const CONSCIOUSNESS = ['Alert', 'Responds to voice', 'Responds to pain', 'Unresponsive', 'Sedated'];
const NOTES = [['neurologicalStatus', 'Neurological notes'], ['respiratoryStatus', 'Breathing notes'], ['cardiovascularStatus', 'Heart and circulation notes'], ['otherFindings', 'Other findings']] as const;
const unitOf = (field: NumberField) => icuLimits(field)?.unit ?? '';
const LEGACY = 'legacy-observation-v1:';

type Values = Record<string, string>;
const emptyValues = (): Values => ({ recordedAt: nowLocalInput(), source: 'manual', timeTouched: '' });
const box = 'min-h-12 w-full rounded-xl border bg-white px-3 text-base font-normal text-slate-950 outline-none focus:ring-2 focus:ring-emerald-100';

function Choice({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  const all = value && !options.includes(value) ? [value, ...options] : options;
  return <label className="grid gap-1.5 text-sm font-semibold text-slate-800">{label}<select className={`${box} border-slate-300`} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Not recorded</option>{all.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>;
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return <fieldset className="rounded-2xl border border-slate-200 p-4 sm:p-5"><legend className="px-2 text-base font-bold text-slate-950">{title}</legend><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div></fieldset>;
}

const CARD = { normal: 'border-emerald-200', warn: 'border-amber-300 bg-amber-50', danger: 'border-rose-300 bg-rose-50', plain: 'border-slate-200' } as const;
const CARD_BAR = { normal: 'bg-emerald-700', warn: 'bg-amber-500', danger: 'bg-rose-700', plain: 'bg-slate-400' } as const;
function VitalCard({ label, value, unit, flags }: { label: string; value: string; unit: string; flags: ReturnType<typeof icuFlag>[] }) {
  const worst = flags.find((f) => f?.critical) ?? flags.find(Boolean) ?? null;
  const tone = worst ? (worst.critical ? 'danger' : 'warn') : flags.length ? 'normal' : 'plain';
  return <li className={`relative overflow-hidden rounded-2xl border bg-white p-4 pl-6 ${CARD[tone]}`} data-vital-tone={tone}>
    <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${CARD_BAR[tone]}`} />
    <p className="text-sm font-semibold text-slate-700">{label}</p>
    <p className="mt-1 text-3xl font-bold leading-none tracking-tight text-slate-950">{value} <span className="text-base font-semibold text-slate-700">{unit}</span></p>
    <p className={`mt-2 text-sm font-semibold ${tone === 'danger' ? 'text-rose-800' : tone === 'warn' ? 'text-amber-900' : 'text-slate-600'}`}>{worst ? `${worst.label} (${worst.range})` : flags.length ? 'Normal' : ' '}</p>
  </li>;
}

/** One card per measure, each with its own newest value (a later record may hold only some of them). */
function LatestCards({ records }: { records: IcuMonitoringRecord[] }) {
  const replaced = new Set(records.map((r) => r.supersedesId).filter(Boolean));
  const current = records.filter((r) => !replaced.has(r.id));
  const newest = (field: NumberField) => current.find((r) => r[field] !== null && r[field] !== undefined)?.[field];
  const bp = current.find((r) => r.systolicBp !== null && r.diastolicBp !== null);
  const cards = [
    ...(bp ? [<VitalCard key="bp" label="Blood pressure" value={`${bp.systolicBp}/${bp.diastolicBp}`} unit="mmHg" flags={[icuFlag('systolicBp', bp.systolicBp), icuFlag('diastolicBp', bp.diastolicBp)]} />] : []),
    ...(['heartRate', 'oxygenSaturation', 'temperature', 'respiratoryRate', 'glucose', 'meanArterialPressure', 'painScore'] as NumberField[]).flatMap((f) => { const v = newest(f); return v === undefined || v === null ? [] : [<VitalCard key={f} label={LABEL[f]} value={String(v)} unit={unitOf(f)} flags={f === 'meanArterialPressure' ? [] : [icuFlag(f, v)]} />]; }),
  ];
  return cards.length ? <ul aria-label="Latest values" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards}</ul> : null;
}

export function MonitoringSection({ token, stayId, canRead, canCreate, onConflict }: { token: string; stayId: string; canRead: boolean; canCreate: boolean; onConflict: (stayId: string) => Promise<unknown> }) {
  const [records, setRecords] = useState<IcuMonitoringRecord[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState(false);
  const [correcting, setCorrecting] = useState<IcuMonitoringRecord | null>(null);
  const [values, setValues] = useState<Values>(emptyValues);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [danger, setDanger] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    void getIcuStayMonitoringRecords(token, stayId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) { setRecords(data); setState('ready'); } })
      .catch((cause) => { if (!controller.signal.aborted) { setState('error'); setLoadError(cause instanceof Error ? cause.message : 'Monitoring records could not be loaded.'); } });
    return () => controller.abort();
  }, [canRead, reload, stayId, token]);

  const set = (key: string, value: string) => { setValues((c) => ({ ...c, [key]: value })); setErrors((c) => (c[key] ? { ...c, [key]: '' } : c)); setDanger(null); };
  function start(record: IcuMonitoringRecord | null) {
    const next = emptyValues();
    if (record) {
      for (const f of ALL_NUMBERS) if (record[f] !== null && record[f] !== undefined) next[f] = String(record[f]);
      for (const f of ['consciousnessLevel', 'oxygenSupport', ...NOTES.map(([k]) => k)] as const) { const v = record[f]; if (v && !v.startsWith(LEGACY)) next[f] = v; }
      if (record.recordedAt) { const d = new Date(record.recordedAt); if (d.valueOf() <= Date.now()) next.recordedAt = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); }
    }
    setCorrecting(record); setValues(next); setErrors({}); setDanger(null); setMessage(null); setOpen(true);
  }
  const close = () => { setOpen(false); setCorrecting(null); setDanger(null); setErrors({}); };

  function check(): Record<string, string> {
    const found: Record<string, string> = {};
    for (const f of ALL_NUMBERS) { const p = icuValueProblem(f, values[f]); if (p) found[f] = p; }
    const bp = bloodPressureProblem(values.systolicBp, values.diastolicBp);
    if (bp && !found.systolicBp && !found.diastolicBp) found[values.systolicBp ? 'diastolicBp' : 'systolicBp'] = bp;
    if (!values.recordedAt) found.recordedAt = 'Enter the time.';
    else if (new Date(values.recordedAt).valueOf() > Date.now() + 60_000) found.recordedAt = 'The time cannot be in the future.';
    if (correcting && !values.correctionReason?.trim()) found.correctionReason = 'Write why this record is corrected.';
    if (!Object.keys(found).length && ![...ALL_NUMBERS, 'consciousnessLevel', 'oxygenSupport', ...NOTES.map(([k]) => k)].some((f) => values[f]?.trim())) found.form = 'Enter at least one value.';
    return found;
  }
  function submit(event: React.FormEvent) {
    event.preventDefault();
    const found = check(); setErrors(found);
    const first = Object.keys(found)[0];
    if (first) { document.getElementById(`icu-${first}`)?.focus(); return; }
    const risky = ALL_NUMBERS.flatMap((f) => { const flag = icuFlag(f, values[f]); return flag?.critical ? [`${LABEL[f]} ${values[f]} ${unitOf(f)}: ${flag.label.toLowerCase()} (${flag.range})`] : []; });
    if (risky.length) { setDanger(risky); return; }
    void save();
  }
  async function save() {
    if (!canCreate || busyRef.current) return;
    busyRef.current = true; setBusy(true); setMessage(null);
    const body: Record<string, unknown> = { source: values.source || 'manual', recordedAt: (values.timeTouched || correcting ? new Date(values.recordedAt) : new Date()).toISOString() }; // left as it was: the moment of saving
    for (const f of ALL_NUMBERS) if (values[f]?.trim()) body[f] = Number(values[f]);
    for (const f of ['consciousnessLevel', 'oxygenSupport', ...NOTES.map(([k]) => k)]) if (values[f]?.trim()) body[f] = values[f].trim();
    if (values.oxygenFlow?.trim()) body.oxygenUnit = 'L/min';
    if (correcting) { body.supersedesId = correcting.id; body.correctionReason = values.correctionReason.trim(); }
    try {
      await createIcuMonitoringRecord(token, stayId, body);
      setMessage({ tone: 'ok', text: correcting ? 'Correction saved. The first record is kept.' : 'Monitoring record saved.' });
      close(); setReload((n) => n + 1);
    } catch (cause) {
      setDanger(null);
      if (cause instanceof IcuApiError && cause.status === 409) { setMessage({ tone: 'error', text: 'This stay changed while you were working. Check the latest records and save again.' }); setReload((n) => n + 1); await onConflict(stayId); }
      else setMessage({ tone: 'error', text: cause instanceof Error ? cause.message : 'The record could not be saved.' });
    } finally { busyRef.current = false; setBusy(false); }
  }

  const number = (field: NumberField) => {
    const problem = errors[field] || (values[field] ? icuValueProblem(field, values[field]) : null);
    const flag = problem ? null : icuFlag(field, values[field]);
    const limit = icuLimits(field);
    return <div key={field} className="min-w-0"><label htmlFor={`icu-${field}`} className="mb-1.5 block text-sm font-semibold text-slate-800">{LABEL[field]}</label>
      <div className="relative"><input id={`icu-${field}`} inputMode="decimal" autoComplete="off" value={values[field] ?? ''} aria-invalid={Boolean(problem)} aria-describedby={`icu-${field}-note`} onChange={(e) => set(field, e.target.value.replace(',', '.').replace(/[^\d.]/g, ''))}
        className={`${box} pr-24 ${problem ? 'border-rose-600' : flag?.critical ? 'border-rose-600 bg-rose-50' : flag ? 'border-amber-500 bg-amber-50' : 'border-slate-300'}`} />
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-sm font-semibold text-slate-600">{unitOf(field)}</span></div>
      <p id={`icu-${field}-note`} className={`mt-1 text-sm ${problem || flag?.critical ? 'font-semibold text-rose-800' : flag ? 'font-semibold text-amber-900' : 'text-slate-600'}`}>{problem || (flag ? `${flag.label}: ${flag.range}` : limit ? `${limit.min} to ${limit.max}` : '')}</p></div>;
  };

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-lg font-bold text-slate-950">Latest values</h3><p className="text-sm text-slate-700">{!canRead ? 'You cannot see earlier records.' : records[0] ? `Last record ${formatDateTime(records[0].recordedAt)}` : state === 'loading' ? 'Loading…' : 'Nothing recorded yet.'}</p></div>
      <div className="flex gap-2">{canRead && <button type="button" onClick={() => setReload((n) => n + 1)} className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">Refresh</button>}
        {canCreate && !open && <button type="button" onClick={() => start(null)} className="min-h-11 rounded-xl bg-emerald-800 px-5 text-sm font-bold text-white hover:bg-emerald-900">Add monitoring record</button>}</div>
    </div>
    {message && <p role={message.tone === 'ok' ? 'status' : 'alert'} className={`rounded-xl px-4 py-3 text-sm font-semibold ${message.tone === 'ok' ? 'bg-emerald-50 text-emerald-950' : 'bg-rose-50 text-rose-900'}`}>{message.text}</p>}
    {canRead && <LatestCards records={records} />}

    {open && canCreate && <form noValidate onSubmit={submit} aria-label={correcting ? 'Correct monitoring record' : 'New monitoring record'} className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div><p className="mb-1.5 text-sm font-semibold text-slate-800">Time of the readings</p><DateTimeField id="icu-recordedAt" aria-label="Time of the readings" value={values.recordedAt} max={nowLocalInput()} onChange={(v) => { set('recordedAt', v); set('timeTouched', 'yes'); }} />{errors.recordedAt && <p role="alert" className="mt-1 text-sm font-semibold text-rose-800">{errors.recordedAt}</p>}</div>
        <label className="grid content-start gap-1.5 text-sm font-semibold text-slate-800">Read by<select className={`${box} border-slate-300`} value={values.source} onChange={(e) => set('source', e.target.value)}><option value="manual">Nurse or doctor</option><option value="device">Monitor</option><option value="import">Import</option></select></label>
      </div>
      <div className="space-y-4 [&>fieldset]:bg-white">
        <Group title="Vital signs">{VITAL_FIELDS.map(number)}</Group>
        <Group title="Breathing and oxygen">{OXYGEN_FIELDS.map(number)}<Choice label="Oxygen support" value={values.oxygenSupport ?? ''} options={OXYGEN_SUPPORT} onChange={(v) => set('oxygenSupport', v)} /></Group>
        <Group title="Neurological and pain"><Choice label="Consciousness" value={values.consciousnessLevel ?? ''} options={CONSCIOUSNESS} onChange={(v) => set('consciousnessLevel', v)} />{number('painScore')}</Group>
        <Group title="Notes">{NOTES.map(([key, label]) => <label key={key} className="grid gap-1.5 text-sm font-semibold text-slate-800 xl:col-span-1">{label}<textarea rows={2} maxLength={5000} className={`${box} border-slate-300 py-2`} value={values[key] ?? ''} onChange={(e) => set(key, e.target.value)} /></label>)}</Group>
      </div>
      {correcting && <label className="grid gap-1.5 text-sm font-semibold text-slate-800">Reason for the correction<input id="icu-correctionReason" maxLength={2000} className={`${box} ${errors.correctionReason ? 'border-rose-600' : 'border-slate-300'}`} value={values.correctionReason ?? ''} onChange={(e) => set('correctionReason', e.target.value)} />{errors.correctionReason && <span role="alert" className="text-rose-800">{errors.correctionReason}</span>}</label>}
      {errors.form && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-900">{errors.form}</p>}
      {danger ? <div role="alertdialog" aria-label="Dangerous values" className="rounded-2xl border-2 border-rose-700 bg-rose-50 p-4">
        <p className="text-lg font-bold text-rose-950">Dangerous values. Check the patient and the numbers.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-base font-semibold text-rose-950">{danger.map((d) => <li key={d}>{d}</li>)}</ul>
        <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void save()} className="min-h-12 rounded-xl bg-rose-700 px-5 text-base font-bold text-white disabled:opacity-60">{busy ? 'Saving…' : 'The values are right, save'}</button><button type="button" disabled={busy} onClick={() => setDanger(null)} className="min-h-12 rounded-xl border border-slate-400 bg-white px-5 text-base font-semibold text-slate-900">Change the values</button></div>
      </div> : <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy} className="min-h-12 rounded-xl bg-emerald-800 px-6 text-base font-bold text-white hover:bg-emerald-900 disabled:opacity-60">{busy ? 'Saving…' : correcting ? 'Save correction' : 'Save monitoring record'}</button><button type="button" disabled={busy} onClick={close} className="min-h-12 rounded-xl border border-slate-300 bg-white px-5 text-base font-semibold text-slate-800">Cancel</button></div>}
    </form>}

    {canRead && state === 'error' && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-900">{loadError} <button type="button" onClick={() => setReload((n) => n + 1)} className="font-semibold underline">Try again</button></div>}
    {canRead && records.length > 0 && <section><h3 className="text-lg font-bold text-slate-950">All records</h3><ol className="mt-3 space-y-3" aria-label="Monitoring records, newest first">{records.map((record) => {
      const replaced = records.some((r) => r.supersedesId === record.id);
      const numbers = ALL_NUMBERS.filter((f) => record[f] !== null && record[f] !== undefined);
      const texts = ([['Oxygen support', record.oxygenSupport], ['Consciousness', record.consciousnessLevel], ...NOTES.map(([k, l]) => [l, record[k]] as [string, string | null])] as [string, string | null][]).filter(([, v]) => v && !v.startsWith(LEGACY));
      return <li key={record.id} className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-base font-bold text-slate-950">{formatDateTime(record.recordedAt)} <span className="text-sm font-normal text-slate-600">{record.source && record.source !== 'manual' ? humanizeLabel(record.source) : ''}</span></p>
          <span className="flex items-center gap-2">{record.supersedesId && <span className="rounded-full bg-violet-100 px-3 py-1 text-sm font-bold text-violet-950">Correction</span>}{replaced && <span className="rounded-full bg-slate-200 px-3 py-1 text-sm font-bold text-slate-800">Corrected later</span>}
            {canCreate && !replaced && <button type="button" onClick={() => start(record)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50">Correct</button>}</span></div>
        <div className="mt-3 flex flex-wrap gap-2">{numbers.map((f) => { const flag = icuFlag(f, record[f]); return <span key={f} className={`rounded-lg px-3 py-1.5 text-sm ${flag?.critical ? 'bg-rose-700 text-white' : flag ? 'bg-amber-200 text-amber-950' : 'bg-slate-100 text-slate-900'} ${replaced ? 'line-through' : ''}`}>{LABEL[f]} <strong>{record[f]}</strong> {unitOf(f)}{icuValueProblem(f, record[f]) ? ' (not possible)' : ''}</span>; })}</div>
        {texts.length > 0 && <dl className="mt-3 grid gap-x-5 gap-y-2 sm:grid-cols-2">{texts.map(([l, v]) => <div key={l}><dt className="text-sm text-slate-600">{l}</dt><dd className="whitespace-pre-wrap text-sm text-slate-900">{v}</dd></div>)}</dl>}
        {record.correctionReason && <p className="mt-2 text-sm text-slate-700">Reason: {record.correctionReason}</p>}
      </li>;
    })}</ol></section>}
  </div>;
}
