// One way to turn stored keys and codes into readable labels across every screen.
// 'finalDiagnosisSummary' -> 'Final Diagnosis Summary', 'in_progress' -> 'In Progress',
// 'icuStayId' -> 'ICU Stay ID'. (Before 2026-11-18 each screen had its own helper that only
// replaced underscores, so camelCase field names showed run together.)

const ACRONYMS = new Set(['id', 'mrn', 'icu', 'bp', 'ecg', 'ekg', 'ct', 'mri', 'iv', 'im', 'opd', 'ipd', 'er', 'ot', 'who', 'rh', 'hiv', 'tb', 'anc', 'pnc', 'nicu', 'abo', 'uid', 'url', 'sms', 'usd', 'po', 'rx', 'inr']);

export function humanizeLabel(value: unknown, fallback = '—'): string {
  if (value === null || value === undefined) return fallback;
  const text = String(value).trim();
  if (!text) return fallback;
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')   // camelCase boundary
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2') // ICUStay -> ICU Stay
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((word) => (ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}
