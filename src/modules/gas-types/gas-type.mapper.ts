import type {
  GasType,
  GasTypeRow,
} from './gas-type.types';

export function mapGasTypeRowToDomain(
  row: GasTypeRow
): GasType {
  return {
    id: row.id,
    organizationId:
      row.organization_id,
    code: row.code,
    name: row.name,
    unit: row.unit,
    active: row.active,
  };
}