export interface Location {
  id: string;
  facilityId: string;
  departmentId: string | null;
  parentLocationId: string | null;

  code: string | null;
  name: string;
  locationType: string;
  floor: string | null;

  active: boolean;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface CreateLocationDTO {
  facilityId: string;
  departmentId?: string | null;
  parentLocationId?: string | null;

  code?: string | null;
  name: string;
  locationType: string;
  floor?: string | null;

  active?: boolean;

  metadata?: Record<string, unknown>;
}

export interface UpdateLocationDTO {
  departmentId?: string | null;
  parentLocationId?: string | null;

  code?: string | null;
  name?: string;
  locationType?: string;
  floor?: string | null;

  active?: boolean;

  metadata?: Record<string, unknown>;
}

export interface LocationSearchDTO {
  facilityId?: string;
  departmentId?: string;
  parentLocationId?: string | null;
  locationType?: string;
  floor?: string;
  active?: boolean;
  q?: string;

  page: number;
  limit: number;
}

export interface LocationListResult {
  data: Location[];

  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}