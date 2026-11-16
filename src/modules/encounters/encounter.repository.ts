import type { PoolClient } from 'pg';

import { query } from '@/lib/database';

import type {
  CreateEncounterDTO,
  UpdateEncounterDTO,
} from './encounter.types';

import type {
  EncounterRow,
} from './encounter.mapper';

export interface EncounterSearchResult {
  rows: EncounterRow[];
  total: number;
}

export interface EncounterScopeRow {
  facility_id: string;
  patient_id: string;
  department_id: string | null;
  location_id: string | null;
  attending_staff_id: string | null;
  organization_id: string;
}

export async function findAppUserIdByAuthUserId(
  authUserId: string
): Promise<string | null> {
  const sql = `
    SELECT id
    FROM hms.app_users
    WHERE auth_user_id = $1
    LIMIT 1;
  `;

  const result = await query<{ id: string }>(
    sql,
    [authUserId]
  );

  return result.rows[0]?.id ?? null;
}

export async function facilityBelongsToOrganization(
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.facilities
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function departmentBelongsToFacility(
  departmentId: string,
  facilityId: string,
  organizationId: string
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

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        departmentId,
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToFacility(
  locationId: string,
  facilityId: string,
  organizationId: string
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

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        locationId,
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function appointmentMatchesOrganizationAndPatient(
  appointmentId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.appointments a
    INNER JOIN hms.facilities f
      ON f.id = a.facility_id
    WHERE
      a.id = $1
      AND a.patient_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        appointmentId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function appointmentMatchesFacility(
  appointmentId: string,
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.appointments a
    INNER JOIN hms.facilities f
      ON f.id = a.facility_id
    WHERE
      a.id = $1
      AND a.facility_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        appointmentId,
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findEncounterById(
  encounterId: string,
  organizationId: string,
  client?: PoolClient,
  forUpdate = false
): Promise<EncounterRow | null> {
  const sql = `
    SELECT
      e.id,
      e.facility_id,
      e.patient_id,
      e.appointment_id,
      e.encounter_number,
      e.encounter_type,
      e.service_type,
      e.department_id,
      e.location_id,
      e.attending_staff_id,
      e.status,
      e.priority,
      e.reason_for_visit,
      e.started_at,
      e.ended_at,
      e.discharge_disposition,
      e.created_by,
      e.metadata,
      e.created_at,
      e.updated_at,
      f.name AS facility_name,
      d.name AS department_name,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', NULLIF(BTRIM(s.professional_title), ''), CONCAT_WS(' ', s.first_name, s.last_name))), '')) AS attending_staff_name,
      s.professional_title AS attending_staff_professional_title
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    LEFT JOIN hms.departments d
      ON d.id = e.department_id
      AND d.facility_id = e.facility_id
    LEFT JOIN hms.staff s
      ON s.id = e.attending_staff_id
      AND s.organization_id = f.organization_id
    WHERE
      e.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const lockSql = forUpdate
    ? sql.replace('LIMIT 1;', 'LIMIT 1 FOR UPDATE OF e;')
    : sql;
  const result = client
    ? await client.query<EncounterRow>(lockSql, [encounterId, organizationId])
    : await query<EncounterRow>(lockSql, [encounterId, organizationId]);

  return result.rows[0] ?? null;
}

export async function findEncounterScope(
  encounterId: string,
  organizationId: string
): Promise<EncounterScopeRow | null> {
  const sql = `
    SELECT
      e.facility_id,
      e.patient_id,
      e.department_id,
      e.location_id,
      e.attending_staff_id,
      f.organization_id
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      e.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<EncounterScopeRow>(
      sql,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createEncounter(
  data: CreateEncounterDTO,
  createdByAppUserId: string | null,
  encounterNumber: string,
  client?: PoolClient
): Promise<EncounterRow> {
  const sql = `
    INSERT INTO hms.encounters (
      facility_id,
      patient_id,
      appointment_id,
      encounter_number,
      encounter_type,
      service_type,
      department_id,
      location_id,
      attending_staff_id,
      status,
      priority,
      reason_for_visit,
      started_at,
      ended_at,
      discharge_disposition,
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
      $17
    )
    RETURNING
      id,
      facility_id,
      patient_id,
      appointment_id,
      encounter_number,
      encounter_type,
      service_type,
      department_id,
      location_id,
      attending_staff_id,
      status,
      priority,
      reason_for_visit,
      started_at,
      ended_at,
      discharge_disposition,
      created_by,
      metadata,
      created_at,
      updated_at;
  `;

  const values = [
        data.facilityId,
        data.patientId,
        data.appointmentId ?? null,
        encounterNumber,
        data.encounterType,
        data.serviceType ?? null,
        data.departmentId ?? null,
        data.locationId ?? null,
        data.attendingStaffId ?? null,
        data.status ?? 'planned',
        data.priority ?? null,
        data.reasonForVisit ?? null,
        data.startedAt ?? null,
        data.endedAt ?? null,
        data.dischargeDisposition ?? null,
        createdByAppUserId,
        data.metadata ?? {},
      ];
  const result = client
    ? await client.query<EncounterRow>(sql, values)
    : await query<EncounterRow>(sql, values);

  return result.rows[0];
}

export async function nextEncounterNumber(
  organizationId: string,
  facilityId: string,
  client?: PoolClient
): Promise<string> {
  const sql = `
    INSERT INTO hms.number_sequences (
      organization_id,
      facility_id,
      sequence_key,
      prefix,
      next_value,
      padding,
      reset_period
    )
    VALUES (
      $1,
      $2,
      'ENC',
      'ENC-',
      2,
      6,
      'never'
    )
    ON CONFLICT (
      organization_id,
      facility_id,
      sequence_key
    )
    DO UPDATE SET
      next_value =
        hms.number_sequences.next_value + 1
    RETURNING
      prefix,
      next_value,
      padding;
  `;

  const values = [organizationId, facilityId];
  const result = client
    ? await client.query<{
        prefix: string | null;
        next_value: number;
        padding: number;
      }>(sql, values)
    : await query<{
      prefix: string | null;
      next_value: number;
      padding: number;
    }>(sql, values);

  const row = result.rows[0];

  if (!row) {
    throw new Error(
      'Failed to generate next sequence number for: ENC'
    );
  }

  const prefix =
    row.prefix ?? '';

  const number =
    String(
      row.next_value - 1
    ).padStart(
      row.padding,
      '0'
    );

  return `${prefix}${number}`;
}

export async function searchEncounters(
  organizationId: string,
  options: {
    facilityId?: string;
    patientId?: string;
    appointmentId?: string;
    departmentId?: string;
    locationId?: string;
    attendingStaffId?: string;
    encounterNumber?: string;
    encounterType?: string;
    serviceType?: string;
    status?: string;
    priority?: string;
    startedFrom?: string;
    startedTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<EncounterSearchResult> {
  const sql = `
    SELECT
      e.id,
      e.facility_id,
      e.patient_id,
      e.appointment_id,
      e.encounter_number,
      e.encounter_type,
      e.service_type,
      e.department_id,
      e.location_id,
      e.attending_staff_id,
      e.status,
      e.priority,
      e.reason_for_visit,
      e.started_at,
      e.ended_at,
      e.discharge_disposition,
      e.created_by,
      e.metadata,
      e.created_at,
      e.updated_at,
      f.name AS facility_name,
      d.name AS department_name,
      COALESCE(NULLIF(BTRIM(s.display_name), ''), NULLIF(BTRIM(CONCAT_WS(' ', NULLIF(BTRIM(s.professional_title), ''), CONCAT_WS(' ', s.first_name, s.last_name))), '')) AS attending_staff_name,
      s.professional_title AS attending_staff_professional_title,
      COUNT(*) OVER() AS total_count
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    LEFT JOIN hms.departments d
      ON d.id = e.department_id
      AND d.facility_id = e.facility_id
    LEFT JOIN hms.staff s
      ON s.id = e.attending_staff_id
      AND s.organization_id = f.organization_id
    WHERE
      f.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR e.facility_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR e.patient_id = $3::uuid
      )

      AND (
        $4::uuid IS NULL
        OR e.appointment_id = $4::uuid
      )

      AND (
        $5::uuid IS NULL
        OR e.department_id = $5::uuid
      )

      AND (
        $6::uuid IS NULL
        OR e.location_id = $6::uuid
      )

      AND (
        $7::uuid IS NULL
        OR e.attending_staff_id = $7::uuid
      )

      AND (
        $8::text IS NULL
        OR e.encounter_number ILIKE '%' || $8 || '%'
      )

      AND (
        $9::text IS NULL
        OR e.encounter_type ILIKE '%' || $9 || '%'
      )

      AND (
        $10::text IS NULL
        OR e.service_type ILIKE '%' || $10 || '%'
      )

      AND (
        $11::text IS NULL
        OR e.status = $11
      )

      AND (
        $12::text IS NULL
        OR e.priority = $12
      )

      AND (
        $13::timestamptz IS NULL
        OR e.started_at >= $13::timestamptz
      )

      AND (
        $14::timestamptz IS NULL
        OR e.started_at <= $14::timestamptz
      )

      AND (
        $15::text IS NULL
        OR e.encounter_number ILIKE '%' || $15 || '%'
        OR e.encounter_type ILIKE '%' || $15 || '%'
        OR e.service_type ILIKE '%' || $15 || '%'
        OR e.reason_for_visit ILIKE '%' || $15 || '%'
      )

    ORDER BY
      e.created_at DESC,
      e.id DESC

    LIMIT $16
    OFFSET $17;
  `;

  const result =
    await query<
      EncounterRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.facilityId ?? null,
        options.patientId ?? null,
        options.appointmentId ?? null,
        options.departmentId ?? null,
        options.locationId ?? null,
        options.attendingStaffId ?? null,
        options.encounterNumber ?? null,
        options.encounterType ?? null,
        options.serviceType ?? null,
        options.status ?? null,
        options.priority ?? null,
        options.startedFrom ?? null,
        options.startedTo ?? null,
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
    rows: result.rows.map(
      ({
        total_count: _totalCount,
        ...row
      }) => row
    ),
    total,
  };
}

export async function updateEncounter(
  encounterId: string,
  organizationId: string,
  data: UpdateEncounterDTO,
  client?: PoolClient
): Promise<EncounterRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (
    data.facilityId !== undefined
  ) {
    fields.push(
      `facility_id = $${parameterIndex}`
    );
    values.push(
      data.facilityId
    );
    parameterIndex++;
  }

  if (
    data.patientId !== undefined
  ) {
    fields.push(
      `patient_id = $${parameterIndex}`
    );
    values.push(
      data.patientId
    );
    parameterIndex++;
  }

  if (
    data.appointmentId !== undefined
  ) {
    fields.push(
      `appointment_id = $${parameterIndex}`
    );
    values.push(
      data.appointmentId
    );
    parameterIndex++;
  }

  if (
    data.encounterNumber !== undefined
  ) {
    fields.push(
      `encounter_number = $${parameterIndex}`
    );
    values.push(
      data.encounterNumber
    );
    parameterIndex++;
  }

  if (
    data.encounterType !== undefined
  ) {
    fields.push(
      `encounter_type = $${parameterIndex}`
    );
    values.push(
      data.encounterType
    );
    parameterIndex++;
  }

  if (
    data.serviceType !== undefined
  ) {
    fields.push(
      `service_type = $${parameterIndex}`
    );
    values.push(
      data.serviceType
    );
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
    data.attendingStaffId !== undefined
  ) {
    fields.push(
      `attending_staff_id = $${parameterIndex}`
    );
    values.push(
      data.attendingStaffId
    );
    parameterIndex++;
  }

  if (
    data.status !== undefined
  ) {
    fields.push(
      `status = $${parameterIndex}`
    );
    values.push(
      data.status
    );
    parameterIndex++;
  }

  if (
    data.priority !== undefined
  ) {
    fields.push(
      `priority = $${parameterIndex}`
    );
    values.push(
      data.priority
    );
    parameterIndex++;
  }

  if (
    data.reasonForVisit !== undefined
  ) {
    fields.push(
      `reason_for_visit = $${parameterIndex}`
    );
    values.push(
      data.reasonForVisit
    );
    parameterIndex++;
  }

  if (
    data.startedAt !== undefined
  ) {
    fields.push(
      `started_at = $${parameterIndex}`
    );
    values.push(
      data.startedAt
    );
    parameterIndex++;
  }

  if (
    data.endedAt !== undefined
  ) {
    fields.push(
      `ended_at = $${parameterIndex}`
    );
    values.push(
      data.endedAt
    );
    parameterIndex++;
  }

  if (
    data.dischargeDisposition !== undefined
  ) {
    fields.push(
      `discharge_disposition = $${parameterIndex}`
    );
    values.push(
      data.dischargeDisposition
    );
    parameterIndex++;
  }

  if (
    data.metadata !== undefined
  ) {
    fields.push(
      `metadata = $${parameterIndex}`
    );
    values.push(
      data.metadata
    );
    parameterIndex++;
  }

  if (fields.length === 0) {
    return findEncounterById(
      encounterId,
      organizationId
    );
  }

  fields.push(
    'updated_at = now()'
  );

  const encounterIdParameter =
    parameterIndex;

  values.push(
    encounterId
  );
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(
    organizationId
  );

  const sql = `
    UPDATE hms.encounters e
    SET
      ${fields.join(', ')}
    FROM hms.facilities f
    WHERE
      e.id = $${encounterIdParameter}
      AND e.facility_id = f.id
      AND f.organization_id = $${organizationIdParameter}
    RETURNING
      e.id,
      e.facility_id,
      e.patient_id,
      e.appointment_id,
      e.encounter_number,
      e.encounter_type,
      e.service_type,
      e.department_id,
      e.location_id,
      e.attending_staff_id,
      e.status,
      e.priority,
      e.reason_for_visit,
      e.started_at,
      e.ended_at,
      e.discharge_disposition,
      e.created_by,
      e.metadata,
      e.created_at,
      e.updated_at;
  `;

  const result = client
    ? await client.query<EncounterRow>(sql, values)
    : await query<EncounterRow>(sql, values);

  return result.rows[0] ?? null;
}
