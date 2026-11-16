import type {
  Encounter,
} from './encounter.types';

export interface EncounterRow {
  id: string;
  facility_id: string;
  patient_id: string;
  appointment_id: string | null;
  encounter_number: string;
  encounter_type: string;
  service_type: string | null;
  department_id: string | null;
  location_id: string | null;
  attending_staff_id: string | null;
  status: string;
  priority: string | null;
  reason_for_visit: string | null;
  started_at: string | Date | null;
  ended_at: string | Date | null;
  discharge_disposition: string | null;
  created_by: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string | Date;
  updated_at: string | Date;
  facility_name?: string | null;
  department_name?: string | null;
  attending_staff_name?: string | null;
  attending_staff_professional_title?: string | null;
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

function mapRequiredDateTimeValue(
  value: string | Date
): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapEncounterRowToDomain(
  row: EncounterRow
): Encounter {
  return {
    id:
      row.id,

    facilityId:
      row.facility_id,

    patientId:
      row.patient_id,

    appointmentId:
      row.appointment_id,

    encounterNumber:
      row.encounter_number,

    encounterType:
      row.encounter_type,

    serviceType:
      row.service_type,

    departmentId:
      row.department_id,

    locationId:
      row.location_id,

    attendingStaffId:
      row.attending_staff_id,

    status:
      row.status,

    priority:
      row.priority,

    reasonForVisit:
      row.reason_for_visit,

    startedAt:
      mapDateTimeValue(
        row.started_at
      ),

    endedAt:
      mapDateTimeValue(
        row.ended_at
      ),

    dischargeDisposition:
      row.discharge_disposition,

    createdBy:
      row.created_by,

    metadata:
      row.metadata ?? {},

    createdAt:
      mapRequiredDateTimeValue(
        row.created_at
      ),

    updatedAt:
      mapRequiredDateTimeValue(
        row.updated_at
      ),

    facilityName:
      row.facility_name ?? null,

    departmentName:
      row.department_name ?? null,

    attendingStaffName:
      row.attending_staff_name ?? null,

    attendingStaffProfessionalTitle:
      row.attending_staff_professional_title ?? null,
  };
}

export const mapEncounterRowToEncounter =
  mapEncounterRowToDomain;
