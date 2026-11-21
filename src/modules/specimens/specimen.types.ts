export interface Specimen {
  id: string;
  patientId: string;
  patientName?: string | null;
  mrn?: string | null;
  testNames?: string | null;
  encounterId: string | null;
  labOrderId: string | null;
  accessionNumber: string | null;
  specimenType: string;
  bodySite: string | null;
  collectedByStaffId: string | null;
  collectedByName?: string | null;
  collectedAt: string | null;
  receivedByStaffId: string | null;
  receivedByName?: string | null;
  receivedAt: string | null;
  status: string;
  rejectionReason: string | null;
  processingAt?: string | null;
  processingByStaffId?: string | null;
  processedAt?: string | null;
  processedByStaffId?: string | null;
  rejectedAt?: string | null;
  rejectedByStaffId?: string | null;
  containerType: string | null;
  volume: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateSpecimenDto {
  patientId: string;
  encounterId?: string | null;
  labOrderId?: string | null;
  accessionNumber?: string | null;
  specimenType: string;
  bodySite?: string | null;
  collectedByStaffId?: string | null;
  collectedAt?: string | null;
  receivedByStaffId?: string | null;
  receivedAt?: string | null;
  status?: string;
  rejectionReason?: string | null;
  containerType?: string | null;
  volume?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateSpecimenDto {
  patientId?: string;
  encounterId?: string | null;
  labOrderId?: string | null;
  accessionNumber?: string | null;
  specimenType?: string;
  bodySite?: string | null;
  collectedByStaffId?: string | null;
  collectedAt?: string | null;
  receivedByStaffId?: string | null;
  receivedAt?: string | null;
  status?: string;
  rejectionReason?: string | null;
  containerType?: string | null;
  volume?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchSpecimensDto {
  patientId?: string;
  encounterId?: string;
  labOrderId?: string;
  accessionNumber?: string;
  specimenType?: string;
  status?: string;
  collectedByStaffId?: string;
  receivedByStaffId?: string;
  limit?: number;
  offset?: number;
}

export interface SpecimenListResult {
  items: Specimen[];
  total: number;
  limit: number;
  offset: number;
}
