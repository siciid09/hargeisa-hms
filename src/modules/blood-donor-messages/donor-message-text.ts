// Wording for blood donor messages (backlog 2026-11-21 item 9). Pure functions, safe in the browser.
//
// Owner decision 2026-11-22: the thank-you may say the recipient's age and sex ("a 34-year-old
// woman"), nothing else: no name, condition, ward or date. If age or sex is unknown the message
// says "a patient". SMS bodies stay within 480 characters (three SMS parts).

export const MESSAGE_MAX = 480;
export const ABO_GROUPS = ['A', 'B', 'AB', 'O'] as const;
export type Rhesus = 'positive' | 'negative';

export function bloodGroupLabel(abo: string, rhesus?: string | null): string {
  const sign = rhesus === 'positive' ? '+' : rhesus === 'negative' ? '−' : '';
  return `${abo}${sign}`;
}

/** Whole years between a date of birth (YYYY-MM-DD) and today; null when unknown or implausible. */
export function ageInYears(dateOfBirth: string | Date | null | undefined, today = new Date()): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.valueOf())) return null;
  let age = today.getUTCFullYear() - dob.getUTCFullYear();
  const beforeBirthday = today.getUTCMonth() < dob.getUTCMonth() || (today.getUTCMonth() === dob.getUTCMonth() && today.getUTCDate() < dob.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
}

/** "a 34-year-old woman", "a 6-year-old boy", "a newborn baby girl", or "a patient". */
export function recipientPhrase(age: number | null, sex: string | null | undefined): string {
  const s = (sex ?? '').toLowerCase();
  const female = s === 'female'; const male = s === 'male';
  if (age === null || (!female && !male)) return 'a patient';
  if (age === 0) return `a newborn baby ${female ? 'girl' : 'boy'}`;
  const noun = age < 18 ? (female ? 'girl' : 'boy') : (female ? 'woman' : 'man');
  return `a ${age}-year-old ${noun}`;
}

export function thankYouText(hospitalName: string, recipient: { age: number | null; sex: string | null | undefined }): string {
  return `Thank you for donating blood at ${hospitalName}. Your donation has now been used to help ${recipientPhrase(recipient.age, recipient.sex)}. With gratitude, the Blood Bank.`;
}

export function appealText(hospitalName: string, abo: string, rhesus: string | null | undefined): string {
  return `${hospitalName} Blood Bank: we urgently need blood type ${bloodGroupLabel(abo, rhesus)}. If you are well and able to donate, please come to the blood bank. Thank you.`;
}
