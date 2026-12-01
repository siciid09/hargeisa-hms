export interface Admission {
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
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  patientName?: string | null;
  medicalRecordNumber?: string | null;
  patientDateOfBirth?: string | null;
  patientSexAtBirth?: string | null;
  facilityId?: string | null;
  facilityName?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  encounterNumber?: string | null;
  encounterType?: string | null;
  serviceType?: string | null;
  encounterStatus?: string | null;
  attendingStaffName?: string | null;
  admittedByStaffName?: string | null;
  currentBedAssignmentId?: string | null;
  currentBedId?: string | null;
  currentBedNumber?: string | null;
  currentBedType?: string | null;
  currentWardId?: string | null;
  currentWardName?: string | null;
  currentRoomId?: string | null;
  currentRoomNumber?: string | null;
  currentLocationId?: string | null;
  currentLocationName?: string | null;
  currentFacilityId?: string | null;
  currentFacilityName?: string | null;
  currentAssignmentStartsAt?: string | null;
}

export interface CreateAdmissionDTO {
  departmentId?: string | null;
  encounterId: string;
  patientId: string;
  admissionType?: string | null;
  admissionSource?: string | null;
  admissionReason?: string | null;
  admittedAt: string;
  expectedDischargeAt?: string | null;
}

export interface UpdateAdmissionDTO {
  admissionType?: string | null;
  admissionSource?: string | null;
  admissionReason?: string | null;
  admittedAt?: string;
  expectedDischargeAt?: string | null;
}

export interface AdmissionSearchDTO {
  encounterId?: string;
  patientId?: string;
  admissionNumber?: string;
  admissionType?: string;
  admissionSource?: string;
  status?: 'admitted' | 'discharged';
  admittedFrom?: string;
  admittedTo?: string;
  facilityName?: string;
  departmentName?: string;
  wardName?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface AdmissionListResult {
  data: Admission[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}
