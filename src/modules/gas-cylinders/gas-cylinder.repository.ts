import { query } from '@/lib/database';

import type {
  GasCylinderRow,
} from './gas-cylinder.types';

import type {
  CreateGasCylinderInput,
  SearchGasCylindersInput,
  UpdateGasCylinderInput,
} from './gas-cylinder.validation';

/**
 * ============================================================
 * ORGANIZATION CHECKS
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

  const result =
    await query(
      sql,
      [
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function gasTypeBelongsToOrganization(
  gasTypeId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.gas_types gt
    WHERE gt.id = $1
      AND gt.organization_id = $2
      AND gt.active = true
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        gasTypeId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToFacility(
  locationId: string,
  facilityId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations l
    WHERE l.id = $1
      AND l.facility_id = $2
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        locationId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * FIND
 * ============================================================
 */

export async function findGasCylinderById(
  organizationId: string,
  gasCylinderId: string
): Promise<GasCylinderRow | null> {
  const sql = `
    SELECT
      gc.*
    FROM hms.gas_cylinders gc
    JOIN hms.facilities f
      ON f.id = gc.facility_id
    WHERE gc.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<GasCylinderRow>(
      sql,
      [
        gasCylinderId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findGasCylinderByNumber(
  organizationId: string,
  facilityId: string,
  cylinderNumber: string
): Promise<GasCylinderRow | null> {
  const sql = `
    SELECT
      gc.*
    FROM hms.gas_cylinders gc
    JOIN hms.facilities f
      ON f.id = gc.facility_id
    WHERE f.organization_id = $1
      AND gc.facility_id = $2
      AND gc.cylinder_number = $3
    LIMIT 1;
  `;

  const result =
    await query<GasCylinderRow>(
      sql,
      [
        organizationId,
        facilityId,
        cylinderNumber,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createGasCylinder(
  organizationId: string,
  data: CreateGasCylinderInput
): Promise<GasCylinderRow> {
  const sql = `
    INSERT INTO hms.gas_cylinders (
      facility_id,
      gas_type_id,
      cylinder_number,
      serial_number,
      capacity,
      capacity_unit,
      current_location_id,
      status,
      last_filled_at,
      last_inspected_at,
      next_inspection_at,
      metadata
    )
    SELECT
      f.id,
      gt.id,
      $3,
      $4,
      $5,
      $6,
      $7,
      COALESCE(
        $8,
        'available'
      ),
      $9,
      $10,
      $11,
      COALESCE(
        $12::jsonb,
        '{}'::jsonb
      )
    FROM hms.facilities f
    JOIN hms.gas_types gt
      ON gt.id = $2
    WHERE f.id = $1
      AND f.organization_id = $13
      AND gt.organization_id = $13
    RETURNING *;
  `;

  const result =
    await query<GasCylinderRow>(
      sql,
      [
        data.facilityId,
        data.gasTypeId,
        data.cylinderNumber,
        data.serialNumber ?? null,
        data.capacity ?? null,
        data.capacityUnit ?? null,
        data.currentLocationId ??
          null,
        data.status ?? null,
        data.lastFilledAt ?? null,
        data.lastInspectedAt ??
          null,
        data.nextInspectionAt ??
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
      'FACILITY_OR_GAS_TYPE_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateGasCylinder(
  organizationId: string,
  gasCylinderId: string,
  data: UpdateGasCylinderInput
): Promise<GasCylinderRow | null> {
  const sql = `
    UPDATE hms.gas_cylinders gc
    SET
      facility_id =
        COALESCE(
          $3,
          gc.facility_id
        ),

      gas_type_id =
        COALESCE(
          $4,
          gc.gas_type_id
        ),

      cylinder_number =
        COALESCE(
          $5,
          gc.cylinder_number
        ),

      serial_number =
        CASE
          WHEN $6::boolean
            THEN $7::text
          ELSE gc.serial_number
        END,

      capacity =
        CASE
          WHEN $8::boolean
            THEN $9::numeric
          ELSE gc.capacity
        END,

      capacity_unit =
        CASE
          WHEN $10::boolean
            THEN $11::text
          ELSE gc.capacity_unit
        END,

      current_location_id =
        CASE
          WHEN $12::boolean
            THEN $13::uuid
          ELSE gc.current_location_id
        END,

      status =
        COALESCE(
          $14,
          gc.status
        ),

      last_filled_at =
        CASE
          WHEN $15::boolean
            THEN $16::timestamptz
          ELSE gc.last_filled_at
        END,

      last_inspected_at =
        CASE
          WHEN $17::boolean
            THEN $18::timestamptz
          ELSE gc.last_inspected_at
        END,

      next_inspection_at =
        CASE
          WHEN $19::boolean
            THEN $20::timestamptz
          ELSE gc.next_inspection_at
        END,

      metadata =
        CASE
          WHEN $21::boolean
            THEN COALESCE(
              $22::jsonb,
              '{}'::jsonb
            )
          ELSE gc.metadata
        END

    FROM hms.facilities f

    WHERE gc.id = $1
      AND f.id = gc.facility_id
      AND f.organization_id = $2

    RETURNING gc.*;
  `;

  const result =
    await query<GasCylinderRow>(
      sql,
      [
        gasCylinderId,
        organizationId,

        data.facilityId ?? null,

        data.gasTypeId ?? null,

        data.cylinderNumber ?? null,

        data.serialNumber !==
          undefined,
        data.serialNumber ?? null,

        data.capacity !==
          undefined,
        data.capacity ?? null,

        data.capacityUnit !==
          undefined,
        data.capacityUnit ?? null,

        data.currentLocationId !==
          undefined,
        data.currentLocationId ??
          null,

        data.status ?? null,

        data.lastFilledAt !==
          undefined,
        data.lastFilledAt ?? null,

        data.lastInspectedAt !==
          undefined,
        data.lastInspectedAt ??
          null,

        data.nextInspectionAt !==
          undefined,
        data.nextInspectionAt ??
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

export async function searchGasCylinders(
  organizationId: string,
  input: SearchGasCylindersInput
): Promise<{
  items: GasCylinderRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'f.organization_id = $1',
  ];

  const params: Array<
    string | number
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.facilityId) {
    where.push(
      `gc.facility_id = $${index}`
    );

    params.push(
      input.facilityId
    );

    index += 1;
  }

  if (input.gasTypeId) {
    where.push(
      `gc.gas_type_id = $${index}`
    );

    params.push(
      input.gasTypeId
    );

    index += 1;
  }

  if (input.cylinderNumber) {
    where.push(
      `gc.cylinder_number ILIKE $${index}`
    );

    params.push(
      `%${input.cylinderNumber}%`
    );

    index += 1;
  }

  if (input.serialNumber) {
    where.push(
      `gc.serial_number ILIKE $${index}`
    );

    params.push(
      `%${input.serialNumber}%`
    );

    index += 1;
  }

  if (
    input.currentLocationId
  ) {
    where.push(
      `gc.current_location_id = $${index}`
    );

    params.push(
      input.currentLocationId
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `gc.status = $${index}`
    );

    params.push(
      input.status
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
    FROM hms.gas_cylinders gc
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
      gc.*
    FROM hms.gas_cylinders gc
    JOIN hms.facilities f
      ON f.id = gc.facility_id
    WHERE ${whereClause}
    ORDER BY
      gc.cylinder_number ASC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<GasCylinderRow>(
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