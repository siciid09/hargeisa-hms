// Procedure lifecycle (FHIR-aligned): scheduled -> in_progress -> completed, with cancel
// for procedures not done and entered_in_error to retract a completed record without
// deleting it. Pure rules, shared by the API and the UI.

export const PROCEDURE_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled', 'entered_in_error'] as const;
export type ProcedureStatus = (typeof PROCEDURE_STATUSES)[number];
/** Statuses a new procedure record may start in (retrospective recording uses completed). */
export const PROCEDURE_CREATE_STATUSES = ['scheduled', 'in_progress', 'completed'] as const;
export const OPEN_PROCEDURE_STATUSES: readonly ProcedureStatus[] = ['scheduled', 'in_progress'];

export const PROCEDURE_ACTIONS = ['start', 'complete', 'cancel', 'mark_error'] as const;
export type ProcedureAction = (typeof PROCEDURE_ACTIONS)[number];

interface Rule {
  from: readonly ProcedureStatus[];
  to: ProcedureStatus;
  permission: 'procedures.update' | 'procedures.delete';
  reasonRequired: boolean;
  label: string;
}

export const PROCEDURE_ACTION_RULES: Record<ProcedureAction, Rule> = {
  start: { from: ['scheduled'], to: 'in_progress', permission: 'procedures.update', reasonRequired: false, label: 'Start' },
  complete: { from: ['scheduled', 'in_progress'], to: 'completed', permission: 'procedures.update', reasonRequired: false, label: 'Complete' },
  cancel: { from: ['scheduled', 'in_progress'], to: 'cancelled', permission: 'procedures.update', reasonRequired: true, label: 'Cancel' },
  mark_error: { from: ['completed'], to: 'entered_in_error', permission: 'procedures.delete', reasonRequired: true, label: 'Mark entered in error' },
};

export function isProcedureAction(value: string): value is ProcedureAction {
  return (PROCEDURE_ACTIONS as readonly string[]).includes(value);
}

export function availableProcedureActions(status: string): ProcedureAction[] {
  return PROCEDURE_ACTIONS.filter((action) => (PROCEDURE_ACTION_RULES[action].from as readonly string[]).includes(status));
}

export interface ProcedureActionInput {
  reason?: string | null;
  outcome?: string | null;
  complications?: string | null;
}

export interface ProcedureTransitionPlan {
  from: string;
  to: ProcedureStatus;
  setPerformedStart: boolean;
  setPerformedEnd: boolean;
  outcome?: string;
  complications?: string;
  noteLine: string | null;
}

export type ProcedureTransitionResult =
  | { ok: true; plan: ProcedureTransitionPlan }
  | { ok: false; code: 'INVALID_TRANSITION' | 'REASON_REQUIRED'; message: string };

/**
 * Decide what an action does. Start/complete fill missing performed times; complete may
 * record outcome/complications; cancel and mark_error require a reason that becomes a
 * dated note line (the record is never deleted).
 */
export function planProcedureTransition(
  current: { status: string; performedStart: string | null; performedEnd: string | null },
  action: ProcedureAction,
  input: ProcedureActionInput,
  now: Date,
): ProcedureTransitionResult {
  const rule = PROCEDURE_ACTION_RULES[action];
  if (!(rule.from as readonly string[]).includes(current.status)) {
    return { ok: false, code: 'INVALID_TRANSITION', message: `A procedure that is '${current.status}' cannot be moved to '${rule.to}'. Allowed from: ${rule.from.join(', ')}.` };
  }
  const reason = input.reason?.trim() ?? '';
  if (rule.reasonRequired && !reason) {
    return { ok: false, code: 'REASON_REQUIRED', message: `A reason is required to ${rule.label.toLowerCase()}.` };
  }
  const outcome = input.outcome?.trim();
  const complications = input.complications?.trim();
  const stamp = now.toISOString().slice(0, 16).replace('T', ' ');
  return {
    ok: true,
    plan: {
      from: current.status,
      to: rule.to,
      // Start records the actual start (replacing a planned time); complete only fills a missing one.
      setPerformedStart: action === 'start' || (action === 'complete' && !current.performedStart),
      setPerformedEnd: action === 'complete' && !current.performedEnd,
      ...(action === 'complete' && outcome ? { outcome } : {}),
      ...(action === 'complete' && complications ? { complications } : {}),
      noteLine: reason ? `[${stamp} UTC] ${rule.label}: ${reason}` : null,
    },
  };
}

export function appendProcedureNote(existing: string | null, line: string | null): string | null {
  if (!line) return existing;
  return existing ? `${existing}\n${line}` : line;
}
