'use client';

// /design-preview (admins only): every design-system piece in one place, for review before the
// design is rolled out module by module (backlog 2026-11-22c item 4a).
import { useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import {
  DsAlert, DsBadge, DsButton, DsChips, DsEmpty, DsField, DsPage, DsPageHeader, DsPanel, DsSearch, DsSkeletonRows, DsStats, DsSubHeader, DsTabs, initialsOf, type DsArea,
} from '@/components/ui/ds';

const AREAS: { area: DsArea; name: string; icon: string; example: string }[] = [
  { area: 'overview', name: 'Overview', icon: 'grid', example: 'Dashboard, My Schedule' },
  { area: 'clinical', name: 'Clinical', icon: 'hospital', example: 'Patients, My Queue, Pharmacy' },
  { area: 'finance', name: 'Finance', icon: 'building', example: 'Billing, Payments, Expenses' },
  { area: 'operations', name: 'Operations', icon: 'list', example: 'Inventory, Staff Scheduling' },
  { area: 'people', name: 'People', icon: 'users', example: 'Staff, Users & Access' },
  { area: 'organization', name: 'Organization', icon: 'map', example: 'Departments, Wards' },
  { area: 'system', name: 'System', icon: 'settings', example: 'Settings, Audit Logs' },
];
const SAMPLE = [
  { name: 'Amina Ahmed Hassan', mrn: 'MRN-000214', facts: ['34 years', 'Female', '063 412 3456'], tone: 'good' as const, status: 'Active' },
  { name: 'Mohamed Abdi Yusuf', mrn: 'MRN-000198', facts: ['61 years', 'Male', '065 990 1122'], tone: 'warn' as const, status: 'Not paid' },
  { name: 'Hodan Ali Warsame', mrn: 'MRN-000177', facts: ['8 years', 'Female', 'Guardian: Ali W.'], tone: 'info' as const, status: 'Admitted' },
];

export function DesignPreview() {
  const shell = useHospitalContext();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'all' | 'today' | 'admitted'>('all');
  const [chip, setChip] = useState<'any' | 'female' | 'male'>('any');
  const isAdmin = shell?.context.role.code === 'admin' || (shell?.context.permissions ?? []).includes('roles.update');
  if (!shell) return <main className="p-6">Loading…</main>;
  if (!isAdmin) return <DsPage area="system"><DsAlert tone="warning" title="Administrators only">The design preview is for administrators.</DsAlert></DsPage>;

  return <DsPage area="clinical" label="Design preview">
    <DsPageHeader icon="hospital" title="Patients" description="Find a patient by name, phone number or MRN, then open their record."
      meta={<><span>1,284 patients</span><span>Hargeisa Group Hospital</span></>}
      actions={<><DsButton variant="on-band" icon="plus">Register patient</DsButton><DsButton variant="on-band-outline">Import list</DsButton></>} />
    <DsSubHeader crumbs={[{ label: 'Clinical', href: '/dashboard' }, { label: 'Patients' }]}>
      <DsChips label="Sex" value={chip} onChange={setChip} options={[{ value: 'any', label: 'Everyone' }, { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]} />
    </DsSubHeader>

    <DsSearch label="Find a patient" value={query} onChange={setQuery} placeholder="Name, phone or MRN" hint="Phone numbers work in any form: 063 412 3456, +252 63 412 3456 or the last digits." />

    <DsPanel title="Area colours" description="Each part of the app opens with its own colour, the same as the Apps menu.">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{AREAS.map((a) => <div key={a.area} className="ds" data-area={a.area} style={{ padding: 0, gap: 0 }}>
        <div className="ds-band" style={{ padding: 16, borderRadius: 14 }}><div><p style={{ margin: 0, color: '#fff', fontWeight: 750, fontSize: 17 }}>{a.name}</p><p style={{ margin: 0, fontSize: 13 }}>{a.example}</p></div></div>
      </div>)}</div>
    </DsPanel>

    <DsPanel title="Buttons" description="White text on every coloured button.">
      <div className="flex flex-wrap items-center gap-3">
        <DsButton icon="plus">Register patient</DsButton><DsButton variant="secondary">Print list</DsButton><DsButton variant="danger" icon="cancel">Cancel appointment</DsButton>
        <DsButton variant="ghost">Show more</DsButton><DsButton disabled>Saving…</DsButton><DsButton size="sm" variant="secondary">Small</DsButton><DsButton size="lg">Take payment</DsButton>
      </div>
    </DsPanel>

    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <DsPanel title="List cards" description="Every row keeps its actions visible." flush>
        <DsTabs label="Patient lists" value={tab} onChange={setTab} tabs={[{ value: 'all', label: 'All patients', count: 1284 }, { value: 'today', label: 'Seen today', count: 37 }, { value: 'admitted', label: 'Admitted', count: 12 }]} />
        <ul className="ds-rows">{SAMPLE.map((p) => <li key={p.mrn} className="ds-row">
          <span className="ds-avatar" aria-hidden="true">{initialsOf(p.name)}</span>
          <div className="min-w-0"><p className="ds-row-title">{p.name}</p><p className="ds-row-meta"><span className="ds-mono">{p.mrn}</span>{p.facts.map((f) => <span key={f}>{f}</span>)}</p></div>
          <div className="ds-row-actions"><DsBadge tone={p.tone} dot>{p.status}</DsBadge><DsButton size="sm">Open record</DsButton></div>
        </li>)}</ul>
      </DsPanel>
      <div className="grid gap-4">
        <DsPanel title="Form fields"><div className="grid gap-3">
          <DsField label="Clinic"><select className="ds-select" defaultValue="opd"><option value="opd">General OPD</option><option>Paediatrics</option></select></DsField>
          <DsField label="Reason" hint="Short and plain, for the doctor."><input className="ds-input" placeholder="e.g. Fever for three days" /></DsField>
        </div></DsPanel>
        <DsStats label="Today" items={[{ label: 'Waiting', value: 14 }, { label: 'Seen', value: 37 }, { label: 'Owed', value: 'USD 210' }]} />
      </div>
    </div>

    <DsPanel title="Alerts and badges"><div className="grid gap-3">
      <DsAlert tone="error" title="The payment was not saved.">The Zaad transaction ID was already used on receipt RCT-PAY-2026-00000012.</DsAlert>
      <DsAlert tone="warning" title="Not paid: USD 15.00">Send the patient to the cashier, or ask the doctor in charge to allow it.</DsAlert>
      <DsAlert tone="info">Today’s rate: 1 USD = 8,500 SLSH.</DsAlert>
      <DsAlert tone="success">Appointment APT-000123 booked for Monday 09:30.</DsAlert>
      <div className="flex flex-wrap gap-2"><DsBadge tone="good" dot>Paid</DsBadge><DsBadge tone="warn" dot>Needs price</DsBadge><DsBadge tone="bad" dot>Overdue</DsBadge><DsBadge tone="info">Inpatient</DsBadge><DsBadge>Draft</DsBadge></div>
    </div></DsPanel>

    <div className="grid gap-5 lg:grid-cols-2">
      <DsPanel title="Empty state" flush><DsEmpty icon="users" title="No patient matches “Faadumo 0634”" action={<DsButton icon="plus">Register a new patient</DsButton>}>Check the spelling, try part of the name, or search by phone or MRN.</DsEmpty></DsPanel>
      <DsPanel title="Loading" flush><DsSkeletonRows rows={3} label="Loading patients" /></DsPanel>
    </div>
  </DsPage>;
}
