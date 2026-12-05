'use client';

// Blood bank dashboard pieces (backlog 2026-11-21 item 9): plain-language policy status,
// colour-coded stock and work cards, stock by blood group, and the donor message outbox.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { LengthHint } from '@/components/ui/length-hint';
import { ABO_GROUPS, appealText, bloodGroupLabel } from '@/modules/blood-donor-messages/donor-message-text';

type Row = Record<string, unknown>;
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
export type PolicyApproval = { total: number; configured: number; approved: number; pendingKeys: string[] };

const POLICY_NAMES: Record<string, string> = {
  expiry: 'Expiry warning time', emergency_issue: 'Emergency issue (uncrossmatched blood)', identity_verification: 'Patient identity check at the bedside',
  request_approval: 'Who approves blood requests', donation_screening: 'Donor screening tests', crossmatch: 'Crossmatch rules', donor_eligibility: 'Donor eligibility rules',
};
const btn = 'inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-bold btn-tone';
const num = (value: unknown) => (typeof value === 'number' ? value : Number(value ?? 0) || 0);

/** Replaces the old "RESEARCH_BASELINE_PENDING_LOCAL_CLINICAL_VALIDATION" code with plain words. */
export function PolicyStatusBanner({ approval, canManage, onOpenPolicies }: { approval: PolicyApproval | null; canManage: boolean; onOpenPolicies: () => void }) {
  if (approval && approval.approved === approval.total) {
    return <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-base text-emerald-900"><strong>Blood bank rules approved.</strong> All {approval.total} rules have been approved for this hospital.</div>;
  }
  return <div role="note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-4 text-base leading-7 text-amber-950">
    <p><strong>Blood bank rules are not approved yet{approval ? ` (${approval.approved} of ${approval.total} approved)` : ''}.</strong> The screening tests, expiry warning time and emergency-issue rules used here are starting values. They must be checked and approved for this hospital before they are relied on.</p>
    <p className="mt-1">Who approves: the <strong>laboratory head</strong>, or anyone given the permission <em>Manage blood bank policies</em> (laboratory verifiers and administrators). Where: <strong>Blood Bank → Facility policy</strong>, then <em>Approve</em> on each rule.</p>
    {approval && approval.pendingKeys.length > 0 && <p className="mt-1 text-sm">Still to approve: {approval.pendingKeys.map((key) => POLICY_NAMES[key] ?? key).join(', ')}.</p>}
    <button type="button" onClick={onOpenPolicies} className={`${btn} btn-warn mt-3`}>{canManage ? 'Review and approve rules' : 'View the rules'}</button>
  </div>;
}

export function BloodDashboard({ overview, onOpen }: { overview: Row; onOpen: (section: string) => void }) {
  const stock = (overview.stockByGroup ?? {}) as Record<string, number>;
  const cards: { label: string; value: number; tone: string; section: string; hint: string }[] = [
    { label: 'Units ready to use', value: num(overview.available), tone: 'border-emerald-300 bg-emerald-50 text-emerald-900', section: 'units', hint: 'Qualified and in date' },
    { label: 'Requests waiting', value: num(overview.pending), tone: num(overview.pending) ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-900', section: 'requests', hint: 'Need approval' },
    { label: 'Transfusions running', value: num(overview.active), tone: 'border-sky-300 bg-sky-50 text-sky-900', section: 'transfusions', hint: 'In progress now' },
    { label: 'Open reactions', value: num(overview.open), tone: num(overview.open) ? 'border-rose-300 bg-rose-50 text-rose-900' : 'border-slate-200 bg-white text-slate-900', section: 'reactions', hint: 'Under investigation' },
    { label: 'Reserved units', value: num(overview.reserved), tone: 'border-slate-200 bg-white text-slate-900', section: 'reservations', hint: 'Held for a patient' },
    { label: 'Quarantined units', value: num(overview.quarantined), tone: 'border-slate-200 bg-white text-slate-900', section: 'units', hint: 'Waiting for review' },
    { label: 'Expired, not removed', value: num(overview.expired), tone: num(overview.expired) ? 'border-rose-300 bg-rose-50 text-rose-900' : 'border-slate-200 bg-white text-slate-900', section: 'units', hint: 'Discard or mark expired' },
    { label: 'Approved requests', value: num(overview.approved), tone: 'border-slate-200 bg-white text-slate-900', section: 'requests', hint: 'Ready to issue' },
  ];
  return <div className="space-y-5">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{cards.map((card) => <button key={card.label} type="button" onClick={() => onOpen(card.section)} className={`rounded-2xl border-2 p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow ${card.tone}`}>
      <span className="block text-sm font-bold uppercase tracking-wide opacity-80">{card.label}</span>
      <span className="mt-1 block text-4xl font-extrabold tabular-nums">{card.value}</span>
      <span className="mt-1 block text-sm opacity-80">{card.hint}</span>
    </button>)}</div>
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label="Stock by blood group">
      <h3 className="text-lg font-bold text-slate-900">Ready-to-use stock by blood group</h3>
      <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-8">{ABO_GROUPS.flatMap((abo) => ['positive', 'negative'].map((rh) => bloodGroupLabel(abo, rh))).map((group) => {
        const units = stock[group] ?? 0;
        const tone = units === 0 ? 'bg-rose-600 text-white' : units < 3 ? 'bg-amber-400 text-amber-950' : 'bg-emerald-600 text-white';
        return <div key={group} className={`rounded-xl p-3 text-center ${tone}`}><div className="text-xl font-extrabold">{group}</div><div className="text-2xl font-bold tabular-nums">{units}</div><div className="text-xs font-semibold">{units === 0 ? 'none' : units < 3 ? 'low' : 'units'}</div></div>;
      })}</div>
      <p className="mt-2 text-sm text-slate-600">{overview.expiringSoon === null || overview.expiringSoon === undefined ? 'Set an expiry warning time in Facility policy to see units expiring soon.' : `${num(overview.expiringSoon)} unit(s) expire soon.`}</p>
    </section>
  </div>;
}

type Message = { id: string; messageType: string; status: string; recipientPhone: string; body: string; createdAt: string; donorName: string; donorNumber: string | null; bloodGroup: string; rhesus: string | null };
type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;
async function read<T>(response: Response, fallback: string): Promise<T> {
  let body: Envelope<T>;
  try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || fallback);
  return body.data;
}
const STATUS_STYLE: Record<string, string> = { queued: 'bg-amber-100 text-amber-900', sent: 'bg-emerald-100 text-emerald-900', failed: 'bg-rose-100 text-rose-900', cancelled: 'bg-slate-200 text-slate-700' };

export function DonorMessagesPanel({ apiFetch, canUpdate, hospitalName }: { apiFetch: ApiFetch; canUpdate: boolean; hospitalName: string }) {
  const [data, setData] = useState<{ messages: Message[]; counts: Record<string, number> } | null>(null);
  const [abo, setAbo] = useState<string>('O');
  const [rhesus, setRhesus] = useState<string>('negative');
  const [body, setBody] = useState(() => appealText(hospitalName, 'O', 'negative'));
  const [bodyEdited, setBodyEdited] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  // Note 95: the outbox opens on what is still waiting; other states are one click away.
  const [show, setShow] = useState<'queued' | 'sent' | 'failed' | 'cancelled' | 'all'>('queued');

  const load = useCallback(async (signal?: AbortSignal) => setData(await read(await apiFetch('/api/v1/blood-donor-messages', { signal }), 'Messages could not be loaded.')), [apiFetch]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => { load(controller.signal).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Messages could not be loaded.'); }); }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [load, tick]);

  function chooseGroup(nextAbo: string, nextRh: string) {
    setAbo(nextAbo); setRhesus(nextRh); setPreview(null);
    if (!bodyEdited) setBody(appealText(hospitalName, nextAbo, nextRh || null));
  }
  async function send(previewOnly: boolean) {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await read<{ recipients?: number; queued?: number; bloodGroup: string }>(await apiFetch('/api/v1/blood-donor-messages', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aboGroup: abo, rhesus: rhesus || null, body, preview: previewOnly }),
      }), 'The appeal could not be prepared.');
      if (previewOnly) setPreview(result.recipients ?? 0);
      else { setNotice(`${result.queued} message(s) for ${result.bloodGroup} donors are in the outbox.`); setPreview(null); setTick((value) => value + 1); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The appeal could not be prepared.'); }
    finally { setBusy(false); }
  }
  async function cancel(id: string) {
    setBusy(true); setError('');
    try { await read(await apiFetch(`/api/v1/blood-donor-messages/${encodeURIComponent(id)}/cancel`, { method: 'POST' }), 'The message could not be cancelled.'); setTick((value) => value + 1); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The message could not be cancelled.'); }
    finally { setBusy(false); }
  }

  return <div className="space-y-5">
    <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-base text-sky-950">
      <strong>No SMS service is connected yet.</strong> Messages wait in the outbox below and are not sent. Only donors who agreed to SMS contact (set on the donor record) are included. Thank-you messages are added automatically when a donor&rsquo;s unit is transfused; they never mention anything about the patient.
    </div>
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-base font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-base text-rose-800">{error}</p>}

    {canUpdate && <form className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label="Blood type appeal" onSubmit={(event: FormEvent) => { event.preventDefault(); void send(false); }}>
      <h3 className="text-lg font-bold text-slate-900">Ask donors for a blood type</h3>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm font-semibold text-slate-700">Blood group<select value={abo} onChange={(e) => chooseGroup(e.target.value, rhesus)} className="mt-1 block min-h-11 rounded-lg border border-slate-300 px-3 text-base">{ABO_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
        <label className="text-sm font-semibold text-slate-700">Rhesus<select value={rhesus} onChange={(e) => chooseGroup(abo, e.target.value)} className="mt-1 block min-h-11 rounded-lg border border-slate-300 px-3 text-base"><option value="negative">Negative (−)</option><option value="positive">Positive (+)</option><option value="">Either</option></select></label>
      </div>
      <label className="block text-sm font-semibold text-slate-700">Message<textarea value={body} maxLength={480} rows={3} onChange={(e) => { setBody(e.target.value); setBodyEdited(true); }} className="mt-1 block w-full rounded-lg border border-slate-300 p-3 text-base" /><LengthHint value={body} min={5} /></label>
      <p className="text-sm text-slate-500">{body.length}/480 characters</p>
      {preview !== null && <p role="status" className="text-base font-semibold text-slate-800">{preview} donor(s) would receive this.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void send(true)} className={`${btn} btn-secondary`}>Count recipients</button>
        <button type="submit" disabled={busy || body.trim().length < 5} className={`${btn} btn-warn`}>Add to outbox</button>
      </div>
    </form>}

    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label="Donor message outbox">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-lg font-bold text-slate-900">Outbox</h3>
        </div>
      {data && <div role="group" aria-label="Show messages" className="mt-3 flex flex-wrap gap-2">{(['queued', 'sent', 'failed', 'cancelled', 'all'] as const).map((s) => <button key={s} type="button" aria-pressed={show === s} onClick={() => setShow(s)} className={`min-h-10 rounded-xl px-4 text-sm font-bold ${show === s ? 'bg-rose-800 text-white' : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}>{s === 'all' ? 'All' : s === 'queued' ? 'Waiting' : s.charAt(0).toUpperCase() + s.slice(1)} <span className="font-normal">({s === 'all' ? Object.values(data.counts).reduce((a, b) => a + b, 0) : data.counts[s] ?? 0})</span></button>)}</div>}
      {!data ? <p className="mt-2 text-sm text-slate-600">Loading…</p> : data.messages.filter((m) => show === 'all' || m.status === show).length === 0 ? <p className="mt-3 rounded-xl border border-dashed border-slate-300 p-5 text-center text-base text-slate-700">{show === 'queued' ? 'Nothing is waiting in the outbox.' : 'No messages here.'}</p>
        : <ul className="mt-3 grid gap-3">{data.messages.filter((m) => show === 'all' || m.status === show).map((m) => <li key={m.id} className="relative flex flex-wrap items-start justify-between gap-3 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 pl-6"><span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${m.status === 'queued' ? 'bg-amber-500' : m.status === 'sent' ? 'bg-emerald-700' : m.status === 'failed' ? 'bg-rose-700' : 'bg-slate-300'}`} />
          <div className="min-w-0 flex-1">
            <p className="text-sm"><span className={`mr-2 rounded px-2 py-0.5 text-xs font-bold uppercase ${STATUS_STYLE[m.status] ?? ''}`}>{m.status}</span><strong>{m.messageType === 'thank_you' ? 'Thank-you' : 'Blood needed'}</strong> · {m.donorName}{m.donorNumber ? ` (${m.donorNumber})` : ''} · {m.recipientPhone}</p>
            <p className="mt-1 text-base text-slate-800">{m.body}</p>
            <p className="text-sm text-slate-600">{new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(m.createdAt))}</p>
          </div>
          {canUpdate && m.status === 'queued' && <button type="button" disabled={busy} onClick={() => void cancel(m.id)} className={`${btn} btn-secondary`}>Cancel</button>}
        </li>)}</ul>}
    </section>
  </div>;
}
