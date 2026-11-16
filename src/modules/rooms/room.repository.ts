import {
  query,
} from '@/lib/database';

import type {
  CreateRoomDTO,
  UpdateRoomDTO,
} from './room.types';

import type {
  RoomRow,
} from './room.mapper';

export interface RoomSearchResult {
  rows: Array<
    RoomRow & {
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

export async function createRoom(
  data: CreateRoomDTO
): Promise<RoomRow> {
  const result =
    await query<RoomRow>(
      `
        INSERT INTO hms.rooms (
          ward_id,
          location_id,
          room_number,
          room_type,
          active
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5
        )
        RETURNING
          id,
          ward_id,
          location_id,
          room_number,
          room_type,
          active;
      `,
      [
        data.wardId,
        data.locationId ?? null,
        data.roomNumber,
        data.roomType ?? null,
        data.active ?? true,
      ]
    );

  return result.rows[0];
}

export async function findRoomById(
  organizationId: string,
  roomId: string
): Promise<RoomRow | null> {
  const result =
    await query<RoomRow>(
      `
        SELECT
          r.id,
          r.ward_id,
          r.location_id,
          r.room_number,
          r.room_type,
          r.active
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

  return result.rows[0] ?? null;
}

export async function searchRooms(
  organizationId: string,
  options: {
    wardId?: string;
    locationId?: string;
    roomNumber?: string;
    roomType?: string;
    active?: boolean;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<RoomSearchResult> {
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

  if (options.wardId) {
    addCondition(
      `r.ward_id = $INDEX`,
      options.wardId
    );
  }

  if (options.locationId) {
    addCondition(
      `r.location_id = $INDEX`,
      options.locationId
    );
  }

  if (options.roomNumber) {
    addCondition(
      `r.room_number = $INDEX`,
      options.roomNumber
    );
  }

  if (options.roomType) {
    addCondition(
      `r.room_type = $INDEX`,
      options.roomType
    );
  }

  if (
    options.active !==
    undefined
  ) {
    addCondition(
      `r.active = $INDEX`,
      options.active
    );
  }

  if (options.q) {
    where += `
      AND (
        r.room_number ILIKE $${index}
        OR r.room_type ILIKE $${index}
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
      RoomRow & {
        total_count: string | number;
      }
    >(
      `
        SELECT
          r.id,
          r.ward_id,
          r.location_id,
          r.room_number,
          r.room_type,
          r.active,
          COUNT(*) OVER() AS total_count

        FROM hms.rooms r

        INNER JOIN hms.wards w
          ON w.id = r.ward_id

        INNER JOIN hms.facilities f
          ON f.id = w.facility_id

        ${where}

        ORDER BY
          r.room_number ASC,
          r.id ASC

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

export async function updateRoom(
  organizationId: string,
  roomId: string,
  data: UpdateRoomDTO
): Promise<RoomRow | null> {
  const fieldMap: Record<
    string,
    string
  > = {
    wardId:
      'ward_id',

    locationId:
      'location_id',

    roomNumber:
      'room_number',

    roomType:
      'room_type',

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
    return findRoomById(
      organizationId,
      roomId
    );
  }

  const roomIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    roomId,
    organizationId
  );

  const result =
    await query<RoomRow>(
      `
        UPDATE hms.rooms r

        SET
          ${setClauses.join(', ')}

        FROM hms.wards w
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id

        WHERE
          r.id = $${roomIndex}
          AND r.ward_id = w.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          r.id,
          r.ward_id,
          r.location_id,
          r.room_number,
          r.room_type,
          r.active;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteRoom(
  organizationId: string,
  roomId: string
): Promise<RoomRow | null> {
  const result =
    await query<RoomRow>(
      `
        DELETE FROM hms.rooms r

        USING hms.wards w
        INNER JOIN hms.facilities f
          ON f.id = w.facility_id

        WHERE
          r.id = $1
          AND r.ward_id = w.id
          AND f.organization_id = $2

        RETURNING
          r.id,
          r.ward_id,
          r.location_id,
          r.room_number,
          r.room_type,
          r.active;
      `,
      [
        roomId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}