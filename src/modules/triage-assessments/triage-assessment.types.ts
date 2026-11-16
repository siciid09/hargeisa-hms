export interface TriageAssessment {
  id: string;
  patientId: string;
  encounterId: string;
  triageLevel: string | null;
  chiefComplaint: string | null;
  arrivalMode: string | null;
  assessedByStaffId: string | null;
  assessedAt: string;
  painScore: number | null;
  consciousnessLevel: string | null;
  notes: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateTriageAssessmentDTO {
  patientId: string;
  encounterId: string;
  triageLevel?: string | null;
  chiefComplaint?: string | null;
  arrivalMode?: string | null;
  assessedByStaffId?: string | null;
  assessedAt?: string;
  painScore?: number | null;
  consciousnessLevel?: string | null;
  notes?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateTriageAssessmentDTO {
  patientId?: string;
  encounterId?: string;
  triageLevel?: string | null;
  chiefComplaint?: string | null;
  arrivalMode?: string | null;
  assessedByStaffId?: string | null;
  assessedAt?: string;
  painScore?: number | null;
  consciousnessLevel?: string | null;
  notes?: string | null;
  metadata?: Record<string, unknown>;
}

export interface TriageAssessmentSearchDTO {
  patientId?: string;
  encounterId?: string;
  triageLevel?: string;
  arrivalMode?: string;
  assessedByStaffId?: string;
  consciousnessLevel?: string;
  assessedFrom?: string;
  assessedTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface TriageAssessmentListResult {
  data: TriageAssessment[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}