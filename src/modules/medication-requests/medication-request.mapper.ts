import type {
  MedicationRequest,
  MedicationRequestRow,
} from './medication-request.types';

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

export function mapMedicationRequestRowToDomain(
  row: MedicationRequestRow
): MedicationRequest {
  return {
    id: row.id,
    patientId:
      row.patient_id,
    encounterId:
      row.encounter_id,
    medicationId:
      row.medication_id,
    prescriptionNumber:
      row.prescription_number,
    status:
      row.status,
    intent:
      row.intent,
    priority:
      row.priority,
    requestedByStaffId:
      row.requested_by_staff_id,
    authoredAt:
      mapDateTime(row.authored_at) ??
      new Date().toISOString(),
    doseText:
      row.dose_text,
    doseQuantity:
      mapNumber(row.dose_quantity),
    doseUnit:
      row.dose_unit,
    route:
      row.route,
    frequencyText:
      row.frequency_text,
    frequencyPerDay:
      mapNumber(
        row.frequency_per_day
      ),
    durationDays:
      row.duration_days,
    quantityPrescribed:
      mapNumber(
        row.quantity_prescribed
      ),
    // M4: how much has been given so far (cancelled dispenses do not count).
    dispensedQuantity:
      mapNumber(
        row.dispensed_quantity ?? null
      ),
    refillsAllowed:
      row.refills_allowed,
    startAt:
      mapDateTime(row.start_at),
    endAt:
      mapDateTime(row.end_at),
    asNeeded:
      row.as_needed,
    asNeededReason:
      row.as_needed_reason,
    instructions:
      row.instructions,
    reason:
      row.reason,
    discontinuedAt:
      mapDateTime(
        row.discontinued_at
      ),
    discontinuedByStaffId:
      row.discontinued_by_staff_id,
    discontinuationReason:
      row.discontinuation_reason,
    metadata:
      row.metadata ?? {},
    patientName: row.patient_name ?? null,
    medicalRecordNumber: row.medical_record_number ?? null,
    medicationGenericName: row.medication_generic_name ?? null,
    medicationBrandName: row.medication_brand_name ?? null,
    medicationStrength: row.medication_strength ?? null,
    medicationDosageForm: row.medication_dosage_form ?? null,
    encounterNumber: row.encounter_number ?? null,
    requestedByStaffName: row.requested_by_staff_name ?? null,
  };
}
