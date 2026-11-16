export interface NursingAssessmentRow {
  id: string;
  patient_id: string;
  encounter_id: string;
  admission_id: string | null;
  assessment_type: string | null;
  assessed_by_staff_id: string;
  assessed_at: Date;
  summary: string | null;
  fall_risk: string | null;
  pressure_injury_risk: string | null;
  nutrition_risk: string | null;
  mobility_status: string | null;
  care_needs: string | null;
  metadata: Record<string, unknown> | null;
}

export function mapNursingAssessmentRow(
  row: NursingAssessmentRow
) {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    admissionId: row.admission_id,
    assessmentType: row.assessment_type,
    assessedByStaffId: row.assessed_by_staff_id,
    assessedAt: row.assessed_at.toISOString(),
    summary: row.summary,
    fallRisk: row.fall_risk,
    pressureInjuryRisk: row.pressure_injury_risk,
    nutritionRisk: row.nutrition_risk,
    mobilityStatus: row.mobility_status,
    careNeeds: row.care_needs,
    metadata: row.metadata ?? {},
  };
}