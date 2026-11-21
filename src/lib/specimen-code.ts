// Short specimen codes for tubes (backlog 2026-11-21 item 2), e.g. "KMU755".
// Three letters then three digits, without look-alike characters: no I, L or O (they read as
// 1 or 0) and no 0 or 1. 23^3 x 8^3 = about 6.2 million codes. Uniqueness is guaranteed by
// the caller (checked under a lock before saving).
import { randomInt } from 'node:crypto';

export const SPECIMEN_CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const SPECIMEN_CODE_DIGITS = '23456789';
export const SPECIMEN_CODE_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ]{3}[2-9]{3}$/;

export function generateSpecimenCode(random: (max: number) => number = randomInt): string {
  let code = '';
  for (let i = 0; i < 3; i += 1) code += SPECIMEN_CODE_LETTERS[random(SPECIMEN_CODE_LETTERS.length)];
  for (let i = 0; i < 3; i += 1) code += SPECIMEN_CODE_DIGITS[random(SPECIMEN_CODE_DIGITS.length)];
  return code;
}

/** Upper-cases and strips spaces/dashes so "kmu 755" or "KMU-755" finds KMU755. */
export function normalizeSpecimenCode(value: string): string {
  return value.toUpperCase().replace(/[\s-]+/g, '');
}

export function isSpecimenCode(value: string): boolean {
  return SPECIMEN_CODE_PATTERN.test(normalizeSpecimenCode(value));
}

type Queryable = { query: <R>(text: string, values?: unknown[]) => Promise<{ rows: R[] }> };

/** Picks an unused code inside the caller's transaction. The advisory lock serialises
 *  allocation so two collections at the same moment cannot take the same code. */
export async function allocateSpecimenCode(client: Queryable, random?: (max: number) => number): Promise<string> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['hms-specimen-code']);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = generateSpecimenCode(random);
    const taken = await client.query<{ one: number }>('SELECT 1 AS one FROM hms.specimens WHERE upper(accession_number) = $1 LIMIT 1', [code]);
    if (!taken.rows.length) return code;
  }
  throw new Error('Could not allocate a unique specimen code. Try again.');
}
