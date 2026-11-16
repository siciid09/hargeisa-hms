export interface ClinicalHandover {
  id: string;
  patientId: string;
  encounterId: string | null;
  departmentId: string | null;
  fromStaffId: string | null;
  toStaffId: string | null;
  handoverType: string;
  handedOverAt: string;
  situation: string | null;
  background: string | null;
  assessment: string | null;
  recommendation: string | null;
  pendingItems: string | null;
  acknowledgedAt: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateClinicalHandoverDto {
  patientId: string;
  encounterId?: string | null;
  departmentId?: string | null;
  fromStaffId?: string | null;
  toStaffId?: string | null;
  handoverType: string;
  handedOverAt?: string;
  situation?: string | null;
  background?: string | null;
  assessment?: string | null;
  recommendation?: string | null;
  pendingItems?: string | null;
  acknowledgedAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateClinicalHandoverDto {
  patientId?: string;
  encounterId?: string | null;
  departmentId?: string | null;
  fromStaffId?: string | null;
  toStaffId?: string | null;
  handoverType?: string;
  handedOverAt?: string;
  situation?: string | null;
  background?: string | null;
  assessment?: string | null;
  recommendation?: string | null;
  pendingItems?: string | null;
  acknowledgedAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchClinicalHandoversDto {
  patientId?: string;
  encounterId?: string;
  departmentId?: string;
  fromStaffId?: string;
  toStaffId?: string;
  handoverType?: string;
  acknowledged?: boolean;
  limit?: number;
  offset?: number;
}

export interface ClinicalHandoverListResult {
  items: ClinicalHandover[];
  total: number;
  limit: number;
  offset: number;
}