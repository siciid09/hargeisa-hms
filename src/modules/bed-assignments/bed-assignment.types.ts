export interface BedAssignment {
  id: string;
  admissionId: string;
  patientId: string;
  bedId: string;
  assignedByStaffId: string | null;
  startsAt: string;
  endsAt: string | null;
  status: string;
  reasonForChange: string | null;
  metadata: Record<string, unknown>;
  bedNumber?: string | null;
  bedType?: string | null;
  wardName?: string | null;
  roomNumber?: string | null;
  locationName?: string | null;
  facilityName?: string | null;
  assignedByName?: string | null;
}

export interface CreateBedAssignmentDTO {
  admissionId: string;
  patientId: string;
  bedId: string;
  assignedByStaffId?: string | null;
  startsAt?: string;
  endsAt?: string | null;
  status?: string;
  reasonForChange?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateBedAssignmentDTO {
  admissionId?: string;
  patientId?: string;
  bedId?: string;
  assignedByStaffId?: string | null;
  startsAt?: string;
  endsAt?: string | null;
  status?: string;
  reasonForChange?: string | null;
  metadata?: Record<string, unknown>;
}

export interface BedAssignmentSearchDTO {
  admissionId?: string;
  patientId?: string;
  bedId?: string;
  status?: string;
  assignedByStaffId?: string;
  startsFrom?: string;
  startsTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface BedAssignmentListResult {
  data: BedAssignment[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}
