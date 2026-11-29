'use client';

// Settings > Security: the 6-digit authenticator sign-in (owner decision 2026-11-29). Optional for
// everyone, always on for administrators. Set-up happens on the /mfa page.
import Link from 'next/link';
import { useEffect, useState } from 'react';

type Status = { enabled: boolean; required: boolean; backupCodesLeft: number };

export function AuthenticatorSetting({ token }: { token: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const c = new AbortController();
    fetch('/api/v1/auth/mfa', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: c.signal })
      .then((r) => r.json())
      .then((b: { success?: boolean; data?: { enrolled: boolean; required: boolean; backupCodesLeft: number } }) => {
        if (b.success && b.data) setStatus({ enabled: b.data.enrolled, required: b.data.required, backupCodesLeft: b.data.backupCodesLeft });
      })
      .catch(() => { /* hidden when it cannot be read */ });
    return () => c.abort();
  }, [token]);

  async function turnOff() {
    if (!window.confirm('Turn off the authenticator? Your sign-in will need only your password.')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const r = await fetch('/api/v1/auth/mfa/turn-off', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const b = await r.json() as { success?: boolean; error?: { message?: string } };
      if (!r.ok || !b.success) throw new Error(b.error?.message || 'The authenticator could not be turned off.');
      setStatus((s) => s && { ...s, enabled: false, backupCodesLeft: 0 });
      setMessage('The authenticator is off.');
    } catch (e) { setError(e instanceof Error ? e.message : 'The authenticator could not be turned off.'); } finally { setBusy(false); }
  }

  if (!status) return null;
  return <section aria-label="Authenticator app" className="mt-6 max-w-xl rounded-xl border border-slate-200 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-semibold text-slate-900">Authenticator app</h3>
        <p className="mt-1 text-sm text-slate-600">A 6-digit code from an app on your phone at every sign-in, so a stolen password is not enough.{status.required ? ' Required for administrators.' : ''}</p></div>
      <span className={`rounded-full px-3 py-1 text-sm font-bold ${status.enabled ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-800'}`}>{status.enabled ? 'On' : 'Off'}</span>
    </div>
    {status.enabled && <p className="mt-2 text-sm text-slate-700">Backup codes left: <strong>{status.backupCodesLeft}</strong>{status.backupCodesLeft <= 2 ? '. Running low: ask an administrator to reset your authenticator, then set it up again to get new codes.' : ''}</p>}
    <div className="mt-3 flex flex-wrap gap-2">
      {!status.enabled && <Link href="/mfa?setup=1" className="inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800">Set up authenticator</Link>}
      {status.enabled && !status.required && <button type="button" disabled={busy} onClick={() => void turnOff()} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">{busy ? 'Turning off…' : 'Turn off'}</button>}
    </div>
    {message && <p role="status" className="mt-2 text-sm text-emerald-800">{message}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
  </section>;
}
