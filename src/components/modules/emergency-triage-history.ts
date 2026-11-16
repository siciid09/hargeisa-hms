export type EmergencyTriageHistoryEntry = {
  id: string;
  action_type: string;
  occurred_at: string;
};

export function triageHistoryActionLabel(entry: Pick<EmergencyTriageHistoryEntry, 'action_type'>): string {
  return entry.action_type.replaceAll('_', ' ');
}
