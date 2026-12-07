// Note 140 (owner 2026-12-07, SAFETY): an Emergency request for 28 units of red cells for a newborn was accepted
// and approved with no warning. Unusual amounts for the patient's age now need a confirm step with a reason, and
// the approve card shows the age and the warning. Limits are warnings for a person to check, not clinical rules:
// a baby under 1 year more than 1 unit (ask for mL), a child under 18 more than 2 units, an adult more than 4.
export type AgeBand = 'baby' | 'child' | 'adult' | 'unknown';

export function ageInDays(dateOfBirth: string | Date | null | undefined, today = new Date()): number | null {
  if (!dateOfBirth) return null;
  const d = new Date(typeof dateOfBirth === 'string' ? `${dateOfBirth.slice(0, 10)}T00:00:00Z` : dateOfBirth);
  if (Number.isNaN(d.valueOf())) return null;
  return Math.floor((today.valueOf() - d.valueOf()) / 86_400_000);
}

export function ageBand(days: number | null): AgeBand {
  if (days === null) return 'unknown';
  if (days < 365) return 'baby';
  if (days < 18 * 365.25) return 'child';
  return 'adult';
}

/** Plain age: "6 days", "4 months", "7 years". */
export function ageText(days: number | null): string {
  if (days === null) return 'age not recorded';
  if (days < 31) return `${days} day${days === 1 ? '' : 's'}`;
  if (days < 365) { const m = Math.floor(days / 30.44); return `${m} month${m === 1 ? '' : 's'}`; }
  const y = Math.floor(days / 365.25); return `${y} year${y === 1 ? '' : 's'}`;
}

export const UNUSUAL_ABOVE: Record<AgeBand, number> = { baby: 1, child: 2, adult: 4, unknown: 4 };

/** A warning when the number of units is unusual for the age, else null. */
export function unusualBloodAmount(quantityUnits: number, days: number | null): string | null {
  const band = ageBand(days);
  const limit = UNUSUAL_ABOVE[band];
  if (!(quantityUnits > limit)) return null;
  const who = band === 'baby' ? `a baby (${ageText(days)})` : band === 'child' ? `a child (${ageText(days)})` : band === 'adult' ? `an adult` : 'this patient';
  return band === 'baby'
    ? `${quantityUnits} units is a very large amount for ${who}. For a baby, more than 1 unit is unusual: check the amount (ask for a volume in mL if needed).`
    : `${quantityUnits} units is a very large amount for ${who} (more than ${limit} is unusual). Check the amount.`;
}
