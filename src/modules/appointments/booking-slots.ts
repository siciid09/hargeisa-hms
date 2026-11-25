// Booking panel support (backlog 2026-11-22b item 2). Read only.
//   GET /api/v1/appointments/booking-options                  clinics with their bookable doctors
//   GET /api/v1/appointments/free-slots?departmentId=&providerStaffId=&from=YYYY-MM-DD&days=N
// Free slots follow the same rules as the booking check in appointment.repository findAvailability:
// the doctor's weekly hours (provider_schedules, in the organization's time zone), slot length,
// no overlap with a booked appointment, only future times. Days when the doctor is on approved
// leave have no slots. "Any available" (no providerStaffId) covers every doctor of the clinic.
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import { requirePermission } from '@/lib/authorization';
import { query } from '@/lib/database';
import { ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';

type Clinic = { id: string; name: string; facilityId: string; facilityName: string; doctors: { id: string; name: string; title: string | null }[] };
export type FreeSlot = { start: string; end: string; providerStaffId: string; providerName: string; locationId: string | null; locationName: string | null };
export type FreeDay = { date: string; slots: FreeSlot[] };

/** Short, stable reference shown to the patient (no number column exists on appointments). */
export function appointmentReference(id: string) {
  return `APT-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

/** Bookable = a clinic schedule AND a doctor or other clinician, never nursing staff (owner decision
 *  2026-11-24, fix notes item 16). A nurse who has a schedule (e.g. for a nurse-led session) is not booked here. */
const BOOKABLE_SQL = "COALESCE(s.professional_title, '') !~* 'nurs'";

export async function listBookingOptions(organizationId: string): Promise<Clinic[]> {
  const result = await query<{ department_id: string; department_name: string; facility_id: string; facility_name: string; staff_id: string; staff_name: string; title: string | null }>(`
    SELECT DISTINCT d.id AS department_id, d.name AS department_name, f.id AS facility_id, f.name AS facility_name, s.id AS staff_id,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), CONCAT_WS(' ', s.first_name, s.last_name)) AS staff_name, s.professional_title AS title
    FROM hms.provider_schedules ps
    JOIN hms.staff s ON s.id = ps.staff_id AND s.organization_id = $1 AND s.employment_status = 'active'
      AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL) AND ${BOOKABLE_SQL}
    JOIN hms.departments d ON d.id = ps.department_id AND d.active
    JOIN hms.facilities f ON f.id = d.facility_id AND f.active AND f.organization_id = $1
    WHERE ps.active AND ps.weekday IS NOT NULL AND ps.slot_minutes > 0 AND ps.starts_time < ps.ends_time
      AND (ps.effective_to IS NULL OR ps.effective_to >= current_date)
    ORDER BY department_name, staff_name`, [organizationId]);
  const clinics = new Map<string, Clinic>();
  for (const row of result.rows) {
    const clinic = clinics.get(row.department_id) ?? { id: row.department_id, name: row.department_name, facilityId: row.facility_id, facilityName: row.facility_name, doctors: [] };
    if (!clinic.doctors.some((d) => d.id === row.staff_id)) clinic.doctors.push({ id: row.staff_id, name: row.staff_name, title: row.title });
    clinics.set(row.department_id, clinic);
  }
  return [...clinics.values()];
}

const freeSlotsSchema = z.object({
  departmentId: z.string().uuid(),
  providerStaffId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  days: z.coerce.number().int().min(1).max(62).default(42),
});

export async function findFreeSlots(organizationId: string, input: z.infer<typeof freeSlotsSchema>): Promise<{ timezone: string; days: FreeDay[] }> {
  const result = await query<{ timezone: string; day: string; slots: FreeSlot[] | null }>(`
    WITH org AS (SELECT timezone FROM hms.organizations WHERE id = $1),
    dates AS (SELECT gs::date AS day FROM generate_series($3::date, $3::date + ($4::int - 1), interval '1 day') gs),
    schedules AS (
      SELECT dt.day, ps.staff_id, ps.slot_minutes, ps.location_id, l.name AS location_name,
        COALESCE(NULLIF(BTRIM(s.display_name), ''), CONCAT_WS(' ', s.first_name, s.last_name)) AS staff_name,
        ((dt.day::timestamp + ps.starts_time) AT TIME ZONE org.timezone) AS starts_at,
        ((dt.day::timestamp + ps.ends_time) AT TIME ZONE org.timezone) AS ends_at
      FROM dates dt CROSS JOIN org
      JOIN hms.provider_schedules ps ON ps.active AND ps.weekday = EXTRACT(DOW FROM dt.day)::smallint
        AND (ps.effective_from IS NULL OR ps.effective_from <= dt.day) AND (ps.effective_to IS NULL OR ps.effective_to >= dt.day)
        AND ps.department_id = $2::uuid AND ps.slot_minutes > 0 AND ps.starts_time < ps.ends_time
      JOIN hms.staff s ON s.id = ps.staff_id AND s.organization_id = $1 AND s.employment_status = 'active'
        AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL) AND ${BOOKABLE_SQL}
      LEFT JOIN hms.locations l ON l.id = ps.location_id
      WHERE ($5::uuid IS NULL OR ps.staff_id = $5::uuid)
        AND NOT EXISTS (SELECT 1 FROM hms.leave_requests lr WHERE lr.staff_id = ps.staff_id AND lr.workflow_status = 'approved'
          AND dt.day BETWEEN lr.start_date AND lr.end_date)
    ),
    slots AS (
      SELECT sc.day, g.slot_start, g.slot_start + make_interval(mins => sc.slot_minutes) AS slot_end, sc.staff_id, sc.staff_name, sc.location_id, sc.location_name
      FROM schedules sc
      CROSS JOIN LATERAL generate_series(sc.starts_at, sc.ends_at - make_interval(mins => sc.slot_minutes), make_interval(mins => sc.slot_minutes)) AS g(slot_start)
      WHERE g.slot_start > now()
        AND NOT EXISTS (SELECT 1 FROM hms.appointments a JOIN hms.facilities af ON af.id = a.facility_id AND af.organization_id = $1
          WHERE a.provider_staff_id = sc.staff_id AND LOWER(a.status) <> 'cancelled' AND a.cancelled_at IS NULL
            AND a.scheduled_start < g.slot_start + make_interval(mins => sc.slot_minutes)
            AND COALESCE(a.scheduled_end, a.scheduled_start + interval '1 minute') > g.slot_start)
    )
    SELECT (SELECT timezone FROM org) AS timezone, to_char(dt.day, 'YYYY-MM-DD') AS day,
      (SELECT jsonb_agg(jsonb_build_object('start', sl.slot_start, 'end', sl.slot_end, 'providerStaffId', sl.staff_id, 'providerName', sl.staff_name,
          'locationId', sl.location_id, 'locationName', sl.location_name) ORDER BY sl.slot_start, sl.staff_name)
        FROM (SELECT DISTINCT ON (s2.slot_start, s2.staff_id) * FROM slots s2 WHERE s2.day = dt.day ORDER BY s2.slot_start, s2.staff_id) sl) AS slots
    FROM dates dt ORDER BY dt.day`, [organizationId, input.departmentId, input.from, input.days, input.providerStaffId ?? null]);
  return {
    timezone: result.rows[0]?.timezone ?? 'UTC',
    days: result.rows.map((row) => ({ date: row.day, slots: row.slots ?? [] })),
  };
}

export async function bookingOptionsHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, 'appointments.read');
    return successResponse(await listBookingOptions(auth.organizationId));
  } catch (error) { return errorResponse(error); }
}

export async function freeSlotsHandler(req: NextRequest) {
  try {
    const auth = await requirePermission(req, 'appointments.read');
    const parsed = freeSlotsSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
    if (!parsed.success) throw new ValidationError('Invalid free-slot request.', parsed.error.issues);
    return successResponse(await findFreeSlots(auth.organizationId, parsed.data));
  } catch (error) { return errorResponse(error); }
}
