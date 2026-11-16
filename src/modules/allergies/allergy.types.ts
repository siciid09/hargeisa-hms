export interface Allergy {
  id: string;
  patientId: string;
  encounterId: string | null;
  substanceCode: string | null;
  substanceName: string;
  allergyType: string | null;
  clinicalStatus: string | null;
  verificationStatus: string | null;
  criticality: string | null;
  reactionSummary: string | null;
  onsetAt: string | null;
  recordedBy: string | null;
  recordedAt: string;
  note: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateAllergyDTO {
  patientId: string;
  encounterId?: string | null;
  substanceCode?: string | null;
  substanceName: string;
  allergyType?: string | null;
  clinicalStatus?: string | null;
  verificationStatus?: string | null;
  criticality?: string | null;
  reactionSummary?: string | null;
  onsetAt?: string | null;
  recordedBy?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateAllergyDTO {
  encounterId?: string | null;
  substanceCode?: string | null;
  substanceName?: string;
  allergyType?: string | null;
  clinicalStatus?: string | null;
  verificationStatus?: string | null;
  criticality?: string | null;
  reactionSummary?: string | null;
  onsetAt?: string | null;
  recordedBy?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AllergySearchDTO {
  patientId?: string;
  encounterId?: string;
  substanceCode?: string;
  substanceName?: string;
  allergyType?: string;
  clinicalStatus?: string;
  verificationStatus?: string;
  criticality?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface AllergyListResult {
  data: Allergy[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}