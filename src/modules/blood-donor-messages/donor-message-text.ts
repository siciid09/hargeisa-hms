// Wording for blood donor messages (backlog 2026-11-21 item 9). Pure functions, safe in the browser.
//
// Owner decision 2026-11-22 (final): the thank-you carries no patient detail at all (see
// THANK_YOU_TEXT). SMS bodies stay within 480 characters (three SMS parts).

export const MESSAGE_MAX = 480;
export const ABO_GROUPS = ['A', 'B', 'AB', 'O'] as const;
export type Rhesus = 'positive' | 'negative';

export function bloodGroupLabel(abo: string, rhesus?: string | null): string {
  const sign = rhesus === 'positive' ? '+' : rhesus === 'negative' ? '−' : '';
  return `${abo}${sign}`;
}

/** Owner decision 2026-11-22 (final): no patient detail at all — no name, age, sex, condition or ward. */
export const THANK_YOU_TEXT = 'Thank you. Your donated blood helped save a patient today.';
export function thankYouText(): string {
  return THANK_YOU_TEXT;
}

export function appealText(hospitalName: string, abo: string, rhesus: string | null | undefined): string {
  return `${hospitalName} Blood Bank: we urgently need blood type ${bloodGroupLabel(abo, rhesus)}. If you are well and able to donate, please come to the blood bank. Thank you.`;
}
