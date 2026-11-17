import { query } from '@/lib/database';
import { ACTIVE_STAFF_EMPLOYMENT_SQL } from '@/lib/staff-access';

/** Appointments that still count: cancelled ones drop out (rescheduled = moved but still on). */
export const LIVE_APPOINTMENT_SQL = `LOWER(a.status) <> 'cancelled' AND a.cancelled_at IS NULL`;

export type DashboardMetricKey =
  | 'todayAppointments'
  | 'activePatients'
  | 'activeStaff'
  | 'providers'
  | 'departments'
  | 'facilities';

export interface DashboardMetricPermissions {
  todayAppointments: boolean;
  activePatients: boolean;
  activeStaff: boolean;
  providers: boolean;
  departments: boolean;
  facilities: boolean;
}

export interface DashboardAppointmentPermissions {
  patients: boolean;
  staff: boolean;
  departments: boolean;
}

type MetricRow = Record<DashboardMetricKey, string | null>;

interface ScheduleRow {
  id: string;
  patient_id: string | null;
  medical_record_number: string | null;
  patient_name: string | null;
  provider_name: string | null;
  department_name: string | null;
  appointment_type: string | null;
  scheduled_start: Date | string;
  scheduled_end: Date | string | null;
  status: string;
}

interface RecentPatientRow {
  id: string;
  medical_record_number: string;
  first_name: string;
  last_name: string | null;
  preferred_name: string | null;
  status: string;
  created_at: Date | string;
}

interface RecentActivityRow {
  id: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  occurred_at: Date | string;
  actor_name: string | null;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function findOrganizationTimeZone(organizationId: string): Promise<string> {
  const result = await query<{ timezone: string }>(
    'SELECT timezone FROM hms.organizations WHERE id = $1',
    [organizationId],
  );
  const timezone = result.rows[0]?.timezone;
  if (!timezone) throw new Error('Organization timezone is unavailable.');
  return timezone;
}

export async function getDashboardMetrics(
  organizationId: string,
  permissions: DashboardMetricPermissions,
): Promise<Record<DashboardMetricKey, number | null>> {
  const result = await query<MetricRow>(
    `
      WITH organization AS (
        SELECT id, timezone,
          ((now() AT TIME ZONE timezone)::date::timestamp AT TIME ZONE timezone) AS day_start,
          (((now() AT TIME ZONE timezone)::date + 1)::timestamp AT TIME ZONE timezone) AS day_end
        FROM hms.organizations
        WHERE id = $1
      )
      SELECT
        CASE WHEN $2::boolean THEN (
          SELECT COUNT(*)::text
          FROM hms.appointments a
          INNER JOIN hms.facilities f ON f.id = a.facility_id
          WHERE f.organization_id = o.id
            AND a.scheduled_start >= o.day_start
            AND a.scheduled_start < o.day_end
            AND ${LIVE_APPOINTMENT_SQL}
        ) END AS "todayAppointments",
        CASE WHEN $3::boolean THEN (
          SELECT COUNT(*)::text FROM hms.patients p
          WHERE p.organization_id = o.id AND p.status = 'active'
        ) END AS "activePatients",
        CASE WHEN $4::boolean THEN (
          SELECT COUNT(*)::text FROM hms.staff s
          WHERE s.organization_id = o.id AND ${ACTIVE_STAFF_EMPLOYMENT_SQL}
        ) END AS "activeStaff",
        CASE WHEN $5::boolean THEN (
          SELECT COUNT(DISTINCT s.id)::text
          FROM hms.staff s
          WHERE s.organization_id = o.id
            AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL
              OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL)
        ) END AS providers,
        CASE WHEN $6::boolean THEN (
          SELECT COUNT(*)::text FROM hms.departments d
          INNER JOIN hms.facilities f ON f.id = d.facility_id
          WHERE f.organization_id = o.id AND d.active AND f.active
        ) END AS departments,
        CASE WHEN $7::boolean THEN (
          SELECT COUNT(*)::text FROM hms.facilities f
          WHERE f.organization_id = o.id AND f.active
        ) END AS facilities
      FROM organization o;
    `,
    [
      organizationId,
      permissions.todayAppointments,
      permissions.activePatients,
      permissions.activeStaff,
      permissions.providers,
      permissions.departments,
      permissions.facilities,
    ],
  );

  const row = result.rows[0];
  return {
    todayAppointments: row?.todayAppointments == null ? null : Number(row.todayAppointments),
    activePatients: row?.activePatients == null ? null : Number(row.activePatients),
    activeStaff: row?.activeStaff == null ? null : Number(row.activeStaff),
    providers: row?.providers == null ? null : Number(row.providers),
    departments: row?.departments == null ? null : Number(row.departments),
    facilities: row?.facilities == null ? null : Number(row.facilities),
  };
}

const scheduleSelect = `
  SELECT a.id,
    CASE WHEN $2::boolean THEN p.id END AS patient_id,
    CASE WHEN $2::boolean THEN p.medical_record_number END AS medical_record_number,
    CASE WHEN $2::boolean THEN COALESCE(
      NULLIF(BTRIM(p.preferred_name), ''),
      NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')
    ) END AS patient_name,
    CASE WHEN $3::boolean THEN COALESCE(
      NULLIF(BTRIM(s.display_name), ''),
      NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.last_name)), '')
    ) END AS provider_name,
    CASE WHEN $4::boolean THEN d.name END AS department_name,
    a.appointment_type, a.scheduled_start, a.scheduled_end, a.status
  FROM hms.appointments a
  INNER JOIN hms.facilities af ON af.id = a.facility_id
  LEFT JOIN hms.patients p ON p.id = a.patient_id AND p.organization_id = af.organization_id
  LEFT JOIN hms.staff s ON s.id = a.provider_staff_id AND s.organization_id = af.organization_id
  LEFT JOIN hms.departments d ON d.id = a.department_id
    AND EXISTS (
      SELECT 1 FROM hms.facilities df
      WHERE df.id = d.facility_id AND df.organization_id = af.organization_id
    )
`;

function mapSchedule(rows: ScheduleRow[]) {
  return rows.map((row) => ({
    id: row.id,
    patientId: row.patient_id,
    medicalRecordNumber: row.medical_record_number,
    patientName: row.patient_name,
    providerName: row.provider_name,
    departmentName: row.department_name,
    appointmentType: row.appointment_type,
    scheduledStart: toIso(row.scheduled_start),
    scheduledEnd: row.scheduled_end ? toIso(row.scheduled_end) : null,
    status: row.status,
  }));
}

export async function getTodaySchedule(
  organizationId: string,
  permissions: DashboardAppointmentPermissions,
): Promise<ReturnType<typeof mapSchedule>> {
  const result = await query<ScheduleRow>(
    `
      WITH organization AS (
        SELECT id,
          ((now() AT TIME ZONE timezone)::date::timestamp AT TIME ZONE timezone) AS day_start,
          (((now() AT TIME ZONE timezone)::date + 1)::timestamp AT TIME ZONE timezone) AS day_end
        FROM hms.organizations WHERE id = $1
      )
      ${scheduleSelect}
      INNER JOIN organization o ON o.id = af.organization_id
      WHERE af.organization_id = $1
        AND a.scheduled_start >= o.day_start AND a.scheduled_start < o.day_end
        AND ${LIVE_APPOINTMENT_SQL}
      ORDER BY a.scheduled_start ASC, a.id ASC
      LIMIT 50;
    `,
    [organizationId, permissions.patients, permissions.staff, permissions.departments],
  );
  return mapSchedule(result.rows);
}

export async function getUpcomingAppointments(
  organizationId: string,
  permissions: DashboardAppointmentPermissions,
): Promise<ReturnType<typeof mapSchedule>> {
  const result = await query<ScheduleRow>(
    `
      ${scheduleSelect}
      WHERE af.organization_id = $1
        AND a.scheduled_start > now()
        AND ${LIVE_APPOINTMENT_SQL}
        AND LOWER(a.status) NOT IN ('completed', 'no_show')
      ORDER BY a.scheduled_start ASC, a.id ASC
      LIMIT 8;
    `,
    [organizationId, permissions.patients, permissions.staff, permissions.departments],
  );
  return mapSchedule(result.rows);
}

export async function getRecentPatients(organizationId: string) {
  const result = await query<RecentPatientRow>(
    `
      SELECT id, medical_record_number, first_name, last_name, preferred_name, status, created_at
      FROM hms.patients
      WHERE organization_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 6;
    `,
    [organizationId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    medicalRecordNumber: row.medical_record_number,
    displayName: [row.preferred_name?.trim() || row.first_name, row.last_name]
      .filter((part): part is string => Boolean(part?.trim()))
      .join(' '),
    status: row.status,
    registeredAt: toIso(row.created_at),
  }));
}

export async function getRecentActivity(organizationId: string) {
  const result = await query<RecentActivityRow>(
    `
      SELECT al.id, al.action, al.entity_type, al.entity_id, al.occurred_at,
        COALESCE(
          NULLIF(BTRIM(s.display_name), ''),
          NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.last_name)), ''),
          NULLIF(BTRIM(u.username), '')
        ) AS actor_name
      FROM hms.audit_logs al
      LEFT JOIN hms.app_users u ON u.id = al.user_id
      LEFT JOIN LATERAL (
        SELECT display_name, first_name, last_name
        FROM hms.staff
        WHERE user_id = u.id AND organization_id = al.organization_id
        ORDER BY updated_at DESC, id DESC
        LIMIT 1
      ) s ON true
      WHERE al.organization_id = $1
      ORDER BY al.occurred_at DESC, al.id DESC
      LIMIT 8;
    `,
    [organizationId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actorName: row.actor_name,
    occurredAt: toIso(row.occurred_at),
  }));
}
