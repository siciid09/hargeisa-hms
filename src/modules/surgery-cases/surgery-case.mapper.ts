import type {
  SurgeryCase,
  SurgeryCaseRow,
} from './surgery-case.types';

function mapDateTime(
  value: Date | string | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapSurgeryCaseRowToDomain(
  row: SurgeryCaseRow
): SurgeryCase {
  const requestedAt =
    mapDateTime(
      row.requested_at
    );

  const createdAt =
    mapDateTime(
      row.created_at
    );

  const updatedAt =
    mapDateTime(
      row.updated_at
    );

  if (!requestedAt) {
    throw new Error(
      'Surgery case is missing requested_at.'
    );
  }

  if (!createdAt) {
    throw new Error(
      'Surgery case is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'Surgery case is missing updated_at.'
    );
  }

  return {
    id: row.id,

    facilityId:
      row.facility_id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    requestNumber:
      row.request_number,

    requestType:
      'surgery',

    category:
      row.category,

    serviceCode:
      row.service_code,

    serviceName:
      row.service_name,

    status:
      row.status,

    intent:
      row.intent,

    priority:
      row.priority,

    requestedByStaffId:
      row.requested_by_staff_id,

    requestedDepartmentId:
      row.requested_department_id,

    performerDepartmentId:
      row.performer_department_id,

    performerStaffId:
      row.performer_staff_id,

    requestedAt,

    scheduledAt:
      mapDateTime(
        row.scheduled_at
      ),

    reason:
      row.reason,

    clinicalInformation:
      row.clinical_information,

    instructions:
      row.instructions,

    completedAt:
      mapDateTime(
        row.completed_at
      ),

    cancelledAt:
      mapDateTime(
        row.cancelled_at
      ),

    cancellationReason:
      row.cancellation_reason,

    metadata:
      row.metadata ?? {},

    createdAt,

    updatedAt,
  };
}