export interface Encounter {
  id: string;
  facilityId: string;
  patientId: string;
  appointmentId: string | null;
  encounterNumber: string;
  encounterType: string;
  serviceType: string | null;
  departmentId: string | null;
  locationId: string | null;
  attendingStaffId: string | null;
  status: string;
  priority: string | null;
  reasonForVisit: string | null;
  startedAt: string | null;
  endedAt: string | null;
  dischargeDisposition: string | null;
  createdBy: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  facilityName?: string | null;
  departmentName?: string | null;
  attendingStaffName?: string | null;
  attendingStaffProfessionalTitle?: string | null;
}

export interface CreateEncounterDTO {
  facilityId: string;
  patientId: string;
  appointmentId?: string | null;
  encounterNumber?: string;
  encounterType: string;
  serviceType?: string | null;
  departmentId?: string | null;
  locationId?: string | null;
  attendingStaffId?: string | null;
  status?: string;
  priority?: string | null;
  reasonForVisit?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  dischargeDisposition?: string | null;
  createdBy?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateEncounterDTO {
  facilityId?: string;
  patientId?: string;
  appointmentId?: string | null;
  encounterNumber?: string;
  encounterType?: string;
  serviceType?: string | null;
  departmentId?: string | null;
  locationId?: string | null;
  attendingStaffId?: string | null;
  status?: string;
  priority?: string | null;
  reasonForVisit?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  dischargeDisposition?: string | null;
  metadata?: Record<string, unknown>;
}

export interface EncounterSearchDTO {
  facilityId?: string;
  patientId?: string;
  appointmentId?: string;
  departmentId?: string;
  locationId?: string;
  attendingStaffId?: string;
  encounterNumber?: string;
  encounterType?: string;
  serviceType?: string;
  status?: string;
  priority?: string;
  startedFrom?: string;
  startedTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface EncounterListResult {
  data: Encounter[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}
