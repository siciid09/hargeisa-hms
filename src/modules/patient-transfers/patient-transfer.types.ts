export interface PatientTransfer {
  id: string;
  facilityId: string;
  patientId: string;
  encounterId: string;
  admissionId: string | null;
  transferNumber: string;
  transferType: string;
  priority: string | null;

  fromFacilityId: string | null;
  toFacilityId: string | null;

  fromDepartmentId: string | null;
  toDepartmentId: string | null;

  fromLocationId: string | null;
  toLocationId: string | null;

  fromBedId: string | null;
  toBedId: string | null;

  requestedByStaffId: string | null;
  requestedAt: string;

  reason: string;
  clinicalSummary: string | null;
  transportRequirements: string | null;

  status: string;

  acceptedByStaffId: string | null;
  acceptedAt: string | null;

  departedAt: string | null;
  arrivedAt: string | null;
  completedAt: string | null;

  cancelledAt: string | null;
  cancellationReason: string | null;

  externalDestinationName: string | null;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface CreatePatientTransferDTO {
  facilityId: string;
  patientId: string;
  encounterId: string;
  admissionId?: string | null;
  transferNumber?: string;
  transferType: string;
  priority?: string | null;

  fromFacilityId?: string | null;
  toFacilityId?: string | null;

  fromDepartmentId?: string | null;
  toDepartmentId?: string | null;

  fromLocationId?: string | null;
  toLocationId?: string | null;

  fromBedId?: string | null;
  toBedId?: string | null;

  requestedByStaffId?: string | null;
  requestedAt?: string;

  reason: string;
  clinicalSummary?: string | null;
  transportRequirements?: string | null;

  status?: string;

  acceptedByStaffId?: string | null;
  acceptedAt?: string | null;

  departedAt?: string | null;
  arrivedAt?: string | null;
  completedAt?: string | null;

  cancelledAt?: string | null;
  cancellationReason?: string | null;

  externalDestinationName?: string | null;

  metadata?: Record<string, unknown>;
}

export interface UpdatePatientTransferDTO {
  facilityId?: string;
  patientId?: string;
  encounterId?: string;
  admissionId?: string | null;
  transferNumber?: string;
  transferType?: string;
  priority?: string | null;

  fromFacilityId?: string | null;
  toFacilityId?: string | null;

  fromDepartmentId?: string | null;
  toDepartmentId?: string | null;

  fromLocationId?: string | null;
  toLocationId?: string | null;

  fromBedId?: string | null;
  toBedId?: string | null;

  requestedByStaffId?: string | null;
  requestedAt?: string;

  reason?: string;
  clinicalSummary?: string | null;
  transportRequirements?: string | null;

  status?: string;

  acceptedByStaffId?: string | null;
  acceptedAt?: string | null;

  departedAt?: string | null;
  arrivedAt?: string | null;
  completedAt?: string | null;

  cancelledAt?: string | null;
  cancellationReason?: string | null;

  externalDestinationName?: string | null;

  metadata?: Record<string, unknown>;
}

export interface PatientTransferSearchDTO {
  facilityId?: string;
  patientId?: string;
  encounterId?: string;
  admissionId?: string;

  transferNumber?: string;
  transferType?: string;
  priority?: string;
  status?: string;

  fromFacilityId?: string;
  toFacilityId?: string;

  fromDepartmentId?: string;
  toDepartmentId?: string;

  fromBedId?: string;
  toBedId?: string;

  requestedByStaffId?: string;

  requestedFrom?: string;
  requestedTo?: string;

  q?: string;

  page: number;
  limit: number;
}

export interface PatientTransferListResult {
  data: PatientTransfer[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}