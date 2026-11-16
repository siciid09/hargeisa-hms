import { NursingTask } from './nursing-task.types';

export interface NursingTaskRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  assigned_to_staff_id: string | null;
  created_by_staff_id: string | null;
  task_type: string;
  description: string;
  priority: string | null;
  status: string;
  due_at: string | Date | null;
  completed_at: string | Date | null;
  result_note: string | null;
  created_at: string | Date;
}

function mapDateTimeValue(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapNursingTaskRowToNursingTask(
  row: NursingTaskRow
): NursingTask {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    assignedToStaffId: row.assigned_to_staff_id,
    createdByStaffId: row.created_by_staff_id,
    taskType: row.task_type,
    description: row.description,
    priority: row.priority,
    status: row.status,
    dueAt: mapDateTimeValue(row.due_at),
    completedAt: mapDateTimeValue(row.completed_at),
    resultNote: row.result_note,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at,
  };
}