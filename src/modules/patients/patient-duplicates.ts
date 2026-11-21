// Possible duplicate patients while registering (backlog 2026-11-21 item 3).
//   GET /api/v1/patients/possible-duplicates?firstName=&fatherName=&grandfatherName=&dateOfBirth=&phone=
// Reception sees existing patients that look like the one being registered, and why:
// same phone, phone ending in the same digits, similar name, same date of birth. Registration is
// never blocked: the user chooses "View patient" or "Ignore and continue".
//
// Name similarity uses Jaro-Winkler after light normalisation (case, punctuation, doubled
// letters), so "Mohamed" ~ "Mohammed" and "Cabdi" ~ "Abdi" are caught. A cheap SQL pre-filter
// (same name initial, same date of birth or same phone digits) keeps it fast on large registers.
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { localPhoneDigits } from '@/lib/somaliland';

export type DuplicateInput = { firstName: string; fatherName?: string | null; grandfatherName?: string | null; dateOfBirth?: string | null; phone?: string | null };
export type DuplicateCandidate = {
  id: string; mrn: string; firstName: string; fatherName: string | null; grandfatherName: string | null;
  dateOfBirth: string | null; phones: string[]; status: string;
};
export type DuplicateMatch = DuplicateCandidate & { score: number; reasons: string[] };

/** Lower-case letters only, doubled letters collapsed, common Somali spellings aligned. */
export function normalizeName(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '')
    .replace(/^c(?=[aeiou])/, '') // Cabdi ~ Abdi, Cali ~ Ali
    .replace(/(.)\1+/g, '$1');
}

/** Jaro-Winkler similarity in [0, 1]. */
export function nameSimilarity(a: string, b: string): number {
  const s1 = normalizeName(a); const s2 = normalizeName(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const range = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const m1 = new Array<boolean>(s1.length).fill(false); const m2 = new Array<boolean>(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i += 1) {
    for (let j = Math.max(0, i - range); j < Math.min(s2.length, i + range + 1); j += 1) {
      if (!m2[j] && s1[i] === s2[j]) { m1[i] = true; m2[j] = true; matches += 1; break; }
    }
  }
  if (!matches) return 0;
  let transpositions = 0; let k = 0;
  for (let i = 0; i < s1.length; i += 1) {
    if (!m1[i]) continue;
    while (!m2[k]) k += 1;
    if (s1[i] !== s2[k]) transpositions += 1;
    k += 1;
  }
  const jaro = (matches / s1.length + matches / s2.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && s1[prefix] === s2[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

const SIMILAR = 0.88;
const PARTIAL_PHONE_DIGITS = 6;

/** Scores one existing patient against the form; null when it is not a plausible duplicate. */
export function scoreDuplicate(input: DuplicateInput, candidate: DuplicateCandidate): DuplicateMatch | null {
  const reasons: string[] = [];
  let score = 0;
  const typedPhone = localPhoneDigits(input.phone ?? '');
  let phoneExact = false; let phonePartial = false;
  if (typedPhone.length >= PARTIAL_PHONE_DIGITS) {
    for (const phone of candidate.phones) {
      const digits = localPhoneDigits(phone);
      if (!digits) continue;
      if (digits === typedPhone) phoneExact = true;
      else if (digits.slice(-PARTIAL_PHONE_DIGITS) === typedPhone.slice(-PARTIAL_PHONE_DIGITS)) phonePartial = true;
    }
  }
  if (phoneExact) { reasons.push('Same phone number'); score += 60; } else if (phonePartial) { reasons.push(`Phone ends in the same ${PARTIAL_PHONE_DIGITS} digits`); score += 25; }

  const first = nameSimilarity(input.firstName, candidate.firstName);
  const father = input.fatherName && candidate.fatherName ? nameSimilarity(input.fatherName, candidate.fatherName) : null;
  const grandfather = input.grandfatherName && candidate.grandfatherName ? nameSimilarity(input.grandfatherName, candidate.grandfatherName) : null;
  const firstSimilar = first >= SIMILAR;
  const fatherSimilar = father !== null && father >= SIMILAR;
  const sameFullName = first === 1 && father === 1 && (grandfather === null || grandfather === 1);
  const nameSimilar = firstSimilar && fatherSimilar;
  if (sameFullName) { reasons.push('Same name'); score += 40; } else if (nameSimilar) { reasons.push('Similar name'); score += 30; }
  if (nameSimilar && grandfather !== null && grandfather >= SIMILAR) score += 10;

  const sameDob = Boolean(input.dateOfBirth && candidate.dateOfBirth && input.dateOfBirth === candidate.dateOfBirth);
  if (sameDob) { reasons.push('Same date of birth'); score += 25; }

  // Show only combinations a receptionist should look at; a common name alone is not enough.
  const plausible = phoneExact
    || (nameSimilar && (sameDob || phonePartial || sameFullName))
    || (firstSimilar && sameDob && phonePartial);
  return plausible ? { ...candidate, score, reasons } : null;
}

const querySchema = z.object({
  firstName: z.string().trim().min(2).max(160),
  fatherName: z.string().trim().max(160).optional(),
  grandfatherName: z.string().trim().max(160).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  phone: z.string().trim().max(40).optional(),
});

export async function findPossibleDuplicates(organizationId: string, input: DuplicateInput): Promise<DuplicateMatch[]> {
  const first = normalizeName(input.firstName);
  const father = normalizeName(input.fatherName);
  const phone = localPhoneDigits(input.phone ?? '');
  const tail = phone.length >= PARTIAL_PHONE_DIGITS ? phone.slice(-PARTIAL_PHONE_DIGITS) : null;
  const result = await query<{ id: string; medical_record_number: string; first_name: string; middle_name: string | null; last_name: string | null; date_of_birth: string | null; status: string; phones: string[] | null }>(`
    SELECT p.id, p.medical_record_number, p.first_name, p.middle_name, p.last_name, to_char(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, p.status,
      (SELECT array_agg(pc.contact_value) FROM hms.patient_contacts pc WHERE pc.patient_id = p.id AND pc.active AND pc.contact_type = 'phone') AS phones
    FROM hms.patients p
    WHERE p.organization_id = $1 AND coalesce(p.status, 'active') <> 'merged'
      AND (
        (left(regexp_replace(lower(p.first_name), '^c(?=[aeiou])', ''), 1) = left($2, 1)
          AND ($3 = '' OR left(regexp_replace(lower(coalesce(p.middle_name, '')), '^c(?=[aeiou])', ''), 1) = left($3, 1)))
        OR ($4::date IS NOT NULL AND p.date_of_birth = $4::date)
        OR ($5::text IS NOT NULL AND EXISTS (SELECT 1 FROM hms.patient_contacts pc WHERE pc.patient_id = p.id AND pc.active AND pc.contact_type = 'phone'
              AND right(regexp_replace(pc.contact_value, '\\D', '', 'g'), ${PARTIAL_PHONE_DIGITS}) = $5))
      )
    ORDER BY p.created_at DESC
    LIMIT 2000
  `, [organizationId, first, father, input.dateOfBirth || null, tail]);
  return result.rows
    .map((row) => scoreDuplicate(input, {
      id: row.id, mrn: row.medical_record_number, firstName: row.first_name, fatherName: row.middle_name, grandfatherName: row.last_name,
      dateOfBirth: row.date_of_birth, phones: row.phones ?? [], status: row.status,
    }))
    .filter((match): match is DuplicateMatch => match !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
}

export async function possibleDuplicatesHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.PATIENTS.READ);
    const params = Object.fromEntries([...req.nextUrl.searchParams.entries()].filter(([, value]) => value.trim() !== ''));
    const parsed = querySchema.safeParse(params);
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Invalid duplicate check.', parsed.error.issues);
    return successResponse(await findPossibleDuplicates(auth.organizationId, parsed.data));
  } catch (error) { return errorResponse(error); }
}
