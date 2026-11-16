import { query } from '@/lib/database';

import type {
  OperatingTheatreRow,
} from './operating-theatre.types';

import type {
  CreateOperatingTheatreInput,
  SearchOperatingTheatresInput,
  UpdateOperatingTheatreInput,
} from './operating-theatre.validation';

/**
 * ============================================================
 * FACILITY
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

/**
 * ============================================================
 * DEPARTMENT
 * ============================================================
 */

export async function departmentBelongsToFacility(
  departmentId: string,
  facilityId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments d
    WHERE d.id = $1
      AND d.facility_id = $2
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      departmentId,
      facilityId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * PARENT LOCATION
 * ============================================================
 */

export async function parentLocationBelongsToFacility(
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

  const result = await query(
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
 * FIND ONE
 * ============================================================
 */

export async function findOperatingTheatreById(
  organizationId: string,
  operatingTheatreId: string
): Promise<OperatingTheatreRow | null> {
  const sql = `
    SELECT
      l.*
    FROM hms.locations l
    JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE l.id = $1
      AND l.location_type = 'theatre'
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<OperatingTheatreRow>(
      sql,
      [
        operatingTheatreId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * FIND BY CODE
 *
 * location.code is nullable and is not unique in the schema,
 * so this is only used as a duplicate warning within a facility
 * when a code is supplied.
 * ============================================================
 */

export async function findOperatingTheatreByCode(
  organizationId: string,
  facilityId: string,
  code: string
): Promise<OperatingTheatreRow | null> {
  const sql = `
    SELECT
      l.*
    FROM hms.locations l
    JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE f.organization_id = $1
      AND l.facility_id = $2
      AND l.code = $3
      AND l.location_type = 'theatre'
    LIMIT 1;
  `;

  const result =
    await query<OperatingTheatreRow>(
      sql,
      [
        organizationId,
        facilityId,
        code,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createOperatingTheatre(
  organizationId: string,
  data: CreateOperatingTheatreInput
): Promise<OperatingTheatreRow> {
  const sql = `
    INSERT INTO hms.locations (
      facility_id,
      department_id,
      parent_location_id,
      code,
      name,
      location_type,
      floor,
      active,
      metadata
    )
    SELECT
      f.id,
      $2,
      $3,
      $4,
      $5,
      'theatre',
      $6,
      COALESCE($7, true),
      COALESCE(
        $8::jsonb,
        '{}'::jsonb
      )
    FROM hms.facilities f
    WHERE f.id = $1
      AND f.organization_id = $9
    RETURNING *;
  `;

  const result =
    await query<OperatingTheatreRow>(
      sql,
      [
        data.facilityId,
        data.departmentId ?? null,
        data.parentLocationId ?? null,
        data.code ?? null,
        data.name,
        data.floor ?? null,
        data.active ?? null,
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
      'FACILITY_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateOperatingTheatre(
  organizationId: string,
  operatingTheatreId: string,
  data: UpdateOperatingTheatreInput
): Promise<OperatingTheatreRow | null> {
  const sql = `
    UPDATE hms.locations l
    SET
      facility_id =
        COALESCE(
          $3,
          l.facility_id
        ),

      department_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE l.department_id
        END,

      parent_location_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE l.parent_location_id
        END,

      code =
        CASE
          WHEN $8::boolean
            THEN $9::text
          ELSE l.code
        END,

      name =
        COALESCE(
          $10,
          l.name
        ),

      floor =
        CASE
          WHEN $11::boolean
            THEN $12::text
          ELSE l.floor
        END,

      active =
        COALESCE(
          $13,
          l.active
        ),

      metadata =
        CASE
          WHEN $14::boolean
            THEN COALESCE(
              $15::jsonb,
              '{}'::jsonb
            )
          ELSE l.metadata
        END

    FROM hms.facilities f

    WHERE l.id = $1
      AND l.location_type = 'theatre'
      AND f.id = l.facility_id
      AND f.organization_id = $2

    RETURNING l.*;
  `;

  const result =
    await query<OperatingTheatreRow>(
      sql,
      [
        operatingTheatreId,
        organizationId,

        data.facilityId ??
          null,

        data.departmentId !==
          undefined,
        data.departmentId ??
          null,

        data.parentLocationId !==
          undefined,
        data.parentLocationId ??
          null,

        data.code !==
          undefined,
        data.code ??
          null,

        data.name ??
          null,

        data.floor !==
          undefined,
        data.floor ??
          null,

        data.active ??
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

export async function searchOperatingTheatres(
  organizationId: string,
  input: SearchOperatingTheatresInput
): Promise<{
  items: OperatingTheatreRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    `l.location_type = 'theatre'`,
    'f.organization_id = $1',
  ];

  const params: Array<
    string | boolean
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.facilityId) {
    where.push(
      `l.facility_id = $${index}`
    );

    params.push(
      input.facilityId
    );

    index += 1;
  }

  if (input.departmentId) {
    where.push(
      `l.department_id = $${index}`
    );

    params.push(
      input.departmentId
    );

    index += 1;
  }

  if (
    input.parentLocationId
  ) {
    where.push(
      `l.parent_location_id = $${index}`
    );

    params.push(
      input.parentLocationId
    );

    index += 1;
  }

  if (input.code) {
    where.push(
      `l.code ILIKE $${index}`
    );

    params.push(
      `%${input.code}%`
    );

    index += 1;
  }

  if (input.name) {
    where.push(
      `l.name ILIKE $${index}`
    );

    params.push(
      `%${input.name}%`
    );

    index += 1;
  }

  if (input.floor) {
    where.push(
      `l.floor ILIKE $${index}`
    );

    params.push(
      `%${input.floor}%`
    );

    index += 1;
  }

  if (
    input.active !==
    undefined
  ) {
    where.push(
      `l.active = $${index}`
    );

    params.push(
      input.active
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
    FROM hms.locations l
    JOIN hms.facilities f
      ON f.id = l.facility_id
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
      l.*
    FROM hms.locations l
    JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE ${whereClause}
    ORDER BY
      l.name ASC,
      l.id ASC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<OperatingTheatreRow>(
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