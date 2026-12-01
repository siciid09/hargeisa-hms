import { query } from '@/lib/database';

import type {
  CreateQueueEntryDTO,
  UpdateQueueEntryDTO,
} from './queue-entry.types';

import type {
  QueueEntryRow,
} from './queue-entry.mapper';

export interface QueueEntrySearchResult {
  rows: QueueEntryRow[];
  total: number;
}

export interface QueueEntryScopeRow {
  queue_id: string;
  facility_id: string;
  department_id: string | null;
  location_id: string | null;
  organization_id: string;
}

export async function queueBelongsToOrganization(
  queueId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.queues q
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      q.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        queueId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients
    WHERE
      id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function appointmentMatchesOrganizationAndPatient(
  appointmentId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.appointments a
    INNER JOIN hms.facilities f
      ON f.id = a.facility_id
    WHERE
      a.id = $1
      AND a.patient_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        appointmentId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterMatchesOrganizationAndPatient(
  encounterId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    INNER JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE
      e.id = $1
      AND e.patient_id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        encounterId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function appointmentMatchesQueue(
  appointmentId: string,
  queueId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.appointments a
    INNER JOIN hms.queues q
      ON q.facility_id = a.facility_id
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      a.id = $1
      AND q.id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        appointmentId,
        queueId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function encounterMatchesQueue(
  encounterId: string,
  queueId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    INNER JOIN hms.queues q
      ON q.facility_id = e.facility_id
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      e.id = $1
      AND q.id = $2
      AND f.organization_id = $3
    LIMIT 1;
  `;

  const result =
    await query<{ "?column?": number }>(
      sql,
      [
        encounterId,
        queueId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function findQueueEntryScope(
  queueEntryId: string,
  organizationId: string
): Promise<QueueEntryScopeRow | null> {
  const sql = `
    SELECT
      qe.queue_id,
      q.facility_id,
      q.department_id,
      q.location_id,
      f.organization_id
    FROM hms.queue_entries qe
    INNER JOIN hms.queues q
      ON q.id = qe.queue_id
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      qe.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<QueueEntryScopeRow>(
      sql,
      [
        queueEntryId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createQueueEntry(
  data: CreateQueueEntryDTO
): Promise<QueueEntryRow> {
  const sql = `
    INSERT INTO hms.queue_entries (
      queue_id,
      patient_id,
      appointment_id,
      encounter_id,
      ticket_number,
      priority,
      status,
      joined_at,
      called_at,
      service_started_at,
      completed_at,
      metadata
    )
    VALUES (
      $1,
      $2,
      $3,
      $4,
      -- Every patient in line has a ticket (hand test note 41): the next number of the day when none is given.
      COALESCE($5, (CASE $6 WHEN 'emergency' THEN 'E' WHEN 'urgent' THEN 'U' ELSE 'R' END) || '-' || lpad((
        (SELECT count(*) + 1 FROM hms.queue_entries n WHERE n.queue_id = $1
          AND n.joined_at >= (date_trunc('day', COALESCE($8::timestamptz, now()) AT TIME ZONE 'Africa/Mogadishu') AT TIME ZONE 'Africa/Mogadishu')))::text, 3, '0')),
      $6,
      $7,
      COALESCE($8::timestamptz, now()),
      $9,
      $10,
      $11,
      $12
    )
    RETURNING
      id,
      queue_id,
      patient_id,
      appointment_id,
      encounter_id,
      ticket_number,
      priority,
      status,
      joined_at,
      called_at,
      service_started_at,
      completed_at,
      metadata;
  `;

  const result =
    await query<QueueEntryRow>(
      sql,
      [
        data.queueId,
        data.patientId,
        data.appointmentId ?? null,
        data.encounterId ?? null,
        data.ticketNumber ?? null,
        data.priority ?? null,
        data.status ?? 'waiting',
        data.joinedAt ?? null,
        data.calledAt ?? null,
        data.serviceStartedAt ?? null,
        data.completedAt ?? null,
        data.metadata ?? {},
      ]
    );

  return result.rows[0];
}

export async function findQueueEntryById(
  queueEntryId: string,
  organizationId: string
): Promise<QueueEntryRow | null> {
  const sql = `
    SELECT
      qe.id,
      qe.queue_id,
      qe.patient_id,
      qe.appointment_id,
      qe.encounter_id,
      qe.ticket_number,
      qe.priority,
      qe.status,
      qe.joined_at,
      qe.called_at,
      qe.service_started_at,
      qe.completed_at,
      qe.metadata
    FROM hms.queue_entries qe
    INNER JOIN hms.queues q
      ON q.id = qe.queue_id
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      qe.id = $1
      AND f.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<QueueEntryRow>(
      sql,
      [
        queueEntryId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchQueueEntries(
  organizationId: string,
  options: {
    queueId?: string;
    patientId?: string;
    appointmentId?: string;
    encounterId?: string;
    status?: string;
    priority?: string;
    limit: number;
    offset: number;
  }
): Promise<QueueEntrySearchResult> {
  const sql = `
    SELECT
      qe.id,
      qe.queue_id,
      qe.patient_id,
      qe.appointment_id,
      qe.encounter_id,
      qe.ticket_number,
      qe.priority,
      qe.status,
      qe.joined_at,
      qe.called_at,
      qe.service_started_at,
      qe.completed_at,
      qe.metadata,
      COUNT(*) OVER() AS total_count
    FROM hms.queue_entries qe
    INNER JOIN hms.queues q
      ON q.id = qe.queue_id
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      f.organization_id = $1

      AND (
        $2::uuid IS NULL
        OR qe.queue_id = $2::uuid
      )

      AND (
        $3::uuid IS NULL
        OR qe.patient_id = $3::uuid
      )

      AND (
        $4::uuid IS NULL
        OR qe.appointment_id = $4::uuid
      )

      AND (
        $5::uuid IS NULL
        OR qe.encounter_id = $5::uuid
      )

      AND (
        $6::text IS NULL
        OR qe.status = $6
      )

      AND (
        $7::text IS NULL
        OR qe.priority = $7
      )

    ORDER BY
      CASE
        WHEN qe.status = 'waiting' THEN 0
        WHEN qe.status = 'called' THEN 1
        WHEN qe.status = 'in_service' THEN 2
        WHEN qe.status = 'completed' THEN 3
        ELSE 4
      END,
      qe.priority ASC NULLS LAST,
      qe.joined_at ASC,
      qe.id ASC

    LIMIT $8
    OFFSET $9;
  `;

  const result =
    await query<
      QueueEntryRow & {
        total_count: string | number;
      }
    >(
      sql,
      [
        organizationId,
        options.queueId ?? null,
        options.patientId ?? null,
        options.appointmentId ?? null,
        options.encounterId ?? null,
        options.status ?? null,
        options.priority ?? null,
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

export async function updateQueueEntry(
  queueEntryId: string,
  organizationId: string,
  data: UpdateQueueEntryDTO
): Promise<QueueEntryRow | null> {
  const fields: string[] = [];
  const values: unknown[] = [];

  let parameterIndex = 1;

  if (
    data.queueId !== undefined
  ) {
    fields.push(
      `queue_id = $${parameterIndex}`
    );
    values.push(
      data.queueId
    );
    parameterIndex++;
  }

  if (
    data.patientId !== undefined
  ) {
    fields.push(
      `patient_id = $${parameterIndex}`
    );
    values.push(
      data.patientId
    );
    parameterIndex++;
  }

  if (
    data.appointmentId !== undefined
  ) {
    fields.push(
      `appointment_id = $${parameterIndex}`
    );
    values.push(
      data.appointmentId
    );
    parameterIndex++;
  }

  if (
    data.encounterId !== undefined
  ) {
    fields.push(
      `encounter_id = $${parameterIndex}`
    );
    values.push(
      data.encounterId
    );
    parameterIndex++;
  }

  if (
    data.ticketNumber !== undefined
  ) {
    fields.push(
      `ticket_number = $${parameterIndex}`
    );
    values.push(
      data.ticketNumber
    );
    parameterIndex++;
  }

  if (
    data.priority !== undefined
  ) {
    fields.push(
      `priority = $${parameterIndex}`
    );
    values.push(
      data.priority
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
    data.joinedAt !== undefined
  ) {
    fields.push(
      `joined_at = $${parameterIndex}`
    );
    values.push(
      data.joinedAt
    );
    parameterIndex++;
  }

  if (
    data.calledAt !== undefined
  ) {
    fields.push(
      `called_at = $${parameterIndex}`
    );
    values.push(
      data.calledAt
    );
    parameterIndex++;
  }

  if (
    data.serviceStartedAt !== undefined
  ) {
    fields.push(
      `service_started_at = $${parameterIndex}`
    );
    values.push(
      data.serviceStartedAt
    );
    parameterIndex++;
  }

  if (
    data.completedAt !== undefined
  ) {
    fields.push(
      `completed_at = $${parameterIndex}`
    );
    values.push(
      data.completedAt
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
    return findQueueEntryById(
      queueEntryId,
      organizationId
    );
  }

  const queueEntryIdParameter =
    parameterIndex;

  values.push(
    queueEntryId
  );
  parameterIndex++;

  const organizationIdParameter =
    parameterIndex;

  values.push(
    organizationId
  );

  const sql = `
    UPDATE hms.queue_entries qe
    SET
      ${fields.join(', ')}
    FROM hms.queues q
    INNER JOIN hms.facilities f
      ON f.id = q.facility_id
    WHERE
      qe.id = $${queueEntryIdParameter}
      AND qe.queue_id = q.id
      AND f.organization_id = $${organizationIdParameter}
    RETURNING
      qe.id,
      qe.queue_id,
      qe.patient_id,
      qe.appointment_id,
      qe.encounter_id,
      qe.ticket_number,
      qe.priority,
      qe.status,
      qe.joined_at,
      qe.called_at,
      qe.service_started_at,
      qe.completed_at,
      qe.metadata;
  `;

  const result =
    await query<QueueEntryRow>(
      sql,
      values
    );

  return result.rows[0] ?? null;
}