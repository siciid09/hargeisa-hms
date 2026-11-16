export interface Procedure {
  id: string;
  patientId: string;
  encounterId: string | null;
  serviceRequestId: string | null;
  codeSystem: string | null;
  code: string | null;
  name: string;
  status: string;
  performedStart: string | null;
  performedEnd: string | null;
  performerStaffId: string | null;
  locationId: string | null;
  reason: string | null;
  outcome: string | null;
  complications: string | null;
  note: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateProcedureDTO {
  patientId: string;
  encounterId?: string | null;
  serviceRequestId?: string | null;
  codeSystem?: string | null;
  code?: string | null;
  name: string;
  status?: string;
  performedStart?: string | null;
  performedEnd?: string | null;
  performerStaffId?: string | null;
  locationId?: string | null;
  reason?: string | null;
  outcome?: string | null;
  complications?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateProcedureDTO {
  encounterId?: string | null;
  serviceRequestId?: string | null;
  codeSystem?: string | null;
  code?: string | null;
  name?: string;
  status?: string;
  performedStart?: string | null;
  performedEnd?: string | null;
  performerStaffId?: string | null;
  locationId?: string | null;
  reason?: string | null;
  outcome?: string | null;
  complications?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ProcedureSearchDTO {
  patientId?: string;
  encounterId?: string;
  serviceRequestId?: string;
  codeSystem?: string;
  code?: string;
  name?: string;
  status?: string;
  performerStaffId?: string;
  locationId?: string;
  performedFrom?: string;
  performedTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface ProcedureListResult {
  data: Procedure[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}