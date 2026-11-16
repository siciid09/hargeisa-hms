import type {
  AntenatalRecord,
  AntenatalRow,
} from './antenatal.types';

function dateToString(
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

function numberValue(
  value: string | number | null
): number | null {
  if (value === null) {
    return null;
  }

  const parsed =
    typeof value === 'number'
      ? value
      : Number(value);

  return Number.isFinite(parsed)
    ? parsed
    : null;
}

export function mapAntenatalRowToDomain(
  row: AntenatalRow
): AntenatalRecord {
  return {
    id: row.id,
    patientId: row.patient_id,
    encounterId: row.encounter_id,
    antenatalNumber: row.antenatal_number,

    gravida: row.gravida,
    para: row.para,
    livingChildren: row.living_children,
    abortions: row.abortions,

    lmpDate: row.lmp_date,
    eddDate: row.edd_date,

    gestationalAgeWeeks:
      numberValue(
        row.gestational_age_weeks
      ),

    gestationalAgeDays:
      row.gestational_age_days,

    pregnancyType:
      row.pregnancy_type,

    highRisk:
      row.high_risk,

    highRiskReasons:
      row.high_risk_reasons,

    bloodGroup:
      row.blood_group,

    rhesusFactor:
      row.rhesus_factor,

    prenatalRiskNotes:
      row.prenatal_risk_notes,

    pastObstetricHistory:
      row.past_obstetric_history,

    medicalHistory:
      row.medical_history,

    surgicalHistory:
      row.surgical_history,

    medicationHistory:
      row.medication_history,

    allergySummary:
      row.allergy_summary,

    familyHistory:
      row.family_history,

    socialHistory:
      row.social_history,

    antenatalExamSummary:
      row.antenatal_exam_summary,

    fundalHeightCm:
      numberValue(
        row.fundal_height_cm
      ),

    fetalHeartRate:
      row.fetal_heart_rate,

    fetalMovementStatus:
      row.fetal_movement_status,

    fetalPresentation:
      row.fetal_presentation,

    fetalPosition:
      row.fetal_position,

    bloodPressureSystolic:
      row.blood_pressure_systolic,

    bloodPressureDiastolic:
      row.blood_pressure_diastolic,

    weightKg:
      numberValue(row.weight_kg),

    hemoglobinGdl:
      numberValue(
        row.hemoglobin_g_dl
      ),

    urineSummary:
      row.urine_summary,

    ultrasoundSummary:
      row.ultrasound_summary,

    laboratorySummary:
      row.laboratory_summary,

    supplements:
      row.supplements,

    immunizations:
      row.immunizations,

    antenatalPlan:
      row.antenatal_plan,

    dangerSignsEducation:
      row.danger_signs_education,

    nextVisitAt:
      dateToString(
        row.next_visit_at
      ),

    status:
      row.status,

    completedAt:
      dateToString(
        row.completed_at
      ),

    attendingStaffId:
      row.attending_staff_id,

    notes:
      row.notes,

    metadata:
      row.metadata ?? {},

    createdAt:
      dateToString(row.created_at)!,

    updatedAt:
      dateToString(row.updated_at)!,
  };
}