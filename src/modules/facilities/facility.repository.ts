import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreateFacilityDTO,
  UpdateFacilityDTO,
} from './facility.types';

import type {
  FacilityRow,
} from './facility.mapper';

export interface FacilitySearchResult {
  rows: FacilityRow[];
  total: number;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createFacility(
  organizationId: string,
  authUserId: string,
  data: CreateFacilityDTO
): Promise<FacilityRow> {
  const sql = `
    INSERT INTO hms.facilities (
      organization_id,
      code,
      name,
      facility_type,
      phone,
      email,
      address_line1,
      address_line2,
      city,
      region,
      country_code,
      latitude,
      longitude,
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
      $10,
      $11,
      $12,
      $13,
      $14,
      $15
    )
    RETURNING
      id,
      organization_id,
      code,
      name,
      facility_type,
      phone,
      email,
      address_line1,
      address_line2,
      city,
      region,
      country_code,
      latitude,
      longitude,
      active,
      metadata,
      created_at,
      updated_at;
  `;

  return transaction(async (client) => {
    const result = await client.query<FacilityRow>(sql, [
        organizationId,
        data.code,
        data.name,
        data.facilityType ?? null,
        data.phone ?? null,
        data.email ?? null,
        data.addressLine1 ?? null,
        data.addressLine2 ?? null,
        data.city ?? null,
        data.region ?? null,
        data.countryCode ?? null,
        data.latitude ?? null,
        data.longitude ?? null,
        data.active ?? true,
        data.metadata ?? {},
    ]);
    const facility = result.rows[0];
    if (!facility) throw new Error('Facility record was not created.');
    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'FACILITY_CREATED',
      entityType: 'facilities',
      entityId: facility.id,
      newValues: { code: facility.code, name: facility.name, facilityType: facility.facility_type },
    });
    return facility;
  });
}

/**
 * ============================================================
 * FIND ONE
 * ============================================================
 */

export async function findFacilityById(
  facilityId: string,
  organizationId: string
): Promise<FacilityRow | null> {
  const sql = `
    SELECT
      id,
      organization_id,
      code,
      name,
      facility_type,
      phone,
      email,
      address_line1,
      address_line2,
      city,
      region,
      country_code,
      latitude,
      longitude,
      active,
      metadata,
      created_at,
      updated_at
    FROM hms.facilities
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<FacilityRow>(
      sql,
      [
        facilityId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchFacilities(
  organizationId: string,
  searchTerm?: string,
  facilityType?: string,
  active?: boolean,
  limit: number = 20,
  offset: number = 0
): Promise<FacilitySearchResult> {
  const sql = `
    SELECT
      id,
      organization_id,
      code,
      name,
      facility_type,
      phone,
      email,
      address_line1,
      address_line2,
      city,
      region,
      country_code,
      latitude,
      longitude,
      active,
      metadata,
      created_at,
      updated_at,
      COUNT(*) OVER() AS total_count
    FROM hms.facilities
    WHERE
      organization_id = $1

      AND (
        $2::text IS NULL
        OR code ILIKE '%' || $2 || '%'
        OR name ILIKE '%' || $2 || '%'
        OR facility_type ILIKE '%' || $2 || '%'
        OR city ILIKE '%' || $2 || '%'
        OR region ILIKE '%' || $2 || '%'
      )

      AND (
        $3::text IS NULL
        OR facility_type = $3
      )

      AND (
        $4::boolean IS NULL
        OR active = $4
      )

    ORDER BY
      name ASC,
      created_at DESC

    LIMIT $5
    OFFSET $6;
  `;

  const result =
    await query<
      FacilityRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        searchTerm ?? null,
        facilityType ?? null,
        active ?? null,
        limit,
        offset,
      ]
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows: result.rows.map(
      ({
        total_count: _totalCount,
        ...row
      }) => row
    ),
    total,
  };
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateFacility(
  facilityId: string,
  organizationId: string,
  authUserId: string,
  data: UpdateFacilityDTO
): Promise<FacilityRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (data.code !== undefined) {
    fields.push(
      `code = $${parameterIndex}`
    );
    values.push(data.code);
    parameterIndex++;
  }

  if (data.name !== undefined) {
    fields.push(
      `name = $${parameterIndex}`
    );
    values.push(data.name);
    parameterIndex++;
  }

  if (
    data.facilityType !== undefined
  ) {
    fields.push(
      `facility_type = $${parameterIndex}`
    );
    values.push(
      data.facilityType
    );
    parameterIndex++;
  }

  if (data.phone !== undefined) {
    fields.push(
      `phone = $${parameterIndex}`
    );
    values.push(data.phone);
    parameterIndex++;
  }

  if (data.email !== undefined) {
    fields.push(
      `email = $${parameterIndex}`
    );
    values.push(data.email);
    parameterIndex++;
  }

  if (
    data.addressLine1 !== undefined
  ) {
    fields.push(
      `address_line1 = $${parameterIndex}`
    );
    values.push(
      data.addressLine1
    );
    parameterIndex++;
  }

  if (
    data.addressLine2 !== undefined
  ) {
    fields.push(
      `address_line2 = $${parameterIndex}`
    );
    values.push(
      data.addressLine2
    );
    parameterIndex++;
  }

  if (data.city !== undefined) {
    fields.push(
      `city = $${parameterIndex}`
    );
    values.push(data.city);
    parameterIndex++;
  }

  if (data.region !== undefined) {
    fields.push(
      `region = $${parameterIndex}`
    );
    values.push(data.region);
    parameterIndex++;
  }

  if (
    data.countryCode !== undefined
  ) {
    fields.push(
      `country_code = $${parameterIndex}`
    );
    values.push(
      data.countryCode
    );
    parameterIndex++;
  }

  if (data.latitude !== undefined) {
    fields.push(
      `latitude = $${parameterIndex}`
    );
    values.push(data.latitude);
    parameterIndex++;
  }

  if (data.longitude !== undefined) {
    fields.push(
      `longitude = $${parameterIndex}`
    );
    values.push(data.longitude);
    parameterIndex++;
  }

  if (data.active !== undefined) {
    fields.push(
      `active = $${parameterIndex}`
    );
    values.push(data.active);
    parameterIndex++;
  }

  if (data.metadata !== undefined) {
    fields.push(
      `metadata = $${parameterIndex}`
    );
    values.push(data.metadata);
    parameterIndex++;
  }

  /**
   * No fields means nothing needs to be changed.
   */
  if (fields.length === 0) {
    return findFacilityById(
      facilityId,
      organizationId
    );
  }

  const facilityIdParameter =
    parameterIndex;

  values.push(facilityId);
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(organizationId);

  const sql = `
    UPDATE hms.facilities
    SET
      ${fields.join(', ')},
      updated_at = now()
    WHERE
      id = $${facilityIdParameter}
      AND organization_id = $${organizationIdParameter}
    RETURNING
      id,
      organization_id,
      code,
      name,
      facility_type,
      phone,
      email,
      address_line1,
      address_line2,
      city,
      region,
      country_code,
      latitude,
      longitude,
      active,
      metadata,
      created_at,
      updated_at;
  `;

  return transaction(async (client) => {
    const result = await client.query<FacilityRow>(sql, values);
    const facility = result.rows[0];
    if (!facility) return null;
    await writeAuditEvent(client, {
      organizationId,
      authUserId,
      action: 'FACILITY_UPDATED',
      entityType: 'facilities',
      entityId: facility.id,
      newValues: { changedFields: Object.keys(data) },
    });
    return facility;
  });
}
