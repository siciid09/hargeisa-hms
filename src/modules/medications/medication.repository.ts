import { query } from '@/lib/database';

import type {
  MedicationRow,
} from './medication.types';

import type {
  CreateMedicationInput,
  SearchMedicationsInput,
  UpdateMedicationInput,
} from './medication.validation';

/**
 * ============================================================
 * FIND
 * ============================================================
 */

export async function findMedicationById(
  organizationId: string,
  medicationId: string
): Promise<MedicationRow | null> {
  const sql = `
    SELECT
      m.*
    FROM hms.medications m
    WHERE m.id = $1
      AND m.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<MedicationRow>(
      sql,
      [
        medicationId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findMedicationByCode(
  organizationId: string,
  code: string
): Promise<MedicationRow | null> {
  const sql = `
    SELECT
      m.*
    FROM hms.medications m
    WHERE m.organization_id = $1
      AND m.code = $2
    LIMIT 1;
  `;

  const result =
    await query<MedicationRow>(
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

export async function createMedication(
  organizationId: string,
  data: CreateMedicationInput
): Promise<MedicationRow> {
  const sql = `
    INSERT INTO hms.medications (
      organization_id,
      code,
      generic_name,
      brand_name,
      dosage_form,
      strength,
      route,
      manufacturer,
      controlled_class,
      active,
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
      COALESCE($10, true),
      COALESCE($11::jsonb, '{}'::jsonb)
    )
    RETURNING *;
  `;

  const result =
    await query<MedicationRow>(
      sql,
      [
        organizationId,
        data.code,
        data.genericName,
        data.brandName ?? null,
        data.dosageForm ?? null,
        data.strength ?? null,
        data.route ?? null,
        data.manufacturer ?? null,
        data.controlledClass ?? null,
        data.active ?? null,
        data.metadata
          ? JSON.stringify(
              data.metadata
            )
          : null,
      ]
    );

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateMedication(
  organizationId: string,
  medicationId: string,
  data: UpdateMedicationInput
): Promise<MedicationRow | null> {
  const sql = `
    UPDATE hms.medications
    SET
      code =
        COALESCE(
          $3,
          code
        ),

      generic_name =
        COALESCE(
          $4,
          generic_name
        ),

      brand_name =
        CASE
          WHEN $5::boolean
            THEN $6::text
          ELSE brand_name
        END,

      dosage_form =
        CASE
          WHEN $7::boolean
            THEN $8::text
          ELSE dosage_form
        END,

      strength =
        CASE
          WHEN $9::boolean
            THEN $10::text
          ELSE strength
        END,

      route =
        CASE
          WHEN $11::boolean
            THEN $12::text
          ELSE route
        END,

      manufacturer =
        CASE
          WHEN $13::boolean
            THEN $14::text
          ELSE manufacturer
        END,

      controlled_class =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE controlled_class
        END,

      active =
        COALESCE(
          $17,
          active
        ),

      metadata =
        CASE
          WHEN $18::boolean
            THEN COALESCE(
              $19::jsonb,
              '{}'::jsonb
            )
          ELSE metadata
        END

    WHERE id = $1
      AND organization_id = $2

    RETURNING *;
  `;

  const result =
    await query<MedicationRow>(
      sql,
      [
        medicationId,
        organizationId,

        data.code ?? null,

        data.genericName ?? null,

        data.brandName !==
          undefined,
        data.brandName ?? null,

        data.dosageForm !==
          undefined,
        data.dosageForm ?? null,

        data.strength !==
          undefined,
        data.strength ?? null,

        data.route !==
          undefined,
        data.route ?? null,

        data.manufacturer !==
          undefined,
        data.manufacturer ?? null,

        data.controlledClass !==
          undefined,
        data.controlledClass ??
          null,

        data.active ?? null,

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

export async function searchMedications(
  organizationId: string,
  input: SearchMedicationsInput
): Promise<{
  items: MedicationRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'm.organization_id = $1',
  ];

  const params: Array<
    string | boolean | number
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.code) {
    where.push(
      `m.code ILIKE $${index}`
    );

    params.push(
      `%${input.code}%`
    );

    index += 1;
  }

  if (input.genericName) {
    where.push(
      `m.generic_name ILIKE $${index}`
    );

    params.push(
      `%${input.genericName}%`
    );

    index += 1;
  }

  if (input.brandName) {
    where.push(
      `m.brand_name ILIKE $${index}`
    );

    params.push(
      `%${input.brandName}%`
    );

    index += 1;
  }

  if (input.dosageForm) {
    where.push(
      `m.dosage_form ILIKE $${index}`
    );

    params.push(
      `%${input.dosageForm}%`
    );

    index += 1;
  }

  if (input.route) {
    where.push(
      `m.route ILIKE $${index}`
    );

    params.push(
      `%${input.route}%`
    );

    index += 1;
  }

  if (input.controlledClass) {
    where.push(
      `m.controlled_class ILIKE $${index}`
    );

    params.push(
      `%${input.controlledClass}%`
    );

    index += 1;
  }

  if (input.active !== undefined) {
    where.push(
      `m.active = $${index}`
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
    FROM hms.medications m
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
      m.*
    FROM hms.medications m
    WHERE ${whereClause}
    ORDER BY
      -- Real medicines first, then DEMO- and TEST- items.
      (m.code ~* '^(DEMO|TEST)-' OR m.generic_name ~* '^(DEMO|TEST)-') ASC,
      m.generic_name ASC,
      m.code ASC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<MedicationRow>(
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