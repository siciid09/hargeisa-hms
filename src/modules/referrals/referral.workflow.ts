// Referral lifecycle: requested -> accepted -> completed, with decline and cancel.
// Pure rules (no I/O) so they can be unit-tested and shared by the API and UI.

export const REFERRAL_STATUSES = ['requested', 'accepted', 'declined', 'completed', 'cancelled'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const REFERRAL_ACTIONS = ['accept', 'decline', 'complete', 'cancel'] as const;
export type ReferralAction = (typeof REFERRAL_ACTIONS)[number];

export const OPEN_REFERRAL_STATUSES: readonly ReferralStatus[] = ['requested', 'accepted'];

interface ActionRule {
  from: readonly ReferralStatus[];
  to: ReferralStatus;
  /** Permission code required to perform the action. */
  permission: 'referrals.accept' | 'referrals.complete' | 'referrals.update';
  /** Decline and cancel must explain why. */
  reasonRequired: boolean;
  label: string;
}

export const REFERRAL_ACTION_RULES: Record<ReferralAction, ActionRule> = {
  accept: { from: ['requested'], to: 'accepted', permission: 'referrals.accept', reasonRequired: false, label: 'Accept' },
  decline: { from: ['requested'], to: 'declined', permission: 'referrals.accept', reasonRequired: true, label: 'Decline' },
  complete: { from: ['accepted'], to: 'completed', permission: 'referrals.complete', reasonRequired: false, label: 'Complete' },
  cancel: { from: ['requested', 'accepted'], to: 'cancelled', permission: 'referrals.update', reasonRequired: true, label: 'Cancel' },
};

export function isReferralAction(value: string): value is ReferralAction {
  return (REFERRAL_ACTIONS as readonly string[]).includes(value);
}

export function availableReferralActions(status: string): ReferralAction[] {
  return REFERRAL_ACTIONS.filter((action) => (REFERRAL_ACTION_RULES[action].from as readonly string[]).includes(status));
}

export interface ReferralTransitionPlan {
  from: ReferralStatus;
  to: ReferralStatus;
  acceptedAt?: string;
  completedAt?: string;
  noteLine: string | null;
}

export type ReferralTransitionResult =
  | { ok: true; plan: ReferralTransitionPlan }
  | { ok: false; code: 'INVALID_TRANSITION' | 'REASON_REQUIRED'; message: string };

/**
 * Decide what an action does to a referral in `currentStatus` at time `now`.
 * The reason (trimmed) is required for decline/cancel and becomes a dated note line.
 */
export function planReferralTransition(
  currentStatus: string,
  action: ReferralAction,
  reason: string | null | undefined,
  now: Date,
): ReferralTransitionResult {
  const rule = REFERRAL_ACTION_RULES[action];
  if (!(rule.from as readonly string[]).includes(currentStatus)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `A referral that is '${currentStatus}' cannot be ${rule.to}. Allowed from: ${rule.from.join(', ')}.`,
    };
  }
  const trimmed = reason?.trim() ?? '';
  if (rule.reasonRequired && !trimmed) {
    return { ok: false, code: 'REASON_REQUIRED', message: `A reason is required to ${action} a referral.` };
  }
  const iso = now.toISOString();
  return {
    ok: true,
    plan: {
      from: currentStatus as ReferralStatus,
      to: rule.to,
      ...(rule.to === 'accepted' ? { acceptedAt: iso } : {}),
      ...(rule.to === 'completed' ? { completedAt: iso } : {}),
      noteLine: trimmed ? `[${iso.slice(0, 16).replace('T', ' ')} UTC] ${rule.label}: ${trimmed}` : null,
    },
  };
}

/** Append a dated line to existing notes, keeping within the 5000-character notes limit. */
export function appendReferralNote(existing: string | null, line: string | null): string | null {
  if (!line) return existing;
  const combined = existing ? `${existing}\n${line}` : line;
  return combined.length <= 5000 ? combined : combined.slice(combined.length - 5000);
}
