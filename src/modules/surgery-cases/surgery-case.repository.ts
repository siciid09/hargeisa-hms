import { query } from '@/lib/database';

import type {
  SurgeryCaseRow,
} from './surgery-case.types';

import type {
  CreateSurgeryCaseInput,
  SearchSurgeryCasesInput,
  UpdateSurgeryCaseInput,
} from './surgery-case.validation';

/**
 * ============================================================
 * ORGANIZATION / RELATIONSHIP CHECKS
 * ============================================================
 */

export async function facilityBelongsToOrganization(
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.facilities f
    WHERE f.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result = await query(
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

export async function departmentBelongsToOrganization(
  departmentId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments d
    JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE d.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      departmentId,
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
 * FIND
 * ============================================================
 */

export async function findSurgeryCaseById(
  organizationId: string,
  surgeryCaseId: string
): Promise<SurgeryCaseRow | null> {
  const sql = `
    SELECT
      sr.*
    FROM hms.service_requests sr
    JOIN hms.facilities f
      ON f.id = sr.facility_id
    WHERE sr.id = $1
      AND sr.request_type = 'surgery'
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<SurgeryCaseRow>(
      sql,
      [
        surgeryCaseId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findSurgeryCaseByRequestNumber(
  organizationId: string,
  facilityId: string,
  requestNumber: string
): Promise<SurgeryCaseRow | null> {
  const sql = `
    SELECT
      sr.*
    FROM hms.service_requests sr
    JOIN hms.facilities f
      ON f.id = sr.facility_id
    WHERE sr.facility_id = $1
      AND sr.request_number = $2
      AND sr.request_type = 'surgery'
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<SurgeryCaseRow>(
      sql,
      [
        facilityId,
        requestNumber,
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

export async function createSurgeryCase(
  organizationId: string,
  data: CreateSurgeryCaseInput
): Promise<SurgeryCaseRow> {
  const sql = `
    INSERT INTO hms.service_requests (
      facility_id,
      patient_id,
      encounter_id,
      request_number,
      request_type,
      category,
      service_code,
      service_name,
      status,
      intent,
      priority,
      requested_by_staff_id,
      requested_department_id,
      performer_department_id,
      performer_staff_id,
      requested_at,
      scheduled_at,
      reason,
      clinical_information,
      instructions,
      completed_at,
      cancelled_at,
      cancellation_reason,
      metadata
    )
    SELECT
      f.id,
      p.id,
      $3,
      $4,
      'surgery',
      $5,
      $6,
      $7,
      COALESCE($8, 'active'),
      COALESCE($9, 'order'),
      $10,
      $11,
      $12,
      $13,
      $14,
      COALESCE(
        $15::timestamptz,
        now()
      ),
      $16,
      $17,
      $18,
      $19,
      $20,
      $21,
      $22,
      COALESCE(
        $23::jsonb,
        '{}'::jsonb
      )
    FROM hms.facilities f
    JOIN hms.patients p
      ON p.id = $2
    WHERE f.id = $1
      AND f.organization_id = $24
      AND p.organization_id = $24
    RETURNING *;
  `;

  const result =
    await query<SurgeryCaseRow>(
      sql,
      [
        data.facilityId,
        data.patientId,
        data.encounterId ?? null,
        data.requestNumber,
        data.category ?? null,
        data.serviceCode ?? null,
        data.serviceName,
        data.status ?? null,
        data.intent ?? null,
        data.priority ?? null,
        data.requestedByStaffId ??
          null,
        data.requestedDepartmentId ??
          null,
        data.performerDepartmentId ??
          null,
        data.performerStaffId ??
          null,
        data.requestedAt ?? null,
        data.scheduledAt ?? null,
        data.reason ?? null,
        data.clinicalInformation ??
          null,
        data.instructions ?? null,
        data.completedAt ?? null,
        data.cancelledAt ?? null,
        data.cancellationReason ??
          null,
        data.metadata
          ? JSON.stringify(
              data.metadata
            )
          : null,
        organizationId,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'FACILITY_OR_PATIENT_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateSurgeryCase(
  organizationId: string,
  surgeryCaseId: string,
  data: UpdateSurgeryCaseInput
): Promise<SurgeryCaseRow | null> {
  const sql = `
    UPDATE hms.service_requests sr
    SET
      facility_id =
        COALESCE(
          $3,
          sr.facility_id
        ),

      patient_id =
        COALESCE(
          $4,
          sr.patient_id
        ),

      encounter_id =
        CASE
          WHEN $5::boolean
            THEN $6::uuid
          ELSE sr.encounter_id
        END,

      request_number =
        COALESCE(
          $7,
          sr.request_number
        ),

      category =
        CASE
          WHEN $8::boolean
            THEN $9::text
          ELSE sr.category
        END,

      service_code =
        CASE
          WHEN $10::boolean
            THEN $11::text
          ELSE sr.service_code
        END,

      service_name =
        COALESCE(
          $12,
          sr.service_name
        ),

      status =
        COALESCE(
          $13,
          sr.status
        ),

      intent =
        COALESCE(
          $14,
          sr.intent
        ),

      priority =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE sr.priority
        END,

      requested_by_staff_id =
        CASE
          WHEN $17::boolean
            THEN $18::uuid
          ELSE sr.requested_by_staff_id
        END,

      requested_department_id =
        CASE
          WHEN $19::boolean
            THEN $20::uuid
          ELSE sr.requested_department_id
        END,

      performer_department_id =
        CASE
          WHEN $21::boolean
            THEN $22::uuid
          ELSE sr.performer_department_id
        END,

      performer_staff_id =
        CASE
          WHEN $23::boolean
            THEN $24::uuid
          ELSE sr.performer_staff_id
        END,

      requested_at =
        COALESCE(
          $25::timestamptz,
          sr.requested_at
        ),

      scheduled_at =
        CASE
          WHEN $26::boolean
            THEN $27::timestamptz
          ELSE sr.scheduled_at
        END,

      reason =
        CASE
          WHEN $28::boolean
            THEN $29::text
          ELSE sr.reason
        END,

      clinical_information =
        CASE
          WHEN $30::boolean
            THEN $31::text
          ELSE sr.clinical_information
        END,

      instructions =
        CASE
          WHEN $32::boolean
            THEN $33::text
          ELSE sr.instructions
        END,

      completed_at =
        CASE
          WHEN $34::boolean
            THEN $35::timestamptz
          ELSE sr.completed_at
        END,

      cancelled_at =
        CASE
          WHEN $36::boolean
            THEN $37::timestamptz
          ELSE sr.cancelled_at
        END,

      cancellation_reason =
        CASE
          WHEN $38::boolean
            THEN $39::text
          ELSE sr.cancellation_reason
        END,

      metadata =
        CASE
          WHEN $40::boolean
            THEN COALESCE(
              $41::jsonb,
              '{}'::jsonb
            )
          ELSE sr.metadata
        END

    FROM hms.facilities f

    WHERE sr.id = $1
      AND sr.request_type = 'surgery'
      AND f.id = sr.facility_id
      AND f.organization_id = $2

    RETURNING sr.*;
  `;

  const result =
    await query<SurgeryCaseRow>(
      sql,
      [
        surgeryCaseId,
        organizationId,

        data.facilityId ??
          null,

        data.patientId ??
          null,

        data.encounterId !==
          undefined,
        data.encounterId ??
          null,

        data.requestNumber ??
          null,

        data.category !==
          undefined,
        data.category ??
          null,

        data.serviceCode !==
          undefined,
        data.serviceCode ??
          null,

        data.serviceName ??
          null,

        data.status ??
          null,

        data.intent ??
          null,

        data.priority !==
          undefined,
        data.priority ??
          null,

        data.requestedByStaffId !==
          undefined,
        data.requestedByStaffId ??
          null,

        data.requestedDepartmentId !==
          undefined,
        data.requestedDepartmentId ??
          null,

        data.performerDepartmentId !==
          undefined,
        data.performerDepartmentId ??
          null,

        data.performerStaffId !==
          undefined,
        data.performerStaffId ??
          null,

        data.requestedAt ??
          null,

        data.scheduledAt !==
          undefined,
        data.scheduledAt ??
          null,

        data.reason !==
          undefined,
        data.reason ??
          null,

        data.clinicalInformation !==
          undefined,
        data.clinicalInformation ??
          null,

        data.instructions !==
          undefined,
        data.instructions ??
          null,

        data.completedAt !==
          undefined,
        data.completedAt ??
          null,

        data.cancelledAt !==
          undefined,
        data.cancelledAt ??
          null,

        data.cancellationReason !==
          undefined,
        data.cancellationReason ??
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

export async function searchSurgeryCases(
  organizationId: string,
  input: SearchSurgeryCasesInput
): Promise<{
  items: SurgeryCaseRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'f.organization_id = $1',
    `sr.request_type = 'surgery'`,
  ];

  const params: Array<
    string
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.facilityId) {
    where.push(
      `sr.facility_id = $${index}`
    );

    params.push(
      input.facilityId
    );

    index += 1;
  }

  if (input.patientId) {
    where.push(
      `sr.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `sr.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (input.requestNumber) {
    where.push(
      `sr.request_number ILIKE $${index}`
    );

    params.push(
      `%${input.requestNumber}%`
    );

    index += 1;
  }

  if (input.serviceCode) {
    where.push(
      `sr.service_code ILIKE $${index}`
    );

    params.push(
      `%${input.serviceCode}%`
    );

    index += 1;
  }

  if (input.serviceName) {
    where.push(
      `sr.service_name ILIKE $${index}`
    );

    params.push(
      `%${input.serviceName}%`
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `sr.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (input.priority) {
    where.push(
      `sr.priority = $${index}`
    );

    params.push(
      input.priority
    );

    index += 1;
  }

  if (
    input.requestedByStaffId
  ) {
    where.push(
      `sr.requested_by_staff_id = $${index}`
    );

    params.push(
      input.requestedByStaffId
    );

    index += 1;
  }

  if (
    input.performerStaffId
  ) {
    where.push(
      `sr.performer_staff_id = $${index}`
    );

    params.push(
      input.performerStaffId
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
    FROM hms.service_requests sr
    JOIN hms.facilities f
      ON f.id = sr.facility_id
    WHERE ${whereClause};
  `;

  const countResult =
    await query<{ total: number }>(
      countSql,
      params
    );

  const total =
    countResult.rows[0]?.total ?? 0;

  const dataSql = `
    SELECT
      sr.*
    FROM hms.service_requests sr
    JOIN hms.facilities f
      ON f.id = sr.facility_id
    WHERE ${whereClause}
    ORDER BY
      sr.requested_at DESC,
      sr.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<SurgeryCaseRow>(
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