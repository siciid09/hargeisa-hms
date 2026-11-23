'use client';

// M2: a small badge next to a vital sign outside the usual adult range (red when critical).
import { vitalFlag } from '@/lib/vitals';

export function VitalFlagBadge({ code, name, value }: { code?: unknown; name?: unknown; value: unknown }) {
  const flag = vitalFlag(code, value) ?? vitalFlag(name, value);
  if (!flag) return null;
  return <span title={flag.range} aria-label={`${flag.label} (${flag.range})`}
    className={`ml-2 inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold ${flag.critical ? 'bg-rose-700 text-white' : 'bg-amber-100 text-amber-900 ring-1 ring-amber-300'}`}>{flag.label}</span>;
}
