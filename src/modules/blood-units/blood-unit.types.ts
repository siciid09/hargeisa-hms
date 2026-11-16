/**
 * 17C — Blood Units
 * Database table: hms.blood_units
 */

export interface BloodUnitRow {
  id: string;
  donation_id: string | null;
  facility_id: string;
  unit_number: string;
  component_type: string;
  blood_group: string | null;
  rhesus_factor: string | null;
  volume_ml: number | string | null;
  collected_at: Date | string | null;
  expires_at: Date | string | null;
  storage_location_id: string | null;
  status: string;
  quarantine_reason: string | null;
  metadata: Record<string, unknown>;
}

export interface BloodUnit {
  id: string;
  donationId: string | null;
  facilityId: string;
  unitNumber: string;
  componentType: string;
  bloodGroup: string | null;
  rhesusFactor: string | null;
  volumeMl: number | null;
  collectedAt: string | null;
  expiresAt: string | null;
  storageLocationId: string | null;
  status: string;
  quarantineReason: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateBloodUnitDto {
  donationId?: string | null;
  facilityId: string;
  unitNumber: string;
  componentType: string;
  bloodGroup?: string | null;
  rhesusFactor?: string | null;
  volumeMl?: number | null;
  collectedAt?: string | null;
  expiresAt?: string | null;
  storageLocationId?: string | null;
  status?: string;
  quarantineReason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateBloodUnitDto {
  donationId?: string | null;
  facilityId?: string;
  unitNumber?: string;
  componentType?: string;
  bloodGroup?: string | null;
  rhesusFactor?: string | null;
  volumeMl?: number | null;
  collectedAt?: string | null;
  expiresAt?: string | null;
  storageLocationId?: string | null;
  status?: string;
  quarantineReason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchBloodUnitsDto {
  donationId?: string;
  facilityId?: string;
  unitNumber?: string;
  componentType?: string;
  bloodGroup?: string;
  rhesusFactor?: string;
  storageLocationId?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export interface BloodUnitListResult {
  items: BloodUnit[];
  total: number;
  limit: number;
  offset: number;
}