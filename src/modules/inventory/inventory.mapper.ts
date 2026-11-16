import type { InventoryDbRow, InventoryEntity } from './inventory.types';

const numericFields = new Set([
  'reorder_level', 'minimum_level', 'maximum_level', 'unit_cost',
  'quantity_on_hand', 'quantity_reserved', 'available_quantity',
  'total_on_hand', 'total_reserved', 'total_available',
  'quantity', 'quantity_requested', 'quantity_approved', 'quantity_issued',
  'total', 'limit', 'offset',
]);

function camelCase(value: string) {
  return value.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

function normalize(value: unknown, field: string): unknown {
  if (value === null || value === undefined) return value;
  if (numericFields.has(field) && typeof value === 'string') {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : value;
  }
  if (value instanceof Date && /(_at|_date)$/.test(field)) {
    if (/_date$/.test(field)) {
      const year = value.getFullYear();
      const month = String(value.getMonth() + 1).padStart(2, '0');
      const day = String(value.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    return value.toISOString();
  }
  return value;
}

export function mapInventoryRow(row: InventoryDbRow): InventoryEntity {
  return Object.fromEntries(
    Object.entries(row).map(([field, value]) => [camelCase(field), normalize(value, field)]),
  );
}

export function mapInventoryRows(rows: InventoryDbRow[]) {
  return rows.map(mapInventoryRow);
}
