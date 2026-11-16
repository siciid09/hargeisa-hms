export interface Facility {
  id: string;
  organizationId: string;

  code: string;
  name: string;
  facilityType: string | null;

  phone: string | null;
  email: string | null;

  addressLine1: string | null;
  addressLine2: string | null;

  city: string | null;
  region: string | null;
  countryCode: string | null;

  latitude: number | null;
  longitude: number | null;

  active: boolean;

  metadata: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

export interface CreateFacilityDTO {
  code: string;
  name: string;
  facilityType?: string | null;

  phone?: string | null;
  email?: string | null;

  addressLine1?: string | null;
  addressLine2?: string | null;

  city?: string | null;
  region?: string | null;
  countryCode?: string | null;

  latitude?: number | null;
  longitude?: number | null;

  active?: boolean;

  metadata?: Record<string, unknown>;
}

export interface UpdateFacilityDTO {
  code?: string;
  name?: string;
  facilityType?: string | null;

  phone?: string | null;
  email?: string | null;

  addressLine1?: string | null;
  addressLine2?: string | null;

  city?: string | null;
  region?: string | null;
  countryCode?: string | null;

  latitude?: number | null;
  longitude?: number | null;

  active?: boolean;

  metadata?: Record<string, unknown>;
}

export interface FacilitySearchDTO {
  q?: string;
  facilityType?: string;
  active?: boolean;
  page: number;
  limit: number;
}

export interface FacilityListResult {
  data: Facility[];

  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}