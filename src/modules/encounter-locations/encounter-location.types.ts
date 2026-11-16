export interface EncounterLocation {
  id: string;
  encounterId: string;
  locationId: string;
  status: string | null;
  startsAt: string;
  endsAt: string | null;
}

export interface CreateEncounterLocationDTO {
  encounterId: string;
  locationId: string;
  status?: string | null;
  startsAt?: string;
  endsAt?: string | null;
}

export interface UpdateEncounterLocationDTO {
  locationId?: string;
  status?: string | null;
  startsAt?: string;
  endsAt?: string | null;
}

export interface EncounterLocationSearchDTO {
  encounterId?: string;
  locationId?: string;
  status?: string;
  startsFrom?: string;
  startsTo?: string;
  page: number;
  limit: number;
}

export interface EncounterLocationListResult {
  data: EncounterLocation[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}