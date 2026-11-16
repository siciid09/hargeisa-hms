import { query } from '@/lib/database';

import type {
  CreateEncounterLocationDTO,
  UpdateEncounterLocationDTO,
} from './encounter-location.types';

import type {
  EncounterLocationRow,
} from './encounter-location.mapper';

export interface EncounterLocationSearchResult {
  rows: EncounterLocationRow[];
  total: number;
}

export interface EncounterLocationScopeRow {
  encounter_id: string;
  patient_id: string;
  location_id: string;
  facility_id: string;
  department_id: string | null;
  organization_id: string;
}

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      e.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        encounterId,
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
    INNER JOIN hms.facilities f
      ON f.id = l.facility_id
    WHERE
      l.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        locationId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function locationBelongsToEncounterFacility(
  locationId: string,
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.locations l
    INNER JOIN hms.encounters e
      ON e.facility_id = l.facility_id
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      l.id = $1
      AND e.id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        locationId,
        encounterId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findEncounterLocationById(
  encounterLocationId: string,
  organizationId: string
): Promise<EncounterLocationRow | null> {
  const sql = `
    SELECT
      el.id,
      el.encounter_id,
      el.location_id,
      el.status,
      el.starts_at,
      el.ends_at
    FROM hms.encounter_locations el
    INNER JOIN hms.encounters e
      ON e.id = el.encounter_id
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      el.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<EncounterLocationRow>(
      sql,
      [
        encounterLocationId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findEncounterLocationScope(
  encounterLocationId: string,
  organizationId: string
): Promise<EncounterLocationScopeRow | null> {
  const sql = `
    SELECT
      el.encounter_id,
      el.location_id,
      e.patient_id,
      e.facility_id,
      e.department_id,
      f.organization_id
    FROM hms.encounter_locations el
    INNER JOIN hms.encounters e
      ON e.id = el.encounter_id
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      el.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<EncounterLocationScopeRow>(
      sql,
      [
        encounterLocationId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createEncounterLocation(
  data: CreateEncounterLocationDTO
): Promise<EncounterLocationRow> {
  const sql = `
    INSERT INTO hms.encounter_locations (
      encounter_id,
      location_id,
      status,
      starts_at,
      ends_at
    )
    VALUES (
      $1,
      $2,
      $3,
      COALESCE($4::timestamptz, now()),
      $5
    )
    RETURNING
      id,
      encounter_id,
      location_id,
      status,
      starts_at,
      ends_at;
  `;

  const result =
    await query<EncounterLocationRow>(
      sql,
      [
        data.encounterId,
        data.locationId,
        data.status ?? null,
        data.startsAt ?? null,
        data.endsAt ?? null,
      ]
    );

  return result.rows[0];
}

export async function searchEncounterLocations(
  organizationId: string,
  options: {
    encounterId?: string;
    locationId?: string;
    status?: string;
    startsFrom?: string;
    startsTo?: string;
    limit: number;
    offset: number;
  }
): Promise<EncounterLocationSearchResult> {
  const sql = `
    SELECT
      el.id,
      el.encounter_id,
      el.location_id,
      el.status,
      el.starts_at,
      el.ends_at,
      COUNT(*) OVER() AS total_count
    FROM hms.encounter_locations el
    INNER JOIN hms.encounters e
      ON e.id = el.encounter_id
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      f.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR el.encounter_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR el.location_id = $3::uuid
      )

      AND (
        $4::text IS NULL
        OR el.status = $4
      )

      AND (
        $5::timestamptz IS NULL
        OR el.starts_at >= $5::timestamptz
      )

      AND (
        $6::timestamptz IS NULL
        OR el.starts_at <= $6::timestamptz
      )

    ORDER BY
      el.starts_at DESC,
      el.id DESC

    LIMIT $7
    OFFSET $8;
  `;

  const result =
    await query<
      EncounterLocationRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.encounterId ?? null,
        options.locationId ?? null,
        options.status ?? null,
        options.startsFrom ?? null,
        options.startsTo ?? null,
        options.limit,
        options.offset,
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

export async function updateEncounterLocation(
  encounterLocationId: string,
  organizationId: string,
  data: UpdateEncounterLocationDTO
): Promise<EncounterLocationRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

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
    data.status !== undefined
  ) {
    fields.push(
      `status = $${parameterIndex}`
    );
    values.push(
      data.status
    );
    parameterIndex++;
  }

  if (
    data.startsAt !== undefined
  ) {
    fields.push(
      `starts_at = $${parameterIndex}`
    );
    values.push(
      data.startsAt
    );
    parameterIndex++;
  }

  if (
    data.endsAt !== undefined
  ) {
    fields.push(
      `ends_at = $${parameterIndex}`
    );
    values.push(
      data.endsAt
    );
    parameterIndex++;
  }

  if (fields.length === 0) {
    return findEncounterLocationById(
      encounterLocationId,
      organizationId
    );
  }

  const encounterLocationIdParameter =
    parameterIndex;

  values.push(
    encounterLocationId
  );
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(
    organizationId
  );

  const sql = `
    UPDATE hms.encounter_locations el
    SET
      ${fields.join(', ')}
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      el.id = $${encounterLocationIdParameter}
      AND el.encounter_id = e.id
      AND f.organization_id = $${organizationIdParameter}
    RETURNING
      el.id,
      el.encounter_id,
      el.location_id,
      el.status,
      el.starts_at,
      el.ends_at;
  `;

  const result =
    await query<EncounterLocationRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteEncounterLocation(encounterLocationId: string, organizationId: string): Promise<boolean> {
  const result = await query<{ id: string }>(`
    DELETE FROM hms.encounter_locations el
    USING hms.encounters e, hms.facilities f
    WHERE el.id = $1 AND el.encounter_id = e.id AND e.facility_id = f.id
      AND f.organization_id = $2
    RETURNING el.id
  `, [encounterLocationId, organizationId]);
  return result.rows.length > 0;
}
