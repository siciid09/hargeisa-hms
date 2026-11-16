export interface ServiceRequest {
  id: string;
  facilityId: string;
  patientId: string;
  encounterId: string | null;
  requestNumber: string;
  requestType: string;
  category: string | null;
  serviceCode: string | null;
  serviceName: string;
  status: string;
  intent: string;
  priority: string | null;
  requestedByStaffId: string | null;
  requestedDepartmentId: string | null;
  performerDepartmentId: string | null;
  performerStaffId: string | null;
  requestedAt: string;
  scheduledAt: string | null;
  reason: string | null;
  clinicalInformation: string | null;
  instructions: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateServiceRequestDTO {
  facilityId: string;
  patientId: string;
  encounterId?: string | null;
  requestNumber?: string;
  requestType: string;
  category?: string | null;
  serviceCode?: string | null;
  serviceName: string;
  status?: string;
  intent?: string;
  priority?: string | null;
  requestedByStaffId?: string | null;
  requestedDepartmentId?: string | null;
  performerDepartmentId?: string | null;
  performerStaffId?: string | null;
  requestedAt?: string;
  scheduledAt?: string | null;
  reason?: string | null;
  clinicalInformation?: string | null;
  instructions?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateServiceRequestDTO {
  facilityId?: string;
  patientId?: string;
  encounterId?: string | null;
  requestNumber?: string;
  requestType?: string;
  category?: string | null;
  serviceCode?: string | null;
  serviceName?: string;
  status?: string;
  intent?: string;
  priority?: string | null;
  requestedByStaffId?: string | null;
  requestedDepartmentId?: string | null;
  performerDepartmentId?: string | null;
  performerStaffId?: string | null;
  scheduledAt?: string | null;
  reason?: string | null;
  clinicalInformation?: string | null;
  instructions?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ServiceRequestSearchDTO {
  facilityId?: string;
  patientId?: string;
  encounterId?: string;
  requestNumber?: string;
  requestType?: string;
  category?: string;
  serviceCode?: string;
  serviceName?: string;
  status?: string;
  intent?: string;
  priority?: string;
  requestedByStaffId?: string;
  requestedDepartmentId?: string;
  performerDepartmentId?: string;
  performerStaffId?: string;
  requestedFrom?: string;
  requestedTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface ServiceRequestListResult {
  data: ServiceRequest[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}