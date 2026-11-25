// Fix notes 2026-11-24 G9: when Save is blocked because a field is too short, say so next to the field.
export function LengthHint({ value, min, className = '' }: { value: string; min: number; className?: string }) {
  const length = value.trim().length;
  if (length >= min) return null;
  return <span role="note" className={`mt-1 block text-xs font-medium text-amber-800 ${className}`}>Type at least {min} characters{length ? ` (${min - length} more)` : ''}.</span>;
}
