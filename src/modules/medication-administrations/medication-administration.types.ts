/**
 * 16D — Medication Administration
 * Database table: hms.medication_administrations
 */

export interface MedicationAdministrationRow {
  id: string;
  medication_request_id: string | null;
  patient_id: string;
  encounter_id: string;
  medication_id: string;
  administered_by_staff_id: string | null;
  administered_at: Date | string;
  dose_quantity: number | string | null;
  dose_unit: string | null;
  route: string | null;
  site: string | null;
  status: string;
  not_given_reason: string | null;
  note: string | null;
  patient_name?: string | null;
  medical_record_number?: string | null;
  medication_generic_name?: string | null;
  medication_brand_name?: string | null;
  medication_strength?: string | null;
  medication_dosage_form?: string | null;
  prescription_number?: string | null;
  encounter_number?: string | null;
  administered_by_staff_name?: string | null;
}

export interface MedicationAdministration {
  id: string;
  medicationRequestId: string | null;
  patientId: string;
  encounterId: string;
  medicationId: string;
  administeredByStaffId: string | null;
  administeredAt: string;
  doseQuantity: number | null;
  doseUnit: string | null;
  route: string | null;
  site: string | null;
  status: string;
  notGivenReason: string | null;
  note: string | null;
  patientName?: string | null;
  medicalRecordNumber?: string | null;
  medicationGenericName?: string | null;
  medicationBrandName?: string | null;
  medicationStrength?: string | null;
  medicationDosageForm?: string | null;
  prescriptionNumber?: string | null;
  encounterNumber?: string | null;
  administeredByStaffName?: string | null;
}

export interface CreateMedicationAdministrationDto {
  medicationRequestId?: string | null;
  patientId: string;
  encounterId: string;
  medicationId: string;
  administeredByStaffId?: string | null;
  administeredAt?: string;
  doseQuantity?: number | null;
  doseUnit?: string | null;
  route?: string | null;
  site?: string | null;
  status?: string;
  notGivenReason?: string | null;
  note?: string | null;
}

export interface UpdateMedicationAdministrationDto {
  medicationRequestId?: string | null;
  patientId?: string;
  encounterId?: string;
  medicationId?: string;
  administeredByStaffId?: string | null;
  administeredAt?: string;
  doseQuantity?: number | null;
  doseUnit?: string | null;
  route?: string | null;
  site?: string | null;
  status?: string;
  notGivenReason?: string | null;
  note?: string | null;
}

export interface SearchMedicationAdministrationsDto {
  medicationRequestId?: string;
  patientId?: string;
  encounterId?: string;
  medicationId?: string;
  administeredByStaffId?: string;
  status?: string;
  route?: string;
  site?: string;
  limit?: number;
  offset?: number;
}

export interface MedicationAdministrationListResult {
  items: MedicationAdministration[];
  total: number;
  limit: number;
  offset: number;
}
