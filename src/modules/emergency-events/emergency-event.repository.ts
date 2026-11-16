import {
  query,
} from '@/lib/database';

import type {
  CreateEmergencyEventDTO,
  UpdateEmergencyEventDTO,
} from './emergency-event.types';

import type {
  EmergencyEventRow,
} from './emergency-event.mapper';

export interface EmergencyEventSearchResult {
  rows: EmergencyEventRow[];
  total: number;
}

export interface EmergencyEventScopeRow {
  encounter_id: string;
  patient_id: string;
  facility_id: string;
  organization_id: string;
  lead_staff_id: string | null;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.patients
        WHERE id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT e.id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterMatchesPatient(
  encounterId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT e.id
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
          AND e.patient_id = $2
          AND f.organization_id = $3
        LIMIT 1;
      `,
      [
        encounterId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.staff
        WHERE id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function createEmergencyEvent(
  data: CreateEmergencyEventDTO
): Promise<EmergencyEventRow> {
  const result =
    await query<EmergencyEventRow>(
      `
        INSERT INTO hms.emergency_events (
          encounter_id,
          patient_id,
          event_type,
          severity,
          started_at,
          ended_at,
          lead_staff_id,
          summary,
          outcome,
          metadata
        )
        VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10
        )
        RETURNING
          id,
          encounter_id,
          patient_id,
          event_type,
          severity,
          started_at,
          ended_at,
          lead_staff_id,
          summary,
          outcome,
          metadata;
      `,
      [
        data.encounterId,
        data.patientId,
        data.eventType,
        data.severity ?? null,
        data.startedAt ??
          new Date().toISOString(),
        data.endedAt ?? null,
        data.leadStaffId ?? null,
        data.summary ?? null,
        data.outcome ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function findEmergencyEventById(
  emergencyEventId: string,
  organizationId: string
): Promise<EmergencyEventRow | null> {
  const result =
    await query<EmergencyEventRow>(
      `
        SELECT
          ee.id,
          ee.encounter_id,
          ee.patient_id,
          ee.event_type,
          ee.severity,
          ee.started_at,
          ee.ended_at,
          ee.lead_staff_id,
          ee.summary,
          ee.outcome,
          ee.metadata
        FROM hms.emergency_events ee
        INNER JOIN hms.encounters e
          ON e.id = ee.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE ee.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        emergencyEventId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findEmergencyEventScope(
  emergencyEventId: string,
  organizationId: string
): Promise<EmergencyEventScopeRow | null> {
  const result =
    await query<EmergencyEventScopeRow>(
      `
        SELECT
          ee.encounter_id,
          ee.patient_id,
          e.facility_id,
          f.organization_id,
          ee.lead_staff_id
        FROM hms.emergency_events ee
        INNER JOIN hms.encounters e
          ON e.id = ee.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE ee.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        emergencyEventId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchEmergencyEvents(
  organizationId: string,
  options: {
    encounterId?: string;
    patientId?: string;
    eventType?: string;
    severity?: string;
    leadStaffId?: string;
    startedFrom?: string;
    startedTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<EmergencyEventSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE f.organization_id = $1
  `;

  const addCondition = (
    clause: string,
    value: unknown
  ) => {
    where += `
      AND ${clause.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (options.encounterId) {
    addCondition(
      `ee.encounter_id = $INDEX`,
      options.encounterId
    );
  }

  if (options.patientId) {
    addCondition(
      `ee.patient_id = $INDEX`,
      options.patientId
    );
  }

  if (options.eventType) {
    addCondition(
      `ee.event_type = $INDEX`,
      options.eventType
    );
  }

  if (options.severity) {
    addCondition(
      `ee.severity = $INDEX`,
      options.severity
    );
  }

  if (options.leadStaffId) {
    addCondition(
      `ee.lead_staff_id = $INDEX`,
      options.leadStaffId
    );
  }

  if (options.startedFrom) {
    addCondition(
      `ee.started_at >= $INDEX`,
      options.startedFrom
    );
  }

  if (options.startedTo) {
    addCondition(
      `ee.started_at <= $INDEX`,
      options.startedTo
    );
  }

  if (options.q) {
    where += `
      AND (
        ee.event_type ILIKE $${index}
        OR ee.severity ILIKE $${index}
        OR ee.summary ILIKE $${index}
        OR ee.outcome ILIKE $${index}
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
      EmergencyEventRow & {
        total_count: string | number;
      }
    >(
      `
        SELECT
          ee.id,
          ee.encounter_id,
          ee.patient_id,
          ee.event_type,
          ee.severity,
          ee.started_at,
          ee.ended_at,
          ee.lead_staff_id,
          ee.summary,
          ee.outcome,
          ee.metadata,
          COUNT(*) OVER() AS total_count
        FROM hms.emergency_events ee
        INNER JOIN hms.encounters e
          ON e.id = ee.encounter_id
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id

        ${where}

        ORDER BY
          ee.started_at DESC,
          ee.id DESC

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
      result.rows.map(
        ({
          total_count: _totalCount,
          ...row
        }) => row
      ),
    total,
  };
}

export async function updateEmergencyEvent(
  emergencyEventId: string,
  organizationId: string,
  data: UpdateEmergencyEventDTO
): Promise<EmergencyEventRow | null> {
  const fieldMap: Record<
    string,
    string
  > = {
    encounterId:
      'encounter_id',
    patientId:
      'patient_id',
    eventType:
      'event_type',
    severity:
      'severity',
    startedAt:
      'started_at',
    endedAt:
      'ended_at',
    leadStaffId:
      'lead_staff_id',
    summary:
      'summary',
    outcome:
      'outcome',
    metadata:
      'metadata',
  };

  const setClauses: string[] = [];
  const values: unknown[] = [];

  let index = 1;

  for (const [
    key,
    value,
  ] of Object.entries(data)) {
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
    return findEmergencyEventById(
      emergencyEventId,
      organizationId
    );
  }

  const idIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    emergencyEventId,
    organizationId
  );

  const result =
    await query<EmergencyEventRow>(
      `
        UPDATE hms.emergency_events ee
        SET
          ${setClauses.join(', ')}

        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id

        WHERE
          ee.id = $${idIndex}
          AND ee.encounter_id = e.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          ee.id,
          ee.encounter_id,
          ee.patient_id,
          ee.event_type,
          ee.severity,
          ee.started_at,
          ee.ended_at,
          ee.lead_staff_id,
          ee.summary,
          ee.outcome,
          ee.metadata;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteEmergencyEvent(
  emergencyEventId: string,
  organizationId: string
): Promise<EmergencyEventRow | null> {
  const result =
    await query<EmergencyEventRow>(
      `
        DELETE FROM hms.emergency_events ee
        USING hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id

        WHERE
          ee.id = $1
          AND ee.encounter_id = e.id
          AND f.organization_id = $2

        RETURNING
          ee.id,
          ee.encounter_id,
          ee.patient_id,
          ee.event_type,
          ee.severity,
          ee.started_at,
          ee.ended_at,
          ee.lead_staff_id,
          ee.summary,
          ee.outcome,
          ee.metadata;
      `,
      [
        emergencyEventId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}