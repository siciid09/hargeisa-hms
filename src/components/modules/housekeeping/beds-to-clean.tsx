'use client';

// M6 (owner 2026-11-23): beds freed by a discharge, bed move or transfer wait here until
// housekeeping marks them clean; then they are available for the next patient.
import { useCallback, useEffect, useState } from 'react';

type Bed = { id: string; bedNumber: string; roomNumber: string | null; wardName: string; facilityName: string; cleaningSince: string | null };
const when = (v: string | null) => (v ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Mogadishu' }).format(new Date(v)) : '');

export function BedsToClean({ token }: { token: string }) {
  const [beds, setBeds] = useState<Bed[] | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await fetch('/api/v1/beds/cleaning', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    const b = await r.json().catch(() => ({})) as { success?: boolean; data?: Bed[] };
    setBeds(r.ok && b.success && Array.isArray(b.data) ? b.data : null);
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  async function markClean(bed: Bed) {
    setBusy(bed.id); setError(''); setMessage('');
    try {
      const r = await fetch(`/api/v1/beds/${encodeURIComponent(bed.id)}/mark-clean`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
      const b = await r.json() as { success?: boolean; error?: { message?: string } };
      if (!r.ok || !b.success) throw new Error(b.error?.message || 'The bed could not be marked clean.');
      setMessage(`${bed.wardName} · Bed ${bed.bedNumber} is clean and available.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'The bed could not be marked clean.'); } finally { setBusy(''); }
  }
  if (beds === null) return null; // no permission or not loaded: the panel stays hidden
  return <section aria-label="Beds to clean" className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-bold text-slate-900">Beds to clean</h2><p className="text-sm text-slate-600">A bed freed by a discharge or move is not given to the next patient until it is marked clean.</p></div>
    {message && <p role="status" className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{message}</p>}
    {error && <p role="alert" className="mt-3 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {beds.length === 0 ? <p className="mt-3 text-sm text-slate-600">No beds are waiting for cleaning.</p>
      : <ul className="mt-3 divide-y divide-slate-100">{beds.map((bed) => <li key={bed.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
        <div><p className="font-semibold text-slate-900">{bed.wardName} · Bed {bed.bedNumber}{bed.roomNumber ? ` · Room ${bed.roomNumber}` : ''}</p>
          <p className="text-xs text-slate-600">{bed.facilityName}{bed.cleaningSince ? ` · waiting since ${when(bed.cleaningSince)}` : ''}</p></div>
        <button type="button" disabled={Boolean(busy)} onClick={() => void markClean(bed)} className="min-h-10 rounded-lg bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-50">{busy === bed.id ? 'Saving…' : 'Mark clean'}</button>
      </li>)}</ul>}
  </section>;
}
