import type {
  BloodRequest,
  BloodRequestRow,
} from './blood-request.types';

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

export function mapBloodRequestRowToDomain(
  row: BloodRequestRow
): BloodRequest {
  const requestedAt =
    mapDateTime(row.requested_at);

  if (!requestedAt) {
    throw new Error(
      'Blood request is missing requested_at.'
    );
  }

  return {
    id: row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    requestedByStaffId:
      row.requested_by_staff_id,

    requestedAt,

    componentType:
      row.component_type,

    bloodGroup:
      row.blood_group,

    rhesusFactor:
      row.rhesus_factor,

    quantityUnits:
      Number(row.quantity_units),

    priority:
      row.priority,

    reason:
      row.reason,

    status:
      row.status,

    approvedByStaffId:
      row.approved_by_staff_id,

    approvedAt:
      mapDateTime(
        row.approved_at
      ),

    metadata:
      row.metadata ?? {},
  };
}