// Patient queue lifecycle (owner decision 2026-11-17): call next by priority (emergency
// first), complete, no-show. Pure rules shared by the API and the queue board UI.
//
//   waiting -> called -> in_service -> completed
//   waiting | called -> no_show
//   waiting | called -> cancelled          (patient left / entered in error)
//   called -> waiting  ("Call later": not here yet; back in line after the others of the same priority)

export const QUEUE_PRIORITIES = ['emergency', 'urgent', 'routine'] as const;
export type QueuePriority = (typeof QUEUE_PRIORITIES)[number];

export const QUEUE_ENTRY_STATUSES = ['waiting', 'called', 'in_service', 'completed', 'no_show', 'cancelled'] as const;
export type QueueEntryStatus = (typeof QUEUE_ENTRY_STATUSES)[number];
export const ACTIVE_QUEUE_STATUSES: readonly QueueEntryStatus[] = ['waiting', 'called', 'in_service'];

export const QUEUE_ENTRY_ACTIONS = ['call', 'start', 'complete', 'no_show', 'cancel', 'call_later'] as const;
export type QueueEntryAction = (typeof QUEUE_ENTRY_ACTIONS)[number];

interface Rule { from: readonly QueueEntryStatus[]; to: QueueEntryStatus; reasonRequired: boolean; label: string }
export const QUEUE_ENTRY_RULES: Record<QueueEntryAction, Rule> = {
  call: { from: ['waiting'], to: 'called', reasonRequired: false, label: 'Call' },
  start: { from: ['called'], to: 'in_service', reasonRequired: false, label: 'Start service' },
  complete: { from: ['in_service', 'called'], to: 'completed', reasonRequired: false, label: 'Complete' },
  no_show: { from: ['waiting', 'called'], to: 'no_show', reasonRequired: false, label: 'No-show' },
  cancel: { from: ['waiting', 'called'], to: 'cancelled', reasonRequired: true, label: 'Cancel' },
  call_later: { from: ['called'], to: 'waiting', reasonRequired: false, label: 'Call later' },
};

export function isQueueEntryAction(value: string): value is QueueEntryAction {
  return (QUEUE_ENTRY_ACTIONS as readonly string[]).includes(value);
}

export function availableQueueEntryActions(status: string): QueueEntryAction[] {
  return QUEUE_ENTRY_ACTIONS.filter((action) => (QUEUE_ENTRY_RULES[action].from as readonly string[]).includes(status));
}

/** Normalises stored priorities (free text in older rows) to the three agreed levels. */
export function normalizeQueuePriority(value: string | null | undefined): QueuePriority {
  const text = (value ?? '').trim().toLowerCase();
  if (['emergency', 'stat', 'critical', 'resuscitation'].includes(text)) return 'emergency';
  if (['urgent', 'high', 'priority'].includes(text)) return 'urgent';
  return 'routine';
}

/** SQL ORDER BY fragment: emergency, urgent, routine, then first come first served. */
export const QUEUE_ORDER_SQL = `CASE lower(coalesce(qe.priority, ''))
    WHEN 'emergency' THEN 0 WHEN 'stat' THEN 0 WHEN 'critical' THEN 0 WHEN 'resuscitation' THEN 0
    WHEN 'urgent' THEN 1 WHEN 'high' THEN 1 WHEN 'priority' THEN 1
    ELSE 2 END, COALESCE((qe.metadata->>'callLaterAt')::timestamptz, qe.joined_at) ASC, qe.id ASC`;

/** Which timestamp an action stamps. */
export function timestampColumnFor(action: QueueEntryAction): 'called_at' | 'service_started_at' | 'completed_at' | null {
  if (action === 'call') return 'called_at';
  if (action === 'start') return 'service_started_at';
  if (action === 'complete') return 'completed_at';
  return null;
}

/** Ticket like "E-007" / "U-012" / "R-031": priority letter + daily sequence in the queue. */
export function formatTicket(priority: QueuePriority, sequence: number): string {
  return `${priority[0].toUpperCase()}-${String(sequence).padStart(3, '0')}`;
}

// ---- OPD flow (backlog 2026-11-21 item 1) ------------------------------------------------
/** What kind of station a queue serves (hms.queues.service_point). */
export const QUEUE_SERVICE_POINTS = ['opd', 'emergency', 'pharmacy', 'laboratory', 'radiology', 'ward', 'billing', 'other'] as const;
export type QueueServicePoint = (typeof QUEUE_SERVICE_POINTS)[number];
export const SERVICE_POINT_LABELS: Record<QueueServicePoint, string> = {
  opd: 'OPD / clinic (doctor consultations)', emergency: 'Emergency', pharmacy: 'Pharmacy', laboratory: 'Laboratory',
  radiology: 'Radiology', ward: 'Ward / admission', billing: 'Billing / cashier', other: 'Other',
};

/** Which kinds of queue each role works (My Queue picker). Roles not listed (admin, department
 *  head, quality) see every queue. A queue with no type yet is shown only to those roles and to
 *  reception, because nobody else can tell what it is for. */
export const ROLE_QUEUE_POINTS: Record<string, readonly QueueServicePoint[]> = {
  doctor: ['opd', 'emergency'], surgeon: ['opd', 'emergency'], obstetrician: ['opd', 'emergency'], anaesthetist: ['opd', 'emergency'],
  nurse: ['opd', 'emergency', 'ward'], midwife: ['opd', 'ward'], 'theatre-nurse': ['ward'],
  'laboratory-technician': ['laboratory'], 'laboratory-verifier': ['laboratory'], pharmacist: ['pharmacy'], radiology: ['radiology'],
  receptionist: ['opd', 'emergency', 'billing', 'other'], cashier: ['billing'], 'billing-officer': ['billing'],
};
export function queuesForRole<Q extends { servicePoint: string | null }>(roleCode: string | null | undefined, queues: Q[]): Q[] {
  const points = roleCode ? ROLE_QUEUE_POINTS[roleCode] : undefined;
  if (!points) return queues;
  return queues.filter((q) => (q.servicePoint ? points.includes(q.servicePoint as QueueServicePoint) : roleCode === 'receptionist'));
}

/** How a doctor ends a consultation, and which queue (service point) the patient goes to next. */
export const CONSULT_OUTCOMES = ['pharmacy', 'laboratory', 'radiology', 'admit', 'refer', 'done'] as const;
export type ConsultOutcome = (typeof CONSULT_OUTCOMES)[number];
export const CONSULT_OUTCOME_RULES: Record<ConsultOutcome, { label: string; servicePoint: QueueServicePoint | null }> = {
  pharmacy: { label: 'Prescription → pharmacy', servicePoint: 'pharmacy' },
  laboratory: { label: 'Lab tests → laboratory', servicePoint: 'laboratory' },
  radiology: { label: 'Imaging → radiology', servicePoint: 'radiology' },
  admit: { label: 'Admit → ward', servicePoint: 'ward' },
  refer: { label: 'Refer to another facility', servicePoint: null },
  done: { label: 'Done — patient goes home', servicePoint: null },
};

/** Validates a chosen set of outcomes: at least one; "done" and "refer" stand alone. */
export function validateConsultOutcomes(outcomes: readonly string[]): { ok: true; outcomes: ConsultOutcome[] } | { ok: false; message: string } {
  const unique = [...new Set(outcomes)];
  if (unique.length === 0) return { ok: false, message: 'Choose at least one outcome.' };
  const unknown = unique.filter((value) => !(CONSULT_OUTCOMES as readonly string[]).includes(value));
  if (unknown.length) return { ok: false, message: `Unknown outcome: ${unknown.join(', ')}.` };
  if (unique.length > 1 && (unique.includes('done') || unique.includes('refer'))) {
    return { ok: false, message: '"Done" and "Refer" cannot be combined with other outcomes.' };
  }
  return { ok: true, outcomes: unique as ConsultOutcome[] };
}

/** Whole minutes from an instant until now (for wait-time display). */
export function waitMinutes(from: string | Date | null, to: number | Date = Date.now()): number | null {
  if (!from) return null;
  const start = new Date(from).valueOf();
  const end = to instanceof Date ? to.valueOf() : to;
  if (Number.isNaN(start)) return null;
  return Math.max(0, Math.round((end - start) / 60000));
}

// ---- Priority reasons (owner request 2026-11-22) -----------------------------------------
/** Why a patient is moved up the line. Any of these makes the patient at least "urgent". */
export const PRIORITY_REASONS = ['elderly', 'pregnant', 'disabled', 'child', 'other'] as const;
export type PriorityReason = (typeof PRIORITY_REASONS)[number];
export const PRIORITY_REASON_LABELS: Record<PriorityReason, string> = {
  elderly: 'Elderly', pregnant: 'Pregnant', disabled: 'Disabled', child: 'Child', other: 'Other',
};

/** Priority after applying a reason: a reason lifts routine to urgent; emergency stays emergency. */
export function priorityWithReason(priority: QueuePriority, reason: PriorityReason | null | undefined): QueuePriority {
  return reason && priority === 'routine' ? 'urgent' : priority;
}

/** Stored description of a reason ("Elderly", or the typed text for "Other"). */
export function priorityReasonLabel(reason: PriorityReason | null | undefined, text?: string | null): string | null {
  if (!reason) return null;
  return reason === 'other' ? (text?.trim() || null) : PRIORITY_REASON_LABELS[reason];
}

/** Outcomes after which the doctor can ask to see the patient again with the results. */
export const RETURNABLE_OUTCOMES: readonly ConsultOutcome[] = ['laboratory', 'radiology'];
