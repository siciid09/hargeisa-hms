export interface Condition {
  id: string;
  patientId: string;
  encounterId: string | null;
  codeSystem: string | null;
  code: string | null;
  name: string;
  category: string | null;
  clinicalStatus: string | null;
  verificationStatus: string | null;
  severity: string | null;
  onsetAt: string | null;
  abatementAt: string | null;
  diagnosedBy: string | null;
  recordedAt: string;
  note: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateConditionDTO {
  patientId: string;
  encounterId?: string | null;
  codeSystem?: string | null;
  code?: string | null;
  name: string;
  category?: string | null;
  clinicalStatus?: string | null;
  verificationStatus?: string | null;
  severity?: string | null;
  onsetAt?: string | null;
  abatementAt?: string | null;
  diagnosedBy?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateConditionDTO {
  encounterId?: string | null;
  codeSystem?: string | null;
  code?: string | null;
  name?: string;
  category?: string | null;
  clinicalStatus?: string | null;
  verificationStatus?: string | null;
  severity?: string | null;
  onsetAt?: string | null;
  abatementAt?: string | null;
  diagnosedBy?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ConditionSearchDTO {
  patientId?: string;
  encounterId?: string;
  codeSystem?: string;
  code?: string;
  name?: string;
  category?: string;
  clinicalStatus?: string;
  verificationStatus?: string;
  severity?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface ConditionListResult {
  data: Condition[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}