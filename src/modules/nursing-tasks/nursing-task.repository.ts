import { query } from '@/lib/database';

import {
  CreateNursingTaskDto,
  NursingTaskListResult,
  SearchNursingTasksDto,
  UpdateNursingTaskDto,
} from './nursing-task.types';
import {
  NursingTaskRow,
  mapNursingTaskRowToNursingTask,
} from './nursing-task.mapper';

interface ScopeResult {
  facilityId: string | null;
  departmentId: string | null;
}

async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.patients
        WHERE id = $1
          AND organization_id = $2
      ) AS exists
    `,
    [patientId, organizationId]
  );

  return result.rows[0]?.exists ?? false;
}

async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.encounters e
        INNER JOIN hms.facilities f
          ON f.id = e.facility_id
        WHERE e.id = $1
          AND f.organization_id = $2
      ) AS exists
    `,
    [encounterId, organizationId]
  );

  return result.rows[0]?.exists ?? false;
}

async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result = await query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM hms.staff
        WHERE id = $1
          AND organization_id = $2
      ) AS exists
    `,
    [staffId, organizationId]
  );

  return result.rows[0]?.exists ?? false;
}

async function getPatientOrganization(
  patientId: string
): Promise<string | null> {
  const result = await query<{ organization_id: string }>(
    `
      SELECT organization_id
      FROM hms.patients
      WHERE id = $1
      LIMIT 1
    `,
    [patientId]
  );

  return result.rows[0]?.organization_id ?? null;
}

export async function findNursingTaskById(
  organizationId: string,
  nursingTaskId: string
): Promise<NursingTaskRow | null> {
  const result = await query<NursingTaskRow>(
    `
      SELECT
        nt.id,
        nt.patient_id,
        nt.encounter_id,
        nt.assigned_to_staff_id,
        nt.created_by_staff_id,
        nt.task_type,
        nt.description,
        nt.priority,
        nt.status,
        nt.due_at,
        nt.completed_at,
        nt.result_note,
        nt.created_at
      FROM hms.nursing_tasks nt
      INNER JOIN hms.patients p
        ON p.id = nt.patient_id
      WHERE nt.id = $1
        AND p.organization_id = $2
      LIMIT 1
    `,
    [nursingTaskId, organizationId]
  );

  return result.rows[0] ?? null;
}

export async function findNursingTaskScope(
  organizationId: string,
  nursingTaskId: string
): Promise<ScopeResult | null> {
  const result = await query<{
    facility_id: string | null;
    department_id: string | null;
  }>(
    `
      SELECT
        e.facility_id,
        e.department_id
      FROM hms.nursing_tasks nt
      INNER JOIN hms.patients p
        ON p.id = nt.patient_id
      LEFT JOIN hms.encounters e
        ON e.id = nt.encounter_id
      WHERE nt.id = $1
        AND p.organization_id = $2
      LIMIT 1
    `,
    [nursingTaskId, organizationId]
  );

  if (!result.rows[0]) {
    return null;
  }

  return {
    facilityId: result.rows[0].facility_id,
    departmentId: result.rows[0].department_id,
  };
}

export async function createNursingTask(
  organizationId: string,
  data: CreateNursingTaskDto
): Promise<NursingTaskRow> {
  const patientValid = await patientBelongsToOrganization(
    data.patientId,
    organizationId
  );

  if (!patientValid) {
    throw new Error('PATIENT_NOT_FOUND');
  }

  if (data.encounterId) {
    const encounterValid = await encounterBelongsToOrganization(
      data.encounterId,
      organizationId
    );

    if (!encounterValid) {
      throw new Error('ENCOUNTER_NOT_FOUND');
    }

    const encounterPatientResult = await query<{
      patient_id: string;
    }>(
      `
        SELECT patient_id
        FROM hms.encounters
        WHERE id = $1
        LIMIT 1
      `,
      [data.encounterId]
    );

    const encounterPatient =
      encounterPatientResult.rows[0]?.patient_id;

    if (encounterPatient !== data.patientId) {
      throw new Error('ENCOUNTER_PATIENT_MISMATCH');
    }
  }

  if (data.assignedToStaffId) {
    const valid = await staffBelongsToOrganization(
      data.assignedToStaffId,
      organizationId
    );

    if (!valid) {
      throw new Error('ASSIGNED_STAFF_NOT_FOUND');
    }
  }

  if (data.createdByStaffId) {
    const valid = await staffBelongsToOrganization(
      data.createdByStaffId,
      organizationId
    );

    if (!valid) {
      throw new Error('CREATED_BY_STAFF_NOT_FOUND');
    }
  }

  if (data.assignedToStaffId && data.createdByStaffId) {
    // Both already tenant-validated.
  }

  const result = await query<NursingTaskRow>(
    `
      INSERT INTO hms.nursing_tasks (
        patient_id,
        encounter_id,
        assigned_to_staff_id,
        created_by_staff_id,
        task_type,
        description,
        priority,
        status,
        due_at,
        completed_at,
        result_note
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        COALESCE($8, 'pending'),
        $9,
        $10,
        $11
      )
      RETURNING
        id,
        patient_id,
        encounter_id,
        assigned_to_staff_id,
        created_by_staff_id,
        task_type,
        description,
        priority,
        status,
        due_at,
        completed_at,
        result_note,
        created_at
    `,
    [
      data.patientId,
      data.encounterId ?? null,
      data.assignedToStaffId ?? null,
      data.createdByStaffId ?? null,
      data.taskType,
      data.description,
      data.priority ?? null,
      data.status ?? null,
      data.dueAt ?? null,
      data.completedAt ?? null,
      data.resultNote ?? null,
    ]
  );

  return result.rows[0];
}

export async function searchNursingTasks(
  organizationId: string,
  filters: SearchNursingTasksDto
): Promise<NursingTaskListResult> {
  const conditions: string[] = [
    `p.organization_id = $1`,
  ];

  const values: unknown[] = [organizationId];

  let index = 2;

  if (filters.patientId) {
    conditions.push(`nt.patient_id = $${index}`);
    values.push(filters.patientId);
    index += 1;
  }

  if (filters.encounterId) {
    conditions.push(`nt.encounter_id = $${index}`);
    values.push(filters.encounterId);
    index += 1;
  }

  if (filters.assignedToStaffId) {
    conditions.push(`nt.assigned_to_staff_id = $${index}`);
    values.push(filters.assignedToStaffId);
    index += 1;
  }

  if (filters.createdByStaffId) {
    conditions.push(`nt.created_by_staff_id = $${index}`);
    values.push(filters.createdByStaffId);
    index += 1;
  }

  if (filters.status) {
    conditions.push(`nt.status = $${index}`);
    values.push(filters.status);
    index += 1;
  }

  if (filters.priority) {
    conditions.push(`nt.priority = $${index}`);
    values.push(filters.priority);
    index += 1;
  }

  if (filters.taskType) {
    conditions.push(`nt.task_type ILIKE $${index}`);
    values.push(`%${filters.taskType}%`);
    index += 1;
  }

  const whereClause = conditions.join(' AND ');

  const countResult = await query<{ count: string }>(
    `
      SELECT COUNT(*)::text AS count
      FROM hms.nursing_tasks nt
      INNER JOIN hms.patients p
        ON p.id = nt.patient_id
      WHERE ${whereClause}
    `,
    values
  );

  const limitIndex = index;
  const offsetIndex = index + 1;

  const result = await query<NursingTaskRow>(
    `
      SELECT
        nt.id,
        nt.patient_id,
        nt.encounter_id,
        nt.assigned_to_staff_id,
        nt.created_by_staff_id,
        nt.task_type,
        nt.description,
        nt.priority,
        nt.status,
        nt.due_at,
        nt.completed_at,
        nt.result_note,
        nt.created_at
      FROM hms.nursing_tasks nt
      INNER JOIN hms.patients p
        ON p.id = nt.patient_id
      WHERE ${whereClause}
      ORDER BY
        CASE
          WHEN nt.status = 'pending' THEN 1
          WHEN nt.status = 'in_progress' THEN 2
          WHEN nt.status = 'completed' THEN 3
          WHEN nt.status = 'cancelled' THEN 4
          ELSE 5
        END,
        nt.due_at ASC NULLS LAST,
        nt.created_at DESC
      LIMIT $${limitIndex}
      OFFSET $${offsetIndex}
    `,
    [
      ...values,
      filters.limit ?? 50,
      filters.offset ?? 0,
    ]
  );

  return {
    data: result.rows.map(mapNursingTaskRowToNursingTask),
    meta: {
      total: Number(countResult.rows[0]?.count ?? 0),
      limit: filters.limit ?? 50,
      offset: filters.offset ?? 0,
    },
  };
}

export async function updateNursingTask(
  organizationId: string,
  nursingTaskId: string,
  data: UpdateNursingTaskDto
): Promise<NursingTaskRow | null> {
  const existing = await findNursingTaskById(
    organizationId,
    nursingTaskId
  );

  if (!existing) {
    return null;
  }

  const nextPatientId = data.patientId ?? existing.patient_id;

  const patientValid = await patientBelongsToOrganization(
    nextPatientId,
    organizationId
  );

  if (!patientValid) {
    throw new Error('PATIENT_NOT_FOUND');
  }

  const nextEncounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  if (nextEncounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        nextEncounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new Error('ENCOUNTER_NOT_FOUND');
    }

    const encounterPatientResult = await query<{
      patient_id: string;
    }>(
      `
        SELECT patient_id
        FROM hms.encounters
        WHERE id = $1
        LIMIT 1
      `,
      [nextEncounterId]
    );

    const encounterPatient =
      encounterPatientResult.rows[0]?.patient_id;

    if (encounterPatient !== nextPatientId) {
      throw new Error('ENCOUNTER_PATIENT_MISMATCH');
    }
  }

  if (data.assignedToStaffId) {
    const valid = await staffBelongsToOrganization(
      data.assignedToStaffId,
      organizationId
    );

    if (!valid) {
      throw new Error('ASSIGNED_STAFF_NOT_FOUND');
    }
  }

  if (data.createdByStaffId) {
    const valid = await staffBelongsToOrganization(
      data.createdByStaffId,
      organizationId
    );

    if (!valid) {
      throw new Error('CREATED_BY_STAFF_NOT_FOUND');
    }
  }

  const taskType = data.taskType ?? existing.task_type;
  const description =
    data.description ?? existing.description;

  const priority =
    data.priority !== undefined
      ? data.priority
      : existing.priority;

  const status =
    data.status ?? existing.status;

  const assignedToStaffId =
    data.assignedToStaffId !== undefined
      ? data.assignedToStaffId
      : existing.assigned_to_staff_id;

  const createdByStaffId =
    data.createdByStaffId !== undefined
      ? data.createdByStaffId
      : existing.created_by_staff_id;

  const dueAt =
    data.dueAt !== undefined
      ? data.dueAt
      : existing.due_at;

  const completedAt =
    data.completedAt !== undefined
      ? data.completedAt
      : existing.completed_at;

  const resultNote =
    data.resultNote !== undefined
      ? data.resultNote
      : existing.result_note;

  const result = await query<NursingTaskRow>(
    `
      UPDATE hms.nursing_tasks
      SET
        patient_id = $1,
        encounter_id = $2,
        assigned_to_staff_id = $3,
        created_by_staff_id = $4,
        task_type = $5,
        description = $6,
        priority = $7,
        status = $8,
        due_at = $9,
        completed_at = $10,
        result_note = $11
      WHERE id = $12
      RETURNING
        id,
        patient_id,
        encounter_id,
        assigned_to_staff_id,
        created_by_staff_id,
        task_type,
        description,
        priority,
        status,
        due_at,
        completed_at,
        result_note,
        created_at
    `,
    [
      nextPatientId,
      nextEncounterId ?? null,
      assignedToStaffId ?? null,
      createdByStaffId ?? null,
      taskType,
      description,
      priority ?? null,
      status,
      dueAt ?? null,
      completedAt ?? null,
      resultNote ?? null,
      nursingTaskId,
    ]
  );

  return result.rows[0] ?? null;
}

export async function deleteNursingTask(
  organizationId: string,
  nursingTaskId: string
): Promise<boolean> {
  const existing = await findNursingTaskById(
    organizationId,
    nursingTaskId
  );

  if (!existing) {
    return false;
  }

  const result = await query(
    `
      DELETE FROM hms.nursing_tasks
      WHERE id = $1
    `,
    [nursingTaskId]
  );

  return (result.rowCount ?? 0) > 0;
}

export async function getNursingTaskPatientOrganization(
  nursingTaskId: string
): Promise<string | null> {
  const result = await query<{ organization_id: string }>(
    `
      SELECT p.organization_id
      FROM hms.nursing_tasks nt
      INNER JOIN hms.patients p
        ON p.id = nt.patient_id
      WHERE nt.id = $1
      LIMIT 1
    `,
    [nursingTaskId]
  );

  return result.rows[0]?.organization_id ?? null;
}