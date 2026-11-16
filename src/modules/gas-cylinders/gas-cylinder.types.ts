/**
 * 19B — Gas Cylinders
 * Database table: hms.gas_cylinders
 */

export interface GasCylinderRow {
  id: string;
  facility_id: string;
  gas_type_id: string;
  cylinder_number: string;
  serial_number: string | null;
  capacity: number | string | null;
  capacity_unit: string | null;
  current_location_id: string | null;
  status: string;
  last_filled_at: Date | string | null;
  last_inspected_at: Date | string | null;
  next_inspection_at: Date | string | null;
  metadata: Record<string, unknown>;
}

export interface GasCylinder {
  id: string;
  facilityId: string;
  gasTypeId: string;
  cylinderNumber: string;
  serialNumber: string | null;
  capacity: number | null;
  capacityUnit: string | null;
  currentLocationId: string | null;
  status: string;
  lastFilledAt: string | null;
  lastInspectedAt: string | null;
  nextInspectionAt: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateGasCylinderDto {
  facilityId: string;
  gasTypeId: string;
  cylinderNumber: string;
  serialNumber?: string | null;
  capacity?: number | null;
  capacityUnit?: string | null;
  currentLocationId?: string | null;
  status?: string;
  lastFilledAt?: string | null;
  lastInspectedAt?: string | null;
  nextInspectionAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateGasCylinderDto {
  facilityId?: string;
  gasTypeId?: string;
  cylinderNumber?: string;
  serialNumber?: string | null;
  capacity?: number | null;
  capacityUnit?: string | null;
  currentLocationId?: string | null;
  status?: string;
  lastFilledAt?: string | null;
  lastInspectedAt?: string | null;
  nextInspectionAt?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchGasCylindersDto {
  facilityId?: string;
  gasTypeId?: string;
  cylinderNumber?: string;
  serialNumber?: string;
  currentLocationId?: string;
  status?: string;
  limit?: number;
  offset?: number;
}