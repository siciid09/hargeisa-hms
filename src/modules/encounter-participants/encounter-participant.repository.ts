import { query } from '@/lib/database';

import type {
  CreateEncounterParticipantDTO,
  UpdateEncounterParticipantDTO,
} from './encounter-participant.types';

import type {
  EncounterParticipantRow,
} from './encounter-participant.mapper';

export interface EncounterParticipantSearchResult {
  rows: EncounterParticipantRow[];
  total: number;
}

export interface EncounterParticipantScopeRow {
  encounter_id: string;
  patient_id: string;
  staff_id: string;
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

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff s
    WHERE
      s.id = $1
      AND s.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findEncounterParticipantById(
  participantId: string,
  organizationId: string
): Promise<EncounterParticipantRow | null> {
  const sql = `
    SELECT
      ep.id,
      ep.encounter_id,
      ep.staff_id,
      ep.participant_role,
      ep.starts_at,
      ep.ends_at,
      ep.is_primary
    FROM hms.encounter_participants ep
    INNER JOIN hms.encounters e
      ON e.id = ep.encounter_id
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      ep.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<EncounterParticipantRow>(
      sql,
      [
        participantId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findEncounterParticipantScope(
  participantId: string,
  organizationId: string
): Promise<EncounterParticipantScopeRow | null> {
  const sql = `
    SELECT
      ep.encounter_id,
      ep.staff_id,
      e.patient_id,
      e.facility_id,
      e.department_id,
      f.organization_id
    FROM hms.encounter_participants ep
    INNER JOIN hms.encounters e
      ON e.id = ep.encounter_id
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      ep.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<EncounterParticipantScopeRow>(
      sql,
      [
        participantId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createEncounterParticipant(
  data: CreateEncounterParticipantDTO
): Promise<EncounterParticipantRow> {
  const sql = `
    INSERT INTO hms.encounter_participants (
      encounter_id,
      staff_id,
      participant_role,
      starts_at,
      ends_at,
      is_primary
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
      encounter_id,
      staff_id,
      participant_role,
      starts_at,
      ends_at,
      is_primary;
  `;

  const result =
    await query<EncounterParticipantRow>(
      sql,
      [
        data.encounterId,
        data.staffId,
        data.participantRole,
        data.startsAt ?? null,
        data.endsAt ?? null,
        data.isPrimary ?? false,
      ]
    );

  return result.rows[0];
}

export async function searchEncounterParticipants(
  organizationId: string,
  options: {
    encounterId?: string;
    staffId?: string;
    participantRole?: string;
    isPrimary?: boolean;
    limit: number;
    offset: number;
  }
): Promise<EncounterParticipantSearchResult> {
  const sql = `
    SELECT
      ep.id,
      ep.encounter_id,
      ep.staff_id,
      ep.participant_role,
      ep.starts_at,
      ep.ends_at,
      ep.is_primary,
      COUNT(*) OVER() AS total_count
    FROM hms.encounter_participants ep
    INNER JOIN hms.encounters e
      ON e.id = ep.encounter_id
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      f.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR ep.encounter_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR ep.staff_id = $3::uuid
      )

      AND (
        $4::text IS NULL
        OR ep.participant_role ILIKE '%' || $4 || '%'
      )

      AND (
        $5::boolean IS NULL
        OR ep.is_primary = $5::boolean
      )

    ORDER BY
      ep.is_primary DESC,
      ep.starts_at ASC NULLS LAST,
      ep.id ASC

    LIMIT $6
    OFFSET $7;
  `;

  const result =
    await query<
      EncounterParticipantRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.encounterId ?? null,
        options.staffId ?? null,
        options.participantRole ?? null,
        options.isPrimary ?? null,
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

export async function updateEncounterParticipant(
  participantId: string,
  organizationId: string,
  data: UpdateEncounterParticipantDTO
): Promise<EncounterParticipantRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (
    data.staffId !== undefined
  ) {
    fields.push(
      `staff_id = $${parameterIndex}`
    );
    values.push(
      data.staffId
    );
    parameterIndex++;
  }

  if (
    data.participantRole !== undefined
  ) {
    fields.push(
      `participant_role = $${parameterIndex}`
    );
    values.push(
      data.participantRole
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

  if (
    data.isPrimary !== undefined
  ) {
    fields.push(
      `is_primary = $${parameterIndex}`
    );
    values.push(
      data.isPrimary
    );
    parameterIndex++;
  }

  if (fields.length === 0) {
    return findEncounterParticipantById(
      participantId,
      organizationId
    );
  }

  const participantIdParameter =
    parameterIndex;

  values.push(
    participantId
  );
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(
    organizationId
  );

  const sql = `
    UPDATE hms.encounter_participants ep
    SET
      ${fields.join(', ')}
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      ep.id = $${participantIdParameter}
      AND ep.encounter_id = e.id
      AND f.organization_id = $${organizationIdParameter}
    RETURNING
      ep.id,
      ep.encounter_id,
      ep.staff_id,
      ep.participant_role,
      ep.starts_at,
      ep.ends_at,
      ep.is_primary;
  `;

  const result =
    await query<EncounterParticipantRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteEncounterParticipant(participantId: string, organizationId: string): Promise<boolean> {
  const result = await query<{ id: string }>(`
    DELETE FROM hms.encounter_participants ep
    USING hms.encounters e, hms.facilities f
    WHERE ep.id = $1 AND ep.encounter_id = e.id AND e.facility_id = f.id
      AND f.organization_id = $2
    RETURNING ep.id
  `, [participantId, organizationId]);
  return result.rows.length > 0;
}
