export interface Bed {
  id: string;
  wardId: string;
  roomId: string | null;
  locationId: string | null;
  effectiveLocationId?: string | null;
  bedNumber: string;
  bedType: string | null;
  operationalStatus: string;
  active: boolean;
  metadata: Record<string, unknown>;
  facilityId?: string | null;
  facilityName?: string | null;
  wardName?: string | null;
  roomNumber?: string | null;
  locationName?: string | null;
}

export interface CreateBedDTO {
  wardId: string;
  roomId?: string | null;
  locationId?: string | null;
  bedNumber: string;
  bedType?: string | null;
  operationalStatus?: string;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UpdateBedDTO {
  wardId?: string;
  roomId?: string | null;
  locationId?: string | null;
  bedNumber?: string;
  bedType?: string | null;
  operationalStatus?: string;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface BedSearchDTO {
  facilityId?: string;
  wardId?: string;
  roomId?: string;
  locationId?: string;
  bedNumber?: string;
  bedType?: string;
  operationalStatus?: string;
  active?: boolean;
  availableOnly?: boolean;
  q?: string;
  page: number;
  limit: number;
}

export interface BedListResult {
  data: Bed[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}
