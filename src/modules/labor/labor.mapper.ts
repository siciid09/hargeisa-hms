import type {
  Labor,
  LaborRow,
} from './labor.types';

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

export function mapLaborRowToDomain(
  row: LaborRow
): Labor {
  const admittedAt =
    dateToString(
      row.admitted_at
    );

  const createdAt =
    dateToString(
      row.created_at
    );

  const updatedAt =
    dateToString(
      row.updated_at
    );

  if (!admittedAt) {
    throw new Error(
      'Labor record is missing admitted_at.'
    );
  }

  if (!createdAt) {
    throw new Error(
      'Labor record is missing created_at.'
    );
  }

  if (!updatedAt) {
    throw new Error(
      'Labor record is missing updated_at.'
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

    laborNumber:
      row.labor_number,

    admittedAt,

    onsetType:
      row.onset_type,

    admissionSource:
      row.admission_source,

    gestationalAgeWeeks:
      numberValue(
        row.gestational_age_weeks
      ),

    cervicalDilationCm:
      numberValue(
        row.cervical_dilation_cm
      ),

    cervicalEffacementPercent:
      numberValue(
        row.cervical_effacement_percent
      ),

    station:
      row.station,

    fetalPresentation:
      row.fetal_presentation,

    fetalPosition:
      row.fetal_position,

    membraneStatus:
      row.membrane_status,

    ruptureOfMembranesAt:
      dateToString(
        row.rupture_of_membranes_at
      ),

    ruptureOfMembranesType:
      row.rupture_of_membranes_type,

    contractionsFrequency:
      row.contractions_frequency,

    contractionsDuration:
      row.contractions_duration,

    contractionsStrength:
      row.contractions_strength,

    fetalHeartRate:
      row.fetal_heart_rate,

    maternalBpSystolic:
      row.maternal_bp_systolic,

    maternalBpDiastolic:
      row.maternal_bp_diastolic,

    maternalTemperature:
      numberValue(
        row.maternal_temperature
      ),

    maternalPulse:
      row.maternal_pulse,

    maternalRespiratoryRate:
      row.maternal_respiratory_rate,

    painScore:
      numberValue(
        row.pain_score
      ),

    oxytocinUsed:
      row.oxytocin_used,

    oxytocinDetails:
      row.oxytocin_details,

    epiduralUsed:
      row.epidural_used,

    analgesiaGiven:
      row.analgesia_given,

    fetalMonitoring:
      row.fetal_monitoring,

    laborProgressSummary:
      row.labor_progress_summary,

    complications:
      row.complications,

    laborPlan:
      row.labor_plan,

    expectedDeliveryMode:
      row.expected_delivery_mode,

    actualDeliveryMode:
      row.actual_delivery_mode,

    deliveredAt:
      dateToString(
        row.delivered_at
      ),

    status:
      row.status,

    attendingStaffId:
      row.attending_staff_id,

    notes:
      row.notes,

    metadata:
      row.metadata ?? {},

    createdAt:
      createdAt,

    updatedAt:
      updatedAt,
  };
}