'use client';

// A dropdown for fields that used to be free text. Keeps a record's older value visible
// (marked "old value") so editing never silently blanks it.
//
// allowOther (backlog 2026-11-21 item 6): adds "Other…" which opens a text box; the typed text is
// the value. A saved value that is not in the list shows as Other with its text. Use it for
// descriptive lists (relationship, nationality, region, district, specimen type…), not for fixed
// codes the system acts on (sex, blood group, statuses, priorities).
import { useState } from 'react';
import { choices, type Choice } from '@/lib/form-options';

const OTHER = '__other__';

export function ChoiceSelect({ options, value, onChange, required, className, emptyLabel, id, name, disabled, allowOther, otherPlaceholder, 'aria-label': ariaLabel }: {
  options: Choice[]; value: string | null | undefined; onChange: (value: string) => void;
  required?: boolean; className?: string; emptyLabel?: string; id?: string; name?: string; disabled?: boolean;
  allowOther?: boolean; otherPlaceholder?: string; 'aria-label'?: string;
}) {
  const current = value ?? '';
  const known = options.some((option) => option.value === current);
  const [otherChosen, setOtherChosen] = useState(false);
  const showOther = Boolean(allowOther) && (otherChosen || (current !== '' && !known));

  if (!allowOther) {
    return <select id={id} name={name} aria-label={ariaLabel} disabled={disabled} required={required} className={className} value={current} onChange={(event) => onChange(event.target.value)}>
      <option value="">{emptyLabel ?? (required ? 'Select…' : '— Not set —')}</option>
      {choices(options, value).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>;
  }

  return <span className="choice-select-other">
    <select id={id} name={name} aria-label={ariaLabel} disabled={disabled} required={required && !showOther} className={className} value={showOther ? OTHER : current}
      onChange={(event) => {
        if (event.target.value === OTHER) { setOtherChosen(true); onChange(''); return; }
        setOtherChosen(false); onChange(event.target.value);
      }}>
      <option value="">{emptyLabel ?? (required ? 'Select…' : '— Not set —')}</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      <option value={OTHER}>Other…</option>
    </select>
    {showOther && <input className={className} aria-label={`${ariaLabel ?? 'Value'} (other)`} required={required} disabled={disabled} maxLength={160}
      placeholder={otherPlaceholder ?? 'Type it here'} value={current} autoFocus={otherChosen && current === ''} onChange={(event) => onChange(event.target.value)} />}
  </span>;
}
