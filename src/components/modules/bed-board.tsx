'use client';

// Bed board (C11): every ward and bed, occupied or free, and who is in which bed. The patient
// name opens the patient record; the bed opens the admission (when occupied).
import { useEffect, useState } from 'react';
import { RecordLink } from '@/components/ui/record-link';
import { humanizeLabel } from '@/lib/labels';

type Bed = {
  id: string; bedNumber: string; bedType: string | null; operationalStatus: string; active: boolean; roomNumber: string | null;
  occupied: boolean; assignedAt: string | null; patientId: string | null; patientName: string | null; patientMrn: string | null; admissionId: string | null; admissionNumber: string | null;
};
type Ward = { id: string; name: string; code: string | null; wardType: string | null; facilityName: string; totals: { beds: number; occupied: number; free: number; unavailable: number }; beds: Bed[] };

// M6: a bed freed by a discharge or move needs cleaning before the next patient.
const stateOf = (bed: Bed) => bed.occupied ? 'occupied' : bed.active && bed.operationalStatus === 'available' ? 'free' : bed.active && bed.operationalStatus === 'cleaning' ? 'cleaning' : 'unavailable';
const STYLE = {
  occupied: 'border-rose-200 bg-rose-50',
  free: 'border-emerald-200 bg-emerald-50',
  cleaning: 'border-amber-300 bg-amber-50',
  unavailable: 'border-slate-200 bg-slate-100',
} as const;
const BADGE = {
  occupied: 'bg-rose-700 text-white',
  free: 'bg-emerald-700 text-white',
  cleaning: 'bg-amber-200 text-amber-950',
  unavailable: 'bg-slate-600 text-white',
} as const;
const BAR = { occupied: 'bg-rose-700', free: 'bg-emerald-700', cleaning: 'bg-amber-500', unavailable: 'bg-slate-500' } as const;
const STATE_LABEL = { occupied: 'Occupied', free: 'Free', cleaning: 'Needs cleaning' } as const;
const since = (iso: string | null) => iso ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(new Date(iso)) : '';

export function BedBoard({ token, facilityId }: { token: string; facilityId?: string }) {
  const [wards, setWards] = useState<Ward[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'free' | 'occupied' | 'cleaning'>('all');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(facilityId ? { facilityId } : {});
    fetch(`/api/v1/beds/board?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
      .then(async (response) => { const body = await response.json(); if (!response.ok || !body.success) throw new Error(body.error?.message || 'The bed board could not be loaded.'); setWards(body.data); setError(''); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'The bed board could not be loaded.'); });
    return () => controller.abort();
  }, [token, facilityId, reload]);

  const totals = (wards ?? []).reduce((sum, w) => ({ beds: sum.beds + w.totals.beds, occupied: sum.occupied + w.totals.occupied, free: sum.free + w.totals.free }), { beds: 0, occupied: 0, free: 0 });

  return <section aria-labelledby="bed-board-title" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="bed-board-title" className="text-lg font-semibold text-slate-950">Bed board</h2>
        <p className="mt-1 text-sm text-slate-600">{wards ? `${totals.occupied} of ${totals.beds} beds occupied · ${totals.free} free` : 'Who is in which bed, ward by ward.'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show beds" className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
          {(['all', 'free', 'occupied', 'cleaning'] as const).map((value) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
            className={`min-h-9 rounded-md px-3 text-sm font-semibold ${filter === value ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{value === 'all' ? 'All beds' : STATE_LABEL[value]}</button>)}
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} className="min-h-9 rounded-md px-3 text-sm btn-tone btn-secondary">Refresh</button>
      </div>
    </div>
    {error && <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {!wards && !error && <p role="status" className="mt-4 text-sm text-slate-500">Loading beds…</p>}
    {wards && !wards.length && <p className="mt-4 text-sm text-slate-500">No active wards yet. Add a ward, a room and beds below.</p>}
    <div className="mt-4 space-y-5">
      {(wards ?? []).map((ward) => {
        const beds = ward.beds.filter((bed) => filter === 'all' || stateOf(bed) === filter);
        return <div key={ward.id} aria-label={`Ward ${ward.name}`} role="region">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-2">
            <h3 className="text-base font-semibold text-slate-900">{ward.name}{ward.code ? <span className="ml-2 text-xs font-medium text-slate-500">{ward.code}</span> : null}</h3>
            <p className="text-xs font-medium text-slate-600"><span className="text-rose-700">{ward.totals.occupied} occupied</span> · <span className="text-emerald-700">{ward.totals.free} free</span>{ward.totals.unavailable ? ` · ${ward.totals.unavailable} out of use` : ''} · {ward.facilityName}</p>
          </div>
          {!ward.beds.length ? <p className="mt-2 text-sm text-slate-500">No beds in this ward yet.</p>
            : !beds.length ? <p className="mt-2 text-sm text-slate-500">No {filter === 'cleaning' ? 'beds that need cleaning' : `${filter} beds`} in this ward.</p>
              : <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{beds.map((bed) => {
                const state = stateOf(bed);
                return <li key={bed.id} className={`relative flex min-h-44 flex-col overflow-hidden rounded-2xl border bg-white pl-2 ${STYLE[state]}`} data-bed-state={state}>
                  <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${BAR[state]}`} />
                  <div className="flex items-start justify-between gap-2 p-4 pb-0">
                    <div className="min-w-0"><p className="text-xs font-semibold text-slate-600">Bed</p>
                      <p className="text-3xl font-bold leading-none tracking-tight text-slate-950 [overflow-wrap:anywhere]">{bed.occupied && bed.admissionId ? <RecordLink kind="admission" id={bed.admissionId}><span className="sr-only">Bed </span><span className="font-bold">{bed.bedNumber}</span></RecordLink> : bed.bedNumber}</p></div>
                    <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold ${BADGE[state]}`}>{state === 'unavailable' ? humanizeLabel(bed.operationalStatus || 'Out of use') : STATE_LABEL[state]}</span>
                  </div>
                  <div className="flex-1 p-4 pt-3">
                    {bed.occupied
                      ? <><p className="text-lg font-bold leading-snug text-slate-950 [overflow-wrap:anywhere]">{bed.patientId ? <RecordLink kind="patient" id={bed.patientId}><span className="font-bold">{bed.patientName}</span></RecordLink> : bed.patientName}</p>
                        <p className="mt-1 text-sm text-slate-700">{[bed.patientMrn, bed.admissionNumber].filter(Boolean).join(' · ')}</p>
                        {bed.assignedAt && <p className="text-sm text-slate-700">Since {since(bed.assignedAt)}</p>}</>
                      : <p className="text-base font-semibold text-slate-800">{state === 'free' ? 'Ready for a patient' : state === 'cleaning' ? 'Waiting for housekeeping' : 'Not available'}</p>}
                  </div>
                  <p className="border-t border-slate-200 bg-white/70 px-4 py-2 text-sm text-slate-700">{[ward.name, bed.roomNumber && `Room ${bed.roomNumber}`, bed.bedType && humanizeLabel(bed.bedType)].filter(Boolean).join(' · ')}</p>
                </li>;
              })}</ul>}
        </div>;
      })}
    </div>
  </section>;
}
