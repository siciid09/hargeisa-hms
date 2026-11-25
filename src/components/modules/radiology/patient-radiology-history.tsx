'use client';

import { useEffect, useState } from 'react';

type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Page<T> = { items: T[]; total: number };
type ImagingRow = { id: string; status: string; modality?: string | null; accessionNumber?: string | null; requestNumber?: string | null; serviceName?: string | null; studyDate?: string | null; issuedAt?: string | null; scheduledAt?: string | null };
type State = { orders: ImagingRow[]; studies: ImagingRow[]; reports: ImagingRow[]; loading: boolean; error: boolean; slow?: boolean };

export function PatientRadiologyHistory({ patientId, token, permissions }: { patientId: string; token: string; permissions: ReadonlySet<string> }) {
  const canOrders = permissions.has('imaging_orders.read');
  const canStudies = permissions.has('imaging_studies.read');
  const canReports = permissions.has('imaging_reports.read');
  const [state, setState] = useState<State>({ orders: [], studies: [], reports: [], loading: true, error: false });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    // Fix notes 2026-11-24 G11: never stay on "Loading…"; stop after 20 s and offer Retry.
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    const headers = { Authorization: `Bearer ${token}` };
    const load = async (endpoint: string, enabled: boolean): Promise<ImagingRow[]> => {
      if (!enabled) return [];
      const response = await fetch(`${endpoint}?${new URLSearchParams({ patientId, limit: '20' })}`, { headers, cache: 'no-store', signal });
      const body = await response.json() as Envelope<Page<ImagingRow>>;
      if (!response.ok || !body.success || !body.data) throw new Error('Restricted');
      return body.data.items;
    };
    void Promise.all([
      load('/api/v1/imaging-orders', canOrders),
      load('/api/v1/imaging-studies', canStudies),
      load('/api/v1/imaging-reports', canReports),
    ]).then(([orders, studies, reports]) => setState({ orders, studies, reports, loading: false, error: false }))
      .catch((cause) => { if (!controller.signal.aborted) setState({ orders: [], studies: [], reports: [], loading: false, error: true, slow: cause instanceof DOMException && cause.name === 'TimeoutError' }); });
    return () => controller.abort();
  }, [canOrders, canReports, canStudies, patientId, token, reload]);

  if (!canOrders && !canStudies && !canReports) return null;
  const total = state.orders.length + state.studies.length + state.reports.length;
  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><div className="flex items-center justify-between"><h2 className="text-base font-semibold text-slate-900">Radiology</h2>{total > 0 && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{total}</span>}</div>{state.loading ? <p className="mt-4 text-sm text-slate-500" role="status">Loading Radiology history…</p> : state.error ? <p className="mt-4 text-sm text-amber-800" role="status">{state.slow ? 'This is taking too long to load. Check the connection and press Retry.' : 'Radiology history could not be loaded.'} <button type="button" onClick={() => { setState((current) => ({ ...current, loading: true, error: false })); setReload((value) => value + 1); }} className="font-semibold underline">Retry</button></p> : total === 0 ? <p className="mt-4 text-sm text-slate-500">No imaging records are available for this patient.</p> : <div className="mt-4 grid gap-5 md:grid-cols-3">
    {canOrders && <HistoryList title="Orders" rows={state.orders} primary={(row) => row.requestNumber || row.serviceName || 'Imaging order'} when={(row) => row.scheduledAt} />}
    {canStudies && <HistoryList title="Studies" rows={state.studies} primary={(row) => row.accessionNumber || row.modality || 'Imaging study'} when={(row) => row.studyDate} />}
    {canReports && <HistoryList title="Reports" rows={state.reports} primary={(row) => row.accessionNumber || row.modality || 'Imaging report'} when={(row) => row.issuedAt} />}
  </div>}</section>;
}

function HistoryList({ title, rows, primary, when }: { title: string; rows: ImagingRow[]; primary: (row: ImagingRow) => string; when: (row: ImagingRow) => string | null | undefined }) {
  return <section><h3 className="text-sm font-semibold text-slate-800">{title} <span className="font-normal text-slate-500">({rows.length})</span></h3>{rows.length ? <ul className="mt-2 divide-y divide-slate-100">{rows.map((row) => <li key={row.id} className="py-2"><p className="text-sm font-medium text-slate-900">{primary(row)}</p><p className="mt-1 text-xs text-slate-500">{row.modality || 'Imaging'} · {row.status.replaceAll('_', ' ')} · {when(row) ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(new Date(when(row)!)) : 'Date not recorded'}</p></li>)}</ul> : <p className="mt-2 text-sm text-slate-500">No {title.toLowerCase()} recorded.</p>}</section>;
}
