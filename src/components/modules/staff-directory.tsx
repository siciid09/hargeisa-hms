'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import { useEffect, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type Entry = { id: string; name: string; title: string | null; phone: string | null; email: string | null;
  departments: Array<{ id: string; name: string; jobTitle: string | null; primary: boolean }>; onDuty: boolean; onDutyIn: string | null; onDutyUntil: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
const time = (v: string | null) => (v ? new Intl.DateTimeFormat('en-GB', { timeStyle: 'short' }).format(new Date(v)) : '');

export function StaffDirectory() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [onDutyOnly, setOnDutyOnly] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const requestKey = `${search}|${onDutyOnly}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    if (!token) return;
    const c = new AbortController();
    const params = new URLSearchParams();
    if (search) params.set('q', search);
    if (onDutyOnly) params.set('onDuty', 'true');
    fetch(`/api/v1/staff-directory?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: c.signal })
      .then(async (r) => { const b = await r.json() as Envelope<Entry[]>; if (!r.ok || !b.success || !b.data) throw new Error(b.error?.message || 'The directory could not be loaded.'); return b.data; })
      .then((d) => { setEntries(d); setError(''); setLoadedKey(requestKey); })
      .catch((e) => { if (!c.signal.aborted) { setError(e instanceof Error ? e.message : 'The directory could not be loaded.'); setLoadedKey(requestKey); } });
    return () => c.abort();
  }, [token, search, onDutyOnly, requestKey]);

  return <DsPage area="people" className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
    <DsPageHeader title="Staff directory" description="Find colleagues by name, title or department. On-duty staff are listed first." icon="address-book" />
    <form onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); }} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <label className="min-w-64 flex-1 text-sm"><span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Search</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} placeholder="Name, title or department" className="min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" /></label>
      <label className="flex min-h-10 items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={onDutyOnly} onChange={(e) => setOnDutyOnly(e.target.checked)} />On duty now</label>
      <button type="submit" className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white btn-tone btn-view">Search</button>
    </form>
    {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {loading && !entries ? <p className="text-sm text-slate-500">Loading directory…</p>
      : entries && entries.length === 0 ? <p className="text-sm text-slate-500">No staff match.</p>
      : <ul className={`grid gap-3 sm:grid-cols-2 lg:grid-cols-3 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>{(entries ?? []).map((s) => <li key={s.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-2"><div><p className="font-semibold text-slate-950">{s.name}</p><p className="text-sm text-slate-600">{s.title ?? '—'}</p></div>
            {s.onDuty && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800" title={s.onDutyIn ?? undefined}>On duty{s.onDutyUntil ? ` until ${time(s.onDutyUntil)}` : ''}</span>}</div>
          {s.departments.length > 0 && <p className="mt-2 text-sm text-slate-700">{s.departments.map((d) => `${d.name}${d.jobTitle ? ` (${d.jobTitle})` : ''}`).join(' · ')}</p>}
          <div className="mt-2 space-y-0.5 text-sm">{s.phone && <a className="block text-blue-700 hover:underline" href={`tel:${s.phone.replace(/[^+\d]/g, '')}`}>{s.phone}</a>}
            {s.email && <a className="block break-all text-blue-700 hover:underline" href={`mailto:${s.email}`}>{s.email}</a>}
            {!s.phone && !s.email && <span className="text-slate-400">No contact details on file</span>}</div>
        </li>)}</ul>}
  </DsPage>;
}
