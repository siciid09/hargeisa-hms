/**
 * 20A — Assets
 * Database table: hms.assets
 */

export interface AssetRow {
  id: string;
  organization_id: string;
  facility_id: string | null;
  asset_number: string;
  asset_type: string;
  name: string;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  department_id: string | null;
  location_id: string | null;
  purchase_date: Date | string | null;
  purchase_cost: number | string | null;
  warranty_expiry_date: Date | string | null;
  expected_life_years: number | string | null;
  status: string;
  criticality: string | null;
  metadata: Record<string, unknown>;
}

export interface Asset {
  id: string;
  organizationId: string;
  facilityId: string | null;
  assetNumber: string;
  assetType: string;
  name: string;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  departmentId: string | null;
  locationId: string | null;
  purchaseDate: string | null;
  purchaseCost: number | null;
  warrantyExpiryDate: string | null;
  expectedLifeYears: number | null;
  status: string;
  criticality: string | null;
  metadata: Record<string, unknown>;
}

export interface CreateAssetDto {
  facilityId?: string | null;
  assetNumber: string;
  assetType: string;
  name: string;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  departmentId?: string | null;
  locationId?: string | null;
  purchaseDate?: string | null;
  purchaseCost?: number | null;
  warrantyExpiryDate?: string | null;
  expectedLifeYears?: number | null;
  status?: string;
  criticality?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateAssetDto {
  facilityId?: string | null;
  assetNumber?: string;
  assetType?: string;
  name?: string;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  departmentId?: string | null;
  locationId?: string | null;
  purchaseDate?: string | null;
  purchaseCost?: number | null;
  warrantyExpiryDate?: string | null;
  expectedLifeYears?: number | null;
  status?: string;
  criticality?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchAssetsDto {
  facilityId?: string;
  assetNumber?: string;
  assetType?: string;
  name?: string;
  manufacturer?: string;
  serialNumber?: string;
  departmentId?: string;
  locationId?: string;
  status?: string;
  criticality?: string;
  limit?: number;
  offset?: number;
}

export interface AssetListResult {
  items: Asset[];
  total: number;
  limit: number;
  offset: number;
}