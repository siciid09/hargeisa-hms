import type {
  BedAssignment,
} from './bed-assignment.types';

export interface BedAssignmentRow {
  id: string;
  admission_id: string;
  patient_id: string;
  bed_id: string;
  assigned_by_staff_id: string | null;
  starts_at: string | Date;
  ends_at: string | Date | null;
  status: string;
  reason_for_change: string | null;
  metadata: Record<string, unknown>;
  bed_number?: string | null;
  bed_type?: string | null;
  ward_name?: string | null;
  room_number?: string | null;
  location_name?: string | null;
  facility_name?: string | null;
  assigned_by_name?: string | null;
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

export function mapBedAssignmentRowToDomain(
  row: BedAssignmentRow
): BedAssignment {
  return {
    id:
      row.id,

    admissionId:
      row.admission_id,

    patientId:
      row.patient_id,

    bedId:
      row.bed_id,

    assignedByStaffId:
      row.assigned_by_staff_id,

    startsAt:
      mapDateTime(
        row.starts_at
      )!,

    endsAt:
      mapDateTime(
        row.ends_at
      ),

    status:
      row.status,

    reasonForChange:
      row.reason_for_change,

    metadata:
      row.metadata ?? {},

    bedNumber: row.bed_number ?? null,
    bedType: row.bed_type ?? null,
    wardName: row.ward_name ?? null,
    roomNumber: row.room_number ?? null,
    locationName: row.location_name ?? null,
    facilityName: row.facility_name ?? null,
    assignedByName: row.assigned_by_name ?? null,
  };
}
