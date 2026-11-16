import { query } from '@/lib/database';

import type {
  BloodUnitRow,
} from './blood-unit.types';

import type {
  CreateBloodUnitInput,
  SearchBloodUnitsInput,
  UpdateBloodUnitInput,
} from './blood-unit.validation';

/**
 * ============================================================
 * RELATIONSHIP / ORGANIZATION CHECKS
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
    await query<{ exists: number }>(
      sql,
      [
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function donationBelongsToOrganization(
  donationId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_donations bd
    JOIN hms.blood_donors donor
      ON donor.id = bd.donor_id
    JOIN hms.facilities f
      ON f.id = bd.facility_id
    WHERE bd.id = $1
      AND donor.organization_id = $2
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        donationId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function donationMatchesFacility(
  donationId: string,
  facilityId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.blood_donations
    WHERE id = $1
      AND facility_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        donationId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

export async function storageLocationBelongsToFacility(
  storageLocationId: string,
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
    await query<{ exists: number }>(
      sql,
      [
        storageLocationId,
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

export async function findBloodUnitById(
  organizationId: string,
  bloodUnitId: string
): Promise<BloodUnitRow | null> {
  const sql = `
    SELECT
      bu.*
    FROM hms.blood_units bu
    JOIN hms.facilities f
      ON f.id = bu.facility_id
    WHERE bu.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<BloodUnitRow>(
      sql,
      [
        bloodUnitId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findBloodUnitByUnitNumber(
  organizationId: string,
  facilityId: string,
  unitNumber: string
): Promise<BloodUnitRow | null> {
  const sql = `
    SELECT
      bu.*
    FROM hms.blood_units bu
    JOIN hms.facilities f
      ON f.id = bu.facility_id
    WHERE f.organization_id = $1
      AND bu.facility_id = $2
      AND bu.unit_number = $3
    LIMIT 1;
  `;

  const result =
    await query<BloodUnitRow>(
      sql,
      [
        organizationId,
        facilityId,
        unitNumber,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodUnit(
  organizationId: string,
  data: CreateBloodUnitInput
): Promise<BloodUnitRow> {
  const sql = `
    INSERT INTO hms.blood_units (
      donation_id,
      facility_id,
      unit_number,
      component_type,
      blood_group,
      rhesus_factor,
      volume_ml,
      collected_at,
      expires_at,
      storage_location_id,
      status,
      quarantine_reason,
      metadata
    )
    SELECT
      $1,
      f.id,
      $3,
      $4,
      $5,
      $6,
      $7,
      $8,
      $9,
      $10,
      COALESCE($11, 'available'),
      $12,
      COALESCE(
        $13::jsonb,
        '{}'::jsonb
      )
    FROM hms.facilities f
    WHERE f.id = $2
      AND f.organization_id = $14
    RETURNING *;
  `;

  const result =
    await query<BloodUnitRow>(
      sql,
      [
        data.donationId ?? null,
        data.facilityId,
        data.unitNumber,
        data.componentType,
        data.bloodGroup ?? null,
        data.rhesusFactor ?? null,
        data.volumeMl ?? null,
        data.collectedAt ?? null,
        data.expiresAt ?? null,
        data.storageLocationId ?? null,
        data.status ?? null,
        data.quarantineReason ?? null,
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

export async function updateBloodUnit(
  organizationId: string,
  bloodUnitId: string,
  data: UpdateBloodUnitInput
): Promise<BloodUnitRow | null> {
  const sql = `
    UPDATE hms.blood_units bu
    SET
      donation_id =
        CASE
          WHEN $3::boolean
            THEN $4::uuid
          ELSE bu.donation_id
        END,

      facility_id =
        COALESCE(
          $5,
          bu.facility_id
        ),

      unit_number =
        COALESCE(
          $6,
          bu.unit_number
        ),

      component_type =
        COALESCE(
          $7,
          bu.component_type
        ),

      blood_group =
        CASE
          WHEN $8::boolean
            THEN $9::text
          ELSE bu.blood_group
        END,

      rhesus_factor =
        CASE
          WHEN $10::boolean
            THEN $11::text
          ELSE bu.rhesus_factor
        END,

      volume_ml =
        CASE
          WHEN $12::boolean
            THEN $13::numeric
          ELSE bu.volume_ml
        END,

      collected_at =
        CASE
          WHEN $14::boolean
            THEN $15::timestamptz
          ELSE bu.collected_at
        END,

      expires_at =
        CASE
          WHEN $16::boolean
            THEN $17::timestamptz
          ELSE bu.expires_at
        END,

      storage_location_id =
        CASE
          WHEN $18::boolean
            THEN $19::uuid
          ELSE bu.storage_location_id
        END,

      status =
        COALESCE(
          $20,
          bu.status
        ),

      quarantine_reason =
        CASE
          WHEN $21::boolean
            THEN $22::text
          ELSE bu.quarantine_reason
        END,

      metadata =
        CASE
          WHEN $23::boolean
            THEN COALESCE(
              $24::jsonb,
              '{}'::jsonb
            )
          ELSE bu.metadata
        END

    FROM hms.facilities f

    WHERE bu.id = $1
      AND f.id = bu.facility_id
      AND f.organization_id = $2

    RETURNING bu.*;
  `;

  const result =
    await query<BloodUnitRow>(
      sql,
      [
        bloodUnitId,
        organizationId,

        data.donationId !==
          undefined,
        data.donationId ?? null,

        data.facilityId ?? null,

        data.unitNumber ?? null,

        data.componentType ?? null,

        data.bloodGroup !==
          undefined,
        data.bloodGroup ?? null,

        data.rhesusFactor !==
          undefined,
        data.rhesusFactor ?? null,

        data.volumeMl !==
          undefined,
        data.volumeMl ?? null,

        data.collectedAt !==
          undefined,
        data.collectedAt ?? null,

        data.expiresAt !==
          undefined,
        data.expiresAt ?? null,

        data.storageLocationId !==
          undefined,
        data.storageLocationId ??
          null,

        data.status ?? null,

        data.quarantineReason !==
          undefined,
        data.quarantineReason ??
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

export async function searchBloodUnits(
  organizationId: string,
  input: SearchBloodUnitsInput
): Promise<{
  items: BloodUnitRow[];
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

  if (input.donationId) {
    where.push(
      `bu.donation_id = $${index}`
    );

    params.push(
      input.donationId
    );

    index += 1;
  }

  if (input.facilityId) {
    where.push(
      `bu.facility_id = $${index}`
    );

    params.push(
      input.facilityId
    );

    index += 1;
  }

  if (input.unitNumber) {
    where.push(
      `bu.unit_number ILIKE $${index}`
    );

    params.push(
      `%${input.unitNumber}%`
    );

    index += 1;
  }

  if (input.componentType) {
    where.push(
      `bu.component_type ILIKE $${index}`
    );

    params.push(
      `%${input.componentType}%`
    );

    index += 1;
  }

  if (input.bloodGroup) {
    where.push(
      `bu.blood_group ILIKE $${index}`
    );

    params.push(
      `%${input.bloodGroup}%`
    );

    index += 1;
  }

  if (input.rhesusFactor) {
    where.push(
      `bu.rhesus_factor ILIKE $${index}`
    );

    params.push(
      `%${input.rhesusFactor}%`
    );

    index += 1;
  }

  if (
    input.storageLocationId
  ) {
    where.push(
      `bu.storage_location_id = $${index}`
    );

    params.push(
      input.storageLocationId
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `bu.status = $${index}`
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
    FROM hms.blood_units bu
    JOIN hms.facilities f
      ON f.id = bu.facility_id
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
      bu.*
    FROM hms.blood_units bu
    JOIN hms.facilities f
      ON f.id = bu.facility_id
    WHERE ${whereClause}
    ORDER BY
      bu.collected_at DESC NULLS LAST,
      bu.unit_number ASC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<BloodUnitRow>(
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