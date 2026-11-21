// Specimen types the laboratory picks from (backlog 2026-11-21 item 2); "Other" opens a text box.
// Safe for client components (no server imports).
export const SPECIMEN_TYPES = [
  'Blood', 'Serum', 'Plasma', 'Urine', 'Stool', 'Swab', 'CSF', 'Sputum',
  'Pus', 'Tissue', 'Body fluid', 'Semen', 'Vaginal swab', 'Nasal swab', 'Throat swab',
] as const;

/** Matches a stored value to the list ignoring case ("blood" -> "Blood"); null when it is "Other". */
export function knownSpecimenType(value: string | null | undefined): string | null {
  const text = (value ?? '').trim().toLowerCase();
  return SPECIMEN_TYPES.find((type) => type.toLowerCase() === text) ?? null;
}
