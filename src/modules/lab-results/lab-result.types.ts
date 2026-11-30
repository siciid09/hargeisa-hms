export interface LabResult {
  patientName?: string;
  mrn?: string;
  testNames?: string | null;
  valuesSummary?: string | null;
  orderedTestName?: string | null;
  orderedTestCode?: string | null;
  testCatalogId?: string | null;
  id: string;
  labOrderId: string;
  labOrderItemId: string;
  specimenId: string | null;
  patientId: string;
  encounterId: string | null;
  resultStatus: string;
  versionNumber: number;
  resultText: string | null;
  conclusion: string | null;
  performedByStaffId: string | null;
  verifiedByStaffId: string | null;
  resultedAt: string | null;
  verifiedAt: string | null;
  criticalResult: boolean;
  criticalNotifiedAt: string | null;
  criticalNotifiedToStaffId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateLabResultDto {
  labOrderId: string;
  labOrderItemId?: string;
  specimenId?: string | null;
  patientId: string;
  encounterId?: string | null;
  resultStatus?: string;
  resultText?: string | null;
  conclusion?: string | null;
  performedByStaffId?: string | null;
  verifiedByStaffId?: string | null;
  resultedAt?: string | null;
  verifiedAt?: string | null;
  criticalResult?: boolean;
  criticalNotifiedAt?: string | null;
  criticalNotifiedToStaffId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateLabResultDto {
  labOrderId?: string;
  specimenId?: string | null;
  patientId?: string;
  encounterId?: string | null;
  resultStatus?: string;
  resultText?: string | null;
  conclusion?: string | null;
  performedByStaffId?: string | null;
  verifiedByStaffId?: string | null;
  resultedAt?: string | null;
  verifiedAt?: string | null;
  criticalResult?: boolean;
  criticalNotifiedAt?: string | null;
  criticalNotifiedToStaffId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchLabResultsDto {
  labOrderId?: string;
  specimenId?: string;
  patientId?: string;
  encounterId?: string;
  resultStatus?: string;
  performedByStaffId?: string;
  verifiedByStaffId?: string;
  criticalResult?: boolean;
  limit?: number;
  offset?: number;
}

export interface LabResultListResult {
  items: LabResult[];
  total: number;
  limit: number;
  offset: number;
}
