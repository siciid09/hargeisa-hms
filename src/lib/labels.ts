// One way to turn stored keys and codes into readable labels across every screen.
// 'finalDiagnosisSummary' -> 'Final diagnosis summary', 'in_progress' -> 'In progress',
// 'lab_order.submitted' -> 'Lab order submitted', 'icuStayId' -> 'ICU stay ID'. (Before 2026-11-18 each screen had its own helper that only
// replaced underscores, so camelCase field names showed run together.)

const ACRONYMS = new Set(['id', 'mrn', 'icu', 'bp', 'ecg', 'ekg', 'ct', 'mri', 'iv', 'im', 'opd', 'ipd', 'er', 'ot', 'who', 'rh', 'hiv', 'tb', 'anc', 'pnc', 'nicu', 'abo', 'uid', 'url', 'sms', 'usd', 'po', 'rx', 'inr']);

export function humanizeLabel(value: unknown, fallback = '—'): string {
  if (value === null || value === undefined) return fallback;
  const text = String(value).trim();
  if (!text) return fallback;
  // A code (no spaces: 'first_visit', 'lab_order.in_progress', 'icuStayId') becomes a sentence:
  // 'First visit', 'Lab order in progress', 'ICU stay ID' (fix notes 2026-11-24 F6). Text that is
  // already words keeps its capitals (names such as 'Emergency Department'); only '.' and '_' go.
  const isCode = !/\s/.test(text) || /[._]/.test(text);
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')   // camelCase boundary
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2') // ICUStay -> ICU Stay
    .replace(/[_.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((word, index) => (ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase()
      : index === 0 ? word.charAt(0).toUpperCase() + (isCode ? word.slice(1).toLowerCase() : word.slice(1))
        : isCode ? word.toLowerCase() : word))
    .join(' ');
}
