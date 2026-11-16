import type {
  Postpartum,
  PostpartumRow,
} from './postpartum.types';

function dateToString(
  value:
    | Date
    | string
    | null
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
  value:
    | string
    | number
    | null
): number | null {
  if (value === null) {
    return null;
  }

  const parsed =
    typeof value === 'number'
      ? value
      : Number(value);

  return Number.isFinite(
    parsed
  )
    ? parsed
    : null;
}

export function mapPostpartumRowToDomain(
  row: PostpartumRow
): Postpartum {
  const assessedAt =
    dateToString(
      row.assessed_at
    );

  const createdAt =
    dateToString(
      row.created_at
    );

  const updatedAt =
    dateToString(
      row.updated_at
    );

  if (!assessedAt) {
    throw new Error(
      'Postpartum record is missing assessed_at.'
    );
  }

  if (!createdAt) {
    throw new Error(
      'Postpartum record is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'Postpartum record is missing updated_at.'
    );
  }

  return {
    id:
      row.id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    antenatalId:
      row.antenatal_id,

    laborId:
      row.labor_id,

    deliveryId:
      row.delivery_id,

    postpartumNumber:
      row.postpartum_number,

    assessedAt,

    postpartumDay:
      row.postpartum_day,

    assessedByStaffId:
      row.assessed_by_staff_id,

    maternalCondition:
      row.maternal_condition,

    bloodPressureSystolic:
      row.blood_pressure_systolic,

    bloodPressureDiastolic:
      row.blood_pressure_diastolic,

    pulse:
      row.pulse,

    temperature:
      numberValue(
        row.temperature
      ),

    respiratoryRate:
      row.respiratory_rate,

    painScore:
      numberValue(
        row.pain_score
      ),

    bleedingStatus:
      row.bleeding_status,

    lochiaStatus:
      row.lochia_status,

    uterineInvolution:
      row.uterine_involution,

    perinealStatus:
      row.perineal_status,

    cesareanWoundStatus:
      row.cesarean_wound_status,

    breastStatus:
      row.breast_status,

    breastfeedingStatus:
      row.breastfeeding_status,

    bladderStatus:
      row.bladder_status,

    bowelStatus:
      row.bowel_status,

    mobilityStatus:
      row.mobility_status,

    emotionalStatus:
      row.emotional_status,

    depressionScreening:
      row.depression_screening,

    contraceptionCounseling:
      row.contraception_counseling,

    dischargeMedications:
      row.discharge_medications,

    dischargeInstructions:
      row.discharge_instructions,

    dangerSignsEducation:
      row.danger_signs_education,

    newbornCareEducation:
      row.newborn_care_education,

    followUpPlan:
      row.follow_up_plan,

    dischargeCriteria:
      row.discharge_criteria,

    dischargeAt:
      dateToString(
        row.discharge_at
      ),

    status:
      row.status,

    complications:
      row.complications,

    notes:
      row.notes,

    metadata:
      row.metadata ?? {},

    createdAt,
    updatedAt,
  };
}