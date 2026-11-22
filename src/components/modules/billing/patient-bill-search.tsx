'use client';

// Cashier: find a patient and open their bill (name, phone in any form, or MRN).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { Icon } from '@/components/ui/icon';
import { DailyRateCard } from './daily-rate-card';
import { DepositSettingsCard } from './deposit-settings-card';

type Patient = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null };

export function PatientBillSearch() {
  const shell = useHospitalContext();
  const token = shell?.token;
  const [term, setTerm] = useState('');
  const [rows, setRows] = useState<Patient[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const q = term.trim();
    if (!token || q.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/v1/patients/search?${new URLSearchParams({ q, page: '1', limit: '20' })}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
        .then(async (response) => { const body = await response.json(); if (!response.ok || !body.success) throw new Error(body.error?.message || 'Search failed.'); setRows(body.data); setError(''); })
        .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Search failed.'); });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [term, token]);

  return <main className="mx-auto w-full max-w-4xl space-y-5 p-4 sm:p-6 lg:p-8">
    <header><p className="text-xs font-bold uppercase tracking-[.14em] text-blue-700">Cashier</p><h1 className="text-3xl font-bold text-slate-950">Patient bill</h1><p className="text-slate-600">Find the patient to see what they owe and take payment.</p></header>
    <div className="grid gap-3 md:grid-cols-2"><DailyRateCard /><DepositSettingsCard /></div>
    <label className="relative block"><span className="sr-only">Find a patient</span>
      <span aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"><Icon name="search" size={20} /></span>
      <input type="search" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Patient name, phone or MRN" className="min-h-14 w-full rounded-xl border border-slate-300 bg-white pl-12 pr-4 text-lg shadow-sm outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100" /></label>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-800">{error}</p>}
    {term.trim().length >= 2 && rows && (rows.length ? <ul aria-label="Patients" className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white shadow-sm">{rows.map((p) => <li key={p.id}>
      <Link href={`/billing/patients/${encodeURIComponent(p.id)}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50"><span><span className="block font-semibold text-slate-900">{[p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ')}</span><span className="text-sm text-slate-500">{p.medical_record_number}</span></span><span className="rounded-lg px-3 py-1.5 text-sm btn-tone btn-view">Open bill</span></Link></li>)}</ul>
      : <p className="rounded-xl bg-slate-50 p-4 text-slate-600">No patient matches.</p>)}
  </main>;
}
