export interface ClinicalNote {
  id: string;
  patientId: string;
  encounterId: string | null;
  authorStaffId: string | null;
  noteType: string;
  title: string | null;
  body: string;
  status: string;
  signedAt: string | null;
  signedBy: string | null;
  amendedFromNoteId: string | null;
  confidential: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateClinicalNoteDTO {
  patientId: string;
  encounterId?: string | null;
  authorStaffId?: string | null;
  noteType: string;
  title?: string | null;
  body: string;
  status?: string;
  signedAt?: string | null;
  signedBy?: string | null;
  amendedFromNoteId?: string | null;
  confidential?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UpdateClinicalNoteDTO {
  encounterId?: string | null;
  authorStaffId?: string | null;
  noteType?: string;
  title?: string | null;
  body?: string;
  status?: string;
  signedAt?: string | null;
  signedBy?: string | null;
  amendedFromNoteId?: string | null;
  confidential?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ClinicalNoteSearchDTO {
  patientId?: string;
  encounterId?: string;
  authorStaffId?: string;
  noteType?: string;
  status?: string;
  confidential?: boolean;
  q?: string;
  page: number;
  limit: number;
}

export interface ClinicalNoteListResult {
  data: ClinicalNote[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}