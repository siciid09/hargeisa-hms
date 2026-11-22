'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/ui/icon';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type PatientRow = Record<string, unknown>;
type ApiEnvelope<T> = { success?: boolean; data?: T; error?: { message?: string } };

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

function formatDate(raw: string | null) {
  if (!raw) return 'Date of birth not recorded';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.valueOf())) return 'Date of birth not recorded';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(parsed);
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
  const [rows, setRows] = useState<PatientRow[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function search(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = term.trim();
    if (!query) {
      setRows([]);
      setSearched(false);
      setError('Enter a patient name or medical record number.');
      return;
    }
    if (query.length > 120) {
      setError('Search text must be 120 characters or fewer.');
      return;
    }
    setLoading(true);
    setError('');
    setSearched(true);
    try {
      const response = await fetch(`/api/v1/patients/search?${new URLSearchParams({ q: query, page: '1', limit: '12' })}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      setRows(await unwrap<PatientRow[]>(response));
    } catch (cause) {
      setRows([]);
      setError(cause instanceof Error ? cause.message : 'Patient search could not be completed. Try again.');
    } finally {
      setLoading(false);
    }
  }

  if (!canReadPatients) {
    return <main className="mx-auto max-w-4xl p-4 sm:p-8"><section className="rounded-xl border border-amber-200 bg-white p-6" role="alert"><h1 className="text-lg font-semibold text-slate-900">Patient access required</h1><p className="mt-2 text-sm text-slate-600">Patient search is not available for your current permissions.</p></section></main>;
  }

  return <main className="mx-auto max-w-6xl space-y-6 p-4 pb-12 sm:p-6 lg:p-8">
    <header className="border-b border-slate-200 pb-5">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[.14em] text-slate-500"><Icon name="hospital" size={16} /> Clinical workspace</div>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><h1 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Medical Records</h1><p className="mt-1 text-sm text-slate-600">Find a patient to open their organization-scoped clinical record.</p></div>
        <span className="text-xs text-slate-500">{shell?.context.organizationName}</span>
      </div>
    </header>

    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <form className="flex flex-col gap-3 sm:flex-row" onSubmit={(event) => void search(event)}>
        <label className="sr-only" htmlFor="clinical-patient-search">Search by patient name or MRN</label>
        <div className="relative flex-1"><span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"><Icon name="search" size={18} /></span><input id="clinical-patient-search" value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Patient name, phone or MRN" autoComplete="off" className="min-h-12 w-full rounded-lg border border-slate-300 bg-white py-2 pl-10 pr-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100" /></div>
        <button disabled={loading} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 btn-tone btn-view">{loading ? 'Searching…' : 'Search patients'}</button>
      </form>
      {error && <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" role="alert">{error}</p>}
    </section>

    {loading && <section className="space-y-3" aria-label="Searching patients"><div className="h-20 animate-pulse rounded-xl bg-slate-100"/><div className="h-20 animate-pulse rounded-xl bg-slate-100"/><div className="h-20 animate-pulse rounded-xl bg-slate-100"/></section>}
    {!loading && searched && !error && rows.length === 0 && <section className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">No patients matched this search in your organization.</section>}
    {!loading && rows.length > 0 && <section aria-label="Patient search results" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 sm:px-5"><h2 className="text-sm font-semibold text-slate-900">Patient matches</h2><span className="text-xs text-slate-500">Showing up to 12 records</span></div>
      <ul className="divide-y divide-slate-100">{rows.map((row) => {
        const id = value(row, 'id');
        const mrn = value(row, 'medical_record_number', 'medicalRecordNumber') || 'MRN not recorded';
        const status = value(row, 'status');
        const sex = value(row, 'sex_at_birth', 'sexAtBirth', 'gender_identity', 'genderIdentity');
        const dob = value(row, 'date_of_birth', 'dateOfBirth');
        return <li key={id || mrn} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0"><h3 className="break-words text-sm font-semibold text-slate-900">{patientName(row)}</h3><p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600"><span>MRN <strong className="font-semibold text-slate-800">{mrn}</strong></span><span>{formatDate(dob)}</span>{sex && <span>{sex.replaceAll('_', ' ')}</span>}{status && <span className="capitalize">{status.replaceAll('_', ' ')}</span>}</p></div>
          <div className="flex shrink-0 flex-wrap gap-2">{id && <><Link href={`/clinical/${encodeURIComponent(id)}`} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">Open clinical record <Icon name="arrow" size={15} /></Link><Link href={`/patients/${encodeURIComponent(id)}`} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">Patient profile</Link></>}</div>
        </li>;
      })}</ul>
    </section>}
  </main>;
}
