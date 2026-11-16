import type {
  Medication,
  MedicationRow,
} from './medication.types';

export function mapMedicationRowToDomain(
  row: MedicationRow
): Medication {
  return {
    id: row.id,
    organizationId:
      row.organization_id,
    code:
      row.code,
    genericName:
      row.generic_name,
    brandName:
      row.brand_name,
    dosageForm:
      row.dosage_form,
    strength:
      row.strength,
    route:
      row.route,
    manufacturer:
      row.manufacturer,
    controlledClass:
      row.controlled_class,
    active:
      row.active,
    metadata:
      row.metadata ?? {},
  };
}