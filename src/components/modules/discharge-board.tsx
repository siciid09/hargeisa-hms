'use client';

// Design spec B5: Discharge management is a board. Ready to go home / Waiting for billing /
// Discharged today. The balance of each stay comes from the stay-bill settlement API, the same
// one the discharge guard uses, so "Ready" means the discharge will not be refused for the bill.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { DsBadge, DsButton, DsEmpty, DsFilterBar, DsPage, DsPageHeader, DsTabs } from '@/components/ui/ds';
import { RecordLink } from '@/components/ui/record-link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { formatMrn } from '@/lib/mrn';

type Admission = {
  id: string; admissionNumber: string; patientId: string; patientName: string | null; medicalRecordNumber: string | null;
  admittedAt: string; dischargedAt: string | null; currentBedNumber: string | null; currentWardName: string | null;
};
type Settlement = { balance: string; needsPrice: number; settled: boolean; approval: { reason: string } | null };
/** null = the bill could not be checked; undefined = still checking. */
type Bills = Record<string, Settlement | null>;
type Column = 'ready' | 'billing' | 'done';

const columns: { value: Column; label: string; empty: string }[] = [
  { value: 'ready', label: 'Ready to go home', empty: 'No admitted patient has a settled bill.' },
  { value: 'billing', label: 'Waiting for billing', empty: 'No admitted patient is waiting for billing.' },
  { value: 'done', label: 'Discharged today', empty: 'Nobody has been discharged today.' },
];

function daysInHospital(row: Admission) {
  const day = (value: string | Date) => Date.parse(new Intl.DateTimeFormat('en-CA').format(new Date(value)));
  const days = Math.max(0, Math.round((day(row.dischargedAt ?? new Date()) - day(row.admittedAt)) / 86_400_000));
  return days === 0 ? 'Less than 1 day in hospital' : `${days} ${days === 1 ? 'day' : 'days'} in hospital`;
}
const columnOf = (bill: Settlement | null): Column => bill && (bill.settled || bill.approval) ? 'ready' : 'billing';
const usd = (value: string) => `USD ${Number(value).toFixed(2)}`;
const buttonLink = 'inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold btn-tone';

export function DischargeBoard() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const canDischarge = shell?.context.permissions.includes('discharges.create') ?? false;
  const canBill = shell?.context.permissions.includes('billing.read') ?? false;
  const [admitted, setAdmitted] = useState<Admission[]>([]);
  const [discharged, setDischarged] = useState<Admission[]>([]);
  const [bills, setBills] = useState<Bills>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<Column>('ready');
  const [tick, setTick] = useState(0);

  const get = useCallback(async <T,>(path: string, signal: AbortSignal) => {
    const response = await fetch(path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.success) throw new Error(body.error?.message || 'The discharge board could not be loaded.');
    return body as { data: T; meta?: { totalPages: number } };
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const { signal } = controller;
    const all = async (filter: Record<string, string>) => {
      const rows: Admission[] = [];
      for (let page = 1; ; page += 1) {
        const result = await get<Admission[]>(`/api/v1/admissions?${new URLSearchParams({ ...filter, page: String(page), limit: '100' })}`, signal);
        rows.push(...result.data);
        if (page >= (result.meta?.totalPages ?? 0)) return rows;
      }
    };
    const load = async () => {
      setLoading(true); setError(''); setBills({});
      const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
      const [staying, gone] = await Promise.all([all({ status: 'admitted' }), all({ dischargedFrom: midnight.toISOString() })]);
      setAdmitted(staying); setDischarged(gone); setLoading(false);
      // A few bills at a time: each check also brings the stay's charges up to date.
      const waiting = [...staying];
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let row = waiting.shift(); row && !signal.aborted; row = waiting.shift()) {
          const id = row.id;
          const bill = await get<Settlement>(`/api/v1/billing/admissions/${encodeURIComponent(id)}/settlement`, signal).then((r) => r.data).catch(() => null);
          if (!signal.aborted) setBills((current) => ({ ...current, [id]: bill }));
        }
      }));
    };
    const timer = window.setTimeout(() => { void load().catch((cause) => { if (!signal.aborted) { setError(cause instanceof Error ? cause.message : 'The discharge board could not be loaded.'); setLoading(false); } }); }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [get, tick, token]);

  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (row: Admission) => {
    const text = [row.patientName, row.medicalRecordNumber, formatMrn(row.medicalRecordNumber), row.admissionNumber, row.currentWardName, row.currentBedNumber && `bed ${row.currentBedNumber}`].filter(Boolean).join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const shown = admitted.filter(matches);
  const checked = shown.filter((row) => bills[row.id] !== undefined);
  const lists: Record<Column, Admission[]> = {
    ready: checked.filter((row) => columnOf(bills[row.id]) === 'ready'),
    billing: checked.filter((row) => columnOf(bills[row.id]) === 'billing'),
    done: discharged.filter(matches),
  };
  const unchecked = admitted.filter((row) => bills[row.id] === undefined).length;

  function card(row: Admission, column: Column) {
    const bill = column === 'done' ? undefined : bills[row.id];
    const record = `/admissions/${encodeURIComponent(row.id)}`;
    const view = <Link href={record} className={`${buttonLink} btn-secondary`}>View</Link>;
    return <article key={row.id} data-column={column} className={`grid gap-2 rounded-xl border border-l-4 border-slate-200 bg-white p-4 ${column === 'ready' ? 'border-l-emerald-500' : column === 'billing' ? 'border-l-amber-500' : 'border-l-slate-400'}`}>
      <div>
        <h3 className="text-base font-bold text-slate-900"><RecordLink kind="patient" id={row.patientId}>{row.patientName || 'Patient name not recorded'}</RecordLink></h3>
        <p className="text-sm text-slate-600">{formatMrn(row.medicalRecordNumber)}</p>
        <p className="text-sm text-slate-600">{[row.currentWardName, row.currentBedNumber && `Bed ${row.currentBedNumber}`].filter(Boolean).join(' · ') || (column === 'done' ? row.admissionNumber : 'No bed')}</p>
        <p className="text-sm text-slate-600">{daysInHospital(row)}</p>
      </div>
      {column !== 'done' && <div className="flex flex-wrap gap-2">
        {bill === null ? <DsBadge tone="warn">Bill could not be checked</DsBadge> : bill && <>
          {bill.settled && <DsBadge tone="good">Bill settled</DsBadge>}
          {bill.approval && !bill.settled && <DsBadge tone="info">Discharge approved · owes {usd(bill.balance)}</DsBadge>}
          {column === 'billing' && Number(bill.balance) > 0 && <DsBadge tone="bad">Owes {usd(bill.balance)}</DsBadge>}
          {column === 'billing' && bill.needsPrice > 0 && <DsBadge tone="warn">{bill.needsPrice === 1 ? '1 charge has no price' : `${bill.needsPrice} charges have no price`}</DsBadge>}
        </>}
      </div>}
      <div className="flex flex-wrap gap-2">
        {column === 'ready' && canDischarge ? <Link href={`${record}?discharge=1`} className={`${buttonLink} btn-confirm`}>Record discharge</Link>
          : column === 'billing' && canBill ? <Link href={`/billing/patients/${encodeURIComponent(row.patientId)}`} className={`${buttonLink} btn-confirm`}>Open patient bill</Link>
            : view}
        {column === 'billing' && canBill && view}
      </div>
    </article>;
  }

  return <DsPage area="clinical" className="space-y-5">
    <DsPageHeader title="Discharge management" description="Who can go home, who is waiting for billing, and who has left today." icon="door-exit" actions={<button type="button" onClick={() => setTick((value) => value + 1)}>Refresh</button>} />
    <DsFilterBar search={search} onSearch={setSearch} searchLabel="Search patient, MRN, ward or bed" placeholder="Name, MRN, ward…" count={loading ? undefined : shown.length + lists.done.length} onClear={() => setSearch('')} />
    {error && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5"><p role="alert" className="text-sm text-rose-900">{error}</p><DsButton size="sm" variant="secondary" onClick={() => setTick((value) => value + 1)}>Try again</DsButton></div>}
    {(loading || unchecked > 0) && !error && <p role="status" className="text-sm text-slate-600">{loading ? 'Loading patients…' : `Checking ${unchecked} ${unchecked === 1 ? 'bill' : 'bills'}…`}</p>}
    <div className="lg:hidden"><DsTabs label="Discharge columns" value={tab} onChange={setTab} tabs={columns.map((column) => ({ value: column.value, label: column.label, count: lists[column.value].length }))} /></div>
    <div className="grid items-start gap-4 lg:grid-cols-3">
      {columns.map((column) => <section key={column.value} aria-label={column.label} className={`${tab === column.value ? 'grid' : 'hidden lg:grid'} content-start gap-2`}>
        <h2 className="hidden text-sm font-semibold text-slate-900 lg:block">{column.label} ({lists[column.value].length})</h2>
        {lists[column.value].map((row) => card(row, column.value))}
        {!loading && !error && lists[column.value].length === 0 && (column.value === 'done' || unchecked === 0) && <div className="rounded-xl border border-slate-200 bg-white"><DsEmpty icon="door-exit" title="Nothing here">{search ? 'No patient matches the search.' : column.empty}</DsEmpty></div>}
      </section>)}
    </div>
  </DsPage>;
}
