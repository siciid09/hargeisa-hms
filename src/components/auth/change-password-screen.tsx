'use client';

// First sign-in with a temporary password: the server refuses everything else until the person
// chooses their own password. After the change the session is refreshed so the new token no
// longer carries the must-change flag.
import { useRouter } from 'next/navigation';
import { PasswordInput } from '@/components/ui/password-input';
import { PASSWORD_RULE_TEXT, passwordRuleProblem } from '@/lib/password-rule';
import { useEffect, useState } from 'react';

type Session = { accessToken?: string | null; refreshToken?: string | null; mustChangePassword?: boolean };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
const inputClass = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';

export function newPasswordProblem(current: string, next: string, confirm: string) {
  const problem = passwordRuleProblem(next);
  if (problem) return problem;
  if (next === current) return 'The new password must be different from the temporary one.';
  if (next !== confirm) return 'The two new passwords do not match.';
  return '';
}

function readSession(): Session | null {
  try { return JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null; } catch { return null; }
}

export function ChangePasswordScreen() {
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!readSession()?.accessToken) router.replace('/'); }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = newPasswordProblem(current, next, confirm);
    if (problem) { setError(problem); return; }
    const session = readSession();
    if (!session?.accessToken) { router.replace('/'); return; }
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/v1/profile/password', { method: 'POST', cache: 'no-store',
        headers: { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, newPassword: next, confirmPassword: confirm }) });
      const b = await r.json().catch(() => ({})) as Envelope<{ session?: { accessToken: string; refreshToken: string } }>;
      if (!r.ok || !b.success) throw new Error(b.error?.message || 'Your password could not be changed.');
      const refreshed = await fetch('/api/v1/auth/refresh', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: b.data?.session?.refreshToken ?? session.refreshToken }) });
      const rb = await refreshed.json().catch(() => ({})) as Envelope<Session>;
      if (!refreshed.ok || !rb.success || !rb.data?.accessToken) { sessionStorage.removeItem('hms-session'); router.replace('/'); return; }
      sessionStorage.setItem('hms-session', JSON.stringify({ ...session, ...rb.data, refreshToken: rb.data.refreshToken || b.data?.session?.refreshToken || session.refreshToken, mustChangePassword: false }));
      router.replace('/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your password could not be changed.');
      setBusy(false);
    }
  }

  return <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
    <form onSubmit={submit} aria-labelledby="change-password-title" className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div><h1 id="change-password-title" className="text-xl font-semibold text-slate-950">Choose your password</h1>
        <p className="mt-1 text-sm text-slate-600">You signed in with a temporary password. Choose your own to continue.</p></div>
      <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">Temporary password</span>
        <PasswordInput label="Temporary password" autoComplete="current-password" className={inputClass} value={current} onChange={(e) => setCurrent(e.target.value)} required /></label>
      <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">New password</span>
        <PasswordInput label="New password" autoComplete="new-password" className={inputClass} value={next} onChange={(e) => setNext(e.target.value)} required aria-describedby="password-rule" />
        <span id="password-rule" className="mt-1 block text-xs text-slate-600">{PASSWORD_RULE_TEXT}</span></label>
      <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">Repeat new password</span>
        <PasswordInput label="Repeat new password" autoComplete="new-password" className={inputClass} value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></label>
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      <button type="submit" disabled={busy} className="min-h-11 w-full rounded-lg bg-blue-700 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save and continue'}</button>
    </form>
  </main>;
}
