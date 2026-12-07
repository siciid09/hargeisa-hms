import { nextOrganizationNumber } from '@/lib/org-number';
import { query } from '@/lib/database';
import type { PoolClient, QueryResultRow } from 'pg';
import { patientSearchSql } from '@/lib/search-sql';

import type {
  CreateAppointmentDTO,
  UpdateAppointmentDTO,
} from './appointment.types';

import type {
  AppointmentRow,
} from './appointment.mapper';

export interface AppointmentSearchResult {
  rows: AppointmentRowWithLabels[];
  total: number;
}

export interface AppointmentRowWithLabels extends AppointmentRow {
  patient_name: string | null;
  patient_medical_record_number: string | null;
  provider_name: string | null;
  department_name: string | null;
  facility_name: string | null;
  location_name: string | null;
  patient_phone: string | null;
  patient_email: string | null;
  provider_professional_title: string | null;
}

// Note 111: one counter for the whole hospital (facilityId kept for callers, not used).
export async function nextAppointmentReference(organizationId: string, _facilityId: string, client: PoolClient): Promise<string> {
  return nextOrganizationNumber(client, organizationId, 'APPT', 'APT-');
}

export interface AppointmentSlot {
  start: string;
  end: string;
  locationId: string | null;
  locationName: string | null;
}

export interface AppointmentAvailability {
  scheduleCount: number;
  slots: AppointmentSlot[];
}

async function execute<T extends QueryResultRow>(
  sql: string,
  params: unknown[],
  client?: PoolClient
) {
  return client
    ? client.query<T>(sql, params)
    : query<T>(sql, params);
}

export interface AppointmentScopeRow {
  facility_id: string;
  department_id: string | null;
  organization_id: string;
}

export async function findAppUserIdByAuthUserId(
  authUserId: string,
  client?: PoolClient
): Promise<string | null> {
  const sql = `
    SELECT id
    FROM hms.app_users
    WHERE auth_user_id = $1
    LIMIT 1;
  `;

  const result = await execute<{ id: string }>(sql, [authUserId], client);

  return result.rows[0]?.id ?? null;
}

export async function facilityBelongsToOrganization(
  facilityId: string,
  organizationId: string,
  client?: PoolClient
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.facilities
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result = await execute<{ "?column?": number }>(sql, [facilityId, organizationId], client);

  return result.rows.length > 0;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string,
  client?: PoolClient
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result = await execute<{ "?column?": number }>(sql, [patientId, organizationId], client);

  return result.rows.length > 0;
}

export async function departmentBelongsToFacility(
  departmentId: string,
  facilityId: string,
  organizationId: string,
  client?: PoolClient
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments d
    INNER JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE
      d.id = $1
      AND d.facility_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result = await execute<{ "?column?": number }>(sql, [departmentId, facilityId, organizationId], client);

  return result.rows.length > 0;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string,
  client?: PoolClient
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result = await execute<{ "?column?": number }>(sql, [staffId, organizationId], client);

  return result.rows.length > 0;
}

export async function locationBelongsToFacility(
  locationId: string,
  facilityId: string,
  organizationId: string,
  client?: PoolClient
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations l
    INNER JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE
      l.id = $1
      AND l.facility_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result = await execute<{ "?column?": number }>(sql, [locationId, facilityId, organizationId], client);

  return result.rows.length > 0;
}

export async function findAppointmentScope(
  appointmentId: string,
  organizationId: string,
  client?: PoolClient
): Promise<AppointmentScopeRow | null> {
  const sql = `
    SELECT
      a.facility_id,
      a.department_id,
      f.organization_id
    FROM hms.appointments a
    INNER JOIN hms.facilities f
      ON f.id = a.facility_id
    WHERE
      a.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result = await execute<AppointmentScopeRow>(sql, [appointmentId, organizationId], client);

  return result.rows[0] ?? null;
}

export async function createAppointment(
  data: CreateAppointmentDTO,
  createdByAppUserId: string | null,
  client?: PoolClient
): Promise<AppointmentRow> {
  const sql = `
    INSERT INTO hms.appointments (
      facility_id,
      patient_id,
      department_id,
      provider_staff_id,
      location_id,
      appointment_type,
      service_code,
      reason,
      status,
      priority,
      scheduled_start,
      scheduled_end,
      arrived_at,
      checked_in_at,
      cancelled_at,
      cancellation_reason,
      created_by,
      metadata
    )
    VALUES (
      $1,
      $2,
      $3,
      $4,
      $5,
      $6,
      $7,
      $8,
      $9,
      $10,
      $11,
      $12,
      $13,
      $14,
      $15,
      $16,
      $17,
      $18
    )
    RETURNING
      id,
      facility_id,
      patient_id,
      department_id,
      provider_staff_id,
      location_id,
      appointment_type,
      service_code,
      reason,
      status,
      priority,
      scheduled_start,
      scheduled_end,
      arrived_at,
      checked_in_at,
      cancelled_at,
      cancellation_reason,
      created_by,
      metadata,
      created_at,
      updated_at;
  `;

  const result = await execute<AppointmentRow>(sql, [
        data.facilityId,
        data.patientId,
        data.departmentId ?? null,
        data.providerStaffId ?? null,
        data.locationId ?? null,
        data.appointmentType ?? null,
        data.serviceCode ?? null,
        data.reason ?? null,
        data.status ?? 'booked',
        data.priority ?? null,
        data.scheduledStart,
        data.scheduledEnd ?? null,
        data.arrivedAt ?? null,
        data.checkedInAt ?? null,
        data.cancelledAt ?? null,
        data.cancellationReason ?? null,
        createdByAppUserId,
        data.metadata ?? {},
      ], client);

  return result.rows[0];
}

export async function findAppointmentById(
  appointmentId: string,
  organizationId: string,
  client?: PoolClient
): Promise<AppointmentRowWithLabels | null> {
  const sql = `
    SELECT
      a.id,
      a.facility_id,
      a.patient_id,
      a.department_id,
      a.provider_staff_id,
      a.location_id,
      a.appointment_type,
      a.service_code,
      a.reason,
      a.status,
      a.priority,
      a.scheduled_start,
      a.scheduled_end,
      a.arrived_at,
      a.checked_in_at,
      a.cancelled_at,
      a.cancellation_reason,
      a.created_by,
      a.metadata,
      a.created_at,
      a.updated_at,
      COALESCE(NULLIF(BTRIM(p.preferred_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')) AS patient_name,
      p.medical_record_number AS patient_medical_record_number,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', NULLIF(BTRIM(s.professional_title), ''), CONCAT_WS(' ', s.first_name, s.last_name))), '')) AS provider_name,
      s.professional_title AS provider_professional_title,
      d.name AS department_name,
      f.name AS facility_name,
      l.name AS location_name,
      pc.phone AS patient_phone,
      pc.email AS patient_email
    FROM hms.appointments a
    INNER JOIN hms.facilities f
      ON f.id = a.facility_id
    INNER JOIN hms.patients p
      ON p.id = a.patient_id
      AND p.organization_id = f.organization_id
    LEFT JOIN hms.staff s
      ON s.id = a.provider_staff_id
      AND s.organization_id = f.organization_id
    LEFT JOIN hms.departments d
      ON d.id = a.department_id
      AND d.facility_id = a.facility_id
    LEFT JOIN hms.locations l
      ON l.id = a.location_id
      AND l.facility_id = a.facility_id
    LEFT JOIN LATERAL (
      SELECT
        MAX(chosen.contact_value) FILTER (WHERE chosen.contact_type = 'phone') AS phone,
        MAX(chosen.contact_value) FILTER (WHERE chosen.contact_type = 'email') AS email
      FROM (
        SELECT DISTINCT ON (LOWER(c.contact_type)) LOWER(c.contact_type) AS contact_type, c.contact_value
        FROM hms.patient_contacts c
        WHERE c.patient_id = p.id AND c.active = true AND LOWER(c.contact_type) IN ('phone', 'email')
        ORDER BY LOWER(c.contact_type), c.is_primary DESC, c.created_at DESC
      ) chosen
    ) pc ON true
    WHERE
      a.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result = await execute<AppointmentRowWithLabels>(sql, [appointmentId, organizationId], client);

  return result.rows[0] ?? null;
}

export async function searchAppointments(
  organizationId: string,
  options: {
    facilityId?: string;
    patientId?: string;
    departmentId?: string;
    providerStaffId?: string;
    locationId?: string;
    appointmentType?: string;
    serviceCode?: string;
    status?: string;
    priority?: string;
    scheduledFrom?: string;
    scheduledTo?: string;
    scheduledOrder?: 'asc' | 'desc';
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<AppointmentSearchResult> {
  const sql = `
    SELECT
      a.id,
      a.facility_id,
      a.patient_id,
      a.department_id,
      a.provider_staff_id,
      a.location_id,
      a.appointment_type,
      a.service_code,
      a.reason,
      a.status,
      a.priority,
      a.scheduled_start,
      a.scheduled_end,
      a.arrived_at,
      a.checked_in_at,
      a.cancelled_at,
      a.cancellation_reason,
      a.created_by,
      a.metadata,
      a.created_at,
      a.updated_at,
      COALESCE(NULLIF(BTRIM(p.preferred_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)), '')) AS patient_name,
      p.medical_record_number AS patient_medical_record_number,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', NULLIF(BTRIM(s.professional_title), ''), CONCAT_WS(' ', s.first_name, s.last_name))), '')) AS provider_name,
      s.professional_title AS provider_professional_title,
      d.name AS department_name,
      f.name AS facility_name,
      l.name AS location_name,
      pc.phone AS patient_phone,
      pc.email AS patient_email,
      COUNT(*) OVER() AS total_count
    FROM hms.appointments a
    INNER JOIN hms.facilities f
      ON f.id = a.facility_id
    INNER JOIN hms.patients p
      ON p.id = a.patient_id
      AND p.organization_id = f.organization_id
    LEFT JOIN hms.staff s
      ON s.id = a.provider_staff_id
      AND s.organization_id = f.organization_id
    LEFT JOIN hms.departments d
      ON d.id = a.department_id
      AND d.facility_id = a.facility_id
    LEFT JOIN hms.locations l
      ON l.id = a.location_id
      AND l.facility_id = a.facility_id
    LEFT JOIN LATERAL (
      SELECT
        MAX(chosen.contact_value) FILTER (WHERE chosen.contact_type = 'phone') AS phone,
        MAX(chosen.contact_value) FILTER (WHERE chosen.contact_type = 'email') AS email
      FROM (
        SELECT DISTINCT ON (LOWER(c.contact_type)) LOWER(c.contact_type) AS contact_type, c.contact_value
        FROM hms.patient_contacts c
        WHERE c.patient_id = p.id AND c.active = true AND LOWER(c.contact_type) IN ('phone', 'email')
        ORDER BY LOWER(c.contact_type), c.is_primary DESC, c.created_at DESC
      ) chosen
    ) pc ON true
    WHERE
      f.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR a.facility_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR a.patient_id = $3::uuid
      )

      AND (
        $4::uuid IS NULL
        OR a.department_id = $4::uuid
      )

      AND (
        $5::uuid IS NULL
        OR a.provider_staff_id = $5::uuid
      )

      AND (
        $6::uuid IS NULL
        OR a.location_id = $6::uuid
      )

      AND (
        $7::text IS NULL
        OR a.appointment_type ILIKE '%' || $7 || '%'
      )

      AND (
        $8::text IS NULL
        OR a.service_code ILIKE '%' || $8 || '%'
      )

      AND (
        $9::text IS NULL
        OR a.status = $9
      )

      AND (
        $10::text IS NULL
        OR a.priority = $10
      )

      AND (
        $11::timestamptz IS NULL
        OR a.scheduled_start >= $11::timestamptz
      )

      AND (
        $12::timestamptz IS NULL
        OR a.scheduled_start <= $12::timestamptz
      )

      AND (
        $13::text IS NULL
        OR a.reason ILIKE '%' || $13 || '%'
        OR a.appointment_type ILIKE '%' || $13 || '%'
        OR a.service_code ILIKE '%' || $13 || '%'
        OR ${patientSearchSql('p', '$13')}
        OR s.first_name ILIKE '%' || $13 || '%'
        OR s.last_name ILIKE '%' || $13 || '%'
        OR s.display_name ILIKE '%' || $13 || '%'
        OR d.name ILIKE '%' || $13 || '%'
        OR l.name ILIKE '%' || $13 || '%'
      )

    ORDER BY
      a.scheduled_start ${options.scheduledOrder === 'desc' ? 'DESC' : 'ASC'},
      a.created_at DESC

    LIMIT $14
    OFFSET $15;
  `;

  const result =
    await query<
      AppointmentRowWithLabels & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.facilityId ?? null,
        options.patientId ?? null,
        options.departmentId ?? null,
        options.providerStaffId ?? null,
        options.locationId ?? null,
        options.appointmentType ?? null,
        options.serviceCode ?? null,
        options.status ?? null,
        options.priority ?? null,
        options.scheduledFrom ?? null,
        options.scheduledTo ?? null,
        options.q ?? null,
        options.limit,
        options.offset,
      ]
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows: result.rows.map((row) => {
      const appointment = { ...row };
      Reflect.deleteProperty(appointment, 'total_count');
      return appointment;
    }),
    total,
  };
}

export async function findAppointmentFilterValues(organizationId: string) {
  const [result, organization] = await Promise.all([query<{
    status: string | null;
    appointment_type: string | null;
  }>(
    `
      SELECT DISTINCT a.status, a.appointment_type
      FROM hms.appointments a
      INNER JOIN hms.facilities f ON f.id = a.facility_id
      WHERE f.organization_id = $1
      ORDER BY a.status, a.appointment_type
    `,
    [organizationId]
  ), query<{ timezone: string }>('SELECT timezone FROM hms.organizations WHERE id = $1', [organizationId])]);
  const timezone = organization.rows[0]?.timezone ?? 'UTC';
  const summary = await query<{ status: string; count: string | number }>(
    `
      SELECT a.status, COUNT(*)::int AS count
      FROM hms.appointments a
      INNER JOIN hms.facilities f ON f.id = a.facility_id
      WHERE f.organization_id = $1
        AND a.scheduled_start >= ((now() AT TIME ZONE $2)::date::timestamp AT TIME ZONE $2)
        AND a.scheduled_start < (((now() AT TIME ZONE $2)::date + 1)::timestamp AT TIME ZONE $2)
      GROUP BY a.status
      ORDER BY a.status
    `,
    [organizationId, timezone]
  );
  return {
    statuses: [...new Set(result.rows.map((row) => row.status).filter((value): value is string => Boolean(value)))],
    appointmentTypes: [...new Set(result.rows.map((row) => row.appointment_type).filter((value): value is string => Boolean(value)))],
    timezone,
    todayCount: summary.rows.reduce((total, row) => total + Number(row.count), 0),
    todayStatusCounts: summary.rows.map((row) => ({ status: row.status, count: Number(row.count) })),
  };
}

export async function findAppointmentHistory(appointmentId: string, organizationId: string) {
  const result = await query<{
    id: string;
    action: string;
    old_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
    occurred_at: string | Date;
    actor_name: string | null;
  }>(
    `
      SELECT al.id, al.action, al.old_values, al.new_values, al.occurred_at,
        -- Note 131: a patient-app user shows as "The patient (app): <name>", the automatic job as "System",
        -- never the internal user name (patient_a7d4…).
        COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', s.first_name, s.last_name)), ''),
          CASE WHEN pa.name IS NOT NULL THEN 'The patient (app): ' || pa.name END,
          CASE WHEN al.user_id IS NULL THEN 'System (automatic)' END,
          CASE WHEN u.username LIKE 'patient_%' THEN 'The patient (app)' ELSE u.username END) AS actor_name
      FROM hms.audit_logs al
      INNER JOIN hms.appointments a ON a.id = al.entity_id
      INNER JOIN hms.facilities f ON f.id = a.facility_id
      LEFT JOIN hms.app_users u ON u.id = al.user_id
      LEFT JOIN LATERAL (
        SELECT display_name, first_name, last_name
        FROM hms.staff
        WHERE user_id = u.id AND organization_id = al.organization_id
        ORDER BY updated_at DESC, id DESC
        LIMIT 1
      ) s ON true
      LEFT JOIN LATERAL (
        SELECT NULLIF(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name), '') AS name
        FROM hms.patient_user_links l JOIN hms.patients p ON p.id = l.patient_id
        WHERE l.user_id = u.id AND p.id = a.patient_id
        LIMIT 1
      ) pa ON s.first_name IS NULL AND s.display_name IS NULL
      WHERE al.organization_id = $1
        AND al.entity_type = 'appointments'
        AND al.entity_id = $2
        AND f.organization_id = $1
      ORDER BY al.occurred_at DESC, al.id DESC
      LIMIT 50
    `,
    [organizationId, appointmentId]
  );

  return result.rows.map((row) => ({
    id: row.id,
    action: row.action,
    oldValues: row.old_values,
    newValues: row.new_values,
    actorName: row.actor_name,
    createdAt: row.occurred_at instanceof Date ? row.occurred_at.toISOString() : row.occurred_at,
  }));
}

export async function updateAppointment(
  appointmentId: string,
  organizationId: string,
  data: UpdateAppointmentDTO,
  client?: PoolClient
): Promise<AppointmentRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (data.facilityId !== undefined) {
    fields.push(
      `facility_id = $${parameterIndex}`
    );
    values.push(data.facilityId);
    parameterIndex++;
  }

  if (data.patientId !== undefined) {
    fields.push(
      `patient_id = $${parameterIndex}`
    );
    values.push(data.patientId);
    parameterIndex++;
  }

  if (
    data.departmentId !== undefined
  ) {
    fields.push(
      `department_id = $${parameterIndex}`
    );
    values.push(
      data.departmentId
    );
    parameterIndex++;
  }

  if (
    data.providerStaffId !== undefined
  ) {
    fields.push(
      `provider_staff_id = $${parameterIndex}`
    );
    values.push(
      data.providerStaffId
    );
    parameterIndex++;
  }

  if (
    data.locationId !== undefined
  ) {
    fields.push(
      `location_id = $${parameterIndex}`
    );
    values.push(
      data.locationId
    );
    parameterIndex++;
  }

  if (
    data.appointmentType !== undefined
  ) {
    fields.push(
      `appointment_type = $${parameterIndex}`
    );
    values.push(
      data.appointmentType
    );
    parameterIndex++;
  }

  if (
    data.serviceCode !== undefined
  ) {
    fields.push(
      `service_code = $${parameterIndex}`
    );
    values.push(
      data.serviceCode
    );
    parameterIndex++;
  }

  if (data.reason !== undefined) {
    fields.push(
      `reason = $${parameterIndex}`
    );
    values.push(data.reason);
    parameterIndex++;
  }

  if (data.status !== undefined) {
    fields.push(
      `status = $${parameterIndex}`
    );
    values.push(data.status);
    parameterIndex++;
  }

  if (data.priority !== undefined) {
    fields.push(
      `priority = $${parameterIndex}`
    );
    values.push(data.priority);
    parameterIndex++;
  }

  if (
    data.scheduledStart !== undefined
  ) {
    fields.push(
      `scheduled_start = $${parameterIndex}`
    );
    values.push(
      data.scheduledStart
    );
    parameterIndex++;
  }

  if (
    data.scheduledEnd !== undefined
  ) {
    fields.push(
      `scheduled_end = $${parameterIndex}`
    );
    values.push(
      data.scheduledEnd
    );
    parameterIndex++;
  }

  if (
    data.arrivedAt !== undefined
  ) {
    fields.push(
      `arrived_at = $${parameterIndex}`
    );
    values.push(
      data.arrivedAt
    );
    parameterIndex++;
  }

  if (
    data.checkedInAt !== undefined
  ) {
    fields.push(
      `checked_in_at = $${parameterIndex}`
    );
    values.push(
      data.checkedInAt
    );
    parameterIndex++;
  }

  if (
    data.cancelledAt !== undefined
  ) {
    fields.push(
      `cancelled_at = $${parameterIndex}`
    );
    values.push(
      data.cancelledAt
    );
    parameterIndex++;
  }

  if (
    data.cancellationReason !== undefined
  ) {
    fields.push(
      `cancellation_reason = $${parameterIndex}`
    );
    values.push(
      data.cancellationReason
    );
    parameterIndex++;
  }

  if (
    data.metadata !== undefined
  ) {
    fields.push(
      `metadata = $${parameterIndex}`
    );
    values.push(data.metadata);
    parameterIndex++;
  }

  if (fields.length === 0) {
    return findAppointmentById(
      appointmentId,
      organizationId,
      client
    );
  }

  fields.push(
    'updated_at = now()'
  );

  const appointmentIdParameter =
    parameterIndex;

  values.push(
    appointmentId
  );
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(
    organizationId
  );

  const sql = `
    UPDATE hms.appointments a
    SET
      ${fields.join(', ')}
    FROM hms.facilities f
    WHERE
      a.id = $${appointmentIdParameter}
      AND a.facility_id = f.id
      AND f.organization_id = $${organizationIdParameter}
    RETURNING
      a.id,
      a.facility_id,
      a.patient_id,
      a.department_id,
      a.provider_staff_id,
      a.location_id,
      a.appointment_type,
      a.service_code,
      a.reason,
      a.status,
      a.priority,
      a.scheduled_start,
      a.scheduled_end,
      a.arrived_at,
      a.checked_in_at,
      a.cancelled_at,
      a.cancellation_reason,
      a.created_by,
      a.metadata,
      a.created_at,
      a.updated_at;
  `;

  const result = await execute<AppointmentRow>(sql, values, client);

  return result.rows[0] ?? null;
}

export async function findAvailability(
  organizationId: string,
  staffId: string,
  facilityId: string,
  departmentId: string | null,
  date: string,
  excludeAppointmentId?: string | null,
  client?: PoolClient
): Promise<AppointmentAvailability> {
  const result = await execute<{
    schedule_count: number | string;
    slots: AppointmentSlot[];
  }>(
    `
      WITH matching_schedules AS MATERIALIZED (
        SELECT
          ps.starts_time,
          ps.ends_time,
          ps.slot_minutes,
          ps.location_id,
          sl.name AS location_name,
          (($5::date::timestamp + ps.starts_time) AT TIME ZONE o.timezone) AS starts_at,
          (($5::date::timestamp + ps.ends_time) AT TIME ZONE o.timezone) AS ends_at
        FROM hms.provider_schedules ps
        INNER JOIN hms.staff s
          ON s.id = ps.staff_id
          AND s.organization_id = $1
          AND s.employment_status = 'active'
          AND (NULLIF(BTRIM(s.professional_title), '') IS NOT NULL OR NULLIF(BTRIM(s.license_number), '') IS NOT NULL)
        INNER JOIN hms.organizations o
          ON o.id = s.organization_id
        LEFT JOIN hms.departments sd
          ON sd.id = ps.department_id
        LEFT JOIN hms.locations sl
          ON sl.id = ps.location_id
        WHERE ps.staff_id = $2
          AND ps.active = true
          AND ps.weekday = EXTRACT(DOW FROM $5::date)::smallint
          AND (ps.effective_from IS NULL OR ps.effective_from <= $5::date)
          AND (ps.effective_to IS NULL OR ps.effective_to >= $5::date)
          AND (ps.department_id IS NULL OR ps.department_id = $4::uuid)
          AND (ps.department_id IS NULL OR sd.facility_id = $3::uuid)
          AND (ps.location_id IS NULL OR sl.facility_id = $3::uuid)
      ), generated_slots AS (
        SELECT DISTINCT
          generated.slot_start,
          generated.slot_start + make_interval(mins => ms.slot_minutes) AS slot_end,
          ms.location_id,
          ms.location_name
        FROM matching_schedules ms
        CROSS JOIN LATERAL generate_series(
          ms.starts_at,
          ms.ends_at - make_interval(mins => ms.slot_minutes),
          make_interval(mins => ms.slot_minutes)
        ) AS generated(slot_start)
        WHERE ms.slot_minutes > 0
          AND ms.starts_at IS NOT NULL
          AND ms.ends_at IS NOT NULL
          AND ms.starts_at < ms.ends_at
      ), available_slots AS (
        SELECT gs.slot_start, gs.slot_end, gs.location_id, gs.location_name
        FROM generated_slots gs
        WHERE NOT EXISTS (
          SELECT 1
          FROM hms.appointments a
          INNER JOIN hms.facilities af
            ON af.id = a.facility_id
            AND af.organization_id = $1
          WHERE a.provider_staff_id = $2
            AND LOWER(a.status) <> 'cancelled'
            AND a.cancelled_at IS NULL
            AND ($6::uuid IS NULL OR a.id <> $6::uuid)
          AND a.scheduled_start < gs.slot_end
          AND COALESCE(a.scheduled_end, a.scheduled_start + interval '1 minute') > gs.slot_start
        )
          AND gs.slot_start > now()
      )
      SELECT
        (SELECT COUNT(*)::int FROM matching_schedules) AS schedule_count,
        COALESCE(
          (SELECT jsonb_agg(jsonb_build_object('start', slot_start, 'end', slot_end, 'locationId', location_id, 'locationName', location_name) ORDER BY slot_start) FROM available_slots),
          '[]'::jsonb
        ) AS slots;
    `,
    [organizationId, staffId, facilityId, departmentId, date, excludeAppointmentId ?? null],
    client
  );

  const row = result.rows[0];
  return {
    scheduleCount: Number(row?.schedule_count ?? 0),
    slots: row?.slots ?? [],
  };
}

export async function acquireProviderAppointmentLock(
  organizationId: string,
  staffId: string,
  client: PoolClient
): Promise<void> {
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
    [organizationId, `appointments:${staffId}`]
  );
}

export async function writeAppointmentAuditLog(
  client: PoolClient,
  data: {
    organizationId: string;
    appUserId: string;
    appointmentId: string;
    patientId: string;
    action: string;
    oldValues: unknown;
    newValues: unknown;
  }
): Promise<void> {
  await client.query(
    `
      INSERT INTO hms.audit_logs (
        organization_id, user_id, patient_id, action,
        entity_type, entity_id, old_values, new_values
      ) VALUES ($1, $2, $3, $4, 'appointments', $5, $6::jsonb, $7::jsonb)
    `,
    [
      data.organizationId,
      data.appUserId,
      data.patientId,
      data.action,
      data.appointmentId,
      JSON.stringify(data.oldValues),
      JSON.stringify(data.newValues),
    ]
  );
}
