// One rule for "first name + father's name + grandfather's name", with the preferred name in front.
// Day 3 walk (2026-12-07): a registered newborn has the preferred name "Baby of Amina Ali" and the
// names Baby / Amina / Ali, so "preferred + father + grandfather" read "Baby of Amina Ali Amina Ali".
// A preferred name that already holds the father's name is shown on its own.
type Names = { first_name?: string | null; middle_name?: string | null; last_name?: string | null; preferred_name?: string | null };

export function patientFullName(p: Names, fallback = ''): string {
  const preferred = p.preferred_name?.trim();
  const middle = p.middle_name?.trim();
  if (preferred && middle && preferred.toLowerCase().includes(middle.toLowerCase())) return preferred;
  return [preferred || p.first_name?.trim(), middle, p.last_name?.trim()].filter(Boolean).join(' ') || fallback;
}

/** The same rule in SQL, for a patients table aliased as `alias`. */
export const patientFullNameSql = (alias: string) => `CASE WHEN NULLIF(trim(${alias}.preferred_name), '') IS NOT NULL AND NULLIF(trim(${alias}.middle_name), '') IS NOT NULL
    AND position(lower(trim(${alias}.middle_name)) in lower(${alias}.preferred_name)) > 0 THEN trim(${alias}.preferred_name)
  ELSE NULLIF(concat_ws(' ', NULLIF(trim(COALESCE(${alias}.preferred_name, ${alias}.first_name)), ''), NULLIF(trim(${alias}.middle_name), ''), NULLIF(trim(${alias}.last_name), '')), '') END`;
