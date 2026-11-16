import {
  LabTestCatalog,
} from './lab-test-catalog.types';

export interface LabTestCatalogRow {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  category: string | null;
  specimen_type: string | null;
  unit: string | null;
  reference_range_text: string | null;
  turnaround_minutes: number | null;
  price: string | number | null;
  active: boolean;
  metadata: Record<string, unknown> | null;
}

export function mapLabTestCatalogRowToDomain(
  row: LabTestCatalogRow
): LabTestCatalog {
  return {
    id: row.id,
    organizationId:
      row.organization_id,
    code: row.code,
    name: row.name,
    category: row.category,
    specimenType:
      row.specimen_type,
    unit: row.unit,
    referenceRangeText:
      row.reference_range_text,
    turnaroundMinutes:
      row.turnaround_minutes,
    price:
      row.price === null
        ? null
        : Number(row.price),
    active: row.active,
    metadata:
      row.metadata ?? {},
  };
}