import type {
  MedicationAdministration,
  MedicationAdministrationRow,
} from './medication-administration.types';

function mapDateTime(
  value: Date | string
): string {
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

export function mapMedicationAdministrationRowToDomain(
  row: MedicationAdministrationRow
): MedicationAdministration {
  return {
    id: row.id,
    medicationRequestId:
      row.medication_request_id,
    patientId:
      row.patient_id,
    encounterId:
      row.encounter_id,
    medicationId:
      row.medication_id,
    administeredByStaffId:
      row.administered_by_staff_id,
    administeredAt:
      mapDateTime(
        row.administered_at
      ),
    doseQuantity:
      mapNumber(
        row.dose_quantity
      ),
    doseUnit:
      row.dose_unit,
    route:
      row.route,
    site:
      row.site,
    status:
      row.status,
    notGivenReason:
      row.not_given_reason,
    note:
      row.note,
    patientName: row.patient_name ?? null,
    medicalRecordNumber: row.medical_record_number ?? null,
    medicationGenericName: row.medication_generic_name ?? null,
    medicationBrandName: row.medication_brand_name ?? null,
    medicationStrength: row.medication_strength ?? null,
    medicationDosageForm: row.medication_dosage_form ?? null,
    prescriptionNumber: row.prescription_number ?? null,
    encounterNumber: row.encounter_number ?? null,
    administeredByStaffName: row.administered_by_staff_name ?? null,
  };
}
