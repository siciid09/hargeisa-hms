/**
 * 23A — ICU Admissions
 *
 * Lifecycle state is authoritative in hms.icu_stays and links to the shared
 * hms.admissions row through admission_id.
 */

export interface IcuAdmissionMetadata {
  icu?: boolean;

  unitType?: string | null;

  icuReason?: string | null;

  acuityLevel?: string | null;

  admissionSourceDetail?: string | null;

  referringDepartmentId?: string | null;

  admittingIcuStaffId?: string | null;

  attendingIcuStaffId?: string | null;

  icuAdmissionType?: string | null;

  isolationRequired?: boolean | null;

  isolationType?: string | null;

  ventilatorySupport?: string | null;

  hemodynamicSupport?: string | null;

  monitoringLevel?: string | null;

  codeStatus?: string | null;

  primaryDiagnosis?: string | null;

  secondaryDiagnoses?: string[] | null;

  careIntensity?: string | null;

  bedAssignmentId?: string | null;

  icuLocationId?: string | null;

  transferFromLocationId?: string | null;

  transferToLocationId?: string | null;

  expectedIcuDurationHours?: number | null;

  specialRequirements?: string | null;

  [key: string]: unknown;
}

export interface IcuAdmissionRow {
  id: string;
  encounter_id: string;
  patient_id: string;
  admission_number: string;
  admitted_by_staff_id: string | null;
  admission_type: string | null;
  admission_source: string | null;
  admission_reason: string | null;
  admitted_at: Date | string;
  expected_discharge_at: Date | string | null;
  discharged_at: Date | string | null;
  discharge_disposition: string | null;
  status: string;
  metadata: IcuAdmissionMetadata;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface IcuAdmission {
  id: string;
  encounterId: string;
  patientId: string;
  admissionNumber: string;
  admittedByStaffId: string | null;
  admissionType: string | null;
  admissionSource: string | null;
  admissionReason: string | null;
  admittedAt: string;
  expectedDischargeAt: string | null;
  dischargedAt: string | null;
  dischargeDisposition: string | null;
  status: string;
  metadata: IcuAdmissionMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface CreateIcuAdmissionDto {
  encounterId: string;
  patientId: string;

  admissionNumber: string;

  admittedByStaffId?: string | null;

  admissionType?: string | null;

  admissionSource?: string | null;

  admissionReason?: string | null;

  admittedAt: string;

  expectedDischargeAt?: string | null;

  dischargeDisposition?: string | null;

  status?: string;

  icuReason?: string | null;

  acuityLevel?: string | null;

  admissionSourceDetail?: string | null;

  referringDepartmentId?: string | null;

  admittingIcuStaffId?: string | null;

  attendingIcuStaffId?: string | null;

  icuAdmissionType?: string | null;

  isolationRequired?: boolean | null;

  isolationType?: string | null;

  ventilatorySupport?: string | null;

  hemodynamicSupport?: string | null;

  monitoringLevel?: string | null;

  codeStatus?: string | null;

  primaryDiagnosis?: string | null;

  secondaryDiagnoses?: string[] | null;

  careIntensity?: string | null;

  bedAssignmentId?: string | null;

  icuLocationId?: string | null;

  transferFromLocationId?: string | null;

  transferToLocationId?: string | null;

  expectedIcuDurationHours?: number | null;

  specialRequirements?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdateIcuAdmissionDto {
  encounterId?: string;

  patientId?: string;

  admissionNumber?: string;

  admittedByStaffId?: string | null;

  admissionType?: string | null;

  admissionSource?: string | null;

  admissionReason?: string | null;

  admittedAt?: string;

  expectedDischargeAt?: string | null;

  dischargedAt?: string | null;

  dischargeDisposition?: string | null;

  status?: string;

  icuReason?: string | null;

  acuityLevel?: string | null;

  admissionSourceDetail?: string | null;

  referringDepartmentId?: string | null;

  admittingIcuStaffId?: string | null;

  attendingIcuStaffId?: string | null;

  icuAdmissionType?: string | null;

  isolationRequired?: boolean | null;

  isolationType?: string | null;

  ventilatorySupport?: string | null;

  hemodynamicSupport?: string | null;

  monitoringLevel?: string | null;

  codeStatus?: string | null;

  primaryDiagnosis?: string | null;

  secondaryDiagnoses?: string[] | null;

  careIntensity?: string | null;

  bedAssignmentId?: string | null;

  icuLocationId?: string | null;

  transferFromLocationId?: string | null;

  transferToLocationId?: string | null;

  expectedIcuDurationHours?: number | null;

  specialRequirements?: string | null;

  metadata?: Record<string, unknown>;
}

export interface SearchIcuAdmissionsDto {
  patientId?: string;
  encounterId?: string;
  admissionNumber?: string;
  status?: string;
  admissionType?: string;
  acuityLevel?: string;
  attendingIcuStaffId?: string;
  icuLocationId?: string;
  limit?: number;
  offset?: number;
}
