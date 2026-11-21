// Common hospital department types with a short code each (backlog 2026-11-21 item 7). The form
// offers these plus "Other"; the code is suggested from the type (or the name) and made unique.
export const DEPARTMENT_TYPES: { name: string; code: string }[] = [
  { name: 'Emergency', code: 'ER' }, { name: 'Outpatient (OPD)', code: 'OPD' }, { name: 'Internal Medicine', code: 'MED' },
  { name: 'Surgery', code: 'SURG' }, { name: 'Paediatrics', code: 'PAED' }, { name: 'Maternity / Obstetrics', code: 'OBS' },
  { name: 'Gynaecology', code: 'GYN' }, { name: 'Intensive Care (ICU)', code: 'ICU' }, { name: 'Neonatal Intensive Care (NICU)', code: 'NICU' },
  { name: 'Operating Theatre', code: 'OT' }, { name: 'Laboratory', code: 'LAB' }, { name: 'Radiology / Imaging', code: 'RAD' },
  { name: 'Pharmacy', code: 'PHARM' }, { name: 'Blood Bank', code: 'BB' }, { name: 'Physiotherapy', code: 'PHYSIO' },
  { name: 'Dental', code: 'DENT' }, { name: 'Eye (Ophthalmology)', code: 'EYE' }, { name: 'ENT', code: 'ENT' },
  { name: 'Dermatology', code: 'DERM' }, { name: 'Psychiatry / Mental Health', code: 'PSY' }, { name: 'Cardiology', code: 'CARD' },
  { name: 'Orthopaedics', code: 'ORTH' }, { name: 'Dialysis / Nephrology', code: 'DIAL' }, { name: 'Oncology', code: 'ONC' },
  { name: 'Nursing', code: 'NURS' }, { name: 'Nutrition / Dietary', code: 'DIET' }, { name: 'Medical Records', code: 'MR' },
  { name: 'Administration', code: 'ADMIN' }, { name: 'Finance', code: 'FIN' }, { name: 'Billing / Cashier', code: 'BILL' },
  { name: 'Human Resources', code: 'HR' }, { name: 'Stores / Supplies', code: 'STORE' }, { name: 'Procurement', code: 'PROC' },
  { name: 'Information Technology', code: 'IT' }, { name: 'Maintenance / Biomedical', code: 'MAINT' }, { name: 'Kitchen', code: 'KIT' },
  { name: 'Laundry', code: 'LAUN' }, { name: 'Housekeeping', code: 'HSK' }, { name: 'Security', code: 'SEC' },
  { name: 'Transport / Ambulance', code: 'AMB' }, { name: 'Mortuary', code: 'MORT' },
];

/** The list entry matching a stored type, ignoring case and the bracketed part ("emergency" -> Emergency). */
export function knownDepartmentType(value: string | null | undefined): string | null {
  const text = (value ?? '').trim().toLowerCase();
  if (!text) return null;
  return DEPARTMENT_TYPES.find((type) => type.name.toLowerCase() === text || type.name.toLowerCase().replace(/\s*\(.*\)$/, '') === text)?.name ?? null;
}

/** Initials of the name (3-6 letters) when the type has no code: "Wound Care Clinic" -> WCC. */
function codeFromName(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  if (words.length === 1) return words[0].slice(0, 5);
  return words.map((word) => word[0]).join('').slice(0, 6);
}

/** A code for the new department that does not clash with existing codes (ER, ER-2, ER-3...). */
export function suggestDepartmentCode(type: string, name: string, existingCodes: readonly string[]): string {
  const base = DEPARTMENT_TYPES.find((entry) => entry.name === type)?.code ?? codeFromName(name || type);
  if (!base) return '';
  const taken = new Set(existingCodes.map((code) => code.trim().toUpperCase()));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  return '';
}
