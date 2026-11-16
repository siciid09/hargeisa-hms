/**
 * 20B — Asset Maintenance
 * Database table: hms.asset_maintenance
 */

export interface AssetMaintenanceRow {
  id: string;
  asset_id: string;
  maintenance_type: string;
  status: string;
  scheduled_at: Date | string | null;
  started_at: Date | string | null;
  completed_at: Date | string | null;
  performed_by_staff_id: string | null;
  vendor_name: string | null;
  cost: number | string | null;
  findings: string | null;
  work_performed: string | null;
  next_due_at: Date | string | null;
  created_at: Date | string;
}

export interface AssetMaintenance {
  id: string;
  assetId: string;
  maintenanceType: string;
  status: string;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  performedByStaffId: string | null;
  vendorName: string | null;
  cost: number | null;
  findings: string | null;
  workPerformed: string | null;
  nextDueAt: string | null;
  createdAt: string;
}

export interface CreateAssetMaintenanceDto {
  assetId: string;
  maintenanceType: string;
  status?: string;
  scheduledAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  performedByStaffId?: string | null;
  vendorName?: string | null;
  cost?: number | null;
  findings?: string | null;
  workPerformed?: string | null;
  nextDueAt?: string | null;
}

export interface UpdateAssetMaintenanceDto {
  assetId?: string;
  maintenanceType?: string;
  status?: string;
  scheduledAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  performedByStaffId?: string | null;
  vendorName?: string | null;
  cost?: number | null;
  findings?: string | null;
  workPerformed?: string | null;
  nextDueAt?: string | null;
}

export interface SearchAssetMaintenanceDto {
  assetId?: string;
  maintenanceType?: string;
  status?: string;
  performedByStaffId?: string;
  vendorName?: string;
  limit?: number;
  offset?: number;
}

export interface AssetMaintenanceListResult {
  items: AssetMaintenance[];
  total: number;
  limit: number;
  offset: number;
}