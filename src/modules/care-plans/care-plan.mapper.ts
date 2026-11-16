import type {
  CarePlan,
} from './care-plan.types';

export interface CarePlanRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  title: string;
  description: string | null;
  status: string;
  intent: string | null;
  starts_at: string | Date | null;
  ends_at: string | Date | null;
  author_staff_id: string | null;
  metadata:
    | Record<string, unknown>
    | null;
  created_at: string | Date;
  updated_at: string | Date;
}

function mapDateTime(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

function mapRequiredDateTime(
  value: string | Date
): string {
  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapCarePlanRowToDomain(
  row: CarePlanRow
): CarePlan {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    title: row.title,
    description: row.description,
    status: row.status,
    intent: row.intent,
    startsAt: mapDateTime(
      row.starts_at
    ),
    endsAt: mapDateTime(
      row.ends_at
    ),
    authorStaffId:
      row.author_staff_id,
    metadata: row.metadata ?? {},
    createdAt:
      mapRequiredDateTime(
        row.created_at
      ),
    updatedAt:
      mapRequiredDateTime(
        row.updated_at
      ),
  };
}