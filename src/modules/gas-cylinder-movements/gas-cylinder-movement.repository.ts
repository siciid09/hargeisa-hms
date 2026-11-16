import { query } from '@/lib/database';

import type {
  GasCylinderMovementRow,
} from './gas-cylinder-movement.types';

import type {
  CreateGasCylinderMovementInput,
  SearchGasCylinderMovementsInput,
  UpdateGasCylinderMovementInput,
} from './gas-cylinder-movement.validation';

/**
 * ============================================================
 * ORGANIZATION CHECKS
 * ============================================================
 */

export async function cylinderBelongsToOrganization(
  cylinderId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.gas_cylinders gc
    JOIN hms.facilities f
      ON f.id = gc.facility_id
    WHERE gc.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        cylinderId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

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

  const result =
    await query(
      sql,
      [
        locationId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToCylinderFacility(
  locationId: string,
  cylinderId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations l
    JOIN hms.gas_cylinders gc
      ON gc.id = $2
    WHERE l.id = $1
      AND l.facility_id = gc.facility_id
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        locationId,
        cylinderId,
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

  const result =
    await query(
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
    await query(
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
    await query(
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
    await query(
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

export async function findGasCylinderMovementById(
  organizationId: string,
  movementId: string
): Promise<GasCylinderMovementRow | null> {
  const sql = `
    SELECT
      gcm.*
    FROM hms.gas_cylinder_movements gcm
    JOIN hms.gas_cylinders gc
      ON gc.id = gcm.cylinder_id
    JOIN hms.facilities f
      ON f.id = gc.facility_id
    WHERE gcm.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<GasCylinderMovementRow>(
      sql,
      [
        movementId,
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

export async function createGasCylinderMovement(
  organizationId: string,
  data: CreateGasCylinderMovementInput
): Promise<GasCylinderMovementRow> {
  const sql = `
    INSERT INTO hms.gas_cylinder_movements (
      cylinder_id,
      from_location_id,
      to_location_id,
      movement_type,
      patient_id,
      encounter_id,
      moved_by_staff_id,
      moved_at,
      returned_at,
      notes
    )
    SELECT
      gc.id,
      $2,
      $3,
      $4,
      $5,
      $6,
      $7,
      COALESCE(
        $8::timestamptz,
        now()
      ),
      $9,
      $10
    FROM hms.gas_cylinders gc
    JOIN hms.facilities f
      ON f.id = gc.facility_id
    WHERE gc.id = $1
      AND f.organization_id = $11
    RETURNING *;
  `;

  const result =
    await query<GasCylinderMovementRow>(
      sql,
      [
        data.cylinderId,
        data.fromLocationId ??
          null,
        data.toLocationId ??
          null,
        data.movementType,
        data.patientId ?? null,
        data.encounterId ?? null,
        data.movedByStaffId ??
          null,
        data.movedAt ?? null,
        data.returnedAt ?? null,
        data.notes ?? null,
        organizationId,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'CYLINDER_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateGasCylinderMovement(
  organizationId: string,
  movementId: string,
  data: UpdateGasCylinderMovementInput
): Promise<GasCylinderMovementRow | null> {
  const sql = `
    UPDATE hms.gas_cylinder_movements gcm
    SET
      cylinder_id =
        COALESCE(
          $3,
          gcm.cylinder_id
        ),

      from_location_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE gcm.from_location_id
        END,

      to_location_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE gcm.to_location_id
        END,

      movement_type =
        COALESCE(
          $8,
          gcm.movement_type
        ),

      patient_id =
        CASE
          WHEN $9::boolean
            THEN $10::uuid
          ELSE gcm.patient_id
        END,

      encounter_id =
        CASE
          WHEN $11::boolean
            THEN $12::uuid
          ELSE gcm.encounter_id
        END,

      moved_by_staff_id =
        CASE
          WHEN $13::boolean
            THEN $14::uuid
          ELSE gcm.moved_by_staff_id
        END,

      moved_at =
        COALESCE(
          $15::timestamptz,
          gcm.moved_at
        ),

      returned_at =
        CASE
          WHEN $16::boolean
            THEN $17::timestamptz
          ELSE gcm.returned_at
        END,

      notes =
        CASE
          WHEN $18::boolean
            THEN $19::text
          ELSE gcm.notes
        END

    FROM hms.gas_cylinders gc
    JOIN hms.facilities f
      ON f.id = gc.facility_id

    WHERE gcm.id = $1
      AND gc.id = gcm.cylinder_id
      AND f.organization_id = $2

    RETURNING gcm.*;
  `;

  const result =
    await query<GasCylinderMovementRow>(
      sql,
      [
        movementId,
        organizationId,

        data.cylinderId ?? null,

        data.fromLocationId !==
          undefined,
        data.fromLocationId ??
          null,

        data.toLocationId !==
          undefined,
        data.toLocationId ??
          null,

        data.movementType ?? null,

        data.patientId !==
          undefined,
        data.patientId ?? null,

        data.encounterId !==
          undefined,
        data.encounterId ?? null,

        data.movedByStaffId !==
          undefined,
        data.movedByStaffId ??
          null,

        data.movedAt ?? null,

        data.returnedAt !==
          undefined,
        data.returnedAt ?? null,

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

export async function searchGasCylinderMovements(
  organizationId: string,
  input: SearchGasCylinderMovementsInput
): Promise<{
  items: GasCylinderMovementRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'f.organization_id = $1',
  ];

  const params: Array<
    string
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.cylinderId) {
    where.push(
      `gcm.cylinder_id = $${index}`
    );

    params.push(
      input.cylinderId
    );

    index += 1;
  }

  if (input.fromLocationId) {
    where.push(
      `gcm.from_location_id = $${index}`
    );

    params.push(
      input.fromLocationId
    );

    index += 1;
  }

  if (input.toLocationId) {
    where.push(
      `gcm.to_location_id = $${index}`
    );

    params.push(
      input.toLocationId
    );

    index += 1;
  }

  if (input.movementType) {
    where.push(
      `gcm.movement_type = $${index}`
    );

    params.push(
      input.movementType
    );

    index += 1;
  }

  if (input.patientId) {
    where.push(
      `gcm.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `gcm.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (input.movedByStaffId) {
    where.push(
      `gcm.moved_by_staff_id = $${index}`
    );

    params.push(
      input.movedByStaffId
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
    FROM hms.gas_cylinder_movements gcm
    JOIN hms.gas_cylinders gc
      ON gc.id = gcm.cylinder_id
    JOIN hms.facilities f
      ON f.id = gc.facility_id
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
      gcm.*
    FROM hms.gas_cylinder_movements gcm
    JOIN hms.gas_cylinders gc
      ON gc.id = gcm.cylinder_id
    JOIN hms.facilities f
      ON f.id = gc.facility_id
    WHERE ${whereClause}
    ORDER BY
      gcm.moved_at DESC,
      gcm.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<GasCylinderMovementRow>(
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