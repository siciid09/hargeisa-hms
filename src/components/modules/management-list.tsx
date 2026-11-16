"use client";

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/ui/icon';

type ModuleName = 'Patients' | 'Staff' | 'Departments' | 'Appointments' | 'Facilities' | 'Doctors & Providers';
type Row = Record<string, unknown>;
type ListPayload = { success: boolean; data?: Row[]; meta?: { total: number; page: number; limit: number; totalPages: number }; error?: { message?: string } };

const modules: Record<Exclude<ModuleName, 'Doctors & Providers'>, { endpoint: string; fields: { key: string; label: string; type?: 'date' | 'status' | 'boolean' }[]; description: string }> = {
  Patients: { endpoint: '/api/v1/patients', description: 'Search and review patient records in your organization.', fields: [
    { key: 'medical_record_number', label: 'MRN' }, { key: 'first_name', label: 'First name' }, { key: 'last_name', label: 'Last name' }, { key: 'sex_at_birth', label: 'Sex' }, { key: 'status', label: 'Status', type: 'status' }, { key: 'created_at', label: 'Registered', type: 'date' },
  ] },
  Staff: { endpoint: '/api/v1/staff', description: 'Search staff records and employment status.', fields: [
    { key: 'employeeNumber', label: 'Employee no.' }, { key: 'displayName', label: 'Name' }, { key: 'professionalTitle', label: 'Title' }, { key: 'phone', label: 'Phone' }, { key: 'employmentStatus', label: 'Status', type: 'status' },
  ] },
  Departments: { endpoint: '/api/v1/departments', description: 'Browse departments and their active status.', fields: [
    { key: 'code', label: 'Code' }, { key: 'name', label: 'Department' }, { key: 'departmentType', label: 'Type' }, { key: 'active', label: 'Status', type: 'boolean' },
  ] },
  Appointments: { endpoint: '/api/v1/appointments', description: 'Review appointment times, status, and assigned care team.', fields: [
    { key: 'scheduledStart', label: 'Scheduled', type: 'date' }, { key: 'appointmentType', label: 'Type' }, { key: 'patientId', label: 'Patient reference' }, { key: 'providerStaffId', label: 'Provider reference' }, { key: 'status', label: 'Status', type: 'status' },
  ] },
  Facilities: { endpoint: '/api/v1/facilities', description: 'Browse facilities registered to your organization.', fields: [
    { key: 'code', label: 'Code' }, { key: 'name', label: 'Facility' }, { key: 'facilityType', label: 'Type' }, { key: 'city', label: 'City' }, { key: 'active', label: 'Status', type: 'boolean' },
  ] },
};

function asText(value: unknown, type?: 'date' | 'status' | 'boolean') {
  if (value === null || value === undefined || value === '') return '—';
  if (type === 'date') {
    const date = new Date(String(value));
    return Number.isNaN(date.valueOf()) ? String(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }
  if (type === 'boolean') return value === true ? 'Active' : 'Inactive';
  return String(value);
}

export function ManagementList({ module, token }: { module: ModuleName; token: string }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const definition = module === 'Doctors & Providers' ? null : modules[module];

  useEffect(() => {
    if (!definition) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError('');
      try {
        const params = new URLSearchParams({ page: String(page), limit: '10' });
        if (search.trim()) params.set('q', search.trim());
        const response = await fetch(`${definition.endpoint}?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal });
        const payload = await response.json() as ListPayload;
        if (!response.ok || !payload.success || !Array.isArray(payload.data)) throw new Error(payload.error?.message || 'Records could not be loaded.');
        setRows(payload.data);
        setTotal(payload.meta?.total ?? payload.data.length);
        setTotalPages(payload.meta?.totalPages ?? 1);
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setError(cause instanceof Error ? cause.message : 'Records could not be loaded.');
        setRows([]); setTotal(0); setTotalPages(0);
      } finally { setLoading(false); }
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [definition, module, page, reload, search, token]);

  const title = module;
  const description = definition?.description ?? 'Provider directory and schedules require a dedicated provider endpoint.';
  const fields = definition?.fields ?? [];
  const pageLabel = useMemo(() => total === 0 ? 'No records' : `Showing ${(page - 1) * 10 + 1}–${Math.min(page * 10, total)} of ${total}`, [page, total]);

  return <section className="module-view" aria-labelledby="module-title">
    <div className="module-heading"><div><div className="eyebrow"><span className="live-dot"/> MANAGEMENT</div><h1 id="module-title">{title}</h1><p>{description}</p></div>{definition && <span className="module-total">{total.toLocaleString()} records</span>}</div>
    {definition ? <div className="module-panel">
      <div className="module-toolbar"><label className="module-search"><Icon name="search" size={17}/><input value={search} onChange={(event) => { setPage(1); setSearch(event.target.value); }} placeholder={`Search ${title.toLowerCase()}…`} aria-label={`Search ${title.toLowerCase()}`}/>{search && <button onClick={() => { setPage(1); setSearch(''); }} aria-label="Clear search">×</button>}</label><div className="module-toolbar-meta"><span>Organization scoped</span><button className="module-refresh" onClick={() => setReload((value) => value + 1)} aria-label="Refresh records"><Icon name="arrow" size={15}/></button></div></div>
      {error ? <div className="module-message module-error"><div><strong>Couldn’t load {title.toLowerCase()}</strong><span>{error}</span></div></div> : loading ? <div className="module-skeleton" aria-label="Loading records">{Array.from({ length: 5 }, (_, index) => <div className="module-skeleton-row" key={index}><i/><i/><i/><i/></div>)}</div> : rows.length === 0 ? <div className="module-empty"><div className="empty-symbol"><Icon name={module === 'Appointments' ? 'calendar' : module === 'Departments' || module === 'Facilities' ? 'building' : 'users'} size={21}/></div><strong>{search ? 'No matching records' : `No ${title.toLowerCase()} yet`}</strong><span>{search ? 'Try a different search term.' : `There are no ${title.toLowerCase()} to display in this organization.`}</span></div> : <div className="module-table-wrap"><table className="module-table"><thead><tr>{fields.map((field) => <th key={field.key}>{field.label}</th>)}</tr></thead><tbody>{rows.map((row) => <tr key={String(row.id)}>{fields.map((field) => { const value = field.key === 'displayName' && !row.displayName ? [row.firstName, row.lastName].filter(Boolean).join(' ') : row[field.key]; const text = asText(value, field.type); return <td key={field.key}>{field.type === 'status' || field.type === 'boolean' ? <span className={`status-pill ${/active|scheduled|confirmed|completed/i.test(text) && !/inactive|cancelled/i.test(text) ? 'status-good' : 'status-neutral'}`}>{text}</span> : <span title={text}>{text}</span>}</td>; })}</tr>)}</tbody></table></div>}
      <div className="module-pagination"><span>{pageLabel}</span><div><button disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}>Previous</button><span>Page {page} of {Math.max(totalPages, 1)}</span><button disabled={page >= totalPages || loading} onClick={() => setPage((current) => current + 1)}>Next</button></div></div>
    </div> : <div className="module-panel module-unavailable"><div className="empty-symbol"><Icon name="doctor" size={21}/></div><strong>Provider directory is not connected</strong><span>This workspace needs a provider directory endpoint that returns provider details for the authenticated organization. Schedules alone don’t identify all providers.</span></div>}
  </section>;
}
