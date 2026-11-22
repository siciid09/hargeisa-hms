// Appointment type is required when booking (backlog 2026-11-22c item 5).
export const APPOINTMENT_TYPES = ['first_visit', 'follow_up', 'referral', 'results_review'] as const;
export type AppointmentType = (typeof APPOINTMENT_TYPES)[number];
export const APPOINTMENT_TYPE_LABELS: Record<AppointmentType, string> = {
  first_visit: 'First visit', follow_up: 'Follow-up', referral: 'Referral', results_review: 'Review of results',
};
/** Label for a stored type; older records may hold free text. */
export function appointmentTypeLabel(value: string | null | undefined) {
  if (!value) return '';
  return APPOINTMENT_TYPE_LABELS[value as AppointmentType] ?? value.replace(/_/g, ' ');
}
/** A change reason: required, at least 3 characters (cancel, reschedule). */
export function changeReasonProblem(value: unknown) {
  return typeof value === 'string' && value.trim().length >= 3 ? null : 'Give a reason (at least 3 characters).';
}
