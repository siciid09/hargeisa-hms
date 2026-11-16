/**
 * 16A — Medication Catalog
 * Database table: hms.medications
 */

export interface MedicationRow {
  id: string;
  organization_id: string;
  code: string;
  generic_name: string;
  brand_name: string | null;
  dosage_form: string | null;
  strength: string | null;
  route: string | null;
  manufacturer: string | null;
  controlled_class: string | null;
  active: boolean;
  metadata: Record<string, unknown>;
}

export interface Medication {
  id: string;
  organizationId: string;
  code: string;
  genericName: string;
  brandName: string | null;
  dosageForm: string | null;
  strength: string | null;
  route: string | null;
  manufacturer: string | null;
  controlledClass: string | null;
  active: boolean;
  metadata: Record<string, unknown>;
}

export interface CreateMedicationDto {
  code: string;
  genericName: string;
  brandName?: string | null;
  dosageForm?: string | null;
  strength?: string | null;
  route?: string | null;
  manufacturer?: string | null;
  controlledClass?: string | null;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UpdateMedicationDto {
  code?: string;
  genericName?: string;
  brandName?: string | null;
  dosageForm?: string | null;
  strength?: string | null;
  route?: string | null;
  manufacturer?: string | null;
  controlledClass?: string | null;
  active?: boolean;
  metadata?: Record<string, unknown>;
}

export interface SearchMedicationsDto {
  code?: string;
  genericName?: string;
  brandName?: string;
  dosageForm?: string;
  route?: string;
  controlledClass?: string;
  active?: boolean;
  limit?: number;
  offset?: number;
}

export interface MedicationListResult {
  items: Medication[];
  total: number;
  limit: number;
  offset: number;
}