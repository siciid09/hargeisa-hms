'use client';

// The mother's maternity record, important things first (hand test note 58): stage, alerts, last blood
// pressure, gestation, delivery; the babies with Apgar and weight; the partograph as a small chart and table;
// the next steps as large buttons.
import { RecordLink } from '@/components/ui/record-link';
import { formatDate, formatDateTime } from '@/lib/dates';
import { humanizeLabel } from '@/lib/labels';
import { vitalFlag } from '@/lib/vitals';
import { MATERNITY_RULES, type MaternityAction } from '@/modules/maternity/maternity.workflow';

export type MaternityRecord = {
  id: string; antenatalNumber: string; stage: string; stageAt?: string | null; patientId: string; patientName: string | null; patientMrn: string | null; gravida: number | null; para: number | null;
  lmpDate: string | null; eddDate: string | null; gestationalAge: { weeks: number; days: number } | null; highRisk: boolean; highRiskReasons: string | null;
  lastBp: string | null; nextVisitAt: string | null; labourAdmittedAt: string | null; dilationCm: number | null; deliveredAt: string | null; deliveryMode: string | null;
  newbornCount: number; alerts: Array<{ at: string; message: string }>; closeReason: { reason: string; details: string } | null; availableActions: MaternityAction[];
  newborns?: Array<{ id: string; newbornNumber: string; sexAtBirth: string; birthWeightG: number | null; apgar1: number; apgar5: number; needsReview: boolean; newbornPatientId?: string | null; alerts: string[] }>;
  postnatalChecks?: Array<{ number: string; assessedAt: string; day: number; bp: string | null; bleeding: string | null; breastfeeding: string | null; status: string }>;
  labourProgress?: Array<{ at: string; cervicalDilationCm: number; fetalHeartRate: number }>;
};

export const STAGE_LOOK: Record<string, { bar: string; badge: string; label: string }> = {
  antenatal: { bar: 'bg-sky-700', badge: 'bg-sky-100 text-sky-950', label: 'Antenatal' },
  in_labour: { bar: 'bg-rose-700', badge: 'bg-rose-700 text-white', label: 'In labour' },
  postnatal: { bar: 'bg-violet-700', badge: 'bg-violet-100 text-violet-950', label: 'Postnatal' },
  closed: { bar: 'bg-slate-500', badge: 'bg-slate-200 text-slate-900', label: 'Closed' },
};
export const stageSince = (p: Pick<MaternityRecord, 'stage' | 'stageAt'>) => p.stageAt ? `${p.stage === 'antenatal' ? 'Registered' : p.stage === 'in_labour' ? 'In labour since' : p.stage === 'postnatal' ? 'Delivered' : 'Closed'} ${formatDateTime(p.stageAt)}` : '';
const human = (v: string | null | undefined) => (v ? humanizeLabel(v, '') : '—');

function Tile({ label, value, note, tone = 'plain' }: { label: string; value: React.ReactNode; note?: string; tone?: 'plain' | 'warn' | 'danger' }) {
  return <div className={`rounded-xl border px-4 py-3 ${tone === 'danger' ? 'border-rose-300 bg-rose-50' : tone === 'warn' ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}>
    <dt className="text-sm text-slate-600">{label}</dt><dd className="mt-0.5 text-2xl font-bold leading-tight text-slate-950">{value}</dd>{note && <p className={`mt-0.5 text-sm ${tone === 'plain' ? 'text-slate-600' : 'font-semibold text-slate-900'}`}>{note}</p>}
  </div>;
}

/** Cervical dilation over time: the line every midwife reads first. */
function Partograph({ points }: { points: NonNullable<MaternityRecord['labourProgress']> }) {
  const t0 = new Date(points[0].at).valueOf();
  const hours = Math.max(4, ...points.map((p) => (new Date(p.at).valueOf() - t0) / 3_600_000));
  const x = (at: string) => 36 + ((new Date(at).valueOf() - t0) / 3_600_000 / hours) * 268;
  const y = (cm: number) => 112 - cm * 10;
  return <svg viewBox="0 0 320 130" role="img" aria-label={`Cervical dilation from ${points[0].cervicalDilationCm} to ${points[points.length - 1].cervicalDilationCm} cm`} className="h-auto w-full max-w-md">
    {[0, 4, 10].map((cm) => <g key={cm}><line x1="36" x2="304" y1={y(cm)} y2={y(cm)} stroke="#cbd5e1" strokeDasharray={cm === 4 ? '4 3' : undefined} /><text x="28" y={y(cm) + 4} textAnchor="end" fontSize="10" fill="#475569">{cm} cm</text></g>)}
    <polyline fill="none" stroke="#9f1239" strokeWidth="2.5" points={points.map((p) => `${x(p.at)},${y(p.cervicalDilationCm)}`).join(' ')} />
    {points.map((p, i) => <circle key={i} cx={x(p.at)} cy={y(p.cervicalDilationCm)} r="4" fill={p.fetalHeartRate < 110 || p.fetalHeartRate > 160 ? '#be123c' : '#065f46'} />)}
    <text x="36" y="126" fontSize="10" fill="#475569">{formatDateTime(points[0].at)}</text><text x="304" y="126" fontSize="10" fill="#475569" textAnchor="end">+{Math.round(hours)} h</text>
  </svg>;
}

export function MaternitySummary({ p, can, onAction, onRegisterBaby }: { p: MaternityRecord; can: (permission: string) => boolean; onAction: (a: MaternityAction) => void; onRegisterBaby: (newbornId: string) => void }) {
  const look = STAGE_LOOK[p.stage] ?? STAGE_LOOK.closed;
  const [sys, dia] = (p.lastBp ?? '').split('/').map(Number);
  const bpFlag = p.lastBp ? vitalFlag('systolic', sys) ?? vitalFlag('diastolic', dia) : null;
  const alerts = [...p.alerts].reverse();
  const actions = p.availableActions.filter((a) => can(MATERNITY_RULES[a].permission));
  return <div className="space-y-5">
    <header className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 pl-6">
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${look.bar}`} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="text-2xl font-bold leading-tight text-slate-950 [overflow-wrap:anywhere]"><RecordLink kind="patient" id={p.patientId}>{p.patientName}</RecordLink></h2>
          <p className="mt-1 text-sm text-slate-700">{[p.patientMrn, p.antenatalNumber].filter(Boolean).join(' · ')}</p></div>
        <span className={`rounded-full px-3 py-1 text-sm font-bold ${look.badge}`}>{look.label}</span>
      </div>
      {stageSince(p) && <p className="mt-2 text-sm font-semibold text-slate-800">{stageSince(p)}</p>}
      {p.highRisk && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-900">High risk: {p.highRiskReasons || 'reason not written'}</p>}
    </header>

    {alerts.length > 0 && <section aria-label="Alerts" className="rounded-2xl border-2 border-rose-700 bg-rose-50 p-4">
      <h3 className="text-base font-bold text-rose-950">{alerts.length === 1 ? '1 alert' : `${alerts.length} alerts`}</h3>
      <ul className="mt-2 space-y-1.5">{alerts.slice(0, 4).map((a, i) => <li key={i} className="text-base text-rose-950"><strong>{a.message}</strong> <span className="text-sm text-rose-900">{formatDateTime(a.at)}</span></li>)}</ul>
      {alerts.length > 4 && <details className="mt-2 text-sm text-rose-950"><summary className="cursor-pointer font-semibold">Earlier alerts ({alerts.length - 4})</summary><ul className="mt-1 space-y-1">{alerts.slice(4).map((a, i) => <li key={i}>{a.message} · {formatDateTime(a.at)}</li>)}</ul></details>}
    </section>}

    <dl className="grid grid-cols-2 gap-3">
      <Tile label="Last blood pressure" value={p.lastBp ? <>{p.lastBp} <span className="text-base font-semibold text-slate-700">mmHg</span></> : '—'} note={bpFlag ? `${bpFlag.label}` : undefined} tone={bpFlag ? (bpFlag.critical ? 'danger' : 'warn') : 'plain'} />
      {p.stage === 'antenatal' || p.stage === 'in_labour'
        ? <Tile label="Gestation" value={p.gestationalAge ? `${p.gestationalAge.weeks}+${p.gestationalAge.days} wk` : '—'} note={p.eddDate ? `Due ${formatDate(p.eddDate)}` : undefined} tone={p.gestationalAge && p.gestationalAge.weeks < 37 && p.stage === 'in_labour' ? 'warn' : 'plain'} />
        : <Tile label="Delivery" value={p.deliveredAt ? formatDate(p.deliveredAt) : '—'} note={p.deliveryMode ? human(p.deliveryMode) : undefined} />}
      <Tile label="Gravida / para" value={`G${p.gravida ?? '?'} P${p.para ?? '?'}`} />
      {p.stage === 'in_labour' ? <Tile label="Dilation" value={p.dilationCm != null ? `${p.dilationCm} cm` : '—'} /> : p.stage === 'antenatal' ? <Tile label="Next visit" value={p.nextVisitAt ? formatDate(p.nextVisitAt) : '—'} /> : <Tile label="Babies" value={p.newbornCount} />}
    </dl>

    {p.newborns && p.newborns.length > 0 && <section aria-label="Babies"><h3 className="text-lg font-bold text-slate-950">Babies</h3>
      <ul className="mt-2 grid gap-3">{p.newborns.map((n) => <li key={n.id} className={`relative overflow-hidden rounded-2xl border bg-white p-4 pl-6 ${n.needsReview ? 'border-rose-300' : 'border-slate-200'}`}>
        <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${n.needsReview ? 'bg-rose-700' : 'bg-emerald-700'}`} />
        <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-lg font-bold text-slate-950">{human(n.sexAtBirth)} · <span className={n.birthWeightG != null && n.birthWeightG < 2500 ? 'text-rose-800' : ''}>{n.birthWeightG != null ? `${n.birthWeightG} g` : 'weight not recorded'}</span></p><span className="text-sm text-slate-600">{n.newbornNumber}</span></div>
        <p className="mt-1 text-base text-slate-900">Apgar <strong>{n.apgar1}</strong> at 1 min, <strong className={n.apgar5 < 7 ? 'text-rose-800' : ''}>{n.apgar5}</strong> at 5 min</p>
        {n.alerts.length > 0 && <ul aria-label="Baby alerts" className="mt-2 flex flex-wrap gap-1.5">{n.alerts.map((a) => <li key={a} className={`rounded-full px-3 py-1 text-sm font-bold ${/^Low birth weight/.test(a) ? 'bg-amber-200 text-amber-950' : 'bg-rose-700 text-white'}`}>{a}</li>)}</ul>}
        <div className="mt-3">{n.newbornPatientId ? <RecordLink kind="patient" id={n.newbornPatientId}>Open baby&apos;s record</RecordLink>
          : can('patients.create') || can('deliveries.create') ? <button type="button" onClick={() => onRegisterBaby(n.id)} className="min-h-11 rounded-xl bg-emerald-800 px-5 text-sm font-bold text-white hover:bg-emerald-900">Register as patient</button> : null}</div>
      </li>)}</ul></section>}

    {p.labourProgress && p.labourProgress.length > 0 && <section aria-label="Partograph"><h3 className="text-lg font-bold text-slate-950">Partograph</h3>
      {p.labourProgress.length > 1 && <div className="mt-2 rounded-2xl border border-slate-200 bg-white p-3"><Partograph points={p.labourProgress} /></div>}
      <table className="mt-2 w-full text-left text-sm"><thead><tr className="text-slate-600"><th className="py-1.5 pr-3 font-semibold">Time</th><th className="py-1.5 pr-3 font-semibold">Dilation</th><th className="py-1.5 font-semibold">Fetal heart</th></tr></thead>
        <tbody>{p.labourProgress.map((x, i) => <tr key={i} className="border-t border-slate-100"><td className="py-1.5 pr-3">{formatDateTime(x.at)}</td><td className="py-1.5 pr-3 font-semibold">{x.cervicalDilationCm} cm</td><td className={`py-1.5 font-semibold ${x.fetalHeartRate < 110 || x.fetalHeartRate > 160 ? 'text-rose-800' : ''}`}>{x.fetalHeartRate ?? '—'} bpm</td></tr>)}</tbody></table></section>}

    {p.postnatalChecks && p.postnatalChecks.length > 0 && <section aria-label="Postnatal checks"><h3 className="text-lg font-bold text-slate-950">Postnatal checks</h3>
      <ul className="mt-2 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">{p.postnatalChecks.map((c) => <li key={c.number} className="flex flex-wrap justify-between gap-2 px-4 py-2.5 text-sm"><span className="font-semibold text-slate-950">Day {c.day}</span><span className="text-slate-800">BP {c.bp ?? '—'} · bleeding {c.bleeding ?? '—'} · {human(c.breastfeeding)}{c.status === 'discharged' ? ' · discharged' : ''}</span></li>)}</ul></section>}

    {p.closeReason && <p className="rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-900">Closed: {human(p.closeReason.reason)}. {p.closeReason.details}</p>}

    {actions.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{actions.map((a) =>
      <button key={a} type="button" onClick={() => onAction(a)} className={`min-h-12 rounded-xl px-4 text-base font-bold ${a === 'close' ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50' : 'bg-emerald-800 text-white hover:bg-emerald-900'}`}>{MATERNITY_RULES[a].label}</button>)}</div>}
  </div>;
}
