'use client';

// FIX-LIST 1 (owner 2026-12-07): reception sees the patient-app requests that wait for an answer, oldest first,
// with how long they have waited in working time. A click opens the request (Accept request / Decline request).
// The list refreshes every minute and after each change on the page.
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/lib/dates';

type Waiting = { id: string; patientName: string; medicalRecordNumber: string | null; clinic: string | null; doctor: string | null;
  start: string; askedAt: string; waitedWorkingMinutes: number; remindedAt: string | null; escalatedAt: string | null };

const waited = (min: number) => min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;

export function WaitingAppRequests({ apiFetch, facilityId, reload, onOpen }: {
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>;
  facilityId: string;
  reload: number;
  onOpen: (appointmentId: string) => void;
}) {
  const [items, setItems] = useState<Waiting[] | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setTick((v) => v + 1), 60_000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    let live = true;
    const q = facilityId ? `?facilityId=${encodeURIComponent(facilityId)}` : '';
    apiFetch(`/api/v1/appointments/app-requests${q}`).then(async (r) => {
      const body = await r.json().catch(() => null) as { success?: boolean; data?: Waiting[]; error?: { message?: string } } | null;
      if (!live) return;
      if (!r.ok || !body?.success) { setError(body?.error?.message ?? 'Waiting app requests could not be loaded.'); return; }
      setError(''); setItems(body.data ?? []);
    }).catch(() => { if (live) setError('Waiting app requests could not be loaded.'); });
    return () => { live = false; };
  }, [apiFetch, facilityId, reload, tick]);

  if (error) return <div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{error}</div>;
  if (!items || items.length === 0) return null;
  return <section aria-labelledby="waiting-app-requests" className="mb-4 rounded-2xl border border-amber-300 bg-amber-50 p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="waiting-app-requests" className="text-base font-bold text-amber-950">Waiting app requests <span className="tabular-nums">({items.length})</span></h2>
      <p className="text-xs text-amber-900">Oldest first. Answer within 2 working hours. Not answered 2 hours before the time: cancelled automatically.</p>
    </div>
    <ul className="mt-3 grid gap-2" aria-label="Waiting app requests">
      {items.map((a) => <li key={a.id}>
        <button type="button" onClick={() => onOpen(a.id)} className={`flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-l-[5px] border-amber-200 bg-white px-4 py-3 text-left text-sm hover:border-amber-400 ${a.escalatedAt ? 'border-l-rose-700' : a.waitedWorkingMinutes >= 120 ? 'border-l-amber-500' : 'border-l-slate-300'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-600`}>
          <span className="min-w-48 font-bold text-slate-950">{a.patientName}{a.medicalRecordNumber ? <span className="ml-2 font-normal text-slate-600">{a.medicalRecordNumber}</span> : null}</span>
          <span className="text-slate-800">{formatDateTime(a.start)}</span>
          <span className="text-slate-700">{[a.clinic, a.doctor].filter(Boolean).join(' · ')}</span>
          <span className={`ml-auto whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold ${a.escalatedAt ? 'bg-rose-100 text-rose-900' : a.waitedWorkingMinutes >= 120 ? 'bg-amber-200 text-amber-950' : 'bg-slate-100 text-slate-800'}`}>
            Waiting {waited(a.waitedWorkingMinutes)}{a.escalatedAt ? ', head of department told' : a.remindedAt ? ', reminder sent' : ''}
          </span>
          <span aria-hidden="true" className="text-sm font-bold text-amber-900">Open ›</span>
        </button>
      </li>)}
    </ul>
  </section>;
}
