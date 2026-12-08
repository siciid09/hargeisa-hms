// Notes 71 and 141: older reference numbers carry a facility ID (DSP-8A5BDA3B-…-FBD1-000001). Show them short
// (DSP-000001); new numbers are short already (DSP-2026-00001).
export function shortNumber(value: unknown): string {
  const text = String(value ?? '');
  const m = text.match(/^([A-Z]+)-[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}-(\d+)$/i);
  if (m) return `${m[1]}-${m[2]}`;
  // Old transfer numbers carry a time stamp (TEST-TRF-20261117064637-1): show TRF-2026-064637. Six digits, so a
  // shortened old number never looks the same as a new one (TRF-2026-00001).
  const t = text.match(/^(?:TEST-)?TRF-(\d{4})\d{4}(\d{6})-(\d+)$/i);
  return t ? `TRF-${t[1]}-${t[2]}${t[3] === '1' ? '' : `-${t[3]}`}` : text;
}
