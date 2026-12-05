// Owner decision 2026-12-05 (hand test note 94): a blood request must never be stuck. When an EMERGENCY
// request has waited 15 minutes without a decision, the department heads and administrators get an urgent
// notification. Runs every minute in the server (instrumentation.ts). Each request is alerted once: the
// request is marked in the same statement, so two servers running this never alert twice.
import { query } from '@/lib/database';

export const ESCALATE_AFTER_MINUTES = 15;

export async function escalateWaitingEmergencyRequests(): Promise<number> {
  const result = await query<{ n: string }>(`
    WITH waiting AS (
      UPDATE hms.blood_requests r SET metadata = COALESCE(r.metadata, '{}'::jsonb) || jsonb_build_object('escalatedAt', now())
      WHERE r.status = 'requested' AND lower(COALESCE(r.priority, '')) = 'emergency'
        AND r.requested_at < now() - make_interval(mins => $1)
        AND NOT (COALESCE(r.metadata, '{}'::jsonb) ? 'escalatedAt')
      RETURNING r.id, r.organization_id, r.facility_id, r.request_number, r.patient_id, r.requested_at
    ), target AS (
      SELECT DISTINCT w.id AS request_id, s.id AS staff_id, s.user_id
      FROM waiting w
      JOIN hms.roles ro ON ro.organization_id = w.organization_id AND ro.code IN ('department-head', 'admin') AND ro.active
      JOIN hms.user_roles ur ON ur.role_id = ro.id AND ur.active AND (ur.starts_at IS NULL OR ur.starts_at <= now()) AND (ur.ends_at IS NULL OR ur.ends_at > now())
      JOIN hms.staff s ON s.user_id = ur.user_id AND s.organization_id = w.organization_id AND lower(btrim(s.employment_status)) = 'active'
    ), sent AS (
      INSERT INTO hms.notifications (organization_id, facility_id, recipient_user_id, recipient_staff_id, notification_type, title, body, priority, channel, status,
        source_domain, source_entity_type, source_entity_id, action_path, action_label, metadata)
      SELECT w.organization_id, NULL, t.user_id, t.staff_id, 'blood_bank.emergency_request_waiting',
        left('EMERGENCY blood request waiting: ' || w.request_number, 180),
        left('Emergency blood request ' || w.request_number || ' for ' || COALESCE(NULLIF(concat_ws(' ', p.first_name, p.last_name), ''), 'a patient') || ' (' || p.medical_record_number || ') has waited '
          || floor(extract(epoch FROM now() - w.requested_at) / 60)::int || ' minutes with no decision. Find the laboratory staff on duty now, or use the emergency issue.', 2000),
        'urgent', 'in_app', 'unread', 'blood_bank', 'blood_request', w.id, '/blood-bank', 'Open the Blood Bank', jsonb_build_object('waitedMinutes', $1)
      FROM waiting w JOIN target t ON t.request_id = w.id JOIN hms.patients p ON p.id = w.patient_id
      RETURNING 1)
    SELECT count(*)::text AS n FROM sent`, [ESCALATE_AFTER_MINUTES]);
  return Number(result.rows[0]?.n ?? 0);
}
