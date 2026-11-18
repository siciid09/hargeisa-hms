'use client';

// A dropdown for fields that used to be free text. Keeps a record's older value visible
// (marked "old value") so editing never silently blanks it.
import { choices, type Choice } from '@/lib/form-options';

export function ChoiceSelect({ options, value, onChange, required, className, emptyLabel, id, name, disabled, 'aria-label': ariaLabel }: {
  options: Choice[]; value: string | null | undefined; onChange: (value: string) => void;
  required?: boolean; className?: string; emptyLabel?: string; id?: string; name?: string; disabled?: boolean; 'aria-label'?: string;
}) {
  return <select id={id} name={name} aria-label={ariaLabel} disabled={disabled} required={required} className={className} value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
    <option value="">{emptyLabel ?? (required ? 'Select…' : '— Not set —')}</option>
    {choices(options, value).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
}
