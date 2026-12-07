// Notes 71 and 141: older reference numbers carry a facility ID (DSP-8A5BDA3B-…-FBD1-000001). Show them short
// (DSP-000001); new numbers are short already (DSP-2026-00001).
export function shortNumber(value: unknown): string {
  const text = String(value ?? '');
  const m = text.match(/^([A-Z]+)-[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}-(\d+)$/i);
  return m ? `${m[1]}-${m[2]}` : text;
}
