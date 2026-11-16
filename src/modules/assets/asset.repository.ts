import { query } from '@/lib/database';

import type {
  AssetRow,
} from './asset.types';

import type {
  CreateAssetInput,
  SearchAssetsInput,
  UpdateAssetInput,
} from './asset.validation';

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

export async function departmentBelongsToOrganization(
  departmentId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments d
    WHERE d.id = $1
      AND d.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        departmentId,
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

export async function findAssetById(
  organizationId: string,
  assetId: string
): Promise<AssetRow | null> {
  const sql = `
    SELECT
      a.*
    FROM hms.assets a
    WHERE a.id = $1
      AND a.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<AssetRow>(
      sql,
      [
        assetId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findAssetByNumber(
  organizationId: string,
  assetNumber: string
): Promise<AssetRow | null> {
  const sql = `
    SELECT
      a.*
    FROM hms.assets a
    WHERE a.organization_id = $1
      AND a.asset_number = $2
    LIMIT 1;
  `;

  const result =
    await query<AssetRow>(
      sql,
      [
        organizationId,
        assetNumber,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAsset(
  organizationId: string,
  data: CreateAssetInput
): Promise<AssetRow> {
  const sql = `
    INSERT INTO hms.assets (
      organization_id,
      facility_id,
      asset_number,
      asset_type,
      name,
      manufacturer,
      model,
      serial_number,
      department_id,
      location_id,
      purchase_date,
      purchase_cost,
      warranty_expiry_date,
      expected_life_years,
      status,
      criticality,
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
      COALESCE($15, 'active'),
      $16,
      COALESCE(
        $17::jsonb,
        '{}'::jsonb
      )
    )
    RETURNING *;
  `;

  const result =
    await query<AssetRow>(
      sql,
      [
        organizationId,
        data.facilityId ?? null,
        data.assetNumber,
        data.assetType,
        data.name,
        data.manufacturer ?? null,
        data.model ?? null,
        data.serialNumber ?? null,
        data.departmentId ?? null,
        data.locationId ?? null,
        data.purchaseDate ?? null,
        data.purchaseCost ?? null,
        data.warrantyExpiryDate ?? null,
        data.expectedLifeYears ?? null,
        data.status ?? null,
        data.criticality ?? null,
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

export async function updateAsset(
  organizationId: string,
  assetId: string,
  data: UpdateAssetInput
): Promise<AssetRow | null> {
  const sql = `
    UPDATE hms.assets
    SET
      facility_id =
        CASE
          WHEN $3::boolean
            THEN $4::uuid
          ELSE facility_id
        END,

      asset_number =
        COALESCE(
          $5,
          asset_number
        ),

      asset_type =
        COALESCE(
          $6,
          asset_type
        ),

      name =
        COALESCE(
          $7,
          name
        ),

      manufacturer =
        CASE
          WHEN $8::boolean
            THEN $9::text
          ELSE manufacturer
        END,

      model =
        CASE
          WHEN $10::boolean
            THEN $11::text
          ELSE model
        END,

      serial_number =
        CASE
          WHEN $12::boolean
            THEN $13::text
          ELSE serial_number
        END,

      department_id =
        CASE
          WHEN $14::boolean
            THEN $15::uuid
          ELSE department_id
        END,

      location_id =
        CASE
          WHEN $16::boolean
            THEN $17::uuid
          ELSE location_id
        END,

      purchase_date =
        CASE
          WHEN $18::boolean
            THEN $19::date
          ELSE purchase_date
        END,

      purchase_cost =
        CASE
          WHEN $20::boolean
            THEN $21::numeric
          ELSE purchase_cost
        END,

      warranty_expiry_date =
        CASE
          WHEN $22::boolean
            THEN $23::date
          ELSE warranty_expiry_date
        END,

      expected_life_years =
        CASE
          WHEN $24::boolean
            THEN $25::numeric
          ELSE expected_life_years
        END,

      status =
        COALESCE(
          $26,
          status
        ),

      criticality =
        CASE
          WHEN $27::boolean
            THEN $28::text
          ELSE criticality
        END,

      metadata =
        CASE
          WHEN $29::boolean
            THEN COALESCE(
              $30::jsonb,
              '{}'::jsonb
            )
          ELSE metadata
        END

    WHERE id = $1
      AND organization_id = $2

    RETURNING *;
  `;

  const result =
    await query<AssetRow>(
      sql,
      [
        assetId,
        organizationId,

        data.facilityId !==
          undefined,
        data.facilityId ?? null,

        data.assetNumber ?? null,

        data.assetType ?? null,

        data.name ?? null,

        data.manufacturer !==
          undefined,
        data.manufacturer ?? null,

        data.model !==
          undefined,
        data.model ?? null,

        data.serialNumber !==
          undefined,
        data.serialNumber ?? null,

        data.departmentId !==
          undefined,
        data.departmentId ?? null,

        data.locationId !==
          undefined,
        data.locationId ?? null,

        data.purchaseDate !==
          undefined,
        data.purchaseDate ?? null,

        data.purchaseCost !==
          undefined,
        data.purchaseCost ?? null,

        data.warrantyExpiryDate !==
          undefined,
        data.warrantyExpiryDate ??
          null,

        data.expectedLifeYears !==
          undefined,
        data.expectedLifeYears ??
          null,

        data.status ?? null,

        data.criticality !==
          undefined,
        data.criticality ?? null,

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

export async function searchAssets(
  organizationId: string,
  input: SearchAssetsInput
): Promise<{
  items: AssetRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'a.organization_id = $1',
  ];

  const params: Array<
    string
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.facilityId) {
    where.push(
      `a.facility_id = $${index}`
    );

    params.push(
      input.facilityId
    );

    index += 1;
  }

  if (input.assetNumber) {
    where.push(
      `a.asset_number ILIKE $${index}`
    );

    params.push(
      `%${input.assetNumber}%`
    );

    index += 1;
  }

  if (input.assetType) {
    where.push(
      `a.asset_type ILIKE $${index}`
    );

    params.push(
      `%${input.assetType}%`
    );

    index += 1;
  }

  if (input.name) {
    where.push(
      `a.name ILIKE $${index}`
    );

    params.push(
      `%${input.name}%`
    );

    index += 1;
  }

  if (input.manufacturer) {
    where.push(
      `a.manufacturer ILIKE $${index}`
    );

    params.push(
      `%${input.manufacturer}%`
    );

    index += 1;
  }

  if (input.serialNumber) {
    where.push(
      `a.serial_number ILIKE $${index}`
    );

    params.push(
      `%${input.serialNumber}%`
    );

    index += 1;
  }

  if (input.departmentId) {
    where.push(
      `a.department_id = $${index}`
    );

    params.push(
      input.departmentId
    );

    index += 1;
  }

  if (input.locationId) {
    where.push(
      `a.location_id = $${index}`
    );

    params.push(
      input.locationId
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `a.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (input.criticality) {
    where.push(
      `a.criticality = $${index}`
    );

    params.push(
      input.criticality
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
    FROM hms.assets a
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
      a.*
    FROM hms.assets a
    WHERE ${whereClause}
    ORDER BY
      a.name ASC,
      a.asset_number ASC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<AssetRow>(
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