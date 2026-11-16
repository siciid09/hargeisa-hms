export interface CarePlan {
  id: string;
  patientId: string;
  encounterId: string | null;
  title: string;
  description: string | null;
  status: string;
  intent: string | null;
  startsAt: string | null;
  endsAt: string | null;
  authorStaffId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCarePlanDTO {
  patientId: string;
  encounterId?: string | null;
  title: string;
  description?: string | null;
  status?: string;
  intent?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  authorStaffId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateCarePlanDTO {
  encounterId?: string | null;
  title?: string;
  description?: string | null;
  status?: string;
  intent?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  authorStaffId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface CarePlanSearchDTO {
  patientId?: string;
  encounterId?: string;
  authorStaffId?: string;
  status?: string;
  intent?: string;
  startsFrom?: string;
  startsTo?: string;
  q?: string;
  page: number;
  limit: number;
}

export interface CarePlanListResult {
  data: CarePlan[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}