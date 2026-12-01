'use client';
import { nowLocalInput } from '@/lib/dates';
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { DateField } from '@/components/ui/date-field';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { DELIVERY_MODES, MATERNITY_RULES, type MaternityAction } from '@/modules/maternity/maternity.workflow';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { useOpenFromUrl, RecordLink } from '@/components/ui/record-link';

type Pregnancy = {
  id: string; antenatalNumber: string; stage: string; patientId: string; patientName: string | null; patientMrn: string | null; gravida: number | null; para: number | null;
  lmpDate: string | null; eddDate: string | null; gestationalAge: { weeks: number; days: number } | null; highRisk: boolean; highRiskReasons: string | null;
  lastBp: string | null; nextVisitAt: string | null; labourAdmittedAt: string | null; dilationCm: number | null; deliveredAt: string | null; deliveryMode: string | null;
  newbornCount: number; alerts: Array<{ at: string; message: string }>; closeReason: { reason: string; details: string } | null; availableActions: MaternityAction[];
  newborns?: Array<{ id: string; newbornNumber: string; sexAtBirth: string; birthWeightG: number | null; apgar1: number; apgar5: number; needsReview: boolean; newbornPatientId?: string | null; alerts: string[] }>;
  postnatalChecks?: Array<{ number: string; assessedAt: string; day: number; bp: string | null; bleeding: string | null; breastfeeding: string | null; status: string }>;
  labourProgress?: Array<{ at: string; cervicalDilationCm: number; fetalHeartRate: number }>;
};
type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };

const VIEWS = [{ value: 'antenatal', label: 'Antenatal' }, { value: 'in_labour', label: 'In labour' }, { value: 'postnatal', label: 'Postnatal' }, { value: 'high_risk', label: 'High risk' }, { value: 'closed', label: 'Closed' }];
const STAGE_STYLE: Record<string, string> = { antenatal: 'bg-sky-100 text-sky-900', in_labour: 'bg-rose-600 text-white', postnatal: 'bg-violet-100 text-violet-900', closed: 'bg-slate-200 text-slate-700' };
const inputClass = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const buttonClass = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';
const human = (v: string | null | undefined) => (v ? humanizeLabel(v, '') : '—');
const when = (v: string | null | undefined) => { if (!v) return '—'; const d = new Date(v); return Number.isNaN(d.valueOf()) ? '—' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(d); };
const ga = (g: Pregnancy['gestationalAge']) => (g ? `${g.weeks}+${g.days} wk` : '—');
const patientLabel = (p: Patient) => p.preferred_name?.trim() || [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ');
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0 text-sm"><span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>{children}</label>;
}

export function MaternityWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const [view, setView] = useState('antenatal');
  const [rows, setRows] = useState<Pregnancy[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<Pregnancy | null>(null);
  const [registering, setRegistering] = useState(false);
  const [acting, setActing] = useState<MaternityAction | null>(null);

  const api = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Maternity could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    if (init?.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    let body: Envelope<T>;
    try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
    if (!response.ok || !body.success || body.data === undefined) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again.' : body.error?.message || fallback);
    return body.data;
  }, [token]);

  const canRead = permissions.has('maternity.read');
  const requestKey = `${view}|${reload}`;
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    if (!token || !canRead) return;
    const c = new AbortController();
    api<Pregnancy[]>(`/api/v1/maternity/board?view=${view}`, { signal: c.signal })
      .then((data) => { setRows(data); setError(''); })
      .catch((cause) => { if (!c.signal.aborted) setError(cause instanceof Error ? cause.message : 'Maternity could not be loaded.'); })
      .finally(() => { if (!c.signal.aborted) setLoadedKey(requestKey); });
    return () => c.abort();
  }, [api, token, canRead, view, requestKey]);

  useOpenFromUrl((id) => { void open(id); });
  async function open(id: string) {
    try { setSelected(await api<Pregnancy>(`/api/v1/maternity/pregnancies/${encodeURIComponent(id)}`)); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not open the record.'); }
  }
  // M7: the baby gets their own patient record (own MRN), linked to the mother.
  async function registerBaby(newbornId: string, pregnancyId: string) {
    try {
      const r = await api<{ medicalRecordNumber: string; newbornNumber: string }>(`/api/v1/newborns/${encodeURIComponent(newbornId)}/register-patient`, { method: 'POST', body: '{}' }, 'The baby could not be registered.');
      setNotice(`${r.newbornNumber} registered as a patient (${r.medicalRecordNumber}), linked to the mother.`); await open(pregnancyId);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The baby could not be registered.'); }
  }
  async function afterAction(message: string, id: string) { setNotice(message); setActing(null); setReload((v) => v + 1); await open(id); }

  if (!canRead) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Your account does not have permission to view maternity.</p>;
  return <DsPage area="clinical" className="space-y-5">
    <DsPageHeader title="Maternity" description="Antenatal → labour → delivery → postnatal. Danger signs (hypertension, abnormal fetal heart rate, haemorrhage, low Apgar) are flagged automatically." icon="baby" actions={<>{permissions.has('antenatal.create') && <button type="button" onClick={() => setRegistering(true)} className={`${buttonClass} bg-blue-700 px-4 text-white btn-tone btn-confirm`}>Register pregnancy</button>}</>} />
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">{notice}</p>}
    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Maternity view">
      {VIEWS.map((v) => <button key={v.value} type="button" role="tab" aria-selected={view === v.value} onClick={() => { setView(v.value); setSelected(null); }}
        className={`whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold ${view === v.value ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{v.label}</button>)}
    </div>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_460px]">
      <section aria-label="Pregnancies" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? <p className="p-6 text-sm text-slate-500">Loading…</p> : error ? <p role="alert" className="p-6 text-sm text-rose-800">{error}</p>
          : rows.length === 0 ? <p className="p-6 text-sm text-slate-500">No pregnancies in this view.</p>
          : <ul className="divide-y divide-slate-100">{rows.map((p) => <li key={p.id}><button type="button" onClick={() => void open(p.id)} className={`flex w-full flex-col gap-1 px-5 py-4 text-left hover:bg-slate-50 ${selected?.id === p.id ? 'bg-blue-50/60' : ''}`}>
            <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-950">{p.patientName}</span><span className="text-xs text-slate-500">MRN {p.patientMrn} · {p.antenatalNumber}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STAGE_STYLE[p.stage] ?? ''}`}>{human(p.stage)}</span>{p.highRisk && <span className="rounded bg-rose-100 px-1.5 text-xs font-bold uppercase text-rose-800">High risk</span>}</span>
            <span className="text-sm text-slate-700">G{p.gravida}P{p.para} · {p.stage === 'antenatal' || p.stage === 'in_labour' ? `${ga(p.gestationalAge)} · EDD ${p.eddDate}` : p.deliveredAt ? `Delivered ${when(p.deliveredAt)} · ${human(p.deliveryMode)}` : ''}{p.dilationCm != null && p.stage === 'in_labour' ? ` · ${p.dilationCm} cm` : ''}</span>
            {p.alerts.length > 0 && <span className="text-xs font-semibold text-rose-700">⚠ {p.alerts[p.alerts.length - 1].message}{p.alerts.length > 1 ? ` (+${p.alerts.length - 1})` : ''}</span>}
          </button></li>)}</ul>}
      </section>
      <aside aria-label="Pregnancy details" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-4 lg:self-start"><RevealMarker openKey={selected?.id}/>
        {!selected ? <p className="text-sm text-slate-500">Select a pregnancy to see the record and next steps.</p> : <div className="space-y-4">
          <div><h2 className="text-lg font-semibold text-slate-950"><RecordLink kind="patient" id={selected.patientId}>{selected.patientName}</RecordLink></h2><p className="text-sm text-slate-600">{selected.antenatalNumber} · <Link className="text-blue-700" href={`/patients/${encodeURIComponent(selected.patientId)}`}>Patient record</Link></p></div>
          <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-slate-500">Stage</dt><dd>{human(selected.stage)}</dd>
            <dt className="text-slate-500">Gravida / para</dt><dd>G{selected.gravida} P{selected.para}</dd>
            <dt className="text-slate-500">LMP / EDD</dt><dd>{selected.lmpDate ?? '—'} / {selected.eddDate ?? '—'}</dd>
            <dt className="text-slate-500">Gestation</dt><dd>{ga(selected.gestationalAge)}</dd>
            <dt className="text-slate-500">Last BP</dt><dd>{selected.lastBp ?? '—'}</dd>
            {selected.highRisk && <><dt className="text-slate-500">High risk</dt><dd className="text-rose-800">{selected.highRiskReasons}</dd></>}
            {selected.deliveredAt && <><dt className="text-slate-500">Delivered</dt><dd>{when(selected.deliveredAt)} · {human(selected.deliveryMode)}</dd></>}
            {selected.closeReason && <><dt className="text-slate-500">Closed</dt><dd>{human(selected.closeReason.reason)} — {selected.closeReason.details}</dd></>}
          </dl>
          {selected.alerts.length > 0 && <div className="rounded-xl bg-rose-50 p-3"><h3 className="text-xs font-semibold uppercase text-rose-800">Alerts</h3><ul className="mt-1 space-y-0.5 text-sm text-rose-900">{selected.alerts.map((a, i) => <li key={i}>{when(a.at)} — {a.message}</li>)}</ul></div>}
          {selected.labourProgress && selected.labourProgress.length > 0 && <div><h3 className="text-xs font-semibold uppercase text-slate-500">Partograph</h3><ul className="text-sm">{selected.labourProgress.map((p, i) => <li key={i}>{when(p.at)} — {p.cervicalDilationCm} cm, FHR {p.fetalHeartRate}</li>)}</ul></div>}
          {selected.newborns && selected.newborns.length > 0 && <div><h3 className="text-xs font-semibold uppercase text-slate-500">Newborns</h3><ul className="text-sm">{selected.newborns.map((n) => <li key={n.id} className={n.needsReview ? 'text-rose-800' : ''}>{n.newbornNumber} · {human(n.sexAtBirth)} · {n.birthWeightG} g · Apgar {n.apgar1}/{n.apgar5}{n.needsReview ? ' · needs review' : ''}{n.newbornPatientId ? <a href={`/patients/${encodeURIComponent(n.newbornPatientId)}`} className="ml-2 font-semibold text-emerald-800 underline">Open baby's record</a> : permissions.has('patients.create') || permissions.has('deliveries.create') ? <button type="button" onClick={() => void registerBaby(n.id, selected.id)} className="ml-2 rounded-md border border-emerald-700 px-2 py-0.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50">Register as patient</button> : null}</li>)}</ul></div>}
          {selected.postnatalChecks && selected.postnatalChecks.length > 0 && <div><h3 className="text-xs font-semibold uppercase text-slate-500">Postnatal checks</h3><ul className="text-sm">{selected.postnatalChecks.map((c) => <li key={c.number}>Day {c.day} · BP {c.bp ?? '—'} · bleeding {c.bleeding} · {human(c.breastfeeding)}{c.status === 'discharged' ? ' · discharged' : ''}</li>)}</ul></div>}
          {selected.availableActions.length > 0 && <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">{selected.availableActions.filter((a) => permissions.has(MATERNITY_RULES[a].permission)).map((a) =>
            <button key={a} type="button" onClick={() => setActing(a)} className={`${buttonClass} ${a === 'close' ? 'border border-slate-300 bg-white text-slate-700' : 'bg-blue-700 text-white'}`}>{MATERNITY_RULES[a].label}</button>)}</div>}
        </div>}
      </aside>
    </div>
    {registering && <RegisterDialog api={api} onClose={() => setRegistering(false)} onDone={(n) => { setRegistering(false); setNotice(`Pregnancy registered (${n}).`); setReload((v) => v + 1); }} />}
    {acting && selected && <ActionDialog api={api} pregnancy={selected} action={acting} onClose={() => setActing(null)} onDone={(m) => void afterAction(m, selected.id)} />}
  </DsPage>;
}

type Api = <T>(path: string, init?: RequestInit, fallback?: string) => Promise<T>;
function Modal({ title, onClose, busy, children }: { title: string; onClose: () => void; busy: boolean; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 sm:items-center sm:p-5" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-label={title} className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-7">
      <div className="flex items-start justify-between"><h2 className="text-xl font-semibold text-slate-950">{title}</h2><button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">×</button></div>
      <div className="mt-4">{children}</div></section></div>;
}
const numberOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

function RegisterDialog({ api, onClose, onDone }: { api: Api; onClose: () => void; onDone: (n: string) => void }) {
  const [term, setTerm] = useState(''); const [matches, setMatches] = useState<Patient[]>([]); const [patient, setPatient] = useState<Patient | null>(null);
  const [f, setF] = useState({ lmpDate: '', eddDate: '', gravida: '1', para: '0', bloodGroup: '', rhesusFactor: '', highRisk: false, highRiskReasons: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { const q = term.trim(); if (q.length < 2 || patient) return; const c = new AbortController();
    const t = setTimeout(() => { api<Patient[]>(`/api/v1/patients/search?q=${encodeURIComponent(q)}&page=1&limit=8`, { signal: c.signal }).then(setMatches).catch(() => undefined); }, 250);
    return () => { clearTimeout(t); c.abort(); }; }, [api, term, patient]);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!patient) { setError('Select a patient.'); return; } setBusy(true); setError('');
    try { const r = await api<{ antenatalNumber: string }>('/api/v1/maternity/pregnancies', { method: 'POST', body: JSON.stringify({ patientId: patient.id, lmpDate: f.lmpDate || null, eddDate: f.eddDate || null,
      gravida: Number(f.gravida), para: Number(f.para), bloodGroup: f.bloodGroup || null, rhesusFactor: f.rhesusFactor || null, highRisk: f.highRisk, highRiskReasons: f.highRisk ? f.highRiskReasons.trim() : null }) }, 'The pregnancy could not be registered.');
      onDone(r.antenatalNumber); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The pregnancy could not be registered.'); setBusy(false); }
  }
  const visible = patient || term.trim().length < 2 ? [] : matches;
  return <Modal title="Register pregnancy" onClose={onClose} busy={busy}><form onSubmit={submit} className="space-y-3">
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    <Field label="Patient">{patient ? <p>{patientLabel(patient)} <span className="text-slate-500">MRN {patient.medical_record_number}</span> <button type="button" className="ml-2 font-semibold text-blue-700" onClick={() => setPatient(null)}>Change</button></p>
      : <><input className={inputClass} value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by name, phone or MRN" autoFocus />{visible.length > 0 && <ul className="mt-1 max-h-40 divide-y overflow-y-auto rounded-lg border">{visible.map((m) => <li key={m.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => setPatient(m)}>{patientLabel(m)} <span className="text-slate-500">MRN {m.medical_record_number}</span></button></li>)}</ul>}</>}</Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Last menstrual period"><DateField value={f.lmpDate} onChange={(nextDate) => setF({ ...f, lmpDate: nextDate })} /></Field>
      <Field label="…or expected delivery date"><DateField value={f.eddDate} onChange={(nextDate) => setF({ ...f, eddDate: nextDate })} /></Field>
      <Field label="Gravida (incl. this pregnancy)"><input type="number" min={1} className={inputClass} value={f.gravida} onChange={(e) => setF({ ...f, gravida: e.target.value })} /></Field>
      <Field label="Para"><input type="number" min={0} className={inputClass} value={f.para} onChange={(e) => setF({ ...f, para: e.target.value })} /></Field>
      <Field label="Blood group"><select className={inputClass} value={f.bloodGroup} onChange={(e) => setF({ ...f, bloodGroup: e.target.value })}><option value="">Unknown</option>{['A', 'B', 'AB', 'O'].map((g) => <option key={g}>{g}</option>)}</select></Field>
      <Field label="Rhesus"><select className={inputClass} value={f.rhesusFactor} onChange={(e) => setF({ ...f, rhesusFactor: e.target.value })}><option value="">Unknown</option><option value="positive">Positive</option><option value="negative">Negative</option></select></Field>
    </div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.highRisk} onChange={(e) => setF({ ...f, highRisk: e.target.checked })} />High-risk pregnancy</label>
    {f.highRisk && <Field label="High-risk reasons"><input className={inputClass} value={f.highRiskReasons} onChange={(e) => setF({ ...f, highRiskReasons: e.target.value })} /></Field>}
    <button type="submit" disabled={busy} className={`${buttonClass} bg-blue-700 text-white btn-tone btn-confirm`}>{busy ? 'Saving…' : 'Register'}</button>
  </form></Modal>;
}

function ActionDialog({ api, pregnancy, action, onClose, onDone }: { api: Api; pregnancy: Pregnancy; action: MaternityAction; onClose: () => void; onDone: (message: string) => void }) {
  const [v, setV] = useState<Record<string, string>>({ onsetType: 'spontaneous', deliveryMode: 'spontaneous_vaginal', placentaComplete: 'yes', bleedingStatus: 'normal', reason: 'miscarriage', deliveryAt: nowLocalInput(-60_000) });
  const [babies, setBabies] = useState([{ sexAtBirth: 'female', birthWeightG: '', apgar1: '', apgar5: '', resuscitationRequired: false, vitaminKGiven: true }]);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const input = (k: string, label: string, type = 'text') => <Field label={label}><input type={type} className={inputClass} value={v[k] ?? ''} onChange={set(k)} /></Field>;
  function body() {
    const bp = { systolic: numberOrNull(v.systolic ?? ''), diastolic: numberOrNull(v.diastolic ?? '') };
    switch (action) {
      case 'antenatal_visit': return { ...bp, weightKg: numberOrNull(v.weightKg ?? ''), fundalHeightCm: numberOrNull(v.fundalHeightCm ?? ''), fetalHeartRate: numberOrNull(v.fetalHeartRate ?? ''), fetalMovement: v.fetalMovement || null, hemoglobin: numberOrNull(v.hemoglobin ?? ''), notes: v.notes || null, nextVisitAt: v.nextVisitAt || null };
      case 'admit_labour': return { ...bp, onsetType: v.onsetType, cervicalDilationCm: numberOrNull(v.cervicalDilationCm ?? ''), membraneStatus: v.membraneStatus || null, fetalHeartRate: numberOrNull(v.fetalHeartRate ?? ''), notes: v.notes || null };
      case 'labour_progress': return { ...bp, cervicalDilationCm: Number(v.cervicalDilationCm), fetalHeartRate: Number(v.fetalHeartRate), contractionsPer10Min: numberOrNull(v.contractions ?? ''), liquor: v.liquor || null, notes: v.notes || null };
      case 'record_delivery': return { deliveryAt: new Date(v.deliveryAt).toISOString(), deliveryMode: v.deliveryMode, estimatedBloodLossMl: Number(v.bloodLoss), placentaComplete: v.placentaComplete === 'yes', perinealTearDegree: v.tear || null, maternalCondition: v.maternalCondition ?? '',
        newborns: babies.map((b) => ({ sexAtBirth: b.sexAtBirth, birthWeightG: Number(b.birthWeightG), apgar1: Number(b.apgar1), apgar5: Number(b.apgar5), resuscitationRequired: b.resuscitationRequired, vitaminKGiven: b.vitaminKGiven })), notes: v.notes || null };
      case 'postnatal_check': return { ...bp, pulse: numberOrNull(v.pulse ?? ''), temperature: numberOrNull(v.temperature ?? ''), bleedingStatus: v.bleedingStatus, uterineInvolution: v.uterineInvolution || null, breastfeedingStatus: v.breastfeedingStatus || null, notes: v.notes || null };
      case 'discharge': return { dischargeCriteria: v.dischargeCriteria ?? '', followUpPlan: v.followUpPlan ?? '', contraceptionCounselling: v.contraception === 'yes', dangerSignsEducation: v.dangerSigns === 'yes' };
      case 'close': return { reason: v.reason, details: v.details ?? '' };
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api<{ newAlerts: string[] }>(`/api/v1/maternity/pregnancies/${encodeURIComponent(pregnancy.id)}/actions/${action}`, { method: 'POST', body: JSON.stringify(body()) }, 'The step could not be recorded.');
      onDone(`${MATERNITY_RULES[action].label} recorded.${r.newAlerts.length ? ` Alerts: ${r.newAlerts.join('; ')}` : ''}`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The step could not be recorded.'); setBusy(false); }
  }
  const bpFields = <>{input('systolic', 'BP systolic', 'number')}{input('diastolic', 'BP diastolic', 'number')}</>;
  return <Modal title={`${MATERNITY_RULES[action].label} — ${pregnancy.patientName}`} onClose={onClose} busy={busy}><form onSubmit={submit} className="space-y-3">
    {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      {action === 'antenatal_visit' && <>{bpFields}{input('weightKg', 'Weight (kg)', 'number')}{input('fundalHeightCm', 'Fundal height (cm)', 'number')}{input('fetalHeartRate', 'Fetal heart rate', 'number')}
        <Field label="Fetal movements"><select className={inputClass} value={v.fetalMovement ?? ''} onChange={set('fetalMovement')}><option value="">Not assessed</option><option value="present">Present</option><option value="reduced">Reduced</option><option value="absent">Absent</option></select></Field>
        {input('hemoglobin', 'Haemoglobin (g/dl)', 'number')}{input('nextVisitAt', 'Next visit', 'date')}</>}
      {action === 'admit_labour' && <><Field label="Onset"><select className={inputClass} value={v.onsetType} onChange={set('onsetType')}><option value="spontaneous">Spontaneous</option><option value="induced">Induced</option><option value="no_labour_elective_caesarean">Elective caesarean (no labour)</option></select></Field>
        {input('cervicalDilationCm', 'Cervical dilation (cm)', 'number')}<Field label="Membranes"><select className={inputClass} value={v.membraneStatus ?? ''} onChange={set('membraneStatus')}><option value="">Unknown</option><option value="intact">Intact</option><option value="ruptured">Ruptured</option></select></Field>
        {input('fetalHeartRate', 'Fetal heart rate', 'number')}{bpFields}</>}
      {action === 'labour_progress' && <>{input('cervicalDilationCm', 'Cervical dilation (cm)', 'number')}{input('fetalHeartRate', 'Fetal heart rate', 'number')}{input('contractions', 'Contractions per 10 min', 'number')}
        <Field label="Liquor"><select className={inputClass} value={v.liquor ?? ''} onChange={set('liquor')}><option value="">—</option>{['intact', 'clear', 'meconium', 'blood', 'absent'].map((x) => <option key={x} value={x}>{human(x)}</option>)}</select></Field>{bpFields}</>}
      {action === 'record_delivery' && <>{input('deliveryAt', 'Delivery time', 'datetime-local')}<Field label="Mode"><select className={inputClass} value={v.deliveryMode} onChange={set('deliveryMode')}>{DELIVERY_MODES.map((m) => <option key={m} value={m}>{human(m)}</option>)}</select></Field>
        {input('bloodLoss', 'Estimated blood loss (ml)', 'number')}<Field label="Placenta complete"><select className={inputClass} value={v.placentaComplete} onChange={set('placentaComplete')}><option value="yes">Yes</option><option value="no">No</option></select></Field>
        <Field label="Perineal tear"><select className={inputClass} value={v.tear ?? ''} onChange={set('tear')}><option value="">None recorded</option><option value="none">Intact</option>{['1', '2', '3', '4'].map((d) => <option key={d} value={d}>Degree {d}</option>)}</select></Field>{input('maternalCondition', 'Maternal condition')}</>}
      {action === 'postnatal_check' && <>{bpFields}{input('pulse', 'Pulse', 'number')}{input('temperature', 'Temperature (°C)', 'number')}
        <Field label="Bleeding"><select className={inputClass} value={v.bleedingStatus} onChange={set('bleedingStatus')}><option value="normal">Normal</option><option value="minimal">Minimal</option><option value="heavy">Heavy</option></select></Field>
        <Field label="Uterus"><select className={inputClass} value={v.uterineInvolution ?? ''} onChange={set('uterineInvolution')}><option value="">—</option><option value="well_contracted">Well contracted</option><option value="boggy">Boggy</option></select></Field>
        <Field label="Breastfeeding"><select className={inputClass} value={v.breastfeedingStatus ?? ''} onChange={set('breastfeedingStatus')}><option value="">—</option><option value="established">Established</option><option value="difficulties">Difficulties</option><option value="not_breastfeeding">Not breastfeeding</option></select></Field></>}
      {action === 'discharge' && <>{input('dischargeCriteria', 'Discharge criteria met')}{input('followUpPlan', 'Follow-up plan')}
        <Field label="Danger-sign education given"><select className={inputClass} value={v.dangerSigns ?? ''} onChange={set('dangerSigns')}><option value="">Choose</option><option value="yes">Yes</option><option value="no">No</option></select></Field>
        <Field label="Contraception counselling"><select className={inputClass} value={v.contraception ?? ''} onChange={set('contraception')}><option value="">Choose</option><option value="yes">Given</option><option value="no">Not given</option></select></Field></>}
      {action === 'close' && <><Field label="Reason"><select className={inputClass} value={v.reason} onChange={set('reason')}>{['miscarriage', 'termination', 'ectopic', 'transferred_out', 'delivered_elsewhere', 'entered_in_error', 'other'].map((r) => <option key={r} value={r}>{human(r)}</option>)}</select></Field>{input('details', 'Details')}</>}
    </div>
    {action === 'record_delivery' && <div className="space-y-2">{babies.map((b, i) => <div key={i} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-4">
      <Field label={`Baby ${i + 1} sex`}><select className={inputClass} value={b.sexAtBirth} onChange={(e) => setBabies(babies.map((x, j) => j === i ? { ...x, sexAtBirth: e.target.value } : x))}><option value="female">Female</option><option value="male">Male</option><option value="indeterminate">Indeterminate</option></select></Field>
      {(['birthWeightG', 'apgar1', 'apgar5'] as const).map((k) => <Field key={k} label={k === 'birthWeightG' ? 'Weight (g)' : k === 'apgar1' ? 'Apgar 1 min' : 'Apgar 5 min'}><input type="number" className={inputClass} value={b[k]} onChange={(e) => setBabies(babies.map((x, j) => j === i ? { ...x, [k]: e.target.value } : x))} /></Field>)}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={b.resuscitationRequired} onChange={(e) => setBabies(babies.map((x, j) => j === i ? { ...x, resuscitationRequired: e.target.checked } : x))} />Resuscitation</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={b.vitaminKGiven} onChange={(e) => setBabies(babies.map((x, j) => j === i ? { ...x, vitaminKGiven: e.target.checked } : x))} />Vitamin K given</label>
    </div>)}<button type="button" onClick={() => setBabies([...babies, { sexAtBirth: 'female', birthWeightG: '', apgar1: '', apgar5: '', resuscitationRequired: false, vitaminKGiven: true }])} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-confirm`}>Add another baby</button></div>}
    {action !== 'discharge' && action !== 'close' && <Field label="Notes"><textarea className={`${inputClass} min-h-16 py-2`} value={v.notes ?? ''} onChange={set('notes')} /></Field>}
    <button type="submit" disabled={busy} className={`${buttonClass} bg-blue-700 text-white btn-tone btn-confirm`}>{busy ? 'Saving…' : 'Save'}</button>
  </form></Modal>;
}
