'use client';

import { useEffect, useState } from 'react';
import { DateField, DateTimeField } from '@/components/ui/date-field';
import { StaffPicker, type PickedStaff } from '@/components/ui/staff-picker';

export type ClinicalOption = { value: string; label: string; data?: Record<string, unknown> };
export type ClinicalField = {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'textarea' | 'select' | 'datetime-local' | 'date' | 'checkbox' | 'staff';
  required?: boolean;
  help?: string;
  options?: ClinicalOption[] | ((values: Record<string, string | boolean>) => ClinicalOption[]);
  min?: string;
  step?: string;
  /** Not shown; its initial value is still sent (e.g. a visit's status). */
  hidden?: boolean;
  /** Rarely used: shown under "More details". */
  more?: boolean;
  /** Long lists: a search box filters the options. */
  searchable?: boolean;
  /** type 'staff': the server-searched staff picker. Only people with one of these role codes. */
  roles?: string[];
  /** type 'staff': where the chosen person's name is in the starting values (for editing). */
  nameKeys?: string[];
};

type ClinicalFormDialogProps = {
  title: string;
  description?: string;
  /** A safety warning shown in red at the top of the form (e.g. an allergy match). */
  alert?: string;
  /** Open as a right side panel instead of a centred box. */
  drawer?: boolean;
  fields: ClinicalField[];
  initialValues?: Record<string, unknown>;
  submitLabel: string;
  /** The close button's words; "Cancel" by default. Use another word when the action itself is a cancel. */
  cancelLabel?: string;
  busy?: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (values: Record<string, string | boolean | number>) => Promise<void>;
  /** Needed for staff fields. */
  token?: string;
};

function initialInputValue(value: unknown, fieldType: ClinicalField['type']): string | boolean {
  if (fieldType === 'checkbox') return value === true;
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value);
  if (fieldType === 'datetime-local') {
    const date = new Date(text);
    if (!Number.isNaN(date.valueOf())) {
      const local = new Date(date.valueOf() - date.getTimezoneOffset() * 60_000);
      return local.toISOString().slice(0, 16);
    }
  }
  if (fieldType === 'date' && text.length >= 10) return text.slice(0, 10);
  return text;
}

export function ClinicalFormDialog({ title, description, alert, fields, initialValues = {}, submitLabel, cancelLabel = 'Cancel', busy = false, error = '', onClose, onSubmit, token = '', drawer = false }: ClinicalFormDialogProps) {
  const [values, setValues] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((field) => [field.name, initialInputValue(initialValues[field.name], field.type)])));
  const [picked, setPicked] = useState<Record<string, PickedStaff | null>>(() => Object.fromEntries(fields.filter((field) => field.type === 'staff').map((field) => {
    const id = initialValues[field.name];
    if (typeof id !== 'string' || !id) return [field.name, null];
    const name = (field.nameKeys ?? []).map((key) => initialValues[key]).find((v) => typeof v === 'string' && v.trim());
    return [field.name, { id, name: typeof name === 'string' ? name : 'Current staff member', detail: '' }];
  })));
  const [optionSearch, setOptionSearch] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  // Starting values can arrive after the dialog opened (e.g. the visit list was still loading):
  // fill any field the person has not filled yet, so the form never shows one value and keeps another.
  const initialKey = JSON.stringify(initialValues);
  useEffect(() => {
    setValues((current) => {
      let changed = false; const next = { ...current };
      for (const field of fields) {
        const start = initialInputValue(initialValues[field.name], field.type);
        if ((next[field.name] === undefined || next[field.name] === '') && start !== '' && start !== false) { next[field.name] = start; changed = true; }
      }
      return changed ? next : current;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey]);

  useEffect(() => {
    function close(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onClose();
    }
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [busy, onClose]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    const output: Record<string, string | boolean | number> = {};
    for (const field of fields) {
      const value = values[field.name];
      if (field.required && (value === undefined || value === '' || value === false)) {
        setFormError(`${field.label} is required.`);
        return;
      }
      if (field.type === 'checkbox') {
        output[field.name] = value === true;
      } else if (value !== '' && value !== undefined) {
        if (field.type === 'number') {
          const parsed = Number(value);
          if (!Number.isFinite(parsed)) {
            setFormError(`${field.label} must be a valid number.`);
            return;
          }
          output[field.name] = parsed;
        } else if (field.type === 'datetime-local') {
          const parsed = new Date(String(value));
          if (Number.isNaN(parsed.valueOf())) {
            setFormError(`${field.label} must be a valid date and time.`);
            return;
          }
          output[field.name] = parsed.toISOString();
        } else {
          output[field.name] = String(value).trim();
        }
      }
    }
    try {
      await onSubmit(output);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The record could not be saved. Try again.');
    }
  }

  return <div className={drawer ? 'fixed inset-0 z-[150] flex justify-end bg-slate-950/35' : 'fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-3 sm:p-6'} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="clinical-form-title" className={drawer ? 'h-full w-full overflow-y-auto bg-white shadow-2xl sm:w-[520px]' : 'max-h-[min(92vh,900px)] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl'}>
      <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4 sm:px-6"><div><h2 id="clinical-form-title" className="text-lg font-semibold text-slate-950">{title}</h2>{description && <p className="mt-1 text-sm text-slate-600">{description}</p>}{alert && <p role="alert" className="mt-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm font-semibold text-rose-900">{alert}</p>}</div><button type="button" onClick={onClose} disabled={busy} aria-label="Close form" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50">×</button></header>
      <form onSubmit={(event) => void submit(event)} className="space-y-4 px-5 py-5 sm:px-6">
        {(() => { const renderField = (field: ClinicalField) => {
          const baseClass = 'mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
          if (field.type === 'checkbox') return <label key={field.name} className="flex min-h-10 items-start gap-2.5 text-sm text-slate-700"><input type="checkbox" checked={values[field.name] === true} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.checked }))} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"/><span><span className="font-medium text-slate-800">{field.label}</span>{field.help && <span className="mt-0.5 block text-xs text-slate-500">{field.help}</span>}</span></label>;
          if (field.type === 'staff') return <div key={field.name}><StaffPicker token={token} label={field.label} required={field.required} roles={field.roles} recent={`form-${field.name}`} value={picked[field.name] ?? null} onChange={(person) => { setPicked((current) => ({ ...current, [field.name]: person })); setValues((current) => ({ ...current, [field.name]: person?.id ?? '' })); }} />{field.help && <span className="mt-1 block text-xs text-slate-500">{field.help}</span>}</div>;
          const allOptions = typeof field.options === 'function' ? field.options(values) : field.options;
          const term = (optionSearch[field.name] ?? '').trim().toLowerCase();
          const options = field.searchable && term ? (allOptions ?? []).filter((option) => option.value === values[field.name] || option.label.toLowerCase().includes(term)) : allOptions;
          return <label key={field.name} className="block text-sm font-medium text-slate-700">{field.label}{field.required && <span className="ml-1 text-rose-700" aria-hidden="true">*</span>}
            {field.searchable && field.type === 'select' && <input type="search" aria-label={`Search ${field.label.toLowerCase()}`} placeholder="Type a name to filter" value={optionSearch[field.name] ?? ''} onChange={(event) => setOptionSearch((current) => ({ ...current, [field.name]: event.target.value }))} className="mt-1.5 min-h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm" />}
            {field.type === 'textarea'
              ? <textarea required={field.required} value={String(values[field.name] ?? '')} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} rows={field.name === 'body' || field.name === 'situation' || field.name === 'assessment' ? 5 : 3} className={`${baseClass} resize-y`} />
              : field.type === 'select'
                ? <select aria-label={field.searchable ? field.label : undefined} required={field.required} value={String(values[field.name] ?? '')} onChange={(event) => {
                  const nextValue = event.target.value;
                  const selectedOptions = typeof field.options === 'function' ? field.options(values) : field.options;
                  const selected = selectedOptions?.find((option) => option.value === nextValue);
                  setValues((current) => {
                    const next = { ...current, [field.name]: nextValue };
                    if (field.name === 'appointmentId' && selected?.data) {
                      const appointment = selected.data;
                      next.facilityId = String(appointment.facilityId ?? appointment.facility_id ?? current.facilityId ?? '');
                      next.departmentId = String(appointment.departmentId ?? appointment.department_id ?? '');
                      next.attendingStaffId = String(appointment.providerStaffId ?? appointment.provider_staff_id ?? '');
                      next.encounterType = String(appointment.appointmentType ?? appointment.appointment_type ?? current.encounterType ?? '');
                      next.reasonForVisit = String(appointment.reason ?? current.reasonForVisit ?? '');
                    }
                    return next;
                  });
                }} className={`${baseClass} ${field.name === 'appointmentId' ? 'clinical-appointment-field' : ''}`}>
                  {!field.required ? <option value="">— Select if applicable —</option> : !values[field.name] && <option value="" disabled>Choose…</option>}{(options || []).map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
                : field.type === 'date' ? <DateField required={field.required} min={field.min} value={String(values[field.name] ?? '').slice(0, 10)} onChange={(iso) => setValues((current) => ({ ...current, [field.name]: iso }))} />
                : field.type === 'datetime-local' ? <DateTimeField required={field.required} min={field.min} value={String(values[field.name] ?? '').slice(0, 16)} onChange={(next) => setValues((current) => ({ ...current, [field.name]: next }))} />
                : <input required={field.required} type={field.type || 'text'} min={field.min} step={field.step} value={String(values[field.name] ?? '')} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} className={baseClass} />}
            {field.help && <span className="mt-1 block text-xs font-normal text-slate-500">{field.help}</span>}
          </label>;
        };
        const more = fields.filter((field) => field.more && !field.hidden);
        return <>{fields.filter((field) => !field.more && !field.hidden).map(renderField)}{more.length > 0 && <details className="rounded-lg border border-slate-200 px-3 py-2"><summary className="cursor-pointer text-sm font-semibold text-slate-700">More details</summary><div className="mt-3 space-y-4">{more.map(renderField)}</div></details>}</>; })()}
        {(formError || error) && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800" role="alert">{formError || error}</p>}
        <footer className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" disabled={busy} onClick={onClose} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 btn-tone btn-danger">{cancelLabel}</button><button disabled={busy} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60">{busy ? 'Saving…' : submitLabel}</button></footer>
      </form>
    </section>
  </div>;
}
