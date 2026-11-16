/**
 * 16C — Medication Dispensing
 * Database table: hms.medication_dispenses
 */

export interface MedicationDispenseRow {
  id: string;
  medication_request_id: string | null;
  patient_id: string;
  medication_id: string;
  encounter_id: string | null;
  dispensed_by_staff_id: string | null;
  dispensed_at: Date | string;
  quantity: number | string;
  unit: string | null;
  days_supply: number | null;
  lot_number: string | null;
  expiry_date: Date | string | null;
  instructions: string | null;
  status: string;
  metadata: Record<string, unknown>;
  patient_name?: string | null;
  medical_record_number?: string | null;
  medication_generic_name?: string | null;
  medication_brand_name?: string | null;
  medication_strength?: string | null;
  medication_dosage_form?: string | null;
  prescription_number?: string | null;
  encounter_number?: string | null;
  dispensed_by_staff_name?: string | null;
}

export interface MedicationDispense {
  id: string;
  medicationRequestId: string | null;
  patientId: string;
  medicationId: string;
  encounterId: string | null;
  dispensedByStaffId: string | null;
  dispensedAt: string;
  quantity: number;
  unit: string | null;
  daysSupply: number | null;
  lotNumber: string | null;
  expiryDate: string | null;
  instructions: string | null;
  status: string;
  metadata: Record<string, unknown>;
  patientName?: string | null;
  medicalRecordNumber?: string | null;
  medicationGenericName?: string | null;
  medicationBrandName?: string | null;
  medicationStrength?: string | null;
  medicationDosageForm?: string | null;
  prescriptionNumber?: string | null;
  encounterNumber?: string | null;
  dispensedByStaffName?: string | null;
}

export interface CreateMedicationDispenseDto {
  medicationRequestId?: string | null;
  patientId: string;
  medicationId: string;
  inventoryItemId?: string | null;
  inventoryLocationId?: string | null;
  inventoryBatchId?: string | null;
  fefoOverrideReason?: string | null;
  encounterId?: string | null;
  dispensedByStaffId?: string | null;
  dispensedAt?: string;
  quantity: number;
  unit?: string | null;
  daysSupply?: number | null;
  lotNumber?: string | null;
  expiryDate?: string | null;
  instructions?: string | null;
  status?: string;
  metadata?: Record<string, unknown>;
}

export interface UpdateMedicationDispenseDto {
  medicationRequestId?: string | null;
  patientId?: string;
  medicationId?: string;
  encounterId?: string | null;
  dispensedByStaffId?: string | null;
  dispensedAt?: string;
  quantity?: number;
  unit?: string | null;
  daysSupply?: number | null;
  lotNumber?: string | null;
  expiryDate?: string | null;
  instructions?: string | null;
  status?: string;
  metadata?: Record<string, unknown>;
}

export interface SearchMedicationDispensesDto {
  medicationRequestId?: string;
  patientId?: string;
  medicationId?: string;
  encounterId?: string;
  dispensedByStaffId?: string;
  status?: string;
  lotNumber?: string;
  limit?: number;
  offset?: number;
}

export interface MedicationDispenseListResult {
  items: MedicationDispense[];
  total: number;
  limit: number;
  offset: number;
}
