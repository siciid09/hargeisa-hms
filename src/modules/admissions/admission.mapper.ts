import type { Admission } from './admission.types';

export interface AdmissionRow {
  id: string;
  encounter_id: string;
  patient_id: string;
  admission_number: string;
  admitted_by_staff_id: string | null;
  admission_type: string | null;
  admission_source: string | null;
  admission_reason: string | null;
  admitted_at: string | Date;
  expected_discharge_at: string | Date | null;
  discharged_at: string | Date | null;
  discharge_disposition: string | null;
  status: string;
  metadata: Record<string, unknown>;
  created_at: string | Date;
  updated_at: string | Date;
  patient_name?: string | null;
  medical_record_number?: string | null;
  patient_date_of_birth?: string | Date | null;
  patient_sex_at_birth?: string | null;
  facility_id?: string | null;
  facility_name?: string | null;
  department_id?: string | null;
  department_name?: string | null;
  encounter_number?: string | null;
  encounter_type?: string | null;
  service_type?: string | null;
  encounter_status?: string | null;
  attending_staff_name?: string | null;
  admitted_by_staff_name?: string | null;
  current_bed_assignment_id?: string | null;
  current_bed_id?: string | null;
  current_bed_number?: string | null;
  current_bed_type?: string | null;
  current_ward_id?: string | null;
  current_ward_name?: string | null;
  current_room_id?: string | null;
  current_room_number?: string | null;
  current_location_id?: string | null;
  current_location_name?: string | null;
  current_facility_id?: string | null;
  current_facility_name?: string | null;
  current_assignment_starts_at?: string | Date | null;
}

function mapDateTime(value: string | Date | null): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : value;
}

export function mapAdmissionRowToAdmission(row: AdmissionRow): Admission {
  return {
    id: row.id,
    encounterId: row.encounter_id,
    patientId: row.patient_id,
    admissionNumber: row.admission_number,
    admittedByStaffId: row.admitted_by_staff_id,
    admissionType: row.admission_type,
    admissionSource: row.admission_source,
    admissionReason: row.admission_reason,
    admittedAt: mapDateTime(row.admitted_at)!,
    expectedDischargeAt: mapDateTime(row.expected_discharge_at),
    dischargedAt: mapDateTime(row.discharged_at),
    dischargeDisposition: row.discharge_disposition,
    status: row.status,
    metadata: row.metadata ?? {},
    createdAt: mapDateTime(row.created_at)!,
    updatedAt: mapDateTime(row.updated_at)!,
    patientName: row.patient_name ?? null,
    medicalRecordNumber: row.medical_record_number ?? null,
    patientDateOfBirth: mapDateTime(row.patient_date_of_birth ?? null),
    patientSexAtBirth: row.patient_sex_at_birth ?? null,
    facilityId: row.facility_id ?? null,
    facilityName: row.facility_name ?? null,
    departmentId: row.department_id ?? null,
    departmentName: row.department_name ?? null,
    encounterNumber: row.encounter_number ?? null,
    encounterType: row.encounter_type ?? null,
    serviceType: row.service_type ?? null,
    encounterStatus: row.encounter_status ?? null,
    attendingStaffName: row.attending_staff_name ?? null,
    admittedByStaffName: row.admitted_by_staff_name ?? null,
    currentBedAssignmentId: row.current_bed_assignment_id ?? null,
    currentBedId: row.current_bed_id ?? null,
    currentBedNumber: row.current_bed_number ?? null,
    currentBedType: row.current_bed_type ?? null,
    currentWardId: row.current_ward_id ?? null,
    currentWardName: row.current_ward_name ?? null,
    currentRoomId: row.current_room_id ?? null,
    currentRoomNumber: row.current_room_number ?? null,
    currentLocationId: row.current_location_id ?? null,
    currentLocationName: row.current_location_name ?? null,
    currentFacilityId: row.current_facility_id ?? null,
    currentFacilityName: row.current_facility_name ?? null,
    currentAssignmentStartsAt: mapDateTime(row.current_assignment_starts_at ?? null),
  };
}
