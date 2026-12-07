// Somaliland regions and their main districts (patient registration, B7), and the +252 phone
// format. Values are stored as written here (patient_addresses.region / district).

export const SOMALILAND_REGIONS: Record<string, string[]> = {
  'Maroodi Jeex': ['Hargeisa', 'Salahlay', 'Baligubadle', 'Faraweyne'],
  'Gabiley': ['Gabiley', 'Arabsiyo', 'Wajaale', 'Dilla'],
  'Awdal': ['Borama', 'Baki', 'Lughaya', 'Zeila'],
  'Sahil': ['Berbera', 'Sheikh', 'Mandheera', 'Bulahar'],
  'Togdheer': ['Burao', 'Oodweyne', 'Buhoodle', 'Ainabo'],
  'Sool': ['Las Anod', 'Hudun', 'Taleh', 'Yagori'],
  'Sanaag': ['Erigavo', 'El Afweyn', 'Badhan', 'Las Qoray', 'Dhahar'],
};
export const OTHER_REGION = 'Outside Somaliland';
export const REGION_NAMES = [...Object.keys(SOMALILAND_REGIONS), OTHER_REGION];
export const districtsFor = (region: string): string[] => SOMALILAND_REGIONS[region] ?? [];

export const RELATIONSHIPS = ['mother', 'father', 'husband', 'wife', 'son', 'daughter', 'brother', 'sister', 'uncle', 'aunt', 'grandparent', 'other_relative', 'friend', 'guardian'];

export const PHONE_PREFIX = '+252';

/** Digits the user typed after +252 (also accepts a pasted +252/00252/0 prefix). */
export function localPhoneDigits(input: string): string {
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00252')) digits = digits.slice(5);
  else if (digits.startsWith('252') && digits.length > 9) digits = digits.slice(3);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 9);
}

/** Somaliland numbers after +252: a mobile has 9 digits starting with 6 or 9 (e.g. 63 412 3456); a landline
 *  has 7 digits starting with 2. Note 112: "6786768" was accepted as a caller phone before. */
export function isValidLocalPhone(digits: string): boolean {
  return /^[69]\d{8}$/.test(digits) || /^2\d{6}$/.test(digits);
}

/** "+252 63 412 3456" style, stored with the country code. */
export function formatSomalilandPhone(digits: string): string {
  const d = localPhoneDigits(digits);
  if (!d) return '';
  const groups = d.length === 9 ? [d.slice(0, 2), d.slice(2, 5), d.slice(5)] : [d.slice(0, 1), d.slice(1, 4), d.slice(4)];
  return `${PHONE_PREFIX} ${groups.filter(Boolean).join(' ')}`;
}

/** Date of birth estimated from an age in years (1 January of the birth year). */
export function dateOfBirthFromAge(age: number, today = new Date()): string {
  return `${today.getFullYear() - Math.max(0, Math.floor(age))}-01-01`;
}
