export interface EmergencyEvent {
  id: string;
  encounterId: string;
  patientId: string;
  eventType: string;
  severity: string | null;
  startedAt: string;
  endedAt: string | null;
  leadStaffId: string | null;
  summary: string | null;
  outcome: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateEmergencyEventDTO {
  encounterId: string;
  patientId: string;
  eventType: string;
  severity?: string | null;
  startedAt?: string;
  endedAt?: string | null;
  leadStaffId?: string | null;
  summary?: string | null;
  outcome?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateEmergencyEventDTO {
  encounterId?: string;
  patientId?: string;
  eventType?: string;
  severity?: string | null;
  startedAt?: string;
  endedAt?: string | null;
  leadStaffId?: string | null;
  summary?: string | null;
  outcome?: string | null;
  metadata?: Record<string, unknown>;
}

export interface EmergencyEventSearchDTO {
  encounterId?: string;
  patientId?: string;
  eventType?: string;
  severity?: string;
  leadStaffId?: string;
  startedFrom?: string;
  startedTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface EmergencyEventListResult {
  data: EmergencyEvent[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}