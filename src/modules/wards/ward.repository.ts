import {
  query,
} from '@/lib/database';

import type {
  CreateWardDTO,
  UpdateWardDTO,
} from './ward.types';

import type {
  WardRow,
} from './ward.mapper';

export interface WardSearchResult {
  rows: Array<
    WardRow & {
      total_count: string | number;
    }
  >;
  total: number;
}

export async function facilityBelongsToOrganization(
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.facilities
        WHERE id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function departmentBelongsToFacility(
  departmentId: string,
  facilityId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.departments
        WHERE id = $1
          AND facility_id = $2
        LIMIT 1;
      `,
      [
        departmentId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToFacility(
  locationId: string,
  facilityId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.locations
        WHERE id = $1
          AND facility_id = $2
        LIMIT 1;
      `,
      [
        locationId,
        facilityId,
      ]
    );

  return result.rows.length > 0;
}

export async function createWard(
  data: CreateWardDTO
): Promise<WardRow> {
  const result =
    await query<WardRow>(
      `
        INSERT INTO hms.wards (
          facility_id,
          department_id,
          location_id,
          code,
          name,
          ward_type,
          sex_restriction,
          active
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5,
          $6,
          $7,
          $8
        )
        RETURNING
          id,
          facility_id,
          department_id,
          location_id,
          code,
          name,
          ward_type,
          sex_restriction,
          active;
      `,
      [
        data.facilityId,
        data.departmentId ?? null,
        data.locationId ?? null,
        data.code,
        data.name,
        data.wardType ?? null,
        data.sexRestriction ?? null,
        data.active ?? true,
      ]
    );

  return result.rows[0];
}

export async function findWardById(
  organizationId: string,
  wardId: string
): Promise<WardRow | null> {
  const result =
    await query<WardRow>(
      `
        SELECT
          w.id,
          w.facility_id,
          w.department_id,
          w.location_id,
          w.code,
          w.name,
          w.ward_type,
          w.sex_restriction,
          w.active
        FROM hms.wards w
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id
        WHERE w.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        wardId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchWards(
  organizationId: string,
  options: {
    facilityId?: string;
    departmentId?: string;
    locationId?: string;
    code?: string;
    name?: string;
    wardType?: string;
    sexRestriction?: string;
    active?: boolean;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<WardSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE f.organization_id = $1
  `;

  const addCondition = (
    sql: string,
    value: unknown
  ) => {
    where += `
      AND ${sql.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (options.facilityId) {
    addCondition(
      `w.facility_id = $INDEX`,
      options.facilityId
    );
  }

  if (options.departmentId) {
    addCondition(
      `w.department_id = $INDEX`,
      options.departmentId
    );
  }

  if (options.locationId) {
    addCondition(
      `w.location_id = $INDEX`,
      options.locationId
    );
  }

  if (options.code) {
    addCondition(
      `w.code = $INDEX`,
      options.code
    );
  }

  if (options.name) {
    addCondition(
      `w.name ILIKE $INDEX`,
      `%${options.name}%`
    );
  }

  if (options.wardType) {
    addCondition(
      `w.ward_type = $INDEX`,
      options.wardType
    );
  }

  if (options.sexRestriction) {
    addCondition(
      `w.sex_restriction = $INDEX`,
      options.sexRestriction
    );
  }

  if (
    options.active !==
    undefined
  ) {
    addCondition(
      `w.active = $INDEX`,
      options.active
    );
  }

  if (options.q) {
    where += `
      AND (
        w.code ILIKE $${index}
        OR w.name ILIKE $${index}
        OR w.ward_type ILIKE $${index}
        OR w.sex_restriction ILIKE $${index}
      )
    `;

    values.push(
      `%${options.q}%`
    );

    index++;
  }

  const limitIndex =
    index;

  const offsetIndex =
    index + 1;

  values.push(
    options.limit,
    options.offset
  );

  const result =
    await query<
      WardRow & {
        total_count: string | number;
      }
    >(
      `
        SELECT
          w.id,
          w.facility_id,
          w.department_id,
          w.location_id,
          w.code,
          w.name,
          w.ward_type,
          w.sex_restriction,
          w.active,
          COUNT(*) OVER() AS total_count

        FROM hms.wards w

        INNER JOIN hms.facilities f
          ON f.id = w.facility_id

        ${where}

        ORDER BY
          w.name ASC,
          w.code ASC,
          w.id ASC

        LIMIT $${limitIndex}
        OFFSET $${offsetIndex};
      `,
      values
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows:
      result.rows,
    total,
  };
}

export async function updateWard(
  organizationId: string,
  wardId: string,
  data: UpdateWardDTO
): Promise<WardRow | null> {
  const fieldMap: Record<
    string,
    string
  > = {
    facilityId:
      'facility_id',

    departmentId:
      'department_id',

    locationId:
      'location_id',

    code:
      'code',

    name:
      'name',

    wardType:
      'ward_type',

    sexRestriction:
      'sex_restriction',

    active:
      'active',
  };

  const values: unknown[] = [];

  const setClauses: string[] = [];

  let index = 1;

  for (
    const [key, value]
    of Object.entries(data)
  ) {
    if (
      value === undefined
    ) {
      continue;
    }

    const column =
      fieldMap[key];

    if (!column) {
      continue;
    }

    setClauses.push(
      `${column} = $${index}`
    );

    values.push(value);
    index++;
  }

  if (
    setClauses.length === 0
  ) {
    return findWardById(
      organizationId,
      wardId
    );
  }

  const wardIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    wardId,
    organizationId
  );

  const result =
    await query<WardRow>(
      `
        UPDATE hms.wards w

        SET
          ${setClauses.join(', ')}

        FROM hms.facilities f

        WHERE
          w.id = $${wardIndex}
          AND w.facility_id = f.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          w.id,
          w.facility_id,
          w.department_id,
          w.location_id,
          w.code,
          w.name,
          w.ward_type,
          w.sex_restriction,
          w.active;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteWard(
  organizationId: string,
  wardId: string
): Promise<WardRow | null> {
  const result =
    await query<WardRow>(
      `
        DELETE FROM hms.wards w

        USING hms.facilities f

        WHERE
          w.id = $1
          AND w.facility_id = f.id
          AND f.organization_id = $2

        RETURNING
          w.id,
          w.facility_id,
          w.department_id,
          w.location_id,
          w.code,
          w.name,
          w.ward_type,
          w.sex_restriction,
          w.active;
      `,
      [
        wardId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}