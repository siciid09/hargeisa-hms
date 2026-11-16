import { query } from '@/lib/database';

import type {
  SurgeryProcedureRow,
} from './surgery-procedure.types';

import type {
  CreateSurgeryProcedureInput,
  SearchSurgeryProceduresInput,
  UpdateSurgeryProcedureInput,
} from './surgery-procedure.validation';

/**
 * ============================================================
 * PATIENT
 * ============================================================
 */

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients p
    WHERE p.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      patientId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * ENCOUNTER
 * ============================================================
 */

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE e.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      encounterId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

export async function encounterBelongsToPatient(
  encounterId: string,
  patientId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    WHERE e.id = $1
      AND e.patient_id = $2
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      encounterId,
      patientId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * STAFF
 * ============================================================
 */

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff s
    WHERE s.id = $1
      AND s.organization_id = $2
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      staffId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * LOCATION / OPERATING THEATRE
 * ============================================================
 */

export async function locationBelongsToOrganization(
  locationId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations l
    JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE l.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      locationId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

export async function locationIsOperatingTheatre(
  locationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations l
    WHERE l.id = $1
      AND l.location_type = 'theatre'
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      locationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * SURGERY SERVICE REQUEST
 * ============================================================
 */

export async function surgeryServiceRequestBelongsToPatientAndOrganization(
  serviceRequestId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.service_requests sr
    JOIN hms.facilities f
      ON f.id = sr.facility_id
    WHERE sr.id = $1
      AND sr.patient_id = $2
      AND sr.request_type = 'surgery'
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      serviceRequestId,
      patientId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 ============================================================
 * FIND
 * ============================================================
 */

export async function findSurgeryProcedureById(
  organizationId: string,
  surgeryProcedureId: string
): Promise<SurgeryProcedureRow | null> {
  const sql = `
    SELECT
      p.*
    FROM hms.procedures p
    JOIN hms.patients pt
      ON pt.id = p.patient_id
    WHERE p.id = $1
      AND pt.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<SurgeryProcedureRow>(
      sql,
      [
        surgeryProcedureId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createSurgeryProcedure(
  organizationId: string,
  data: CreateSurgeryProcedureInput
): Promise<SurgeryProcedureRow> {
  const sql = `
    INSERT INTO hms.procedures (
      patient_id,
      encounter_id,
      service_request_id,
      code_system,
      code,
      name,
      status,
      performed_start,
      performed_end,
      performer_staff_id,
      location_id,
      reason,
      outcome,
      complications,
      note,
      metadata
    )
    SELECT
      p.id,
      $3,
      $4,
      $5,
      $6,
      $7,
      COALESCE(
        $8,
        'completed'
      ),
      $9,
      $10,
      $11,
      $12,
      $13,
      $14,
      $15,
      $16,
      COALESCE(
        $17::jsonb,
        '{}'::jsonb
      )
    FROM hms.patients p
    WHERE p.id = $1
      AND p.organization_id = $2
    RETURNING *;
  `;

  const result =
    await query<SurgeryProcedureRow>(
      sql,
      [
        data.patientId,
        organizationId,
        data.encounterId ?? null,
        data.serviceRequestId ??
          null,
        data.codeSystem ?? null,
        data.code ?? null,
        data.name,
        data.status ?? null,
        data.performedStart ?? null,
        data.performedEnd ?? null,
        data.performerStaffId ??
          null,
        data.locationId ?? null,
        data.reason ?? null,
        data.outcome ?? null,
        data.complications ??
          null,
        data.note ?? null,
        data.metadata
          ? JSON.stringify(
              data.metadata
            )
          : null,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'PATIENT_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateSurgeryProcedure(
  organizationId: string,
  surgeryProcedureId: string,
  data: UpdateSurgeryProcedureInput
): Promise<SurgeryProcedureRow | null> {
  const sql = `
    UPDATE hms.procedures p
    SET
      patient_id =
        COALESCE(
          $3,
          p.patient_id
        ),

      encounter_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE p.encounter_id
        END,

      service_request_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE p.service_request_id
        END,

      code_system =
        CASE
          WHEN $8::boolean
            THEN $9::text
          ELSE p.code_system
        END,

      code =
        CASE
          WHEN $10::boolean
            THEN $11::text
          ELSE p.code
        END,

      name =
        COALESCE(
          $12,
          p.name
        ),

      status =
        COALESCE(
          $13,
          p.status
        ),

      performed_start =
        CASE
          WHEN $14::boolean
            THEN $15::timestamptz
          ELSE p.performed_start
        END,

      performed_end =
        CASE
          WHEN $16::boolean
            THEN $17::timestamptz
          ELSE p.performed_end
        END,

      performer_staff_id =
        CASE
          WHEN $18::boolean
            THEN $19::uuid
          ELSE p.performer_staff_id
        END,

      location_id =
        CASE
          WHEN $20::boolean
            THEN $21::uuid
          ELSE p.location_id
        END,

      reason =
        CASE
          WHEN $22::boolean
            THEN $23::text
          ELSE p.reason
        END,

      outcome =
        CASE
          WHEN $24::boolean
            THEN $25::text
          ELSE p.outcome
        END,

      complications =
        CASE
          WHEN $26::boolean
            THEN $27::text
          ELSE p.complications
        END,

      note =
        CASE
          WHEN $28::boolean
            THEN $29::text
          ELSE p.note
        END,

      metadata =
        CASE
          WHEN $30::boolean
            THEN COALESCE(
              $31::jsonb,
              '{}'::jsonb
            )
          ELSE p.metadata
        END

    FROM hms.patients pt

    WHERE p.id = $1
      AND pt.id = p.patient_id
      AND pt.organization_id = $2

    RETURNING p.*;
  `;

  const result =
    await query<SurgeryProcedureRow>(
      sql,
      [
        surgeryProcedureId,
        organizationId,

        data.patientId ??
          null,

        data.encounterId !==
          undefined,
        data.encounterId ??
          null,

        data.serviceRequestId !==
          undefined,
        data.serviceRequestId ??
          null,

        data.codeSystem !==
          undefined,
        data.codeSystem ??
          null,

        data.code !==
          undefined,
        data.code ??
          null,

        data.name ??
          null,

        data.status ??
          null,

        data.performedStart !==
          undefined,
        data.performedStart ??
          null,

        data.performedEnd !==
          undefined,
        data.performedEnd ??
          null,

        data.performerStaffId !==
          undefined,
        data.performerStaffId ??
          null,

        data.locationId !==
          undefined,
        data.locationId ??
          null,

        data.reason !==
          undefined,
        data.reason ??
          null,

        data.outcome !==
          undefined,
        data.outcome ??
          null,

        data.complications !==
          undefined,
        data.complications ??
          null,

        data.note !==
          undefined,
        data.note ??
          null,

        data.metadata !==
          undefined,
        data.metadata
          ? JSON.stringify(
              data.metadata
            )
          : null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchSurgeryProcedures(
  organizationId: string,
  input: SearchSurgeryProceduresInput
): Promise<{
  items: SurgeryProcedureRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'pt.organization_id = $1',
  ];

  const params: Array<
    string
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.patientId) {
    where.push(
      `p.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `p.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (
    input.serviceRequestId
  ) {
    where.push(
      `p.service_request_id = $${index}`
    );

    params.push(
      input.serviceRequestId
    );

    index += 1;
  }

  if (input.code) {
    where.push(
      `p.code ILIKE $${index}`
    );

    params.push(
      `%${input.code}%`
    );

    index += 1;
  }

  if (input.name) {
    where.push(
      `p.name ILIKE $${index}`
    );

    params.push(
      `%${input.name}%`
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `p.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (
    input.performerStaffId
  ) {
    where.push(
      `p.performer_staff_id = $${index}`
    );

    params.push(
      input.performerStaffId
    );

    index += 1;
  }

  if (input.locationId) {
    where.push(
      `p.location_id = $${index}`
    );

    params.push(
      input.locationId
    );

    index += 1;
  }

  const whereClause =
    where.join(
      '\n      AND '
    );

  const countSql = `
    SELECT
      COUNT(*)::int AS total
    FROM hms.procedures p
    JOIN hms.patients pt
      ON pt.id = p.patient_id
    WHERE ${whereClause};
  `;

  const countResult =
    await query<{ total: number }>(
      countSql,
      params
    );

  const total =
    countResult.rows[0]?.total ??
    0;

  const dataSql = `
    SELECT
      p.*
    FROM hms.procedures p
    JOIN hms.patients pt
      ON pt.id = p.patient_id
    WHERE ${whereClause}
    ORDER BY
      p.performed_start DESC NULLS LAST,
      p.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<SurgeryProcedureRow>(
      dataSql,
      [
        ...params,
        input.limit,
        input.offset,
      ]
    );

  return {
    items: result.rows,
    total,
    limit: input.limit,
    offset: input.offset,
  };
}