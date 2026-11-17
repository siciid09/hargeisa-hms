// Incident reporting lifecycle (owner decision 2026-11-17): severity near-miss / minor /
// moderate / major / critical; reviewed by the department head and the quality officer.
//
//   reported -> under_review -> resolved -> closed
//   resolved -> under_review   (returned by a reviewer, reason required; sign-offs cleared)
// Closing needs both sign-offs, given by two different people.

export const INCIDENT_SEVERITIES = ['near_miss', 'minor', 'moderate', 'major', 'critical'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const SERIOUS_SEVERITIES: readonly IncidentSeverity[] = ['major', 'critical'];

export const INCIDENT_TYPES = ['patient_safety', 'medication', 'fall', 'infection', 'equipment', 'staff_safety', 'security', 'documentation', 'other'] as const;

export const INCIDENT_STATUSES = ['reported', 'under_review', 'resolved', 'closed'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const INCIDENT_ACTIONS = ['assign', 'resolve', 'department_review', 'quality_review', 'return', 'close'] as const;
export type IncidentAction = (typeof INCIDENT_ACTIONS)[number];

type Permission = 'incidents.assign' | 'incidents.update' | 'incidents.department_review' | 'incidents.quality_review' | 'incidents.close';
interface Rule { from: readonly IncidentStatus[]; to: IncidentStatus; permissions: readonly Permission[]; label: string }

export const INCIDENT_RULES: Record<IncidentAction, Rule> = {
  assign: { from: ['reported', 'under_review'], to: 'under_review', permissions: ['incidents.assign'], label: 'Assign investigator' },
  resolve: { from: ['under_review'], to: 'resolved', permissions: ['incidents.update'], label: 'Record findings' },
  department_review: { from: ['resolved'], to: 'resolved', permissions: ['incidents.department_review'], label: 'Department head sign-off' },
  quality_review: { from: ['resolved'], to: 'resolved', permissions: ['incidents.quality_review'], label: 'Quality officer sign-off' },
  return: { from: ['resolved'], to: 'under_review', permissions: ['incidents.department_review', 'incidents.quality_review'], label: 'Return for more work' },
  close: { from: ['resolved'], to: 'closed', permissions: ['incidents.close'], label: 'Close' },
};

export function isIncidentAction(value: string): value is IncidentAction {
  return (INCIDENT_ACTIONS as readonly string[]).includes(value);
}

export interface Review { byAuthUserId: string; byName?: string | null; at: string; notes?: string | null }
export interface IncidentReviews { department?: Review; quality?: Review }

export interface IncidentState {
  status: string;
  investigationSummary: string | null;
  correctiveAction: string | null;
  reviews: IncidentReviews;
}

export interface IncidentActionInput {
  investigationSummary?: string | null;
  correctiveAction?: string | null;
  notes?: string | null;
  reason?: string | null;
}

export type IncidentPlan =
  | { ok: true; to: IncidentStatus; reviews: IncidentReviews; investigationSummary?: string; correctiveAction?: string }
  | { ok: false; code: 'INVALID_TRANSITION' | 'VALIDATION' | 'SAME_REVIEWER' | 'REVIEWS_MISSING'; message: string };

/** Pure decision for an action by `actorAuthUserId` at `now`. */
export function planIncidentAction(state: IncidentState, action: IncidentAction, input: IncidentActionInput, actorAuthUserId: string, now: Date): IncidentPlan {
  const rule = INCIDENT_RULES[action];
  if (!(rule.from as readonly string[]).includes(state.status)) {
    return { ok: false, code: 'INVALID_TRANSITION', message: `An incident that is '${state.status}' cannot be moved to '${rule.to}' (${rule.label.toLowerCase()}).` };
  }
  const notes = input.notes?.trim() || null;
  const reviews: IncidentReviews = { ...state.reviews };
  if (action === 'resolve') {
    const summary = input.investigationSummary?.trim();
    const corrective = input.correctiveAction?.trim();
    if (!summary || !corrective) return { ok: false, code: 'VALIDATION', message: 'Record both the investigation summary and the corrective action.' };
    return { ok: true, to: rule.to, reviews: {}, investigationSummary: summary, correctiveAction: corrective };
  }
  if (action === 'department_review' || action === 'quality_review') {
    const own = action === 'department_review' ? 'department' : 'quality';
    const other = own === 'department' ? 'quality' : 'department';
    if (reviews[other]?.byAuthUserId === actorAuthUserId) {
      return { ok: false, code: 'SAME_REVIEWER', message: 'The department head and quality officer sign-offs must come from two different people.' };
    }
    reviews[own] = { byAuthUserId: actorAuthUserId, at: now.toISOString(), notes };
    return { ok: true, to: rule.to, reviews };
  }
  if (action === 'return') {
    if (!input.reason?.trim()) return { ok: false, code: 'VALIDATION', message: 'A reason is required to return an incident for more work.' };
    return { ok: true, to: rule.to, reviews: {} };
  }
  if (action === 'close') {
    if (!reviews.department || !reviews.quality) {
      return { ok: false, code: 'REVIEWS_MISSING', message: 'Both the department head and the quality officer must sign off before closing.' };
    }
    return { ok: true, to: rule.to, reviews };
  }
  return { ok: true, to: rule.to, reviews };
}

export function availableIncidentActions(state: Pick<IncidentState, 'status' | 'reviews'>): IncidentAction[] {
  return INCIDENT_ACTIONS.filter((action) => {
    if (!(INCIDENT_RULES[action].from as readonly string[]).includes(state.status)) return false;
    if (action === 'department_review' && state.reviews.department) return false;
    if (action === 'quality_review' && state.reviews.quality) return false;
    if (action === 'close' && !(state.reviews.department && state.reviews.quality)) return false;
    return true;
  });
}

export function formatIncidentNumber(year: number, sequence: number) {
  return `INC-${year}-${String(sequence).padStart(5, '0')}`;
}
