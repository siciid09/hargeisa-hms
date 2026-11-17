// Patient queue lifecycle (owner decision 2026-11-17): call next by priority (emergency
// first), complete, no-show. Pure rules shared by the API and the queue board UI.
//
//   waiting -> called -> in_service -> completed
//   waiting | called -> no_show
//   waiting | called -> cancelled          (patient left / entered in error)

export const QUEUE_PRIORITIES = ['emergency', 'urgent', 'routine'] as const;
export type QueuePriority = (typeof QUEUE_PRIORITIES)[number];

export const QUEUE_ENTRY_STATUSES = ['waiting', 'called', 'in_service', 'completed', 'no_show', 'cancelled'] as const;
export type QueueEntryStatus = (typeof QUEUE_ENTRY_STATUSES)[number];
export const ACTIVE_QUEUE_STATUSES: readonly QueueEntryStatus[] = ['waiting', 'called', 'in_service'];

export const QUEUE_ENTRY_ACTIONS = ['call', 'start', 'complete', 'no_show', 'cancel'] as const;
export type QueueEntryAction = (typeof QUEUE_ENTRY_ACTIONS)[number];

interface Rule { from: readonly QueueEntryStatus[]; to: QueueEntryStatus; reasonRequired: boolean; label: string }
export const QUEUE_ENTRY_RULES: Record<QueueEntryAction, Rule> = {
  call: { from: ['waiting'], to: 'called', reasonRequired: false, label: 'Call' },
  start: { from: ['called'], to: 'in_service', reasonRequired: false, label: 'Start service' },
  complete: { from: ['in_service', 'called'], to: 'completed', reasonRequired: false, label: 'Complete' },
  no_show: { from: ['waiting', 'called'], to: 'no_show', reasonRequired: false, label: 'No-show' },
  cancel: { from: ['waiting', 'called'], to: 'cancelled', reasonRequired: true, label: 'Cancel' },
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
    ELSE 2 END, qe.joined_at ASC, qe.id ASC`;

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
