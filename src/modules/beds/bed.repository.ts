import {
  query,
} from '@/lib/database';

import type {
  CreateBedDTO,
  UpdateBedDTO,
} from './bed.types';

import type {
  BedRow,
} from './bed.mapper';

export interface BedSearchResult {
  rows: Array<
    BedRow & {
      total_count: string | number;
    }
  >;
  total: number;
}

export async function wardBelongsToOrganization(
  wardId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT w.id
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

  return result.rows.length > 0;
}

export async function roomBelongsToWard(
  roomId: string,
  wardId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT r.id
        FROM hms.rooms r
        INNER JOIN hms.wards w
          ON w.id = r.ward_id
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id
        WHERE r.id = $1
          AND r.ward_id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        roomId,
        wardId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function roomBelongsToOrganization(
  roomId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT r.id
        FROM hms.rooms r
        INNER JOIN hms.wards w
          ON w.id = r.ward_id
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id
        WHERE r.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        roomId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToWardFacility(
  locationId: string,
  wardId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT l.id
        FROM hms.locations l
        INNER JOIN hms.wards w
          ON w.facility_id = l.facility_id
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id
        WHERE l.id = $1
          AND w.id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        locationId,
        wardId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function createBed(
  data: CreateBedDTO
): Promise<BedRow> {
  const result =
    await query<BedRow>(
      `
        INSERT INTO hms.beds (
          ward_id,
          room_id,
          location_id,
          bed_number,
          bed_type,
          operational_status,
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
          $8
        )
        RETURNING
          id,
          ward_id,
          room_id,
          location_id,
          bed_number,
          bed_type,
          operational_status,
          active,
          metadata;
      `,
      [
        data.wardId,
        data.roomId ?? null,
        data.locationId ?? null,
        data.bedNumber,
        data.bedType ?? null,
        data.operationalStatus ??
          'available',
        data.active ?? true,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function findBedById(
  organizationId: string,
  bedId: string
): Promise<BedRow | null> {
  const result =
    await query<BedRow>(
      `
        SELECT
          b.id,
          b.ward_id,
          b.room_id,
          b.location_id,
          b.bed_number,
          b.bed_type,
          b.operational_status,
          b.active,
          b.metadata
        FROM hms.beds b
        INNER JOIN hms.wards w
          ON w.id = b.ward_id
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id
        WHERE b.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        bedId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchBeds(
  organizationId: string,
  options: {
    facilityId?: string;
    wardId?: string;
    roomId?: string;
    locationId?: string;
    bedNumber?: string;
    bedType?: string;
    operationalStatus?: string;
    active?: boolean;
    availableOnly?: boolean;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<BedSearchResult> {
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
    addCondition('f.id = $INDEX', options.facilityId);
  }

  if (options.wardId) {
    addCondition(
      `b.ward_id = $INDEX`,
      options.wardId
    );
  }

  if (options.roomId) {
    addCondition(
      `b.room_id = $INDEX`,
      options.roomId
    );
  }

  if (options.locationId) {
    addCondition(
      `b.location_id = $INDEX`,
      options.locationId
    );
  }

  if (options.bedNumber) {
    addCondition(
      `b.bed_number = $INDEX`,
      options.bedNumber
    );
  }

  if (options.bedType) {
    addCondition(
      `b.bed_type = $INDEX`,
      options.bedType
    );
  }

  if (options.operationalStatus) {
    addCondition(
      `b.operational_status = $INDEX`,
      options.operationalStatus
    );
  }

  if (
    options.active !==
    undefined
  ) {
    addCondition(
      `b.active = $INDEX`,
      options.active
    );
  }

  if (options.availableOnly) {
    where += `
      AND b.active = TRUE
      AND b.operational_status = 'available'
      AND NOT EXISTS (
        SELECT 1 FROM hms.bed_assignments occupied
        WHERE occupied.bed_id = b.id
          AND occupied.status = 'active'
          AND occupied.ends_at IS NULL
      )
    `;
  }

  if (options.q) {
    where += `
      AND (
        b.bed_number ILIKE $${index}
        OR b.bed_type ILIKE $${index}
        OR b.operational_status ILIKE $${index}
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
      BedRow & {
        total_count: string | number;
      }
    >(
      `
        SELECT
          b.id,
          b.ward_id,
          b.room_id,
          b.location_id,
          COALESCE(b.location_id, w.location_id) AS effective_location_id,
          b.bed_number,
          b.bed_type,
          b.operational_status,
          b.active,
          b.metadata,
          f.id AS facility_id,
          f.name AS facility_name,
          w.name AS ward_name,
          r.room_number,
          l.name AS location_name,
          COUNT(*) OVER() AS total_count

        FROM hms.beds b

        INNER JOIN hms.wards w
          ON w.id = b.ward_id

        INNER JOIN hms.facilities f
          ON f.id = w.facility_id
        LEFT JOIN hms.rooms r ON r.id = b.room_id
        LEFT JOIN hms.locations l ON l.id = COALESCE(b.location_id, w.location_id)

        ${where}

        ORDER BY
          b.bed_number ASC,
          b.id ASC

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

export async function updateBed(
  organizationId: string,
  bedId: string,
  data: UpdateBedDTO
): Promise<BedRow | null> {
  const fieldMap: Record<
    string,
    string
  > = {
    wardId:
      'ward_id',

    roomId:
      'room_id',

    locationId:
      'location_id',

    bedNumber:
      'bed_number',

    bedType:
      'bed_type',

    operationalStatus:
      'operational_status',

    active:
      'active',

    metadata:
      'metadata',
  };

  const setClauses: string[] = [];
  const values: unknown[] = [];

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
    return findBedById(
      organizationId,
      bedId
    );
  }

  const bedIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    bedId,
    organizationId
  );

  const result =
    await query<BedRow>(
      `
        UPDATE hms.beds b

        SET
          ${setClauses.join(', ')}

        FROM hms.wards w
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id

        WHERE
          b.id = $${bedIndex}
          AND b.ward_id = w.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          b.id,
          b.ward_id,
          b.room_id,
          b.location_id,
          b.bed_number,
          b.bed_type,
          b.operational_status,
          b.active,
          b.metadata;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteBed(
  organizationId: string,
  bedId: string
): Promise<BedRow | null> {
  const result =
    await query<BedRow>(
      `
        DELETE FROM hms.beds b

        USING hms.wards w
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id

        WHERE
          b.id = $1
          AND b.ward_id = w.id
          AND f.organization_id = $2

        RETURNING
          b.id,
          b.ward_id,
          b.room_id,
          b.location_id,
          b.bed_number,
          b.bed_type,
          b.operational_status,
          b.active,
          b.metadata;
      `,
      [
        bedId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}
