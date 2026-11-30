import { query } from '@/lib/database';

import type {
  CreateQueueDTO,
  UpdateQueueDTO,
} from './queue.types';

import type {
  QueueRow,
} from './queue.mapper';

export interface QueueSearchResult {
  rows: QueueRow[];
  total: number;
}

export async function facilityBelongsToOrganization(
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

export async function departmentBelongsToFacility(
  departmentId: string,
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments d
    INNER JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE
      d.id = $1
      AND d.facility_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        departmentId,
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToFacility(
  locationId: string,
  facilityId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations l
    INNER JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE
      l.id = $1
      AND l.facility_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        locationId,
        facilityId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function createQueue(
  data: CreateQueueDTO
): Promise<QueueRow> {
  const sql = `
    INSERT INTO hms.queues (
      facility_id,
      department_id,
      location_id,
      name,
      active,
      service_point
    )
    VALUES (
      $1,
      $2,
      $3,
      $4,
      $5,
      $6
    )
    RETURNING
      id,
      facility_id,
      department_id,
      location_id,
      name,
      active,
      service_point;
  `;

  const result =
    await query<QueueRow>(
      sql,
      [
        data.facilityId,
        data.departmentId ?? null,
        data.locationId ?? null,
        data.name,
        data.active ?? true,
        data.servicePoint ?? null,
      ]
    );

  return result.rows[0];
}

export async function findQueueById(
  queueId: string,
  organizationId: string
): Promise<QueueRow | null> {
  const sql = `
    SELECT
      q.id,
      q.facility_id,
      q.department_id,
      q.location_id,
      q.name,
      q.active,
      q.service_point,
      f.name AS facility_name,
      (SELECT d.name FROM hms.departments d WHERE d.id = q.department_id) AS department_name,
      (SELECT l.name FROM hms.locations l WHERE l.id = q.location_id) AS location_name
    FROM hms.queues q
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      q.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<QueueRow>(
      sql,
      [
        queueId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchQueues(
  organizationId: string,
  options: {
    facilityId?: string;
    departmentId?: string;
    locationId?: string;
    active?: boolean;
    servicePoint?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<QueueSearchResult> {
  const sql = `
    SELECT
      q.id,
      q.facility_id,
      q.department_id,
      q.location_id,
      q.name,
      q.active,
      q.service_point,
      f.name AS facility_name,
      (SELECT d.name FROM hms.departments d WHERE d.id = q.department_id) AS department_name,
      (SELECT l.name FROM hms.locations l WHERE l.id = q.location_id) AS location_name,
      COUNT(*) OVER() AS total_count
    FROM hms.queues q
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      f.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR q.facility_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR q.department_id = $3::uuid
      )

      AND (
        $4::uuid IS NULL
        OR q.location_id = $4::uuid
      )

      AND (
        $5::boolean IS NULL
        OR q.active = $5::boolean
      )

      AND (
        $6::text IS NULL
        OR q.name ILIKE '%' || $6 || '%'
      )

      AND (
        $9::text IS NULL
        OR q.service_point = $9::text
      )

    ORDER BY
      q.name ASC,
      q.id ASC

    LIMIT $7
    OFFSET $8;
  `;

  const result =
    await query<
      QueueRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.facilityId ?? null,
        options.departmentId ?? null,
        options.locationId ?? null,
        options.active ?? null,
        options.q ?? null,
        options.limit,
        options.offset,
        options.servicePoint ?? null,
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

export async function updateQueue(
  queueId: string,
  organizationId: string,
  data: UpdateQueueDTO
): Promise<QueueRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (
    data.facilityId !== undefined
  ) {
    fields.push(
      `facility_id = $${parameterIndex}`
    );
    values.push(
      data.facilityId
    );
    parameterIndex++;
  }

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
    data.locationId !== undefined
  ) {
    fields.push(
      `location_id = $${parameterIndex}`
    );
    values.push(
      data.locationId
    );
    parameterIndex++;
  }

  if (
    data.name !== undefined
  ) {
    fields.push(
      `name = $${parameterIndex}`
    );
    values.push(
      data.name
    );
    parameterIndex++;
  }

  if (
    data.active !== undefined
  ) {
    fields.push(
      `active = $${parameterIndex}`
    );
    values.push(
      data.active
    );
    parameterIndex++;
  }

  if (
    data.servicePoint !== undefined
  ) {
    fields.push(
      `service_point = $${parameterIndex}`
    );
    values.push(
      data.servicePoint
    );
    parameterIndex++;
  }

  if (fields.length === 0) {
    return findQueueById(
      queueId,
      organizationId
    );
  }

  const queueIdParameter =
    parameterIndex;

  values.push(queueId);
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(
    organizationId
  );

  const sql = `
    UPDATE hms.queues q
    SET
      ${fields.join(', ')}
    FROM hms.facilities f
    WHERE
      q.id = $${queueIdParameter}
      AND q.facility_id = f.id
      AND f.organization_id = $${organizationIdParameter}
    RETURNING
      q.id,
      q.facility_id,
      q.department_id,
      q.location_id,
      q.name,
      q.active,
      q.service_point,
      f.name AS facility_name,
      (SELECT d.name FROM hms.departments d WHERE d.id = q.department_id) AS department_name,
      (SELECT l.name FROM hms.locations l WHERE l.id = q.location_id) AS location_name;
  `;

  const result =
    await query<QueueRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}