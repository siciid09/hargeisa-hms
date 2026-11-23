/**
 * 16B — Medication Requests / Prescriptions
 * Database table: hms.medication_requests
 */

export interface MedicationRequestRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  medication_id: string;
  prescription_number: string | null;
  status: string;
  intent: string;
  priority: string | null;
  requested_by_staff_id: string | null;
  authored_at: Date | string;
  dose_text: string | null;
  dose_quantity: number | string | null;
  dose_unit: string | null;
  route: string | null;
  frequency_text: string | null;
  frequency_per_day: number | string | null;
  duration_days: number | null;
  quantity_prescribed: number | string | null;
  dispensed_quantity?: number | string | null;
  refills_allowed: number | null;
  start_at: Date | string | null;
  end_at: Date | string | null;
  as_needed: boolean;
  as_needed_reason: string | null;
  instructions: string | null;
  reason: string | null;
  discontinued_at: Date | string | null;
  discontinued_by_staff_id: string | null;
  discontinuation_reason: string | null;
  metadata: Record<string, unknown>;
  patient_name?: string | null;
  medical_record_number?: string | null;
  medication_generic_name?: string | null;
  medication_brand_name?: string | null;
  medication_strength?: string | null;
  medication_dosage_form?: string | null;
  encounter_number?: string | null;
  requested_by_staff_name?: string | null;
}

export interface MedicationRequest {
  id: string;
  patientId: string;
  encounterId: string | null;
  medicationId: string;
  prescriptionNumber: string | null;
  status: string;
  intent: string;
  priority: string | null;
  requestedByStaffId: string | null;
  authoredAt: string;
  doseText: string | null;
  doseQuantity: number | null;
  doseUnit: string | null;
  route: string | null;
  frequencyText: string | null;
  frequencyPerDay: number | null;
  durationDays: number | null;
  quantityPrescribed: number | null;
  dispensedQuantity?: number | null;
  refillsAllowed: number | null;
  startAt: string | null;
  endAt: string | null;
  asNeeded: boolean;
  asNeededReason: string | null;
  instructions: string | null;
  reason: string | null;
  discontinuedAt: string | null;
  discontinuedByStaffId: string | null;
  discontinuationReason: string | null;
  metadata: Record<string, unknown>;
  patientName?: string | null;
  medicalRecordNumber?: string | null;
  medicationGenericName?: string | null;
  medicationBrandName?: string | null;
  medicationStrength?: string | null;
  medicationDosageForm?: string | null;
  encounterNumber?: string | null;
  requestedByStaffName?: string | null;
}

export interface CreateMedicationRequestDto {
  patientId: string;
  encounterId?: string | null;
  medicationId: string;
  prescriptionNumber?: string | null;
  status?: string;
  intent?: string;
  priority?: string | null;
  requestedByStaffId?: string | null;
  authoredAt?: string;
  doseText?: string | null;
  doseQuantity?: number | null;
  doseUnit?: string | null;
  route?: string | null;
  frequencyText?: string | null;
  frequencyPerDay?: number | null;
  durationDays?: number | null;
  quantityPrescribed?: number | null;
  refillsAllowed?: number | null;
  startAt?: string | null;
  endAt?: string | null;
  asNeeded?: boolean;
  asNeededReason?: string | null;
  instructions?: string | null;
  reason?: string | null;
  discontinuedAt?: string | null;
  discontinuedByStaffId?: string | null;
  discontinuationReason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateMedicationRequestDto {
  patientId?: string;
  encounterId?: string | null;
  medicationId?: string;
  prescriptionNumber?: string | null;
  status?: string;
  intent?: string;
  priority?: string | null;
  requestedByStaffId?: string | null;
  authoredAt?: string;
  doseText?: string | null;
  doseQuantity?: number | null;
  doseUnit?: string | null;
  route?: string | null;
  frequencyText?: string | null;
  frequencyPerDay?: number | null;
  durationDays?: number | null;
  quantityPrescribed?: number | null;
  refillsAllowed?: number | null;
  startAt?: string | null;
  endAt?: string | null;
  asNeeded?: boolean;
  asNeededReason?: string | null;
  instructions?: string | null;
  reason?: string | null;
  discontinuedAt?: string | null;
  discontinuedByStaffId?: string | null;
  discontinuationReason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchMedicationRequestsDto {
  patientId?: string;
  encounterId?: string;
  medicationId?: string;
  prescriptionNumber?: string;
  status?: string;
  intent?: string;
  priority?: string;
  requestedByStaffId?: string;
  asNeeded?: boolean;
  limit?: number;
  offset?: number;
}

export interface MedicationRequestListResult {
  items: MedicationRequest[];
  total: number;
  limit: number;
  offset: number;
}
