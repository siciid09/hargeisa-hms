import { query } from '@/lib/database';

import type {
  BloodRequestRow,
} from './blood-request.types';

import type {
  CreateBloodRequestInput,
  SearchBloodRequestsInput,
  UpdateBloodRequestInput,
} from './blood-request.validation';

/**
 * ============================================================
 * ORGANIZATION / RELATIONSHIP CHECKS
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

  const result =
    await query<{ exists: number }>(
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

  const result =
    await query<{ exists: number }>(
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
    FROM hms.encounters
    WHERE id = $1
      AND patient_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        encounterId,
        patientId,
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

  const result =
    await query<{ exists: number }>(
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

export async function findBloodRequestById(
  organizationId: string,
  bloodRequestId: string
): Promise<BloodRequestRow | null> {
  const sql = `
    SELECT
      br.*
    FROM hms.blood_requests br
    JOIN hms.patients p
      ON p.id = br.patient_id
    WHERE br.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<BloodRequestRow>(
      sql,
      [
        bloodRequestId,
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

export async function createBloodRequest(
  organizationId: string,
  data: CreateBloodRequestInput
): Promise<BloodRequestRow> {
  const sql = `
    INSERT INTO hms.blood_requests (
      patient_id,
      encounter_id,
      requested_by_staff_id,
      requested_at,
      component_type,
      blood_group,
      rhesus_factor,
      quantity_units,
      priority,
      reason,
      status,
      approved_by_staff_id,
      approved_at,
      metadata
    )
    SELECT
      p.id,
      $3,
      $4,
      COALESCE(
        $5::timestamptz,
        now()
      ),
      $6,
      $7,
      $8,
      COALESCE($9, 1),
      $10,
      $11,
      COALESCE(
        $12,
        'requested'
      ),
      $13,
      $14,
      COALESCE(
        $15::jsonb,
        '{}'::jsonb
      )
    FROM hms.patients p
    WHERE p.id = $1
      AND p.organization_id = $2
    RETURNING *;
  `;

  const result =
    await query<BloodRequestRow>(
      sql,
      [
        data.patientId,
        organizationId,
        data.encounterId ?? null,
        data.requestedByStaffId ??
          null,
        data.requestedAt ?? null,
        data.componentType,
        data.bloodGroup ?? null,
        data.rhesusFactor ?? null,
        data.quantityUnits ?? null,
        data.priority ?? null,
        data.reason ?? null,
        data.status ?? null,
        data.approvedByStaffId ??
          null,
        data.approvedAt ?? null,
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

export async function updateBloodRequest(
  organizationId: string,
  bloodRequestId: string,
  data: UpdateBloodRequestInput
): Promise<BloodRequestRow | null> {
  const sql = `
    UPDATE hms.blood_requests br
    SET
      patient_id =
        COALESCE(
          $3,
          br.patient_id
        ),

      encounter_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE br.encounter_id
        END,

      requested_by_staff_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE br.requested_by_staff_id
        END,

      requested_at =
        COALESCE(
          $8::timestamptz,
          br.requested_at
        ),

      component_type =
        COALESCE(
          $9,
          br.component_type
        ),

      blood_group =
        CASE
          WHEN $10::boolean
            THEN $11::text
          ELSE br.blood_group
        END,

      rhesus_factor =
        CASE
          WHEN $12::boolean
            THEN $13::text
          ELSE br.rhesus_factor
        END,

      quantity_units =
        COALESCE(
          $14,
          br.quantity_units
        ),

      priority =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE br.priority
        END,

      reason =
        CASE
          WHEN $17::boolean
            THEN $18::text
          ELSE br.reason
        END,

      status =
        COALESCE(
          $19,
          br.status
        ),

      approved_by_staff_id =
        CASE
          WHEN $20::boolean
            THEN $21::uuid
          ELSE br.approved_by_staff_id
        END,

      approved_at =
        CASE
          WHEN $22::boolean
            THEN $23::timestamptz
          ELSE br.approved_at
        END,

      metadata =
        CASE
          WHEN $24::boolean
            THEN COALESCE(
              $25::jsonb,
              '{}'::jsonb
            )
          ELSE br.metadata
        END

    FROM hms.patients p

    WHERE br.id = $1
      AND br.patient_id = p.id
      AND p.organization_id = $2

    RETURNING br.*;
  `;

  const result =
    await query<BloodRequestRow>(
      sql,
      [
        bloodRequestId,
        organizationId,

        data.patientId ?? null,

        data.encounterId !==
          undefined,
        data.encounterId ?? null,

        data.requestedByStaffId !==
          undefined,
        data.requestedByStaffId ??
          null,

        data.requestedAt ?? null,

        data.componentType ?? null,

        data.bloodGroup !==
          undefined,
        data.bloodGroup ?? null,

        data.rhesusFactor !==
          undefined,
        data.rhesusFactor ?? null,

        data.quantityUnits ?? null,

        data.priority !==
          undefined,
        data.priority ?? null,

        data.reason !==
          undefined,
        data.reason ?? null,

        data.status ?? null,

        data.approvedByStaffId !==
          undefined,
        data.approvedByStaffId ??
          null,

        data.approvedAt !==
          undefined,
        data.approvedAt ?? null,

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

export async function searchBloodRequests(
  organizationId: string,
  input: SearchBloodRequestsInput
): Promise<{
  items: BloodRequestRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1',
  ];

  const params: Array<
    string | number
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.patientId) {
    where.push(
      `br.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `br.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (
    input.requestedByStaffId
  ) {
    where.push(
      `br.requested_by_staff_id = $${index}`
    );

    params.push(
      input.requestedByStaffId
    );

    index += 1;
  }

  if (input.componentType) {
    where.push(
      `br.component_type ILIKE $${index}`
    );

    params.push(
      `%${input.componentType}%`
    );

    index += 1;
  }

  if (input.bloodGroup) {
    where.push(
      `br.blood_group ILIKE $${index}`
    );

    params.push(
      `%${input.bloodGroup}%`
    );

    index += 1;
  }

  if (input.rhesusFactor) {
    where.push(
      `br.rhesus_factor ILIKE $${index}`
    );

    params.push(
      `%${input.rhesusFactor}%`
    );

    index += 1;
  }

  if (input.priority) {
    where.push(
      `br.priority = $${index}`
    );

    params.push(
      input.priority
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `br.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (
    input.approvedByStaffId
  ) {
    where.push(
      `br.approved_by_staff_id = $${index}`
    );

    params.push(
      input.approvedByStaffId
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
    FROM hms.blood_requests br
    JOIN hms.patients p
      ON p.id = br.patient_id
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
      br.*
    FROM hms.blood_requests br
    JOIN hms.patients p
      ON p.id = br.patient_id
    WHERE ${whereClause}
    ORDER BY
      br.requested_at DESC,
      br.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<BloodRequestRow>(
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