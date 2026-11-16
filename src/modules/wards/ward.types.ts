export interface Ward {
  id: string;
  facilityId: string;
  departmentId: string | null;
  locationId: string | null;
  code: string;
  name: string;
  wardType: string | null;
  sexRestriction: string | null;
  active: boolean;
}

export interface CreateWardDTO {
  facilityId: string;
  departmentId?: string | null;
  locationId?: string | null;
  code: string;
  name: string;
  wardType?: string | null;
  sexRestriction?: string | null;
  active?: boolean;
}

export interface UpdateWardDTO {
  facilityId?: string;
  departmentId?: string | null;
  locationId?: string | null;
  code?: string;
  name?: string;
  wardType?: string | null;
  sexRestriction?: string | null;
  active?: boolean;
}

export interface WardSearchDTO {
  facilityId?: string;
  departmentId?: string;
  locationId?: string;
  code?: string;
  name?: string;
  wardType?: string;
  sexRestriction?: string;
  active?: boolean;
  q?: string;
  page: number;
  limit: number;
}

export interface WardListResult {
  data: Ward[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}