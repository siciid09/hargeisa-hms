/**
 * 21C — Operating Theatre
 *
 * Backed by:
 * hms.locations
 *
 * Theatre records use:
 * location_type = 'theatre'
 */

export interface OperatingTheatreRow {
  id: string;
  facility_id: string;
  department_id: string | null;
  parent_location_id: string | null;
  code: string | null;
  name: string;
  location_type: string;
  floor: string | null;
  active: boolean;
  metadata: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface OperatingTheatre {
  id: string;
  facilityId: string;
  departmentId: string | null;
  parentLocationId: string | null;
  code: string | null;
  name: string;
  locationType: 'theatre';
  floor: string | null;
  active: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOperatingTheatreDto {
  facilityId: string;
  departmentId?: string | null;
  parentLocationId?: string | null;
  code?: string | null;
  name: string;
  floor?: string | null;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UpdateOperatingTheatreDto {
  facilityId?: string;
  departmentId?: string | null;
  parentLocationId?: string | null;
  code?: string | null;
  name?: string;
  floor?: string | null;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface SearchOperatingTheatresDto {
  facilityId?: string;
  departmentId?: string;
  parentLocationId?: string;
  code?: string;
  name?: string;
  floor?: string;
  active?: boolean;
  limit?: number;
  offset?: number;
}