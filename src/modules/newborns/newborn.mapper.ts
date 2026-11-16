//4. src/modules/newborns/newborn.mapper.ts
import type {
  Newborn,
  NewbornRow,
} from './newborn.types';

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

export function mapNewbornRowToDomain(
  row: NewbornRow
): Newborn {
  const birthAt =
    dateToString(
      row.birth_at
    );

  const createdAt =
    dateToString(
      row.created_at
    );

  const updatedAt =
    dateToString(
      row.updated_at
    );

  if (!birthAt) {
    throw new Error(
      'Newborn record is missing birth_at.'
    );
  }

  if (!createdAt) {
    throw new Error(
      'Newborn record is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'Newborn record is missing updated_at.'
    );
  }

  return {
    id:
      row.id,

    motherPatientId:
      row.mother_patient_id,

    newbornPatientId:
      row.newborn_patient_id,

    encounterId:
      row.encounter_id,

    deliveryId:
      row.delivery_id,

    laborId:
      row.labor_id,

    newbornNumber:
      row.newborn_number,

    birthOrder:
      row.birth_order,

    sexAtBirth:
      row.sex_at_birth,

    birthAt,

    gestationalAgeWeeks:
      numberValue(
        row.gestational_age_weeks
      ),

    gestationalAgeDays:
      row.gestational_age_days,

    birthWeightG:
      numberValue(
        row.birth_weight_g
      ),

    birthLengthCm:
      numberValue(
        row.birth_length_cm
      ),

    headCircumferenceCm:
      numberValue(
        row.head_circumference_cm
      ),

    apgar1Minute:
      row.apgar_1_minute,

    apgar5Minute:
      row.apgar_5_minute,

    apgar10Minute:
      row.apgar_10_minute,

    presentation:
      row.presentation,

    deliveryMode:
      row.delivery_mode,

    resuscitationRequired:
      row.resuscitation_required,

    resuscitationSummary:
      row.resuscitation_summary,

    respiratoryStatus:
      row.respiratory_status,

    cardiovascularStatus:
      row.cardiovascular_status,

    neurologicalStatus:
      row.neurological_status,

    temperature:
      numberValue(
        row.temperature
      ),

    heartRate:
      row.heart_rate,

    respiratoryRate:
      row.respiratory_rate,

    oxygenSaturation:
      numberValue(
        row.oxygen_saturation
      ),

    feedingMethod:
      row.feeding_method,

    feedingStatus:
      row.feeding_status,

    glucoseMmolL:
      numberValue(
        row.glucose_mmol_l
      ),

    vitaminKGiven:
      row.vitamin_k_given,

    eyeProphylaxisGiven:
      row.eye_prophylaxis_given,

    immunizationsGiven:
      row.immunizations_given,

    congenitalAnomalies:
      row.congenital_anomalies,

    birthInjuries:
      row.birth_injuries,

    infectionRisk:
      row.infection_risk,

    maternalComplications:
      row.maternal_complications,

    newbornCondition:
      row.newborn_condition,

    nicuRequired:
      row.nicu_required,

    nicuReason:
      row.nicu_reason,

    newbornLocationId:
      row.newborn_location_id,

    attendingStaffId:
      row.attending_staff_id,

    pediatricStaffId:
      row.pediatric_staff_id,

    dischargeAt:
      dateToString(
        row.discharge_at
      ),

    dischargeDestination:
      row.discharge_destination,

    dischargeInstructions:
      row.discharge_instructions,

    status:
      row.status,

    notes:
      row.notes,

    metadata:
      row.metadata ?? {},

    createdAt,
    updatedAt,
  };
}