import { query } from '@/lib/database';

import type {
  GasTypeRow,
} from './gas-type.types';

import type {
  CreateGasTypeInput,
  SearchGasTypesInput,
  UpdateGasTypeInput,
} from './gas-type.validation';

/**
 * ============================================================
 * FIND BY ID
 * ============================================================
 */

export async function findGasTypeById(
  organizationId: string,
  gasTypeId: string
): Promise<GasTypeRow | null> {
  const sql = `
    SELECT
      gt.*
    FROM hms.gas_types gt
    WHERE gt.id = $1
      AND gt.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<GasTypeRow>(
      sql,
      [
        gasTypeId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * FIND BY CODE
 * ============================================================
 */

export async function findGasTypeByCode(
  organizationId: string,
  code: string
): Promise<GasTypeRow | null> {
  const sql = `
    SELECT
      gt.*
    FROM hms.gas_types gt
    WHERE gt.organization_id = $1
      AND gt.code = $2
    LIMIT 1;
  `;

  const result =
    await query<GasTypeRow>(
      sql,
      [
        organizationId,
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

export async function createGasType(
  organizationId: string,
  data: CreateGasTypeInput
): Promise<GasTypeRow> {
  const sql = `
    INSERT INTO hms.gas_types (
      organization_id,
      code,
      name,
      unit,
      active
    )
    VALUES (
      $1,
      $2,
      $3,
      $4,
      COALESCE($5, true)
    )
    RETURNING *;
  `;

  const result =
    await query<GasTypeRow>(
      sql,
      [
        organizationId,
        data.code,
        data.name,
        data.unit ?? null,
        data.active ?? null,
      ]
    );

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateGasType(
  organizationId: string,
  gasTypeId: string,
  data: UpdateGasTypeInput
): Promise<GasTypeRow | null> {
  const sql = `
    UPDATE hms.gas_types
    SET
      code =
        COALESCE(
          $3,
          code
        ),

      name =
        COALESCE(
          $4,
          name
        ),

      unit =
        CASE
          WHEN $5::boolean
            THEN $6::text
          ELSE unit
        END,

      active =
        COALESCE(
          $7,
          active
        )

    WHERE id = $1
      AND organization_id = $2

    RETURNING *;
  `;

  const result =
    await query<GasTypeRow>(
      sql,
      [
        gasTypeId,
        organizationId,

        data.code ?? null,

        data.name ?? null,

        data.unit !== undefined,
        data.unit ?? null,

        data.active ?? null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH / LIST
 * ============================================================
 */

export async function searchGasTypes(
  organizationId: string,
  input: SearchGasTypesInput
): Promise<{
  items: GasTypeRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'gt.organization_id = $1',
  ];

  const params: Array<
    string | boolean
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.code) {
    where.push(
      `gt.code ILIKE $${index}`
    );

    params.push(
      `%${input.code}%`
    );

    index += 1;
  }

  if (input.name) {
    where.push(
      `gt.name ILIKE $${index}`
    );

    params.push(
      `%${input.name}%`
    );

    index += 1;
  }

  if (input.unit) {
    where.push(
      `gt.unit ILIKE $${index}`
    );

    params.push(
      `%${input.unit}%`
    );

    index += 1;
  }

  if (
    input.active !== undefined
  ) {
    where.push(
      `gt.active = $${index}`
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
    FROM hms.gas_types gt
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
      gt.*
    FROM hms.gas_types gt
    WHERE ${whereClause}
    ORDER BY
      gt.name ASC,
      gt.code ASC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<GasTypeRow>(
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