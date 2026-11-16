import { query } from '@/lib/database';

import type {
  AssetMaintenanceRow,
} from './asset-maintenance.types';

import type {
  CreateAssetMaintenanceInput,
  SearchAssetMaintenanceInput,
  UpdateAssetMaintenanceInput,
} from './asset-maintenance.validation';

/**
 * ============================================================
 * ORGANIZATION / RELATIONSHIP CHECKS
 * ============================================================
 */

export async function assetBelongsToOrganization(
  assetId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.assets a
    WHERE a.id = $1
      AND a.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        assetId,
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

export async function findAssetMaintenanceById(
  organizationId: string,
  maintenanceId: string
): Promise<AssetMaintenanceRow | null> {
  const sql = `
    SELECT
      am.*
    FROM hms.asset_maintenance am
    JOIN hms.assets a
      ON a.id = am.asset_id
    WHERE am.id = $1
      AND a.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<AssetMaintenanceRow>(
      sql,
      [
        maintenanceId,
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

export async function createAssetMaintenance(
  organizationId: string,
  data: CreateAssetMaintenanceInput
): Promise<AssetMaintenanceRow> {
  const sql = `
    INSERT INTO hms.asset_maintenance (
      asset_id,
      maintenance_type,
      status,
      scheduled_at,
      started_at,
      completed_at,
      performed_by_staff_id,
      vendor_name,
      cost,
      findings,
      work_performed,
      next_due_at
    )
    SELECT
      a.id,
      $2,
      COALESCE(
        $3,
        'scheduled'
      ),
      $4,
      $5,
      $6,
      $7,
      $8,
      $9,
      $10,
      $11,
      $12
    FROM hms.assets a
    WHERE a.id = $1
      AND a.organization_id = $13
    RETURNING *;
  `;

  const result =
    await query<AssetMaintenanceRow>(
      sql,
      [
        data.assetId,
        data.maintenanceType,
        data.status ?? null,
        data.scheduledAt ?? null,
        data.startedAt ?? null,
        data.completedAt ?? null,
        data.performedByStaffId ??
          null,
        data.vendorName ?? null,
        data.cost ?? null,
        data.findings ?? null,
        data.workPerformed ?? null,
        data.nextDueAt ?? null,
        organizationId,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'ASSET_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateAssetMaintenance(
  organizationId: string,
  maintenanceId: string,
  data: UpdateAssetMaintenanceInput
): Promise<AssetMaintenanceRow | null> {
  const sql = `
    UPDATE hms.asset_maintenance am
    SET
      asset_id =
        COALESCE(
          $3,
          am.asset_id
        ),

      maintenance_type =
        COALESCE(
          $4,
          am.maintenance_type
        ),

      status =
        COALESCE(
          $5,
          am.status
        ),

      scheduled_at =
        CASE
          WHEN $6::boolean
            THEN $7::timestamptz
          ELSE am.scheduled_at
        END,

      started_at =
        CASE
          WHEN $8::boolean
            THEN $9::timestamptz
          ELSE am.started_at
        END,

      completed_at =
        CASE
          WHEN $10::boolean
            THEN $11::timestamptz
          ELSE am.completed_at
        END,

      performed_by_staff_id =
        CASE
          WHEN $12::boolean
            THEN $13::uuid
          ELSE am.performed_by_staff_id
        END,

      vendor_name =
        CASE
          WHEN $14::boolean
            THEN $15::text
          ELSE am.vendor_name
        END,

      cost =
        CASE
          WHEN $16::boolean
            THEN $17::numeric
          ELSE am.cost
        END,

      findings =
        CASE
          WHEN $18::boolean
            THEN $19::text
          ELSE am.findings
        END,

      work_performed =
        CASE
          WHEN $20::boolean
            THEN $21::text
          ELSE am.work_performed
        END,

      next_due_at =
        CASE
          WHEN $22::boolean
            THEN $23::timestamptz
          ELSE am.next_due_at
        END

    FROM hms.assets a

    WHERE am.id = $1
      AND a.id = am.asset_id
      AND a.organization_id = $2

    RETURNING am.*;
  `;

  const result =
    await query<AssetMaintenanceRow>(
      sql,
      [
        maintenanceId,
        organizationId,

        data.assetId ?? null,

        data.maintenanceType ??
          null,

        data.status ?? null,

        data.scheduledAt !==
          undefined,
        data.scheduledAt ?? null,

        data.startedAt !==
          undefined,
        data.startedAt ?? null,

        data.completedAt !==
          undefined,
        data.completedAt ?? null,

        data.performedByStaffId !==
          undefined,
        data.performedByStaffId ??
          null,

        data.vendorName !==
          undefined,
        data.vendorName ?? null,

        data.cost !==
          undefined,
        data.cost ?? null,

        data.findings !==
          undefined,
        data.findings ?? null,

        data.workPerformed !==
          undefined,
        data.workPerformed ?? null,

        data.nextDueAt !==
          undefined,
        data.nextDueAt ?? null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * LIST / SEARCH
 * ============================================================
 */

export async function searchAssetMaintenance(
  organizationId: string,
  input: SearchAssetMaintenanceInput
): Promise<{
  items: AssetMaintenanceRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'a.organization_id = $1',
  ];

  const params: Array<
    string | number
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.assetId) {
    where.push(
      `am.asset_id = $${index}`
    );

    params.push(
      input.assetId
    );

    index += 1;
  }

  if (input.maintenanceType) {
    where.push(
      `am.maintenance_type ILIKE $${index}`
    );

    params.push(
      `%${input.maintenanceType}%`
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `am.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (
    input.performedByStaffId
  ) {
    where.push(
      `am.performed_by_staff_id = $${index}`
    );

    params.push(
      input.performedByStaffId
    );

    index += 1;
  }

  if (input.vendorName) {
    where.push(
      `am.vendor_name ILIKE $${index}`
    );

    params.push(
      `%${input.vendorName}%`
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
    FROM hms.asset_maintenance am
    JOIN hms.assets a
      ON a.id = am.asset_id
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
      am.*
    FROM hms.asset_maintenance am
    JOIN hms.assets a
      ON a.id = am.asset_id
    WHERE ${whereClause}
    ORDER BY
      am.scheduled_at DESC NULLS LAST,
      am.created_at DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<AssetMaintenanceRow>(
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