import type {
  AssetMaintenance,
  AssetMaintenanceRow,
} from './asset-maintenance.types';

function mapDateTime(
  value: Date | string | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

function mapNumber(
  value: number | string | null
): number | null {
  if (value === null) {
    return null;
  }

  if (typeof value === 'number') {
    return value;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

export function mapAssetMaintenanceRowToDomain(
  row: AssetMaintenanceRow
): AssetMaintenance {
  const createdAt =
    mapDateTime(row.created_at);

  if (!createdAt) {
    throw new Error(
      'Asset maintenance record is missing created_at.'
    );
  }

  return {
    id: row.id,
    assetId:
      row.asset_id,
    maintenanceType:
      row.maintenance_type,
    status:
      row.status,
    scheduledAt:
      mapDateTime(
        row.scheduled_at
      ),
    startedAt:
      mapDateTime(
        row.started_at
      ),
    completedAt:
      mapDateTime(
        row.completed_at
      ),
    performedByStaffId:
      row.performed_by_staff_id,
    vendorName:
      row.vendor_name,
    cost:
      mapNumber(row.cost),
    findings:
      row.findings,
    workPerformed:
      row.work_performed,
    nextDueAt:
      mapDateTime(
        row.next_due_at
      ),
    createdAt,
  };
}