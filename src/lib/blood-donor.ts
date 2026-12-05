// Blood donor rules (owner decision 2026-12-01, hand test note 68): a date of birth or an age is required,
// and only people aged 17-65 can be registered. Shared by the form and the API.
import { hospitalToday } from '@/lib/dates';
import { formatSomalilandPhone, isValidLocalPhone, localPhoneDigits } from '@/lib/somaliland';

export const DONOR_MIN_AGE = 17;
export const DONOR_MAX_AGE = 65;

export function ageOn(dateOfBirth: string, today = hospitalToday()): number {
  const [y, m, d] = dateOfBirth.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

export function donorAgeProblem(dateOfBirth: string | null | undefined, today = hospitalToday()): string | null {
  if (!dateOfBirth) return 'Enter the date of birth, or the age in years if the date is not known.';
  if (dateOfBirth.slice(0, 10) > today) return 'The date of birth cannot be in the future.';
  const age = ageOn(dateOfBirth, today);
  return age < DONOR_MIN_AGE || age > DONOR_MAX_AGE ? `A blood donor must be ${DONOR_MIN_AGE} to ${DONOR_MAX_AGE} years old. This person is ${age}.` : null;
}

/** Same phone rule as patients: 7 to 9 digits after +252. */
export function donorPhoneProblem(phone: string | null | undefined): string | null {
  if (!phone) return null;
  return /[^\d+().\-\s]/.test(phone) || !isValidLocalPhone(localPhoneDigits(phone)) ? 'Enter a valid phone number, for example 63 412 3456.' : null;
}
export const donorPhone = (phone: string | null | undefined) => (phone ? formatSomalilandPhone(localPhoneDigits(phone)) : null);
