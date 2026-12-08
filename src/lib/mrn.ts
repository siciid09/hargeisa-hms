// One way to show a medical record number: "MRN-000972", never "MRN MRN-000972".
export function formatMrn(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text || text === '—') return 'MRN —';
  if (/^not recorded$/i.test(text)) return 'MRN not recorded';
  return /^mrn/i.test(text) ? text : `MRN ${text}`;
}
