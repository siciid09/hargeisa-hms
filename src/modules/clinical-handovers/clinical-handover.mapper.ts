import { ClinicalHandover } from './clinical-handover.types';

export interface ClinicalHandoverRow {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  department_id: string | null;
  from_staff_id: string | null;
  to_staff_id: string | null;
  handover_type: string;
  handed_over_at: string | Date;
  situation: string | null;
  background: string | null;
  assessment: string | null;
  recommendation: string | null;
  pending_items: string | null;
  acknowledged_at: string | Date | null;
  metadata: Record<string, unknown> | null;
}

function mapDateTimeValue(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapClinicalHandoverRowToClinicalHandover(
  row: ClinicalHandoverRow
): ClinicalHandover {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    departmentId: row.department_id,
    fromStaffId: row.from_staff_id,
    toStaffId: row.to_staff_id,
    handoverType: row.handover_type,
    handedOverAt:
      row.handed_over_at instanceof Date
        ? row.handed_over_at.toISOString()
        : row.handed_over_at,
    situation: row.situation,
    background: row.background,
    assessment: row.assessment,
    recommendation: row.recommendation,
    pendingItems: row.pending_items,
    acknowledgedAt: mapDateTimeValue(
      row.acknowledged_at
    ),
    metadata: row.metadata ?? {},
  };
}