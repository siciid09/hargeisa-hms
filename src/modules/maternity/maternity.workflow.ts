// Maternity pathway (owner decision 2026-11-17): antenatal -> labour -> delivery -> postnatal.
// Pure rules shared by the API and the UI (no server imports).
//
// The antenatal record is the pregnancy episode. Its status follows the pathway:
//   antenatal -> in_labour -> postnatal -> closed
//   antenatal | in_labour -> closed  (ended without delivery here: reason required)

export const PREGNANCY_STAGES = ['antenatal', 'in_labour', 'postnatal', 'closed'] as const;
export type PregnancyStage = (typeof PREGNANCY_STAGES)[number];
export const DELIVERY_MODES = ['spontaneous_vaginal', 'assisted_vaginal', 'vaginal_breech', 'elective_caesarean', 'emergency_caesarean'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const MATERNITY_ACTIONS = ['antenatal_visit', 'admit_labour', 'labour_progress', 'record_delivery', 'postnatal_check', 'discharge', 'close'] as const;
export type MaternityAction = (typeof MATERNITY_ACTIONS)[number];

interface Rule { from: readonly PregnancyStage[]; to: PregnancyStage; permission: string; label: string }
export const MATERNITY_RULES: Record<MaternityAction, Rule> = {
  antenatal_visit: { from: ['antenatal'], to: 'antenatal', permission: 'antenatal.update', label: 'Record antenatal visit' },
  admit_labour: { from: ['antenatal'], to: 'in_labour', permission: 'labor.create', label: 'Admit in labour' },
  labour_progress: { from: ['in_labour'], to: 'in_labour', permission: 'labor.update', label: 'Record labour progress' },
  record_delivery: { from: ['in_labour'], to: 'postnatal', permission: 'deliveries.create', label: 'Record delivery' },
  postnatal_check: { from: ['postnatal'], to: 'postnatal', permission: 'postpartum.create', label: 'Postnatal check' },
  discharge: { from: ['postnatal'], to: 'closed', permission: 'postpartum.update', label: 'Discharge mother' },
  close: { from: ['antenatal', 'in_labour'], to: 'closed', permission: 'antenatal.update', label: 'Close pregnancy record' },
};

export function isMaternityAction(value: string): value is MaternityAction {
  return (MATERNITY_ACTIONS as readonly string[]).includes(value);
}
export function availableMaternityActions(stage: string): MaternityAction[] {
  return MATERNITY_ACTIONS.filter((action) => (MATERNITY_RULES[action].from as readonly string[]).includes(stage));
}

const DAY = 86_400_000;
const toDate = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00Z`);

/** Naegele's rule: EDD = LMP + 280 days. */
export function eddFromLmp(lmp: string): string {
  return new Date(toDate(lmp).valueOf() + 280 * DAY).toISOString().slice(0, 10);
}
export function lmpFromEdd(edd: string): string {
  return new Date(toDate(edd).valueOf() - 280 * DAY).toISOString().slice(0, 10);
}
/** Gestational age today from the LMP (or EDD). */
export function gestationalAge(lmp: string | null, edd: string | null, today: Date): { weeks: number; days: number } | null {
  const start = lmp ?? (edd ? lmpFromEdd(edd) : null);
  if (!start) return null;
  const total = Math.floor((Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - toDate(start).valueOf()) / DAY);
  if (total < 0) return null;
  return { weeks: Math.floor(total / 7), days: total % 7 };
}

/** Hypertension in pregnancy: systolic >= 140 or diastolic >= 90. */
export function isHypertensive(systolic?: number | null, diastolic?: number | null) {
  return (systolic ?? 0) >= 140 || (diastolic ?? 0) >= 90;
}
/** Normal fetal heart rate is 110-160 bpm. */
export function isAbnormalFetalHeartRate(fhr?: number | null) {
  return fhr != null && (fhr < 110 || fhr > 160);
}
/** Postpartum haemorrhage: >= 500 ml after vaginal birth, >= 1000 ml after caesarean. */
export function isPostpartumHaemorrhage(mode: DeliveryMode, bloodLossMl?: number | null) {
  if (bloodLossMl == null) return false;
  return mode.endsWith('caesarean') ? bloodLossMl >= 1000 : bloodLossMl >= 500;
}
/** Newborn needing review: 5-minute Apgar below 7, or birth weight below 2500 g. */
export function newbornAlerts(newborn: { apgar5?: number | null; birthWeightG?: number | null; resuscitationRequired?: boolean | null }) {
  const alerts: string[] = [];
  if (newborn.apgar5 != null && newborn.apgar5 < 7) alerts.push('Apgar at 5 minutes below 7');
  // Note 99: WHO birth-weight bands.
  const w = newborn.birthWeightG;
  if (w != null && w < 1000) alerts.push('Extremely low birth weight (< 1000 g)');
  else if (w != null && w < 1500) alerts.push('Very low birth weight (< 1500 g)');
  else if (w != null && w < 2500) alerts.push('Low birth weight (< 2500 g)');
  if (newborn.resuscitationRequired) alerts.push('Resuscitation required');
  return alerts;
}

export function formatNumber(prefix: 'ANC' | 'LAB' | 'DEL' | 'NB' | 'PNC', year: number, sequence: number) {
  return `${prefix}-${year}-${String(sequence).padStart(5, '0')}`;
}

/** Note 99: weights that are probably a typing mistake. They need a confirm step before saving. */
export function unlikelyBirthWeight(weightG: number, weeksAtBirth: number | null): string | null {
  if (weightG < 300 || weightG > 6000) return `${weightG} g is outside 300 to 6000 g`;
  if (weeksAtBirth != null && weeksAtBirth >= 37 && weightG < 1000) return `${weightG} g at ${weeksAtBirth} weeks is very unlikely`;
  return null;
}
