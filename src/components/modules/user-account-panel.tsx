'use client';
import { DateField } from '@/components/ui/date-field';
import { LengthHint } from '@/components/ui/length-hint';

// Users & Access account controls (backlog 2026-11-21 item 5): edit name and phone, suspend or
// reactivate, set a temporary password, change a role's start/end dates, and the audit history.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PASSWORD_RULE_TEXT, passwordRuleProblem } from '@/lib/password-rule';

type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Profile = { id: string; firstName: string; fatherName: string; grandfatherName: string; phone: string; email: string | null; status: string; isSelf: boolean; mfaEnabled?: boolean };
type HistoryItem = { id: string; label: string; at: string; by: string | null; reason: string | null };

async function read<T>(response: Response, fallback: string): Promise<T> {
  let body: Envelope<T>;
  try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
  if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || fallback);
  return body.data;
}
const field = 'mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const btn = 'inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-bold btn-tone';
const when = (value: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

/** 12 characters from an unambiguous alphabet, always with letters and digits. */
function generatePassword() {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  const pick = (set: string) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];
  const chars = [pick(letters), pick(letters), pick(digits), pick(digits), ...Array.from({ length: 8 }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i -= 1) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

export function UserAccountPanel({ apiFetch, userId, canUpdate, onChanged }: { apiFetch: ApiFetch; userId: string; canUpdate: boolean; onChanged: () => void }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [mode, setMode] = useState<'' | 'edit' | 'suspend' | 'password' | 'mfa'>('');
  const [draft, setDraft] = useState({ firstName: '', fatherName: '', grandfatherName: '', phone: '' });
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tick, setTick] = useState(0);

  const load = useCallback(async (signal?: AbortSignal) => {
    const [p, h] = await Promise.all([
      apiFetch(`/api/v1/users/${encodeURIComponent(userId)}/account/profile`, { signal }).then((r) => read<Profile>(r, 'Account details could not be loaded.')),
      apiFetch(`/api/v1/users/${encodeURIComponent(userId)}/account/history`, { signal }).then((r) => read<HistoryItem[]>(r, 'History could not be loaded.')).catch(() => [] as HistoryItem[]),
    ]);
    setProfile(p); setHistory(h);
  }, [apiFetch, userId]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      load(controller.signal).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Account details could not be loaded.'); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [load, tick]);

  async function post(action: string, body: unknown, success: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await read<{ signInBlocked?: boolean }>(await apiFetch(`/api/v1/users/${encodeURIComponent(userId)}/account/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }), 'The change could not be saved.');
      setNotice(result.signInBlocked === false ? `${success} The sign-in service did not confirm the block; the account still cannot use the system.` : success);
      setMode(''); setReason(''); setTick((value) => value + 1); onChanged();
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The change could not be saved.'); return false; }
    finally { setBusy(false); }
  }

  if (!profile) return error ? <p role="alert" className="mt-5 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null;
  const suspended = profile.status !== 'active';

  return <section className="mt-5 space-y-4" aria-label="Account administration">
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    {canUpdate && <div className="rounded-2xl border border-slate-200 p-4">
      <h3 className="text-base font-bold text-slate-900">Manage account</h3>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={`${btn} btn-secondary`} onClick={() => { setMode(mode === 'edit' ? '' : 'edit'); setDraft({ firstName: profile.firstName, fatherName: profile.fatherName, grandfatherName: profile.grandfatherName, phone: profile.phone }); setError(''); }}>Edit name and phone</button>
        {!profile.isSelf && (suspended
          ? <button type="button" disabled={busy} className={`${btn} btn-confirm`} onClick={() => void post('reactivate', {}, 'Account reactivated. The person can sign in again.')}>Reactivate account</button>
          : <button type="button" className={`${btn} btn-danger`} onClick={() => { setMode(mode === 'suspend' ? '' : 'suspend'); setReason(''); setError(''); }}>Suspend account</button>)}
        {!profile.isSelf && <button type="button" className={`${btn} btn-warn`} onClick={() => { setMode(mode === 'password' ? '' : 'password'); setPassword(generatePassword()); setError(''); }}>Set temporary password</button>}
        {!profile.isSelf && profile.mfaEnabled && <button type="button" className={`${btn} btn-warn`} onClick={() => { setMode(mode === 'mfa' ? '' : 'mfa'); setReason(''); setError(''); }}>Reset authenticator</button>}
      </div>

      {mode === 'edit' && <form className="mt-4 grid gap-3 sm:grid-cols-2" aria-label="Edit name and phone" onSubmit={(event: FormEvent) => { event.preventDefault(); void post('profile', { firstName: draft.firstName, fatherName: draft.fatherName || null, grandfatherName: draft.grandfatherName || null, phone: draft.phone || null }, 'Name and phone saved.'); }}>
        <label className="text-sm font-semibold text-slate-700">First name<input required maxLength={120} className={field} value={draft.firstName} onChange={(e) => setDraft({ ...draft, firstName: e.target.value })} placeholder="e.g. Amina" /></label>
        <label className="text-sm font-semibold text-slate-700">Father&rsquo;s name<input maxLength={120} className={field} value={draft.fatherName} onChange={(e) => setDraft({ ...draft, fatherName: e.target.value })} placeholder="e.g. Ahmed" /></label>
        <label className="text-sm font-semibold text-slate-700">Grandfather&rsquo;s name<input maxLength={120} className={field} value={draft.grandfatherName} onChange={(e) => setDraft({ ...draft, grandfatherName: e.target.value })} placeholder="e.g. Hassan" /></label>
        <label className="text-sm font-semibold text-slate-700">Phone<input type="tel" maxLength={30} className={field} value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} placeholder="+252 63 412 3456" /></label>
        <div className="flex gap-2 sm:col-span-2"><button type="submit" disabled={busy || !draft.firstName.trim()} className={`${btn} btn-confirm`}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className={`${btn} btn-secondary`} onClick={() => setMode('')}>Cancel</button></div>
      </form>}

      {mode === 'suspend' && <form className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3" aria-label="Suspend account" onSubmit={(event: FormEvent) => { event.preventDefault(); void post('suspend', { reason }, 'Account suspended. Sign-in and all open sessions are blocked now.'); }}>
        <p className="text-sm text-rose-900">The person is signed out of every screen straight away and cannot sign in until you reactivate the account. Their records and history are kept.</p>
        <label className="mt-2 block text-sm font-semibold text-rose-900">Reason (required)<input required minLength={3} maxLength={500} className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Left the hospital on 20 Nov" /><LengthHint value={reason} min={3} /></label>
        <div className="mt-3 flex gap-2"><button type="submit" disabled={busy || reason.trim().length < 3} className={`${btn} btn-danger`}>{busy ? 'Suspending…' : 'Suspend now'}</button><button type="button" className={`${btn} btn-secondary`} onClick={() => setMode('')}>Cancel</button></div>
      </form>}

      {mode === 'password' && <form className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3" aria-label="Set temporary password" onSubmit={(event: FormEvent) => { event.preventDefault(); void post('temporary-password', { temporaryPassword: password }, `Temporary password set. Give it to the person privately: ${password} — they must choose a new one when they next sign in.`); }}>
        <p className="text-sm text-amber-900">Use this when someone forgets their password. They must change it the next time they sign in.</p>
        <label className="mt-2 block text-sm font-semibold text-amber-900">Temporary password<span className="mt-1 flex gap-2"><input required minLength={10} maxLength={72} className={`${field} mt-0 font-mono`} value={password} onChange={(e) => setPassword(e.target.value)} /><button type="button" className={`${btn} btn-secondary`} onClick={() => setPassword(generatePassword())}>New</button></span></label>
        <p className="mt-1 text-xs text-amber-800">{PASSWORD_RULE_TEXT}</p>
        <div className="mt-3 flex gap-2"><button type="submit" disabled={busy || passwordRuleProblem(password) !== null} className={`${btn} btn-warn`}>{busy ? 'Saving…' : 'Set password'}</button><button type="button" className={`${btn} btn-secondary`} onClick={() => setMode('')}>Cancel</button></div>
      </form>}

      {mode === 'mfa' && <form className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3" aria-label="Reset authenticator" onSubmit={(event: FormEvent) => { event.preventDefault(); void post('mfa-reset', { reason }, 'Authenticator removed. At the next sign-in the person sets up a new one (administrators must; others may).'); }}>
        <p className="text-sm text-amber-900">Use this when someone lost the phone with their authenticator and has no backup code. Their old authenticator and backup codes stop working.</p>
        <label className="mt-2 block text-sm font-semibold text-amber-900">Reason (required)<input required minLength={3} maxLength={500} className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Phone lost, confirmed in person" /><LengthHint value={reason} min={3} /></label>
        <div className="mt-3 flex gap-2"><button type="submit" disabled={busy || reason.trim().length < 3} className={`${btn} btn-warn`}>{busy ? 'Resetting…' : 'Reset authenticator'}</button><button type="button" className={`${btn} btn-secondary`} onClick={() => setMode('')}>Cancel</button></div>
      </form>}
    </div>}

    <div className="rounded-xl bg-blue-50 p-3 text-sm leading-6 text-blue-900">
      <p><strong>Access comes from roles.</strong> If someone needs a special mix of permissions, create a custom role on the <a href="/roles" className="font-semibold underline">Roles</a> page and assign it, rather than giving one person extra permissions.</p>
      <p className="mt-1"><strong>Not every staff member needs a login.</strong> Drivers, cleaners and other staff who do not use the system can have a staff record only.</p>
    </div>

    <div>
      <h3 className="text-base font-bold text-slate-900">History</h3>
      {history === null ? <p className="mt-2 text-sm text-slate-500">Loading…</p> : history.length === 0 ? <p className="mt-2 text-sm text-slate-500">No account changes recorded yet.</p>
        : <ol className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200" aria-label="Account history">{history.map((item) => <li key={item.id} className="px-3 py-2 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><strong className="text-slate-900">{item.label}</strong><span className="text-xs text-slate-500">{when(item.at)}</span></div>
          <p className="text-xs text-slate-600">{item.by ? `By ${item.by}` : 'By the system'}{item.reason ? ` · ${item.reason}` : ''}</p>
        </li>)}</ol>}
    </div>
  </section>;
}

/** Start/end dates for one role assignment (existing PATCH /users/{id}/roles/{assignmentId}). */
export function RoleDatesEditor({ apiFetch, userId, assignmentId, startsAt, endsAt, onSaved }: { apiFetch: ApiFetch; userId: string; assignmentId: string; startsAt: string | null; endsAt: string | null; onSaved: () => void }) {
  const day = (value: string | null) => (value ? value.slice(0, 10) : '');
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(day(startsAt));
  const [end, setEnd] = useState(day(endsAt));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (start && end && end < start) { setError('The end date must be on or after the start date.'); return; }
    setBusy(true); setError('');
    try {
      await read(await apiFetch(`/api/v1/users/${encodeURIComponent(userId)}/roles/${encodeURIComponent(assignmentId)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        // Start of the start day, end of the end day.
        body: JSON.stringify({ startsAt: start ? new Date(`${start}T00:00:00`).toISOString() : null, endsAt: end ? new Date(`${end}T23:59:59`).toISOString() : null }),
      }), 'The dates could not be saved.');
      setOpen(false); onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The dates could not be saved.'); }
    finally { setBusy(false); }
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold btn-tone btn-secondary">Change dates</button>;
  return <form onSubmit={save} className="mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-2" aria-label="Role dates">
    <label className="text-xs font-semibold text-slate-700">Starts<DateField value={start} onChange={(nextDate) => setStart(nextDate)} /></label>
    <label className="text-xs font-semibold text-slate-700">Ends<DateField value={end} min={start || undefined} onChange={(nextDate) => setEnd(nextDate)} /></label>
    <button type="submit" disabled={busy} className="h-10 rounded-lg px-3 text-sm font-bold btn-tone btn-confirm">{busy ? 'Saving…' : 'Save dates'}</button>
    <button type="button" onClick={() => setOpen(false)} className="h-10 rounded-lg px-3 text-sm font-bold btn-tone btn-secondary">Cancel</button>
    {error && <p role="alert" className="w-full text-xs text-rose-700">{error}</p>}
  </form>;
}
