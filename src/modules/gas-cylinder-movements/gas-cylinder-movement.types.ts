/**
 * 19C — Gas Cylinder Movements
 * Database table: hms.gas_cylinder_movements
 */

export interface GasCylinderMovementRow {
  id: string;
  cylinder_id: string;
  from_location_id: string | null;
  to_location_id: string | null;
  movement_type: string;
  patient_id: string | null;
  encounter_id: string | null;
  moved_by_staff_id: string | null;
  moved_at: Date | string;
  returned_at: Date | string | null;
  notes: string | null;
}

export interface GasCylinderMovement {
  id: string;
  cylinderId: string;
  fromLocationId: string | null;
  toLocationId: string | null;
  movementType: string;
  patientId: string | null;
  encounterId: string | null;
  movedByStaffId: string | null;
  movedAt: string;
  returnedAt: string | null;
  notes: string | null;
}

export interface CreateGasCylinderMovementDto {
  cylinderId: string;
  fromLocationId?: string | null;
  toLocationId?: string | null;
  movementType: string;
  patientId?: string | null;
  encounterId?: string | null;
  movedByStaffId?: string | null;
  movedAt?: string;
  returnedAt?: string | null;
  notes?: string | null;
}

export interface UpdateGasCylinderMovementDto {
  cylinderId?: string;
  fromLocationId?: string | null;
  toLocationId?: string | null;
  movementType?: string;
  patientId?: string | null;
  encounterId?: string | null;
  movedByStaffId?: string | null;
  movedAt?: string;
  returnedAt?: string | null;
  notes?: string | null;
}

export interface SearchGasCylinderMovementsDto {
  cylinderId?: string;
  fromLocationId?: string;
  toLocationId?: string;
  movementType?: string;
  patientId?: string;
  encounterId?: string;
  movedByStaffId?: string;
  limit?: number;
  offset?: number;
}