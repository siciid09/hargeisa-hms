import { query } from '@/lib/database';

import type {
  CreateProviderScheduleDTO,
  UpdateProviderScheduleDTO,
} from './provider-schedule.types';

import type {
  ProviderScheduleRow,
} from './provider-schedule.mapper';

export interface ProviderScheduleSearchResult {
  rows: ProviderScheduleRow[];
  total: number;
}

export async function createProviderSchedule(
  data: CreateProviderScheduleDTO,
  organizationId: string
): Promise<ProviderScheduleRow> {
  const sql = `
    INSERT INTO hms.provider_schedules (
      staff_id,
      department_id,
      location_id,
      weekday,
      starts_time,
      ends_time,
      effective_from,
      effective_to,
      slot_minutes,
      active,
      metadata
    )
    SELECT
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
      $11
    WHERE EXISTS (
      SELECT 1
      FROM hms.staff s
      WHERE
        s.id = $1
        AND s.organization_id = $12
    )
    RETURNING
      id,
      staff_id,
      department_id,
      location_id,
      weekday,
      starts_time,
      ends_time,
      effective_from,
      effective_to,
      slot_minutes,
      active,
      metadata;
  `;

  const result =
    await query<ProviderScheduleRow>(
      sql,
      [
        data.staffId,
        data.departmentId ?? null,
        data.locationId ?? null,
        data.weekday ?? null,
        data.startsTime ?? null,
        data.endsTime ?? null,
        data.effectiveFrom ?? null,
        data.effectiveTo ?? null,
        data.slotMinutes ?? null,
        data.active ?? true,
        data.metadata ?? {},
        organizationId,
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'Staff member was not found in the authenticated organization.'
    );
  }

  return result.rows[0];
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{
      "?column?": number;
    }>(
      sql,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function departmentBelongsToStaffOrganization(
  departmentId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.departments d
    INNER JOIN hms.facilities f
      ON f.id = d.facility_id
    WHERE
      d.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{
      "?column?": number;
    }>(
      sql,
      [
        departmentId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToStaffOrganization(
  locationId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations l
    INNER JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE
      l.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{
      "?column?": number;
    }>(
      sql,
      [
        locationId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findProviderScheduleById(
  scheduleId: string,
  organizationId: string
): Promise<ProviderScheduleRow | null> {
  const sql = `
    SELECT
      ps.id,
      ps.staff_id,
      ps.department_id,
      ps.location_id,
      ps.weekday,
      ps.starts_time,
      ps.ends_time,
      ps.effective_from,
      ps.effective_to,
      ps.slot_minutes,
      ps.active,
      ps.metadata
    FROM hms.provider_schedules ps
    INNER JOIN hms.staff s
      ON s.id = ps.staff_id
    WHERE
      ps.id = $1
      AND s.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<ProviderScheduleRow>(
      sql,
      [
        scheduleId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchProviderSchedules(
  organizationId: string,
  staffId?: string,
  departmentId?: string,
  locationId?: string,
  weekday?: number,
  active?: boolean,
  effectiveFrom?: string,
  effectiveTo?: string,
  limit: number = 20,
  offset: number = 0
): Promise<ProviderScheduleSearchResult> {
  const sql = `
    SELECT
      ps.id,
      ps.staff_id,
      ps.department_id,
      ps.location_id,
      ps.weekday,
      ps.starts_time,
      ps.ends_time,
      ps.effective_from,
      ps.effective_to,
      ps.slot_minutes,
      ps.active,
      ps.metadata,
      COUNT(*) OVER() AS total_count
    FROM hms.provider_schedules ps
    INNER JOIN hms.staff s
      ON s.id = ps.staff_id
    WHERE
      s.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR ps.staff_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR ps.department_id = $3::uuid
      )

      AND (
        $4::uuid IS NULL
        OR ps.location_id = $4::uuid
      )

      AND (
        $5::integer IS NULL
        OR ps.weekday = $5::integer
      )

      AND (
        $6::boolean IS NULL
        OR ps.active = $6::boolean
      )

      AND (
        $7::date IS NULL
        OR ps.effective_from >= $7::date
      )

      AND (
        $8::date IS NULL
        OR ps.effective_to <= $8::date
      )

    ORDER BY
      ps.weekday ASC NULLS LAST,
      ps.starts_time ASC NULLS LAST,
      s.created_at DESC NULLS LAST

    LIMIT $9
    OFFSET $10;
  `;

  const result =
    await query<
      ProviderScheduleRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        staffId ?? null,
        departmentId ?? null,
        locationId ?? null,
        weekday ?? null,
        active ?? null,
        effectiveFrom ?? null,
        effectiveTo ?? null,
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

export async function updateProviderSchedule(
  scheduleId: string,
  organizationId: string,
  data: UpdateProviderScheduleDTO
): Promise<ProviderScheduleRow | null> {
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
    data.weekday !== undefined
  ) {
    fields.push(
      `weekday = $${parameterIndex}`
    );
    values.push(
      data.weekday
    );
    parameterIndex++;
  }

  if (
    data.startsTime !== undefined
  ) {
    fields.push(
      `starts_time = $${parameterIndex}`
    );
    values.push(
      data.startsTime
    );
    parameterIndex++;
  }

  if (
    data.endsTime !== undefined
  ) {
    fields.push(
      `ends_time = $${parameterIndex}`
    );
    values.push(
      data.endsTime
    );
    parameterIndex++;
  }

  if (
    data.effectiveFrom !== undefined
  ) {
    fields.push(
      `effective_from = $${parameterIndex}`
    );
    values.push(
      data.effectiveFrom
    );
    parameterIndex++;
  }

  if (
    data.effectiveTo !== undefined
  ) {
    fields.push(
      `effective_to = $${parameterIndex}`
    );
    values.push(
      data.effectiveTo
    );
    parameterIndex++;
  }

  if (
    data.slotMinutes !== undefined
  ) {
    fields.push(
      `slot_minutes = $${parameterIndex}`
    );
    values.push(
      data.slotMinutes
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
    data.metadata !== undefined
  ) {
    fields.push(
      `metadata = $${parameterIndex}`
    );
    values.push(
      data.metadata
    );
    parameterIndex++;
  }

  if (fields.length === 0) {
    return findProviderScheduleById(
      scheduleId,
      organizationId
    );
  }

  const scheduleIdParameter =
    parameterIndex;

  values.push(scheduleId);
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(organizationId);

  const sql = `
    UPDATE hms.provider_schedules ps
    SET
      ${fields.join(', ')}
    FROM hms.staff s
    WHERE
      ps.id = $${scheduleIdParameter}
      AND ps.staff_id = s.id
      AND s.organization_id = $${organizationIdParameter}
    RETURNING
      ps.id,
      ps.staff_id,
      ps.department_id,
      ps.location_id,
      ps.weekday,
      ps.starts_time,
      ps.ends_time,
      ps.effective_from,
      ps.effective_to,
      ps.slot_minutes,
      ps.active,
      ps.metadata;
  `;

  const result =
    await query<ProviderScheduleRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}
