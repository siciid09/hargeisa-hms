import { query } from '@/lib/database';

import type {
  LaborRow,
} from './labor.types';

import type {
  CreateLaborInput,
  SearchLaborInput,
  UpdateLaborInput,
} from './labor.validation';

/**
 * ============================================================
 * PATIENT
 * ============================================================
 */

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients p
    WHERE p.id = $1::uuid
      AND p.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * ENCOUNTER
 * ============================================================
 */

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    JOIN hms.facilities f
      ON f.id = e.facility_id
    WHERE e.id = $1::uuid
      AND f.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

export async function encounterBelongsToPatient(
  encounterId: string,
  patientId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.encounters e
    WHERE e.id = $1::uuid
      AND e.patient_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        encounterId,
        patientId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * STAFF
 * ============================================================
 */

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff s
    WHERE s.id = $1::uuid
      AND s.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * ANTENATAL 24A
 * ============================================================
 */

export async function antenatalBelongsToPatientAndOrganization(
  antenatalId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.antenatal_records a
    JOIN hms.patients p
      ON p.id = a.patient_id
    WHERE a.id = $1::uuid
      AND a.patient_id = $2::uuid
      AND p.organization_id = $3::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        antenatalId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * FIND LABOR
 * ============================================================
 */

export async function findLaborById(
  organizationId: string,
  laborId: string
): Promise<LaborRow | null> {
  const sql = `
    SELECT
      l.*
    FROM hms.labor_records l
    JOIN hms.patients p
      ON p.id = l.patient_id
    WHERE l.id = $1::uuid
      AND p.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query<LaborRow>(
      sql,
      [
        laborId,
        organizationId,
      ]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * FIND NUMBER
 * ============================================================
 */

export async function findLaborByNumber(
  laborNumber: string
): Promise<LaborRow | null> {
  const sql = `
    SELECT *
    FROM hms.labor_records
    WHERE labor_number = $1::text
    LIMIT 1;
  `;

  const result =
    await query<LaborRow>(
      sql,
      [laborNumber]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createLabor(
  organizationId: string,
  data: CreateLaborInput
): Promise<LaborRow> {
  const sql = `
    INSERT INTO hms.labor_records (
      patient_id,
      encounter_id,
      antenatal_id,
      labor_number,
      admitted_at,
      onset_type,
      admission_source,
      gestational_age_weeks,
      cervical_dilation_cm,
      cervical_effacement_percent,
      station,
      fetal_presentation,
      fetal_position,
      membrane_status,
      rupture_of_membranes_at,
      rupture_of_membranes_type,
      contractions_frequency,
      contractions_duration,
      contractions_strength,
      fetal_heart_rate,
      maternal_bp_systolic,
      maternal_bp_diastolic,
      maternal_temperature,
      maternal_pulse,
      maternal_respiratory_rate,
      pain_score,
      oxytocin_used,
      oxytocin_details,
      epidural_used,
      analgesia_given,
      fetal_monitoring,
      labor_progress_summary,
      complications,
      labor_plan,
      expected_delivery_mode,
      actual_delivery_mode,
      delivered_at,
      status,
      attending_staff_id,
      notes,
      metadata
    )
    SELECT
      p.id,
      $3::uuid,
      $4::uuid,
      $5::text,
      $6::timestamptz,
      $7::text,
      $8::text,
      $9::numeric,
      $10::numeric,
      $11::numeric,
      $12::text,
      $13::text,
      $14::text,
      $15::text,
      $16::timestamptz,
      $17::text,
      $18::text,
      $19::text,
      $20::text,
      $21::integer,
      $22::numeric,
      $23::numeric,
      $24::numeric,
      $25::integer,
      $26::integer,
      $27::numeric,
      COALESCE($28::boolean, false),
      $29::text,
      COALESCE($30::boolean, false),
      $31::text,
      $32::text,
      $33::text,
      $34::text,
      $35::text,
      $36::text,
      $37::text,
      $38::timestamptz,
      COALESCE($39::text, 'active'),
      $40::uuid,
      $41::text,
      $42::jsonb
    FROM hms.patients p
    WHERE p.id = $1::uuid
      AND p.organization_id = $2::uuid
    RETURNING *;
  `;

  const result =
    await query<LaborRow>(
      sql,
      [
        data.patientId,
        organizationId,

        data.encounterId ??
          null,

        data.antenatalId ??
          null,

        data.laborNumber,

        data.admittedAt,

        data.onsetType ??
          null,

        data.admissionSource ??
          null,

        data.gestationalAgeWeeks ??
          null,

        data.cervicalDilationCm ??
          null,

        data.cervicalEffacementPercent ??
          null,

        data.station ??
          null,

        data.fetalPresentation ??
          null,

        data.fetalPosition ??
          null,

        data.membraneStatus ??
          null,

        data.ruptureOfMembranesAt ??
          null,

        data.ruptureOfMembranesType ??
          null,

        data.contractionsFrequency ??
          null,

        data.contractionsDuration ??
          null,

        data.contractionsStrength ??
          null,

        data.fetalHeartRate ??
          null,

        data.maternalBpSystolic ??
          null,

        data.maternalBpDiastolic ??
          null,

        data.maternalTemperature ??
          null,

        data.maternalPulse ??
          null,

        data.maternalRespiratoryRate ??
          null,

        data.painScore ??
          null,

        data.oxytocinUsed ??
          false,

        data.oxytocinDetails ??
          null,

        data.epiduralUsed ??
          false,

        data.analgesiaGiven ??
          null,

        data.fetalMonitoring ??
          null,

        data.laborProgressSummary ??
          null,

        data.complications ??
          null,

        data.laborPlan ??
          null,

        data.expectedDeliveryMode ??
          null,

        data.actualDeliveryMode ??
          null,

        data.deliveredAt ??
          null,

        data.status ??
          null,

        data.attendingStaffId ??
          null,

        data.notes ??
          null,

        JSON.stringify(
          data.metadata ??
            {}
        ),
      ]
    );

  if (
    result.rows.length ===
    0
  ) {
    throw new Error(
      'PATIENT_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateLabor(
  organizationId: string,
  laborId: string,
  data: UpdateLaborInput
): Promise<LaborRow | null> {
  const sql = `
    UPDATE hms.labor_records l
    SET
      patient_id =
        COALESCE(
          $3::uuid,
          l.patient_id
        ),

      encounter_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE l.encounter_id
        END,

      antenatal_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE l.antenatal_id
        END,

      labor_number =
        COALESCE(
          $8::text,
          l.labor_number
        ),

      admitted_at =
        COALESCE(
          $9::timestamptz,
          l.admitted_at
        ),

      onset_type =
        CASE
          WHEN $10::boolean
            THEN $11::text
          ELSE l.onset_type
        END,

      admission_source =
        CASE
          WHEN $12::boolean
            THEN $13::text
          ELSE l.admission_source
        END,

      gestational_age_weeks =
        CASE
          WHEN $14::boolean
            THEN $15::numeric
          ELSE l.gestational_age_weeks
        END,

      cervical_dilation_cm =
        CASE
          WHEN $16::boolean
            THEN $17::numeric
          ELSE l.cervical_dilation_cm
        END,

      cervical_effacement_percent =
        CASE
          WHEN $18::boolean
            THEN $19::numeric
          ELSE l.cervical_effacement_percent
        END,

      station =
        CASE
          WHEN $20::boolean
            THEN $21::text
          ELSE l.station
        END,

      fetal_presentation =
        CASE
          WHEN $22::boolean
            THEN $23::text
          ELSE l.fetal_presentation
        END,

      fetal_position =
        CASE
          WHEN $24::boolean
            THEN $25::text
          ELSE l.fetal_position
        END,

      membrane_status =
        CASE
          WHEN $26::boolean
            THEN $27::text
          ELSE l.membrane_status
        END,

      rupture_of_membranes_at =
        CASE
          WHEN $28::boolean
            THEN $29::timestamptz
          ELSE l.rupture_of_membranes_at
        END,

      rupture_of_membranes_type =
        CASE
          WHEN $30::boolean
            THEN $31::text
          ELSE l.rupture_of_membranes_type
        END,

      contractions_frequency =
        CASE
          WHEN $32::boolean
            THEN $33::text
          ELSE l.contractions_frequency
        END,

      contractions_duration =
        CASE
          WHEN $34::boolean
            THEN $35::text
          ELSE l.contractions_duration
        END,

      contractions_strength =
        CASE
          WHEN $36::boolean
            THEN $37::text
          ELSE l.contractions_strength
        END,

      fetal_heart_rate =
        CASE
          WHEN $38::boolean
            THEN $39::integer
          ELSE l.fetal_heart_rate
        END,

      maternal_bp_systolic =
        CASE
          WHEN $40::boolean
            THEN $41::numeric
          ELSE l.maternal_bp_systolic
        END,

      maternal_bp_diastolic =
        CASE
          WHEN $42::boolean
            THEN $43::numeric
          ELSE l.maternal_bp_diastolic
        END,

      maternal_temperature =
        CASE
          WHEN $44::boolean
            THEN $45::numeric
          ELSE l.maternal_temperature
        END,

      maternal_pulse =
        CASE
          WHEN $46::boolean
            THEN $47::integer
          ELSE l.maternal_pulse
        END,

      maternal_respiratory_rate =
        CASE
          WHEN $48::boolean
            THEN $49::integer
          ELSE l.maternal_respiratory_rate
        END,

      pain_score =
        CASE
          WHEN $50::boolean
            THEN $51::numeric
          ELSE l.pain_score
        END,

      oxytocin_used =
        COALESCE(
          $52::boolean,
          l.oxytocin_used
        ),

      oxytocin_details =
        CASE
          WHEN $53::boolean
            THEN $54::text
          ELSE l.oxytocin_details
        END,

      epidural_used =
        COALESCE(
          $55::boolean,
          l.epidural_used
        ),

      analgesia_given =
        CASE
          WHEN $56::boolean
            THEN $57::text
          ELSE l.analgesia_given
        END,

      fetal_monitoring =
        CASE
          WHEN $58::boolean
            THEN $59::text
          ELSE l.fetal_monitoring
        END,

      labor_progress_summary =
        CASE
          WHEN $60::boolean
            THEN $61::text
          ELSE l.labor_progress_summary
        END,

      complications =
        CASE
          WHEN $62::boolean
            THEN $63::text
          ELSE l.complications
        END,

      labor_plan =
        CASE
          WHEN $64::boolean
            THEN $65::text
          ELSE l.labor_plan
        END,

      expected_delivery_mode =
        CASE
          WHEN $66::boolean
            THEN $67::text
          ELSE l.expected_delivery_mode
        END,

      actual_delivery_mode =
        CASE
          WHEN $68::boolean
            THEN $69::text
          ELSE l.actual_delivery_mode
        END,

      delivered_at =
        CASE
          WHEN $70::boolean
            THEN $71::timestamptz
          ELSE l.delivered_at
        END,

      status =
        COALESCE(
          $72::text,
          l.status
        ),

      attending_staff_id =
        CASE
          WHEN $73::boolean
            THEN $74::uuid
          ELSE l.attending_staff_id
        END,

      notes =
        CASE
          WHEN $75::boolean
            THEN $76::text
          ELSE l.notes
        END,

      metadata =
        CASE
          WHEN $77::boolean
            THEN l.metadata ||
              $78::jsonb
          ELSE l.metadata
        END,

      updated_at = NOW()

    FROM hms.patients p

    WHERE l.id = $1::uuid
      AND p.id = l.patient_id
      AND p.organization_id = $2::uuid

    RETURNING l.*;
  `;

  const result =
    await query<LaborRow>(
      sql,
      [
        laborId,
        organizationId,

        data.patientId ??
          null,

        data.encounterId !==
          undefined,
        data.encounterId ??
          null,

        data.antenatalId !==
          undefined,
        data.antenatalId ??
          null,

        data.laborNumber ??
          null,

        data.admittedAt ??
          null,

        data.onsetType !==
          undefined,
        data.onsetType ??
          null,

        data.admissionSource !==
          undefined,
        data.admissionSource ??
          null,

        data.gestationalAgeWeeks !==
          undefined,
        data.gestationalAgeWeeks ??
          null,

        data.cervicalDilationCm !==
          undefined,
        data.cervicalDilationCm ??
          null,

        data.cervicalEffacementPercent !==
          undefined,
        data.cervicalEffacementPercent ??
          null,

        data.station !==
          undefined,
        data.station ??
          null,

        data.fetalPresentation !==
          undefined,
        data.fetalPresentation ??
          null,

        data.fetalPosition !==
          undefined,
        data.fetalPosition ??
          null,

        data.membraneStatus !==
          undefined,
        data.membraneStatus ??
          null,

        data.ruptureOfMembranesAt !==
          undefined,
        data.ruptureOfMembranesAt ??
          null,

        data.ruptureOfMembranesType !==
          undefined,
        data.ruptureOfMembranesType ??
          null,

        data.contractionsFrequency !==
          undefined,
        data.contractionsFrequency ??
          null,

        data.contractionsDuration !==
          undefined,
        data.contractionsDuration ??
          null,

        data.contractionsStrength !==
          undefined,
        data.contractionsStrength ??
          null,

        data.fetalHeartRate !==
          undefined,
        data.fetalHeartRate ??
          null,

        data.maternalBpSystolic !==
          undefined,
        data.maternalBpSystolic ??
          null,

        data.maternalBpDiastolic !==
          undefined,
        data.maternalBpDiastolic ??
          null,

        data.maternalTemperature !==
          undefined,
        data.maternalTemperature ??
          null,

        data.maternalPulse !==
          undefined,
        data.maternalPulse ??
          null,

        data.maternalRespiratoryRate !==
          undefined,
        data.maternalRespiratoryRate ??
          null,

        data.painScore !==
          undefined,
        data.painScore ??
          null,

        data.oxytocinUsed ??
          null,

        data.oxytocinDetails !==
          undefined,
        data.oxytocinDetails ??
          null,

        data.epiduralUsed ??
          null,

        data.analgesiaGiven !==
          undefined,
        data.analgesiaGiven ??
          null,

        data.fetalMonitoring !==
          undefined,
        data.fetalMonitoring ??
          null,

        data.laborProgressSummary !==
          undefined,
        data.laborProgressSummary ??
          null,

        data.complications !==
          undefined,
        data.complications ??
          null,

        data.laborPlan !==
          undefined,
        data.laborPlan ??
          null,

        data.expectedDeliveryMode !==
          undefined,
        data.expectedDeliveryMode ??
          null,

        data.actualDeliveryMode !==
          undefined,
        data.actualDeliveryMode ??
          null,

        data.deliveredAt !==
          undefined,
        data.deliveredAt ??
          null,

        data.status ??
          null,

        data.attendingStaffId !==
          undefined,
        data.attendingStaffId ??
          null,

        data.notes !==
          undefined,
        data.notes ??
          null,

        Object.keys(
          data.metadata ?? {}
        ).length > 0,

        JSON.stringify(
          data.metadata ?? {}
        ),
      ]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchLabor(
  organizationId: string,
  input: SearchLaborInput
): Promise<{
  items: LaborRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1::uuid',
  ];

  const params: (
    | string
    | number
    | boolean
  )[] = [
    organizationId,
  ];

  let index = 2;

  if (input.patientId) {
    where.push(
      `l.patient_id = $${index}::uuid`
    );

    params.push(
      input.patientId
    );

    index++;
  }

  if (input.encounterId) {
    where.push(
      `l.encounter_id = $${index}::uuid`
    );

    params.push(
      input.encounterId
    );

    index++;
  }

  if (input.antenatalId) {
    where.push(
      `l.antenatal_id = $${index}::uuid`
    );

    params.push(
      input.antenatalId
    );

    index++;
  }

  if (input.laborNumber) {
    where.push(
      `l.labor_number ILIKE $${index}`
    );

    params.push(
      `%${input.laborNumber}%`
    );

    index++;
  }

  if (input.status) {
    where.push(
      `l.status = $${index}`
    );

    params.push(
      input.status
    );

    index++;
  }

  if (input.admissionSource) {
    where.push(
      `l.admission_source = $${index}`
    );

    params.push(
      input.admissionSource
    );

    index++;
  }

  if (input.onsetType) {
    where.push(
      `l.onset_type = $${index}`
    );

    params.push(
      input.onsetType
    );

    index++;
  }

  if (
    input.attendingStaffId
  ) {
    where.push(
      `l.attending_staff_id = $${index}::uuid`
    );

    params.push(
      input.attendingStaffId
    );

    index++;
  }

  const whereClause =
    where.join(
      '\n      AND '
    );

  const countSql = `
    SELECT
      COUNT(*)::int AS total
    FROM hms.labor_records l
    JOIN hms.patients p
      ON p.id = l.patient_id
    WHERE ${whereClause};
  `;

  const countResult =
    await query<{
      total: number;
    }>(
      countSql,
      params
    );

  const total =
    countResult.rows[0]?.total ??
    0;

  const dataSql = `
    SELECT
      l.*
    FROM hms.labor_records l
    JOIN hms.patients p
      ON p.id = l.patient_id
    WHERE ${whereClause}
    ORDER BY
      l.admitted_at DESC,
      l.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<LaborRow>(
      dataSql,
      [
        ...params,
        input.limit,
        input.offset,
      ]
    );

  return {
    items:
      result.rows,
    total,
    limit:
      input.limit,
    offset:
      input.offset,
  };
}