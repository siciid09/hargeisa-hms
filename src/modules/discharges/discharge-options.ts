// Choice lists for the discharge form (no server imports; shared by the API and the browser).
// Stored as these codes; screens show them with humanizeLabel / the labels below.
export const DISCHARGE_DISPOSITIONS = [
  ['home', 'Discharged home'],
  ['transferred', 'Transferred to another facility'],
  ['referred', 'Referred for further care'],
  ['against_medical_advice', 'Left against medical advice'],
  ['absconded', 'Absconded'],
  ['died', 'Died'],
] as const;

export const DISCHARGE_CONDITIONS = [
  ['recovered', 'Recovered'],
  ['improved', 'Improved'],
  ['stable', 'Stable'],
  ['unchanged', 'Unchanged'],
  ['deteriorated', 'Deteriorated'],
  ['deceased', 'Deceased'],
] as const;

export const dischargeLabel = (list: ReadonlyArray<readonly [string, string]>, code: string | null | undefined) =>
  list.find(([value]) => value === code)?.[1] ?? code ?? '';
