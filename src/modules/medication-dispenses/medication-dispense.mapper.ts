import type {
  MedicationDispense,
  MedicationDispenseRow,
} from './medication-dispense.types';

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
  value: number | string
): number {
  if (typeof value === 'number') {
    return value;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? parsed
    : 0;
}

export function mapMedicationDispenseRowToDomain(
  row: MedicationDispenseRow
): MedicationDispense {
  const dispensedAt =
    mapDateTime(row.dispensed_at);

  if (!dispensedAt) {
    throw new Error(
      'Medication dispense is missing dispensed_at.'
    );
  }

  return {
    id: row.id,
    medicationRequestId:
      row.medication_request_id,
    patientId:
      row.patient_id,
    medicationId:
      row.medication_id,
    encounterId:
      row.encounter_id,
    dispensedByStaffId:
      row.dispensed_by_staff_id,
    dispensedAt,
    quantity:
      mapNumber(row.quantity),
    unit:
      row.unit,
    daysSupply:
      row.days_supply,
    lotNumber:
      row.lot_number,
    expiryDate:
      row.expiry_date instanceof Date
        ? `${row.expiry_date.getUTCFullYear()}-${String(row.expiry_date.getUTCMonth() + 1).padStart(2, '0')}-${String(row.expiry_date.getUTCDate()).padStart(2, '0')}`
        : row.expiry_date,
    instructions:
      row.instructions,
    status:
      row.status,
    metadata:
      row.metadata ?? {},
    patientName: row.patient_name ?? null,
    medicalRecordNumber: row.medical_record_number ?? null,
    medicationGenericName: row.medication_generic_name ?? null,
    medicationBrandName: row.medication_brand_name ?? null,
    medicationStrength: row.medication_strength ?? null,
    medicationDosageForm: row.medication_dosage_form ?? null,
    prescriptionNumber: row.prescription_number ?? null,
    encounterNumber: row.encounter_number ?? null,
    dispensedByStaffName: row.dispensed_by_staff_name ?? null,
  };
}
