import type {
  PatientTransfer,
} from './patient-transfer.types';

export interface PatientTransferRow {
  id: string;

  facility_id: string;

  patient_id: string;

  encounter_id: string;

  admission_id: string | null;

  transfer_number: string;

  transfer_type: string;

  priority: string | null;

  from_facility_id: string | null;

  to_facility_id: string | null;

  from_department_id: string | null;

  to_department_id: string | null;

  from_location_id: string | null;

  to_location_id: string | null;

  from_bed_id: string | null;

  to_bed_id: string | null;

  requested_by_staff_id: string | null;

  requested_at: string | Date;

  reason: string;

  clinical_summary: string | null;

  transport_requirements: string | null;

  status: string;

  accepted_by_staff_id: string | null;

  accepted_at: string | Date | null;

  departed_at: string | Date | null;

  arrived_at: string | Date | null;

  completed_at: string | Date | null;

  cancelled_at: string | Date | null;

  cancellation_reason: string | null;

  external_destination_name: string | null;

  metadata: Record<string, unknown>;

  created_at: string | Date;

  updated_at: string | Date;
}

function mapDateTime(
  value:
    | string
    | Date
    | null
): string | null {
  if (value == null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapPatientTransferRowToDomain(
  row: PatientTransferRow
): PatientTransfer {
  return {
    id:
      row.id,

    facilityId:
      row.facility_id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    admissionId:
      row.admission_id,

    transferNumber:
      row.transfer_number,

    transferType:
      row.transfer_type,

    priority:
      row.priority,

    fromFacilityId:
      row.from_facility_id,

    toFacilityId:
      row.to_facility_id,

    fromDepartmentId:
      row.from_department_id,

    toDepartmentId:
      row.to_department_id,

    fromLocationId:
      row.from_location_id,

    toLocationId:
      row.to_location_id,

    fromBedId:
      row.from_bed_id,

    toBedId:
      row.to_bed_id,

    requestedByStaffId:
      row.requested_by_staff_id,

    requestedAt:
      mapDateTime(
        row.requested_at
      )!,

    reason:
      row.reason,

    clinicalSummary:
      row.clinical_summary,

    transportRequirements:
      row.transport_requirements,

    status:
      row.status,

    acceptedByStaffId:
      row.accepted_by_staff_id,

    acceptedAt:
      mapDateTime(
        row.accepted_at
      ),

    departedAt:
      mapDateTime(
        row.departed_at
      ),

    arrivedAt:
      mapDateTime(
        row.arrived_at
      ),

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

    externalDestinationName:
      row.external_destination_name,

    metadata:
      row.metadata ?? {},

    createdAt:
      mapDateTime(
        row.created_at
      )!,

    updatedAt:
      mapDateTime(
        row.updated_at
      )!,
  };
}