/**
 * 23B — ICU Beds
 *
 * ICU bed configuration is stored in hms.icu_beds; bed_id references the
 * shared physical hms.beds row.
 */

export interface IcuBedRow {
  id: string;
  ward_id: string;
  room_id: string | null;
  location_id: string | null;
  bed_number: string;
  bed_type: string | null;
  operational_status: string;
  active: boolean;
  metadata: Record<string, unknown>;
}

export interface IcuBed {
  id: string;
  wardId: string;
  roomId: string | null;
  locationId: string | null;
  bedNumber: string;
  bedType: string | null;
  operationalStatus: string;
  active: boolean;
  metadata: Record<string, unknown>;
}

export interface CreateIcuBedDto {
  wardId: string;
  roomId?: string | null;
  locationId?: string | null;
  bedNumber: string;
  bedType?: string | null;
  operationalStatus?: string;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UpdateIcuBedDto {
  wardId?: string;
  roomId?: string | null;
  locationId?: string | null;
  bedNumber?: string;
  bedType?: string | null;
  operationalStatus?: string;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface SearchIcuBedsDto {
  wardId?: string;
  roomId?: string;
  locationId?: string;
  bedNumber?: string;
  bedType?: string;
  operationalStatus?: string;
  active?: boolean;
  limit?: number;
  offset?: number;
}
