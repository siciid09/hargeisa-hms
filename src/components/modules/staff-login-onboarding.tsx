'use client';

import { useEffect, useState } from 'react';
import { PASSWORD_RULE_TEXT, passwordRuleProblem } from '@/lib/password-rule';

type Role = { id: string; code: string; name: string; active?: boolean };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Result = { email: string; roles: Array<{ code: string; name: string }> };

const inputClass = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';

/** Readable temporary password: no look-alike characters, letters and digits guaranteed. */
export function generateTemporaryPassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz'; const digits = '23456789';
  const pick = (set: string, n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (v) => set[v % set.length]).join('');
  return `${pick(letters, 4)}-${pick(digits, 2)}${pick(letters, 3)}-${pick(digits + letters, 4)}`;
}

export function passwordHint(password: string, email: string) {
  const problem = passwordRuleProblem(password);
  if (problem) return problem;
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 3 && password.toLowerCase().includes(local)) return 'Must not contain the email name.';
  return '';
}

export function StaffLoginOnboarding({ staffId, defaultEmail, token, onCreated }: { staffId: string; defaultEmail: string | null; token: string; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [email, setEmail] = useState(defaultEmail ?? '');
  const [password, setPassword] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!open || roles) return;
    const c = new AbortController();
    fetch('/api/v1/roles?page=1&limit=100', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: c.signal })
      .then(async (r) => { const b = await r.json() as Envelope<Role[] | { items: Role[] }>; if (!r.ok || !b.success || !b.data) throw new Error(b.error?.message || 'Roles could not be loaded.'); return Array.isArray(b.data) ? b.data : b.data.items; })
      .then((list) => setRoles(list.filter((r) => r.active !== false).sort((a, b) => a.name.localeCompare(b.name))))
      .catch((e) => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Roles could not be loaded.'); });
    return () => c.abort();
  }, [open, roles, token]);

  const hint = password ? passwordHint(password, email) : '';
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Enter a valid email address.'); return; }
    if (passwordHint(password, email)) { setError(passwordHint(password, email)); return; }
    if (!selected.length) { setError('Choose at least one role.'); return; }
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/staff/${encodeURIComponent(staffId)}/login`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ email: email.trim(), temporaryPassword: password, roleIds: selected }),
      });
      const b = await r.json().catch(() => ({})) as Envelope<Result>;
      if (!r.ok || !b.success || !b.data) throw new Error(b.error?.message || 'The login could not be created.');
      setResult(b.data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The login could not be created.'); }
    finally { setBusy(false); }
  }

  if (result) return <div role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
    <p className="font-semibold">Login created for {result.email}</p>
    <p className="mt-1">Roles: {result.roles.map((r) => r.name).join(', ')}. Give the temporary password to the person privately; they must choose their own password at first sign-in.</p>
    <button type="button" onClick={() => { setPassword(''); onCreated(); }} className="mt-3 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white">Done</button>
  </div>;

  if (!open) return <div className="mt-3"><button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white btn-tone btn-confirm">Create login</button><p className="mt-2 text-sm text-slate-600">Only people who use the system need a login. Drivers, cleaners and other staff can have a staff record without one.</p></div>;

  return <form onSubmit={submit} aria-label="Create login" className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
    <label className="block text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Login email</span>
      <input type="email" autoComplete="off" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
    <label className="block text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Temporary password</span>
      <span className="flex gap-2"><input type="text" autoComplete="new-password" spellCheck={false} className={`${inputClass} font-mono`} value={password} onChange={(e) => setPassword(e.target.value)} required aria-describedby="temp-password-hint" />
        <button type="button" onClick={() => setPassword(generateTemporaryPassword())} className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 btn-tone btn-confirm">Generate</button></span>
      <span id="temp-password-hint" className={`mt-1 block text-xs ${hint ? 'text-amber-800' : 'text-slate-500'}`}>{hint || `${PASSWORD_RULE_TEXT} They must change it the first time they sign in.`}</span></label>
    <fieldset className="text-sm"><legend className="mb-1 text-xs font-semibold uppercase text-slate-500">Roles</legend>
      {roles === null ? <p className="text-slate-500">Loading roles…</p> : <div className="grid gap-1 sm:grid-cols-2">{roles.map((r) => <label key={r.id} className="flex items-center gap-2">
        <input type="checkbox" checked={selected.includes(r.id)} onChange={(e) => setSelected((s) => e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id))} />{r.name}</label>)}</div>}
    </fieldset>
    {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    <div className="flex gap-2">
      <button type="submit" disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 btn-tone btn-confirm">{busy ? 'Creating…' : 'Create login and assign roles'}</button>
      <button type="button" onClick={() => { setOpen(false); setError(''); }} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm btn-tone btn-danger">Cancel</button>
    </div>
  </form>;
}
