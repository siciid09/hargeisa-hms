export interface LabOrder {
  id: string;
  serviceRequestId: string;
  patientId: string;
  patientName?: string | null;
  mrn?: string | null;
  testNames?: string | null;
  requestNumber?: string | null;
  encounterNumber?: string | null;
  requestedByName?: string | null;
  specimenCodes?: string | null;
  encounterId: string | null;
  testId: string | null;
  status: string;
  orderedAt: string;
  submittedAt?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  specimenRequired: boolean;
  instructions: string | null;
}

export interface CreateLabOrderDto {
  serviceRequestId: string;
  patientId: string;
  encounterId?: string | null;
  testId?: string | null;
  testIds?: string[];
  status?: string;
  orderedAt?: string;
  specimenRequired?: boolean;
  instructions?: string | null;
}

export interface UpdateLabOrderDto {
  serviceRequestId?: string;
  patientId?: string;
  encounterId?: string | null;
  testId?: string | null;
  status?: string;
  orderedAt?: string;
  specimenRequired?: boolean;
  instructions?: string | null;
}

export interface SearchLabOrdersDto {
  serviceRequestId?: string;
  patientId?: string;
  encounterId?: string;
  testId?: string;
  status?: string;
  specimenRequired?: boolean;
  limit?: number;
  offset?: number;
}

export interface LabOrderListResult {
  items: LabOrder[];
  total: number;
  limit: number;
  offset: number;
}
