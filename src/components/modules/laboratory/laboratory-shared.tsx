'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  LAB_PAGE_SIZE,
  displayPatientName,
  fieldText,
  queryPath,
  useDebouncedValue,
  useLabPage,
} from './laboratory-api';
import { toneClassFor } from '@/lib/button-tone';

export type PatientChoice = { id: string; label: string; mrn: string };
export type TestChoice = {
  id: string; code: string; name: string; category: string; specimenType: string;
  unit: string; referenceRangeText: string; turnaroundMinutes: number | null; price: number | null; active: boolean;
};

function normalizePatient(value: Record<string, unknown>): PatientChoice {
  const id = fieldText(value, 'id');
  const mrn = fieldText(value, 'medicalRecordNumber', 'medical_record_number', 'mrn');
  const name = displayPatientName(value);
  return { id, mrn, label: mrn ? `${name} · ${mrn}` : name };
}

export function normalizeTest(value: Record<string, unknown>): TestChoice {
  const turnaround = value.turnaroundMinutes ?? value.turnaround_minutes;
  const price = value.price;
  return {
    id: fieldText(value, 'id'),
    code: fieldText(value, 'code'),
    name: fieldText(value, 'name'),
    category: fieldText(value, 'category'),
    specimenType: fieldText(value, 'specimenType', 'specimen_type'),
    unit: fieldText(value, 'unit'),
    referenceRangeText: fieldText(value, 'referenceRangeText', 'reference_range_text'),
    turnaroundMinutes: typeof turnaround === 'number' ? turnaround : null,
    price: typeof price === 'number' ? price : null,
    active: value.active === true,
  };
}

export function LaboratoryDialog({
  title, description, onClose, children, size = 'medium', closeDisabled = false,
}: {
  title: string; description?: string; onClose: () => void; children: React.ReactNode;
  size?: 'medium' | 'wide'; closeDisabled?: boolean;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = dialogRef.current?.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])');
    first?.focus();
    return () => previous?.focus();
  }, [titleId]);

  return <div className="lab-dialog-overlay" role="presentation" onMouseDown={(event) => {
    if (!closeDisabled && event.target === event.currentTarget) onClose();
  }}>
    <section ref={dialogRef} className={`lab-dialog ${size === 'wide' ? 'lab-dialog-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={(event) => {
      if (event.key === 'Escape' && !closeDisabled) onClose();
      if (event.key === 'Tab') {
        const controls = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
        if (!controls?.length) return;
        const firstControl = controls[0];
        const lastControl = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === firstControl) { event.preventDefault(); lastControl.focus(); }
        else if (!event.shiftKey && document.activeElement === lastControl) { event.preventDefault(); firstControl.focus(); }
      }
    }}>
      <header className="lab-dialog-header"><div><h2 id={titleId}>{title}</h2>{description && <p>{description}</p>}</div><button type="button" className="lab-icon-button" onClick={onClose} disabled={closeDisabled} aria-label={`Close ${title}`}>×</button></header>
      <div className="lab-dialog-body">{children}</div>
    </section>
  </div>;
}

export function PatientPicker({ token, value, onChange, disabled = false, label = 'Patient', required = true }: {
  token: string; value: PatientChoice | null; onChange: (patient: PatientChoice | null) => void;
  disabled?: boolean; label?: string; required?: boolean;
}) {
  const listId = useId();
  const [search, setSearch] = useState(value?.label ?? '');
  const [open, setOpen] = useState(false);
  const selectedPatientId = value?.id;
  const selectedPatientLabel = value?.label;
  const debouncedSearch = useDebouncedValue(search.trim());
  const params = new URLSearchParams({ q: debouncedSearch, page: '1', limit: '10' });
  const path = debouncedSearch.length >= 2 ? queryPath('/api/v1/patients', params) : '';
  const results = useLabPage<Record<string, unknown>>(token, path);
  const patients = useMemo(() => results.items.map(normalizePatient).filter((item) => item.id), [results.items]);

  useEffect(() => {
    if (!selectedPatientId || !selectedPatientLabel) return;
    const timer = window.setTimeout(() => setSearch(selectedPatientLabel), 0);
    return () => window.clearTimeout(timer);
  }, [selectedPatientId, selectedPatientLabel]);

  return <div className="lab-field lab-picker">
    <label htmlFor={`${listId}-input`}>{label}{required && <span className="lab-required">*</span>}</label>
    <div className="lab-picker-input-row">
      <input id={`${listId}-input`} type="search" autoComplete="off" value={search} disabled={disabled}
        role="combobox" aria-label={label} aria-controls={listId} aria-haspopup="listbox" aria-expanded={open} aria-autocomplete="list" required={required}
        placeholder="Search by name or medical record number"
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onChange={(event) => { setSearch(event.target.value); onChange(null); setOpen(true); }}/>
      {value && <button type="button" className="lab-text-button btn-tone btn-secondary" onClick={() => { onChange(null); setSearch(''); setOpen(true); }} disabled={disabled}>Clear</button>}
    </div>
    {open && search.trim().length >= 2 && <div className="lab-picker-results" id={listId} role="listbox" aria-label={`${label} search results`}>
      {results.loading ? <p className="lab-picker-message" role="status">Searching patients…</p>
        : results.error ? <p className="lab-picker-message lab-error-text" role="alert">{results.error}</p>
          : patients.length === 0 ? <p className="lab-picker-message">No matching patients.</p>
            : patients.map((patient) => <button type="button" role="option" aria-selected={value?.id === patient.id} key={patient.id}
              onMouseDown={(event) => event.preventDefault()} onClick={() => { onChange(patient); setSearch(patient.label); setOpen(false); }}>
              <strong>{patient.label}</strong><small>Patient record</small>
            </button>)}
    </div>}
    <span className="lab-field-hint">Type a name, phone number or MRN.</span>
  </div>;
}

export function TestMultiPicker({ token, selected, onChange, disabled = false }: {
  token: string; selected: TestChoice[]; onChange: (tests: TestChoice[]) => void; disabled?: boolean;
}) {
  const listId = useId();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim());
  const params = new URLSearchParams({ active: 'true', limit: '20', offset: '0' });
  if (debouncedSearch) params.set('name', debouncedSearch);
  const result = useLabPage<Record<string, unknown>>(token, queryPath('/api/v1/lab-test-catalog', params));
  const tests = useMemo(() => result.items.map(normalizeTest), [result.items]);
  const selectedIds = useMemo(() => new Set(selected.map((test) => test.id)), [selected]);

  function toggle(test: TestChoice) {
    if (selectedIds.has(test.id)) onChange(selected.filter((item) => item.id !== test.id));
    else onChange([...selected, test]);
  }

  return <fieldset className="lab-field lab-test-picker" disabled={disabled}>
    <legend>Laboratory tests <span className="lab-required">*</span></legend>
    {selected.length > 0 && <ul className="lab-selected-tests" aria-label="Selected tests">{selected.map((test) => <li key={test.id}>
      <span><strong>{test.code}</strong> · {test.name}</span>
      <button type="button" onClick={() => toggle(test)} aria-label={`Remove ${test.name}`}>Remove</button>
    </li>)}</ul>}
    <label htmlFor={`${listId}-search`} className="lab-visually-hidden">Search active laboratory tests</label>
    <input id={`${listId}-search`} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search active tests by name" aria-controls={listId}/>
    <div className="lab-picker-results lab-test-results" id={listId} role="listbox" aria-multiselectable="true" aria-label="Active laboratory tests">
      {result.loading ? <p className="lab-picker-message" role="status">Loading active tests…</p>
        : result.error ? <p className="lab-picker-message lab-error-text" role="alert">{result.error}</p>
          : tests.length === 0 ? <p className="lab-picker-message">No active tests match this search.</p>
            : tests.map((test) => <button type="button" role="option" aria-selected={selectedIds.has(test.id)} key={test.id} onClick={() => toggle(test)}>
              <span className="lab-test-check" aria-hidden="true">{selectedIds.has(test.id) ? '✓' : ''}</span>
              <span><strong>{test.code} · {test.name}</strong><small>{[test.category, test.specimenType].filter(Boolean).join(' · ') || 'Laboratory test'}</small></span>
            </button>)}
    </div>
    <span className="lab-field-hint">Tick one or more tests. A test already on an open order for this patient is refused.</span>
  </fieldset>;
}

export function StatusPill({ status, critical = false }: { status: string; critical?: boolean }) {
  const normalized = status.trim().toLowerCase().replaceAll('_', ' ');
  const positive = ['completed', 'processed', 'final', 'corrected', 'received'].includes(normalized);
  const attention = ['preliminary', 'processing', 'collected', 'submitted', 'in progress'].includes(normalized);
  return <span className={`lab-status ${critical ? 'lab-status-critical' : positive ? 'lab-status-positive' : attention ? 'lab-status-attention' : ''}`}>
    {critical && <span aria-hidden="true">●</span>}{normalized === 'preliminary' ? 'Not verified yet' : normalized === 'final' ? 'Verified' : normalized || 'Unknown'}{critical ? ' · critical' : ''}
  </span>;
}

export function LabNotice({ kind = 'error', children, onDismiss }: {
  kind?: 'error' | 'success' | 'info'; children: React.ReactNode; onDismiss?: () => void;
}) {
  return <div className={`lab-notice lab-notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
    <span>{children}</span>{onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss message">×</button>}
  </div>;
}

export function LabLoading({ label = 'Loading Laboratory records' }: { label?: string }) {
  return <div className="lab-loading" role="status" aria-label={label}><span className="lab-spinner" aria-hidden="true"/><span>{label}</span></div>;
}

export function LabEmpty({ title, detail, action }: { title: string; detail: string; action?: React.ReactNode }) {
  return <div className="lab-empty"><span className="lab-empty-mark" aria-hidden="true">—</span><h3>{title}</h3><p>{detail}</p>{action}</div>;
}

export function LabPagination({ page, total, pageSize = LAB_PAGE_SIZE, loading, onPageChange }: {
  page: number; total: number; pageSize?: number; loading: boolean; onPageChange: (next: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return <footer className="lab-pagination"><span>{total === 0 ? 'No records' : `Showing ${from}–${to} of ${total}`}</span>
    <div><button type="button" disabled={loading || page <= 1} onClick={() => onPageChange(Math.max(1, page - 1))}>Previous</button>
      <span aria-live="polite">Page {page} of {pages}</span>
      <button type="button" disabled={loading || page >= pages} onClick={() => onPageChange(Math.min(pages, page + 1))}>Next</button></div>
  </footer>;
}

export function SectionHeading({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return <div className="lab-section-heading"><div><h2>{title}</h2><p>{description}</p></div>{action}</div>;
}

export function formErrorText(error: unknown): string {
  return error instanceof Error ? error.message : 'The Laboratory request could not be completed.';
}

export function SelectField({ label, value, onChange, options, disabled = false, required = false, id }: {
  label: string; value: string; onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>; disabled?: boolean; required?: boolean; id?: string;
}) {
  const generatedId = useId();
  return <div className="lab-field"><label htmlFor={id || generatedId}>{label}{required && <span className="lab-required">*</span>}</label>
    <select id={id || generatedId} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} required={required}>
      {options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
    </select>
  </div>;
}

export function ActionButton({ children, onClick, disabled = false, variant = 'secondary', type = 'button', 'aria-label': ariaLabel }: {
  children: React.ReactNode; onClick?: () => void; disabled?: boolean; variant?: 'primary' | 'secondary' | 'danger'; type?: 'button' | 'submit'; 'aria-label'?: string;
}) {
  return <button type={type} className={`lab-button lab-button-${variant} ${toneClassFor(children, variant)}`} onClick={onClick} disabled={disabled} aria-label={ariaLabel}>{children}</button>;
}

export function staffLabel(value: Record<string, unknown>): string {
  const name = displayPatientName(value);
  const title = fieldText(value, 'professionalTitle', 'professional_title');
  return title ? `${name} · ${title}` : name;
}
