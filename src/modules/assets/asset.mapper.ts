import type {
  Asset,
  AssetRow,
} from './asset.types';

function mapDate(
  value: Date | string | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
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

export function mapAssetRowToDomain(
  row: AssetRow
): Asset {
  return {
    id: row.id,
    organizationId:
      row.organization_id,
    facilityId:
      row.facility_id,
    assetNumber:
      row.asset_number,
    assetType:
      row.asset_type,
    name:
      row.name,
    manufacturer:
      row.manufacturer,
    model:
      row.model,
    serialNumber:
      row.serial_number,
    departmentId:
      row.department_id,
    locationId:
      row.location_id,
    purchaseDate:
      mapDate(row.purchase_date),
    purchaseCost:
      mapNumber(row.purchase_cost),
    warrantyExpiryDate:
      mapDate(
        row.warranty_expiry_date
      ),
    expectedLifeYears:
      mapNumber(
        row.expected_life_years
      ),
    status:
      row.status,
    criticality:
      row.criticality,
    metadata:
      row.metadata ?? {},
  };
}