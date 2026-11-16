export interface ProviderSchedule {
  id: string;
  staffId: string;
  departmentId: string | null;
  locationId: string | null;
  weekday: number | null;
  startsTime: string | null;
  endsTime: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  slotMinutes: number | null;
  active: boolean;
  metadata: Record<string, unknown>;
}

export interface CreateProviderScheduleDTO {
  staffId: string;
  departmentId?: string | null;
  locationId?: string | null;
  weekday?: number | null;
  startsTime?: string | null;
  endsTime?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  slotMinutes?: number | null;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UpdateProviderScheduleDTO {
  departmentId?: string | null;
  locationId?: string | null;
  weekday?: number | null;
  startsTime?: string | null;
  endsTime?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  slotMinutes?: number | null;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ProviderScheduleSearchDTO {
  staffId?: string;
  departmentId?: string;
  locationId?: string;
  weekday?: number;
  active?: boolean;
  effectiveFrom?: string;
  effectiveTo?: string;
  page: number;
  limit: number;
}

export interface ProviderScheduleListResult {
  data: ProviderSchedule[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}