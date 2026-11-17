// Surgical pathway (owner decision 2026-11-17):
//   request -> schedule -> WHO Surgical Safety Checklist (sign-in, time-out, sign-out)
//   -> operation -> recovery.
// Pure rules shared by the API and the theatre board UI (no server imports).
//
// Theatre session status:
//   scheduled -> signed_in -> in_surgery -> signed_out -> in_recovery -> recovered
//   scheduled | signed_in -> cancelled (reason required)
// The linked surgical request follows: requested -> scheduled -> in_progress -> completed | cancelled.

export const SESSION_STATUSES = ['scheduled', 'signed_in', 'in_surgery', 'signed_out', 'in_recovery', 'recovered', 'cancelled'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
export const ACTIVE_SESSION_STATUSES: readonly SessionStatus[] = ['scheduled', 'signed_in', 'in_surgery', 'signed_out', 'in_recovery'];

export const URGENCIES = ['elective', 'urgent', 'emergency'] as const;
export type Urgency = (typeof URGENCIES)[number];

export type ChecklistPhase = 'sign_in' | 'time_out' | 'sign_out';

/** Item kinds: 'confirm' must be true; 'yes_no' needs an answer; 'risk' needs an answer and a plan when yes;
 *  'yes_na' needs yes or not applicable; 'text' needs text. */
type ItemKind = 'confirm' | 'yes_no' | 'risk' | 'yes_na' | 'text';
export interface ChecklistItem { key: string; label: string; kind: ItemKind }

/** WHO Surgical Safety Checklist (2009), simplified wording. */
export const WHO_CHECKLIST: Record<ChecklistPhase, { title: string; when: string; items: ChecklistItem[] }> = {
  sign_in: {
    title: 'Sign in', when: 'Before induction of anaesthesia',
    items: [
      { key: 'identityConfirmed', label: 'Patient has confirmed identity, site, procedure and consent', kind: 'confirm' },
      { key: 'siteMarked', label: 'Site marked (or not applicable)', kind: 'yes_na' },
      { key: 'anaesthesiaSafetyCheck', label: 'Anaesthesia machine and medication check complete', kind: 'confirm' },
      { key: 'pulseOximeter', label: 'Pulse oximeter on the patient and functioning', kind: 'confirm' },
      { key: 'knownAllergy', label: 'Does the patient have a known allergy?', kind: 'yes_no' },
      { key: 'difficultAirway', label: 'Difficult airway or aspiration risk?', kind: 'risk' },
      { key: 'bloodLossRisk', label: 'Risk of >500 ml blood loss (7 ml/kg in children)?', kind: 'risk' },
    ],
  },
  time_out: {
    title: 'Time out', when: 'Before skin incision',
    items: [
      { key: 'teamIntroduced', label: 'All team members introduced by name and role', kind: 'confirm' },
      { key: 'patientSiteProcedureConfirmed', label: 'Surgeon, anaesthetist and nurse confirm patient, site and procedure', kind: 'confirm' },
      { key: 'antibioticProphylaxis', label: 'Antibiotic prophylaxis given within the last 60 minutes', kind: 'yes_na' },
      { key: 'criticalEventsReviewed', label: 'Anticipated critical events reviewed (surgeon, anaesthesia, nursing)', kind: 'confirm' },
      { key: 'imagingDisplayed', label: 'Essential imaging displayed', kind: 'yes_na' },
    ],
  },
  sign_out: {
    title: 'Sign out', when: 'Before the patient leaves the operating room',
    items: [
      { key: 'procedureRecorded', label: 'Name of the procedure performed', kind: 'text' },
      { key: 'countsCorrect', label: 'Instrument, sponge and needle counts are correct', kind: 'confirm' },
      { key: 'specimenLabelled', label: 'Specimen labelled, including patient name (or not applicable)', kind: 'yes_na' },
      { key: 'equipmentProblems', label: 'Equipment problems to be addressed (write "none" if none)', kind: 'text' },
      { key: 'recoveryConcernsReviewed', label: 'Key concerns for recovery and management reviewed', kind: 'confirm' },
    ],
  },
};

export type ChecklistAnswers = Record<string, unknown>;

/** Validates one checklist phase. Returns a list of problems (empty = complete). */
export function validateChecklist(phase: ChecklistPhase, answers: ChecklistAnswers): string[] {
  const problems: string[] = [];
  for (const item of WHO_CHECKLIST[phase].items) {
    const value = answers[item.key];
    if (item.kind === 'confirm' && value !== true) problems.push(`${item.label}: must be confirmed.`);
    if (item.kind === 'yes_no' && value !== 'yes' && value !== 'no') problems.push(`${item.label}: answer yes or no.`);
    if (item.kind === 'yes_na' && value !== 'yes' && value !== 'not_applicable') problems.push(`${item.label}: answer yes or not applicable.`);
    if (item.kind === 'text' && (typeof value !== 'string' || !value.trim())) problems.push(`${item.label}: required.`);
    if (item.kind === 'risk') {
      if (value !== 'yes' && value !== 'no') problems.push(`${item.label}: answer yes or no.`);
      const plan = answers[`${item.key}Plan`];
      if (value === 'yes' && (typeof plan !== 'string' || !plan.trim())) problems.push(`${item.label}: describe the plan / equipment / assistance available.`);
    }
  }
  return problems;
}

/** Only the defined keys (and risk plans) are stored. */
export function pickChecklistAnswers(phase: ChecklistPhase, answers: ChecklistAnswers): ChecklistAnswers {
  const out: ChecklistAnswers = {};
  for (const item of WHO_CHECKLIST[phase].items) {
    out[item.key] = typeof answers[item.key] === 'string' ? String(answers[item.key]).trim() : answers[item.key];
    if (item.kind === 'risk' && answers[item.key] === 'yes') out[`${item.key}Plan`] = String(answers[`${item.key}Plan`] ?? '').trim();
  }
  return out;
}

export const SESSION_ACTIONS = ['sign_in', 'time_out', 'sign_out', 'start_recovery', 'discharge_recovery', 'cancel'] as const;
export type SessionAction = (typeof SESSION_ACTIONS)[number];

interface Rule { from: readonly SessionStatus[]; to: SessionStatus; permission: 'surgery.checklist' | 'surgery.recovery' | 'surgery.cancel'; label: string; requestStatus?: string }
export const SESSION_RULES: Record<SessionAction, Rule> = {
  sign_in: { from: ['scheduled'], to: 'signed_in', permission: 'surgery.checklist', label: 'Sign in' },
  time_out: { from: ['signed_in'], to: 'in_surgery', permission: 'surgery.checklist', label: 'Time out', requestStatus: 'in_progress' },
  sign_out: { from: ['in_surgery'], to: 'signed_out', permission: 'surgery.checklist', label: 'Sign out' },
  start_recovery: { from: ['signed_out'], to: 'in_recovery', permission: 'surgery.recovery', label: 'Admit to recovery' },
  discharge_recovery: { from: ['in_recovery'], to: 'recovered', permission: 'surgery.recovery', label: 'Discharge from recovery', requestStatus: 'completed' },
  cancel: { from: ['scheduled', 'signed_in'], to: 'cancelled', permission: 'surgery.cancel', label: 'Cancel operation', requestStatus: 'cancelled' },
};

export function isSessionAction(value: string): value is SessionAction {
  return (SESSION_ACTIONS as readonly string[]).includes(value);
}

export function availableSessionActions(status: string): SessionAction[] {
  return SESSION_ACTIONS.filter((action) => (SESSION_RULES[action].from as readonly string[]).includes(status));
}

export function checklistPhaseFor(action: SessionAction): ChecklistPhase | null {
  return action === 'sign_in' || action === 'time_out' || action === 'sign_out' ? action : null;
}

export function formatSessionNumber(year: number, sequence: number) { return `OT-${year}-${String(sequence).padStart(5, '0')}`; }
export function formatRecoveryNumber(year: number, sequence: number) { return `REC-${year}-${String(sequence).padStart(5, '0')}`; }
export function formatSurgeryRequestNumber(year: number, sequence: number) { return `SRG-${year}-${String(sequence).padStart(5, '0')}`; }
