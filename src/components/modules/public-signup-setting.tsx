'use client';

// Settings > Security: switch public sign-up on or off (owner request 2026-11-24; ON for now).
import { useEffect, useState } from 'react';

export function PublicSignupSetting({ token, canRead, canUpdate }: { token: string; canRead: boolean; canUpdate: boolean }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!canRead) return;
    const c = new AbortController();
    fetch('/api/v1/settings/public-signup', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: c.signal })
      .then((r) => r.json()).then((b: { success?: boolean; data?: { enabled: boolean } }) => { if (b.success && b.data) setEnabled(b.data.enabled); })
      .catch(() => { /* hidden when it cannot be read */ });
    return () => c.abort();
  }, [token, canRead]);
  async function change(next: boolean) {
    setBusy(true); setError(''); setMessage('');
    try {
      const r = await fetch('/api/v1/settings/public-signup', { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next }) });
      const b = await r.json() as { success?: boolean; data?: { enabled: boolean }; error?: { message?: string } };
      if (!r.ok || !b.success || !b.data) throw new Error(b.error?.message || 'The setting could not be saved.');
      setEnabled(b.data.enabled); setMessage(b.data.enabled ? 'Public sign-up is on.' : 'Public sign-up is off. New accounts are created by staff only.');
    } catch (e) { setError(e instanceof Error ? e.message : 'The setting could not be saved.'); } finally { setBusy(false); }
  }
  if (!canRead || enabled === null) return null;
  return <section aria-label="Public sign-up" className="mt-6 max-w-xl rounded-xl border border-slate-200 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-semibold text-slate-900">Public sign-up</h3>
        <p className="mt-1 text-sm text-slate-600">When on, people can create their own account through this app. When off, only staff create accounts. (The patient app&apos;s own sign-up is set in Supabase.)</p></div>
      <span className={`rounded-full px-3 py-1 text-sm font-bold ${enabled ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-800'}`}>{enabled ? 'On' : 'Off'}</span>
    </div>
    {canUpdate && <button type="button" disabled={busy} onClick={() => void change(!enabled)} className="mt-3 min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">{busy ? 'Saving…' : enabled ? 'Turn public sign-up off' : 'Turn public sign-up on'}</button>}
    {message && <p role="status" className="mt-2 text-sm text-emerald-800">{message}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
  </section>;
}
