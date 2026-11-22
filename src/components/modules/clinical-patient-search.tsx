'use client';

// Medical Records (backlog 2026-11-22 item 7): one large search box (name, phone or MRN) that
// searches as you type, patient cards with the key facts, and the records this browser opened
// recently. Results come from /api/v1/patients/search (same search rule as every other box).
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/ui/icon';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type PatientRow = Record<string, unknown>;
type ApiEnvelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type Recent = { id: string; name: string; mrn: string; at: number };

const RECENT_KEY = 'hms.medicalRecords.recent';
const AVATAR_TONES = ['bg-blue-100 text-blue-800', 'bg-emerald-100 text-emerald-800', 'bg-violet-100 text-violet-800', 'bg-amber-100 text-amber-900', 'bg-rose-100 text-rose-800', 'bg-cyan-100 text-cyan-800'];

function value(row: PatientRow, ...keys: string[]): string | null {
  for (const key of keys) {
    const candidate = row[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  }
  return null;
}

function patientName(row: PatientRow) {
  return [
    value(row, 'preferred_name', 'preferredName') || value(row, 'first_name', 'firstName'),
    value(row, 'middle_name', 'middleName'),
    value(row, 'last_name', 'lastName'),
  ].filter(Boolean).join(' ') || 'Patient name not recorded';
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part.replace(/^TEST-/i, '')[0] ?? '').join('').toUpperCase() || '?';
}

function age(raw: string | null, estimated: unknown) {
  if (!raw) return null;
  const born = new Date(raw);
  if (Number.isNaN(born.valueOf())) return null;
  const now = new Date();
  let years = now.getUTCFullYear() - born.getUTCFullYear();
  if (now.getUTCMonth() < born.getUTCMonth() || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() < born.getUTCDate())) years -= 1;
  if (years < 1) {
    const months = Math.max(0, (now.getUTCFullYear() - born.getUTCFullYear()) * 12 + now.getUTCMonth() - born.getUTCMonth());
    return `${months} month${months === 1 ? '' : 's'}`;
  }
  return `${estimated === true ? '~' : ''}${years} yrs`;
}

function readRecent(): Recent[] {
  try { const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]'); return Array.isArray(parsed) ? parsed.slice(0, 6) : []; } catch { return []; }
}
function rememberRecent(entry: Omit<Recent, 'at'>) {
  try {
    const list = [{ ...entry, at: Date.now() }, ...readRecent().filter((item) => item.id !== entry.id)].slice(0, 6);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch { /* private window: recent list is a convenience only */ }
}

async function unwrap<T>(response: Response): Promise<T> {
  let envelope: ApiEnvelope<T>;
  try { envelope = await response.json() as ApiEnvelope<T>; }
  catch { throw new Error('Patient search could not be completed. Try again.'); }
  if (!response.ok || !envelope.success || envelope.data === undefined) {
    if (response.status === 403) throw new Error('Patient search is not available for your account.');
    throw new Error(envelope.error?.message || 'Patient search could not be completed. Try again.');
  }
  return envelope.data;
}

export function ClinicalPatientSearch() {
  const shell = useHospitalContext();
  const token = shell?.token || '';
  const canReadPatients = shell?.context.permissions.includes('patients.read') ?? false;
  const [term, setTerm] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [rows, setRows] = useState<PatientRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [recent, setRecent] = useState<Recent[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { const timer = window.setTimeout(() => setRecent(readRecent()), 0); return () => window.clearTimeout(timer); }, []);

  // Search as you type (after a short pause); Enter searches at once.
  useEffect(() => {
    const query = term.trim();
    const timer = window.setTimeout(() => setSubmitted(query.length >= 2 ? query : ''), query ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [term]);

  useEffect(() => {
    if (!token || !submitted) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setError('');
      fetch(`/api/v1/patients/search?${new URLSearchParams({ q: submitted.slice(0, 120), page: '1', limit: '20' })}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
        .then((response) => unwrap<PatientRow[]>(response))
        .then((data) => setRows(data))
        .catch((cause) => { if (!controller.signal.aborted) { setRows([]); setError(cause instanceof Error ? cause.message : 'Patient search could not be completed. Try again.'); } })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [submitted, token]);

  if (!canReadPatients) {
    return <main className="mx-auto max-w-4xl p-4 sm:p-8"><section className="rounded-xl border border-amber-200 bg-white p-6" role="alert"><h1 className="text-lg font-semibold text-slate-900">Patient access required</h1><p className="mt-2 text-sm text-slate-600">Patient search is not available for your current permissions.</p></section></main>;
  }

  const showResults = Boolean(submitted);
  return <main className="mx-auto w-full max-w-6xl space-y-6 p-4 pb-12 sm:p-6 lg:p-8">
    <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-blue-800 via-blue-700 to-sky-600 p-5 text-white shadow-lg sm:p-8">
      <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-20 right-24 h-40 w-40 rounded-full bg-white/5" />
      <div className="relative">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.16em] text-blue-100"><Icon name="hospital" size={16} /> {shell?.context.organizationName ?? 'Clinical workspace'}</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Medical Records</h1>
        <p className="mt-1 max-w-2xl text-base text-blue-50">Find a patient by name, phone number or MRN, then open their clinical record.</p>
        <form role="search" className="mt-5 flex flex-col gap-3 sm:flex-row" onSubmit={(event) => { event.preventDefault(); const query = term.trim(); if (!query) { setError('Type a patient name, phone number or MRN.'); inputRef.current?.focus(); return; } setSubmitted(query); }}>
          <label className="sr-only" htmlFor="clinical-patient-search">Search patients by name, phone or MRN</label>
          <div className="relative flex-1">
            <span aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"><Icon name="search" size={20} /></span>
            <input ref={inputRef} id="clinical-patient-search" type="search" value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Patient name, phone or MRN" autoComplete="off" autoFocus
              className="min-h-14 w-full rounded-xl border-0 bg-white py-2 pl-12 pr-4 text-lg text-slate-900 shadow-md outline-none placeholder:text-slate-400 focus:ring-4 focus:ring-white/40" />
          </div>
          <button type="submit" disabled={loading} className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-slate-900 px-6 text-base font-bold text-white shadow-md hover:bg-slate-800 disabled:cursor-wait disabled:opacity-70"><Icon name="search" size={18} />{loading ? 'Searching…' : 'Search'}</button>
        </form>
        <p className="mt-2 text-sm text-blue-100">Tip: phone numbers work in any form — 063 412 3456, +252 63 412 3456 or just the last digits.</p>
      </div>
    </section>

    {error && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-base text-amber-900" role="alert">{error}</p>}

    {!showResults && <section aria-label="Recently opened records" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Icon name="clock" size={18} /> Recently opened</h2>
      {recent.length ? <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{recent.map((item, index) => <li key={item.id}>
        <Link href={`/clinical/${encodeURIComponent(item.id)}`} onClick={() => rememberRecent(item)} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 transition hover:border-blue-300 hover:bg-blue-50/50">
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-bold ${AVATAR_TONES[index % AVATAR_TONES.length]}`}>{initials(item.name)}</span>
          <span className="min-w-0"><span className="block truncate text-base font-semibold text-slate-900">{item.name}</span><span className="block text-sm text-slate-500">{item.mrn}</span></span>
        </Link></li>)}</ul>
        : <p className="mt-2 text-base text-slate-500">Records you open will appear here for quick access on this computer.</p>}
    </section>}

    {showResults && loading && rows.length === 0 && <section className="grid gap-3 sm:grid-cols-2" aria-label="Searching patients">{[0, 1, 2, 3].map((n) => <div key={n} className="h-36 animate-pulse rounded-2xl bg-slate-100" />)}</section>}
    {showResults && !loading && !error && rows.length === 0 && <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <p className="text-lg font-semibold text-slate-800">No patient matches &ldquo;{submitted}&rdquo;</p>
      <p className="mt-1 text-base text-slate-500">Check the spelling, try part of the name, or search by phone or MRN.</p>
    </section>}
    {showResults && rows.length > 0 && <section aria-label="Patient search results">
      <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold text-slate-900">{rows.length === 20 ? 'First 20 matches' : `${rows.length} match${rows.length === 1 ? '' : 'es'}`}</h2>{loading && <span className="text-sm text-slate-500">Updating…</span>}</div>
      <ul className="grid gap-3 sm:grid-cols-2">{rows.map((row, index) => {
        const id = value(row, 'id');
        const name = patientName(row);
        const mrn = value(row, 'medical_record_number', 'medicalRecordNumber') || 'MRN not recorded';
        const status = value(row, 'status');
        const sex = value(row, 'sex_at_birth', 'sexAtBirth');
        const years = age(value(row, 'date_of_birth', 'dateOfBirth'), row.date_of_birth_estimated ?? row.dateOfBirthEstimated);
        const blood = [value(row, 'blood_group', 'bloodGroup'), value(row, 'rhesus_factor', 'rhesusFactor')].filter(Boolean).join(' ');
        const clan = value(row, 'clan');
        return <li key={id || mrn} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-blue-300 hover:shadow-md">
          <div className="flex items-start gap-3">
            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-full text-base font-bold ${AVATAR_TONES[index % AVATAR_TONES.length]}`}>{initials(name)}</span>
            <div className="min-w-0 flex-1">
              <h3 className="break-words text-lg font-bold leading-tight text-slate-900">{name}</h3>
              <p className="mt-0.5 font-mono text-sm font-semibold text-blue-800">{mrn}</p>
            </div>
            {status && status !== 'active' && <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold capitalize text-slate-700">{status.replaceAll('_', ' ')}</span>}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5 text-sm">
            {years && <span className="rounded-lg bg-slate-100 px-2 py-1 font-medium text-slate-700">{years}</span>}
            {sex && <span className="rounded-lg bg-slate-100 px-2 py-1 font-medium capitalize text-slate-700">{sex.replaceAll('_', ' ')}</span>}
            {blood && <span className="rounded-lg bg-rose-50 px-2 py-1 font-semibold text-rose-800">Blood {blood}</span>}
            {clan && <span className="rounded-lg bg-slate-100 px-2 py-1 font-medium text-slate-700">{clan}</span>}
          </div>
          {id && <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            <Link href={`/clinical/${encodeURIComponent(id)}`} onClick={() => rememberRecent({ id, name, mrn })} className="btn-tone btn-view inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg px-4 text-sm">Open clinical record <Icon name="arrow" size={15} /></Link>
            <Link href={`/patients/${encodeURIComponent(id)}`} onClick={() => rememberRecent({ id, name, mrn })} className="btn-tone btn-secondary inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm">Patient profile</Link>
          </div>}
        </li>;
      })}</ul>
    </section>}
  </main>;
}
