import { query } from '@/lib/database';

import type {
  CreateLocationDTO,
  UpdateLocationDTO,
} from './location.types';

import type {
  LocationRow,
} from './location.mapper';

export interface LocationSearchResult {
  rows: LocationRow[];
  total: number;
}

export async function createLocation(
  data: CreateLocationDTO
): Promise<LocationRow> {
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
    VALUES (
      $1,
      $2,
      $3,
      $4,
      $5,
      $6,
      $7,
      $8,
      $9
    )
    RETURNING
      id,
      facility_id,
      department_id,
      parent_location_id,
      code,
      name,
      location_type,
      floor,
      active,
      metadata,
      created_at,
      updated_at;
  `;

  const result =
    await query<LocationRow>(
      sql,
      [
        data.facilityId,
        data.departmentId ?? null,
        data.parentLocationId ?? null,
        data.code ?? null,
        data.name,
        data.locationType,
        data.floor ?? null,
        data.active ?? true,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function findFacilityForOrganization(
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.facilities
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findDepartmentInFacility(
  departmentId: string,
  facilityId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments
    WHERE
      id = $1
      AND facility_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        departmentId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

export async function findParentLocationInFacility(
  parentLocationId: string,
  facilityId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations
    WHERE
      id = $1
      AND facility_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        parentLocationId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

export async function findLocationById(
  locationId: string,
  organizationId: string
): Promise<LocationRow | null> {
  const sql = `
    SELECT
      l.id,
      l.facility_id,
      l.department_id,
      l.parent_location_id,
      l.code,
      l.name,
      l.location_type,
      l.floor,
      l.active,
      l.metadata,
      l.created_at,
      l.updated_at
    FROM hms.locations l
    INNER JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE
      l.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<LocationRow>(
      sql,
      [
        locationId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchLocations(
  organizationId: string,
  facilityId?: string,
  departmentId?: string,
  parentLocationId?: string | null,
  locationType?: string,
  floor?: string,
  active?: boolean,
  searchTerm?: string,
  limit: number = 20,
  offset: number = 0
): Promise<LocationSearchResult> {
  const sql = `
    SELECT
      l.id,
      l.facility_id,
      l.department_id,
      l.parent_location_id,
      l.code,
      l.name,
      l.location_type,
      l.floor,
      l.active,
      l.metadata,
      l.created_at,
      l.updated_at,
      COUNT(*) OVER() AS total_count
    FROM hms.locations l
    INNER JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE
      f.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR l.facility_id = $2
      )

      AND (
        $3::uuid IS NULL
        OR l.department_id = $3
      )

      AND (
        $4::uuid IS NULL
        OR l.parent_location_id = $4
      )

      AND (
        $5::text IS NULL
        OR l.location_type = $5
      )

      AND (
        $6::text IS NULL
        OR l.floor = $6
      )

      AND (
        $7::boolean IS NULL
        OR l.active = $7
      )

      AND (
        $8::text IS NULL
        OR l.code ILIKE '%' || $8 || '%'
        OR l.name ILIKE '%' || $8 || '%'
        OR l.location_type ILIKE '%' || $8 || '%'
        OR l.floor ILIKE '%' || $8 || '%'
      )

    ORDER BY
      l.name ASC,
      l.created_at DESC

    LIMIT $9
    OFFSET $10;
  `;

  const result =
    await query<
      LocationRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        facilityId ?? null,
        departmentId ?? null,
        parentLocationId ?? null,
        locationType ?? null,
        floor ?? null,
        active ?? null,
        searchTerm ?? null,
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

export async function updateLocation(
  locationId: string,
  organizationId: string,
  data: UpdateLocationDTO
): Promise<LocationRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (
    data.departmentId !== undefined
  ) {
    fields.push(
      `department_id = $${parameterIndex}`
    );
    values.push(
      data.departmentId
    );
    parameterIndex++;
  }

  if (
    data.parentLocationId !== undefined
  ) {
    fields.push(
      `parent_location_id = $${parameterIndex}`
    );
    values.push(
      data.parentLocationId
    );
    parameterIndex++;
  }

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
    data.locationType !== undefined
  ) {
    fields.push(
      `location_type = $${parameterIndex}`
    );
    values.push(
      data.locationType
    );
    parameterIndex++;
  }

  if (data.floor !== undefined) {
    fields.push(
      `floor = $${parameterIndex}`
    );
    values.push(data.floor);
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

  if (fields.length === 0) {
    return findLocationById(
      locationId,
      organizationId
    );
  }

  const locationIdParameter =
    parameterIndex;

  values.push(locationId);
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(organizationId);

  const sql = `
    UPDATE hms.locations l
    SET
      ${fields.join(', ')},
      updated_at = now()
    FROM hms.facilities f
    WHERE
      l.id = $${locationIdParameter}
      AND l.facility_id = f.id
      AND f.organization_id = $${organizationIdParameter}
    RETURNING
      l.id,
      l.facility_id,
      l.department_id,
      l.parent_location_id,
      l.code,
      l.name,
      l.location_type,
      l.floor,
      l.active,
      l.metadata,
      l.created_at,
      l.updated_at;
  `;

  const result =
    await query<LocationRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}