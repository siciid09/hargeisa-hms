'use client';

// A quick look at an existing patient without leaving the form being filled in (hand test
// 2026-11-30, note 12: "View patient" in the duplicate popup used to leave the page and lose it).
import { useEffect, useState } from 'react';
import { formatDate } from '@/lib/dates';
import { readAnswer, connectionProblem } from '@/lib/answer-problem';

type Contact = { id: string; contact_type: string; contact_value: string; active: boolean };
type Address = { id: string; line1: string | null; district: string | null; city: string | null; region: string | null; is_primary: boolean };
type Relative = { id: string; full_name: string; relationship_type: string; phone: string | null; active: boolean };
type Record_ = { id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; sex_at_birth: string | null; date_of_birth: string | null; date_of_birth_estimated: boolean; clan?: string | null; created_at: string };

export function PatientPeek({ patientId, fetcher, onClose, onOpenRecord }: { patientId: string; fetcher: (path: string) => Promise<Response>; onClose: () => void; onOpenRecord: () => void }) {
  const [data, setData] = useState<{ patient: Record_; contacts: Contact[]; addresses: Address[]; relatives: Relative[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    const fallback = 'The patient could not be shown.';
    const load = async <T,>(path: string) => readAnswer<T>(await fetcher(path).catch((cause) => { throw connectionProblem(cause, fallback); }), fallback);
    const base = `/api/v1/patients/${encodeURIComponent(patientId)}`;
    Promise.all([load<Record_>(base), load<Contact[]>(`${base}/contacts`), load<Address[]>(`${base}/addresses`), load<Relative[]>(`${base}/relatives`)])
      .then(([patient, contacts, addresses, relatives]) => { if (live) setData({ patient, contacts, addresses, relatives }); })
      .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : fallback); });
    return () => { live = false; };
  }, [fetcher, patientId]);

  const p = data?.patient;
  const address = data?.addresses.find((a) => a.is_primary) ?? data?.addresses[0];
  const rows: [string, string][] = p && data ? [
    ['MRN', p.medical_record_number],
    ['Sex', p.sex_at_birth ?? ''],
    ['Date of birth', p.date_of_birth ? `${formatDate(p.date_of_birth)}${p.date_of_birth_estimated ? ' (estimated)' : ''}` : ''],
    ['Clan', p.clan ?? ''],
    ['Phone', data.contacts.filter((c) => c.active && c.contact_type === 'phone').map((c) => c.contact_value).join(', ')],
    ['Address', address ? [address.line1, address.city, address.district, address.region].filter(Boolean).join(', ') : ''],
    ['Emergency contacts', data.relatives.filter((r) => r.active).map((r) => `${r.full_name} (${r.relationship_type})${r.phone ? ` ${r.phone}` : ''}`).join(', ')],
    ['Registered', formatDate(p.created_at)],
  ] : [];

  return <div className="fixed inset-0 flex justify-end bg-slate-900/40" style={{ zIndex: 320 }} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <aside role="dialog" aria-modal="true" aria-label="Existing patient" className="flex h-full w-full max-w-md flex-col overflow-y-auto bg-white p-5 shadow-2xl">
      <h2 className="text-xl font-bold text-slate-900">{p ? [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ') : 'Existing patient'}</h2>
      <p className="mt-1 text-sm text-slate-600">Your form stays open. Nothing you typed is lost.</p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {!data && !error && <p role="status" className="mt-3 text-sm text-slate-600">Loading…</p>}
      {data && <dl className="mt-4 divide-y divide-slate-100">{rows.map(([label, value]) => <div key={label} className="py-2"><dt className="text-sm font-semibold text-slate-600">{label}</dt><dd className="text-base text-slate-900">{value || 'Not recorded'}</dd></div>)}</dl>}
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-4 text-sm btn-tone btn-confirm">Back to the form</button>
        <button type="button" onClick={onOpenRecord} className="min-h-11 rounded-lg px-4 text-sm btn-tone btn-secondary">Same person: leave the form and open this record</button>
      </div>
    </aside>
  </div>;
}
