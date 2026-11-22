// "My Schedule" (owner request 2026-11-22): every staff member sees their OWN working pattern.
//   GET /api/v1/me/schedule   any signed-in active staff member; no extra permission.
// Returns only the caller's records: weekly clinic hours (provider_schedules, view only —
// the department head edits them), shifts from today for 30 days, recent leave requests and the
// facilities where they can request leave. Actions use the existing endpoints, which already
// refuse other people's records: POST /api/v1/leave-requests, /leave-requests/{id}/cancel,
// /attendance/clock-in, /attendance/clock-out.
import type { NextRequest } from 'next/server';

import { getAuthContext } from '@/lib/auth';
import { query } from '@/lib/database';
import { NotFoundError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { HOSPITAL_TIME_ZONE } from '@/lib/staff-access';

type Row = Record<string, unknown>;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export async function getMySchedule(auth: { userId: string; organizationId: string; permissions?: string[] }) {
  const me = (await query<{ id: string; name: string; title: string | null }>(`
    SELECT s.id, NULLIF(coalesce(NULLIF(btrim(s.display_name), ''), concat_ws(' ', s.first_name, s.last_name)), '') AS name, s.professional_title AS title
    FROM hms.app_users u JOIN hms.staff s ON s.user_id = u.id AND s.organization_id = $2
    WHERE u.auth_user_id = $1 AND u.status = 'active' AND lower(btrim(s.employment_status)) = 'active'
    ORDER BY s.updated_at DESC LIMIT 1`, [auth.userId, auth.organizationId])).rows[0];
  if (!me) throw new NotFoundError('Your login is not linked to an active staff record. Ask an administrator to link it.');

  const [facilities, clinic, shifts, leave, appointments] = await Promise.all([
    query<Row>(`SELECT DISTINCT f.id, f.name FROM hms.staff_department_assignments da
      JOIN hms.departments d ON d.id = da.department_id AND d.active JOIN hms.facilities f ON f.id = d.facility_id AND f.active
      WHERE da.staff_id = $1 AND da.active ORDER BY f.name`, [me.id]),
    query<Row>(`SELECT ps.id, ps.weekday, to_char(ps.starts_time, 'HH24:MI') AS "startsAt", to_char(ps.ends_time, 'HH24:MI') AS "endsAt",
        ps.slot_minutes AS "slotMinutes", ps.effective_from AS "effectiveFrom", ps.effective_to AS "effectiveTo", d.name AS "departmentName", l.name AS "locationName"
      FROM hms.provider_schedules ps LEFT JOIN hms.departments d ON d.id = ps.department_id LEFT JOIN hms.locations l ON l.id = ps.location_id
      WHERE ps.staff_id = $1 AND ps.active AND (ps.effective_to IS NULL OR ps.effective_to >= (now() AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date)
      ORDER BY ps.weekday NULLS FIRST, ps.starts_time`, [me.id]),
    query<Row>(`SELECT ss.id, ss.shift_type AS "shiftType", ss.workflow_status AS "workflowStatus", ss.version, d.name AS "departmentName",
        to_char(ss.scheduled_start AT TIME ZONE ss.shift_timezone, 'YYYY-MM-DD HH24:MI') AS "startsAt",
        to_char(ss.scheduled_end AT TIME ZONE ss.shift_timezone, 'YYYY-MM-DD HH24:MI') AS "endsAt"
      FROM hms.staff_shifts ss LEFT JOIN hms.departments d ON d.id = ss.department_id
      WHERE ss.staff_id = $1 AND ss.organization_id = $2 AND ss.workflow_status NOT IN ('cancelled')
        AND ss.scheduled_end >= now() - interval '12 hours' AND ss.scheduled_start < now() + interval '30 days'
      ORDER BY ss.scheduled_start LIMIT 100`, [me.id, auth.organizationId]),
    query<Row>(`SELECT lr.id, lr.leave_type AS "leaveType", to_char(lr.start_date, 'YYYY-MM-DD') AS "startDate", to_char(lr.end_date, 'YYYY-MM-DD') AS "endDate",
        lr.reason, lr.workflow_status AS "workflowStatus", lr.rejection_reason AS "rejectionReason", lr.version, lr.requested_at AS "requestedAt"
      FROM hms.leave_requests lr WHERE lr.staff_id = $1 AND lr.organization_id = $2 AND lr.workflow_status <> 'legacy_review'
      ORDER BY lr.requested_at DESC LIMIT 30`, [me.id, auth.organizationId]),
    // The doctor's own appointments, today and the next 4 weeks (new bookings show at once).
    query<Row>(`SELECT a.id, a.status, a.appointment_type AS "appointmentType", a.reason, a.metadata->>'appointmentReference' AS reference,
        to_char(a.scheduled_start AT TIME ZONE '${HOSPITAL_TIME_ZONE}', 'YYYY-MM-DD HH24:MI') AS "startsAt", to_char(a.scheduled_end AT TIME ZONE '${HOSPITAL_TIME_ZONE}', 'HH24:MI') AS "endsAt",
        concat_ws(' ', p.first_name, p.middle_name, p.last_name) AS "patientName", p.medical_record_number AS mrn, p.id AS "patientId", d.name AS "departmentName"
      FROM hms.appointments a JOIN hms.patients p ON p.id = a.patient_id LEFT JOIN hms.departments d ON d.id = a.department_id
      WHERE a.provider_staff_id = $1 AND a.cancelled_at IS NULL AND lower(a.status) <> 'cancelled'
        AND a.scheduled_start >= ((now() AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date::timestamp AT TIME ZONE '${HOSPITAL_TIME_ZONE}')
        AND a.scheduled_start < ((now() AT TIME ZONE '${HOSPITAL_TIME_ZONE}')::date + 29)::timestamp AT TIME ZONE '${HOSPITAL_TIME_ZONE}'
      ORDER BY a.scheduled_start LIMIT 200`, [me.id]),
  ]);
  return {
    staff: me,
    facilities: facilities.rows,
    clinicHours: clinic.rows.map((row) => ({ ...row, day: row.weekday === null || row.weekday === undefined ? 'Every day' : WEEKDAYS[Number(row.weekday)] ?? String(row.weekday) })),
    shifts: shifts.rows,
    leave: leave.rows,
    appointments: appointments.rows,
  };
}

export async function myScheduleHandler(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    return successResponse(await getMySchedule(auth));
  } catch (error) { return errorResponse(error); }
}
