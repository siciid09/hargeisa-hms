import { query } from '@/lib/database';

import type {
  BloodCrossmatchRow,
} from './blood-crossmatch.types';

import type {
  CreateBloodCrossmatchInput,
  SearchBloodCrossmatchesInput,
  UpdateBloodCrossmatchInput,
} from './blood-crossmatch.validation';

/**
 * ============================================================
 * ORGANIZATION / RELATIONSHIP CHECKS
 * ============================================================
 */

export async function bloodRequestBelongsToOrganization(
  bloodRequestId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_requests br
    JOIN hms.patients p
      ON p.id = br.patient_id
    WHERE br.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodRequestId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function bloodUnitBelongsToOrganization(
  bloodUnitId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_units bu
    JOIN hms.facilities f
      ON f.id = bu.facility_id
    WHERE bu.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodUnitId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function bloodUnitMatchesRequest(
  bloodRequestId: string,
  bloodUnitId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_requests br
    JOIN hms.blood_units bu
      ON bu.id = $2
    WHERE br.id = $1
      AND (
        br.blood_group IS NULL
        OR bu.blood_group IS NULL
        OR br.blood_group = bu.blood_group
      )
      AND (
        br.rhesus_factor IS NULL
        OR bu.rhesus_factor IS NULL
        OR br.rhesus_factor = bu.rhesus_factor
      )
      AND (
        br.component_type IS NULL
        OR bu.component_type = br.component_type
      )
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        bloodRequestId,
        bloodUnitId,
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

export async function findBloodCrossmatchById(
  organizationId: string,
  bloodCrossmatchId: string
): Promise<BloodCrossmatchRow | null> {
  const sql = `
    SELECT
      bcm.*
    FROM hms.blood_crossmatches bcm
    JOIN hms.blood_requests br
      ON br.id = bcm.blood_request_id
    JOIN hms.patients p
      ON p.id = br.patient_id
    WHERE bcm.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<BloodCrossmatchRow>(
      sql,
      [
        bloodCrossmatchId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * DUPLICATE / EXISTING
 * ============================================================
 */

export async function findBloodCrossmatchByRequestAndUnit(
  organizationId: string,
  bloodRequestId: string,
  bloodUnitId: string
): Promise<BloodCrossmatchRow | null> {
  const sql = `
    SELECT
      bcm.*
    FROM hms.blood_crossmatches bcm
    JOIN hms.blood_requests br
      ON br.id = bcm.blood_request_id
    JOIN hms.patients p
      ON p.id = br.patient_id
    WHERE bcm.blood_request_id = $1
      AND bcm.blood_unit_id = $2
      AND p.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<BloodCrossmatchRow>(
      sql,
      [
        bloodRequestId,
        bloodUnitId,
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

export async function createBloodCrossmatch(
  organizationId: string,
  data: CreateBloodCrossmatchInput
): Promise<BloodCrossmatchRow> {
  const sql = `
    INSERT INTO hms.blood_crossmatches (
      blood_request_id,
      blood_unit_id,
      tested_by_staff_id,
      tested_at,
      result,
      compatible,
      notes
    )
    SELECT
      br.id,
      bu.id,
      $3,
      $4,
      $5,
      $6,
      $7
    FROM hms.blood_requests br
    JOIN hms.patients p
      ON p.id = br.patient_id
    JOIN hms.blood_units bu
      ON bu.id = $2
    JOIN hms.facilities f
      ON f.id = bu.facility_id
    WHERE br.id = $1
      AND p.organization_id = $8
      AND f.organization_id = $8
    RETURNING *;
  `;

  const result =
    await query<BloodCrossmatchRow>(
      sql,
      [
        data.bloodRequestId,
        data.bloodUnitId,
        data.testedByStaffId ??
          null,
        data.testedAt ?? null,
        data.result ?? null,
        data.compatible ?? null,
        data.notes ?? null,
        organizationId,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'BLOOD_REQUEST_OR_UNIT_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateBloodCrossmatch(
  organizationId: string,
  bloodCrossmatchId: string,
  data: UpdateBloodCrossmatchInput
): Promise<BloodCrossmatchRow | null> {
  const sql = `
    UPDATE hms.blood_crossmatches bcm
    SET
      blood_request_id =
        COALESCE(
          $3,
          bcm.blood_request_id
        ),

      blood_unit_id =
        COALESCE(
          $4,
          bcm.blood_unit_id
        ),

      tested_by_staff_id =
        CASE
          WHEN $5::boolean
            THEN $6::uuid
          ELSE bcm.tested_by_staff_id
        END,

      tested_at =
        CASE
          WHEN $7::boolean
            THEN $8::timestamptz
          ELSE bcm.tested_at
        END,

      result =
        CASE
          WHEN $9::boolean
            THEN $10::text
          ELSE bcm.result
        END,

      compatible =
        CASE
          WHEN $11::boolean
            THEN $12::boolean
          ELSE bcm.compatible
        END,

      notes =
        CASE
          WHEN $13::boolean
            THEN $14::text
          ELSE bcm.notes
        END

    FROM hms.blood_requests br
    JOIN hms.patients p
      ON p.id = br.patient_id

    WHERE bcm.id = $1
      AND bcm.blood_request_id = br.id
      AND p.organization_id = $2

    RETURNING bcm.*;
  `;

  const result =
    await query<BloodCrossmatchRow>(
      sql,
      [
        bloodCrossmatchId,
        organizationId,

        data.bloodRequestId ??
          null,

        data.bloodUnitId ??
          null,

        data.testedByStaffId !==
          undefined,
        data.testedByStaffId ??
          null,

        data.testedAt !==
          undefined,
        data.testedAt ?? null,

        data.result !==
          undefined,
        data.result ?? null,

        data.compatible !==
          undefined,
        data.compatible ?? null,

        data.notes !==
          undefined,
        data.notes ?? null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodCrossmatches(
  organizationId: string,
  input: SearchBloodCrossmatchesInput
): Promise<{
  items: BloodCrossmatchRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1',
  ];

  const params: Array<
    string | boolean
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.bloodRequestId) {
    where.push(
      `bcm.blood_request_id = $${index}`
    );

    params.push(
      input.bloodRequestId
    );

    index += 1;
  }

  if (input.bloodUnitId) {
    where.push(
      `bcm.blood_unit_id = $${index}`
    );

    params.push(
      input.bloodUnitId
    );

    index += 1;
  }

  if (
    input.testedByStaffId
  ) {
    where.push(
      `bcm.tested_by_staff_id = $${index}`
    );

    params.push(
      input.testedByStaffId
    );

    index += 1;
  }

  if (
    input.compatible !==
    undefined
  ) {
    where.push(
      `bcm.compatible = $${index}`
    );

    params.push(
      input.compatible
    );

    index += 1;
  }

  if (input.result) {
    where.push(
      `bcm.result ILIKE $${index}`
    );

    params.push(
      `%${input.result}%`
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
    FROM hms.blood_crossmatches bcm
    JOIN hms.blood_requests br
      ON br.id = bcm.blood_request_id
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
      bcm.*
    FROM hms.blood_crossmatches bcm
    JOIN hms.blood_requests br
      ON br.id = bcm.blood_request_id
    JOIN hms.patients p
      ON p.id = br.patient_id
    WHERE ${whereClause}
    ORDER BY
      bcm.tested_at DESC NULLS LAST,
      bcm.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<BloodCrossmatchRow>(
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