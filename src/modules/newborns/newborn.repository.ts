import { query } from '@/lib/database';

import type {
  NewbornRow,
} from './newborn.types';

import type {
  CreateNewbornInput,
  SearchNewbornInput,
  UpdateNewbornInput,
} from './newborn.validation';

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
 * ANTENATAL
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
 * LABOR
 * ============================================================
 */

export async function laborBelongsToPatientAndOrganization(
  laborId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.labor_records l
    JOIN hms.patients p
      ON p.id = l.patient_id
    WHERE l.id = $1::uuid
      AND l.patient_id = $2::uuid
      AND p.organization_id = $3::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        laborId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * DELIVERY
 * ============================================================
 */

export async function deliveryBelongsToPatientAndOrganization(
  deliveryId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.delivery_records d
    JOIN hms.patients p
      ON p.id = d.patient_id
    WHERE d.id = $1::uuid
      AND d.patient_id = $2::uuid
      AND p.organization_id = $3::uuid
    LIMIT 1;
  `;

  const result =
    await query(
      sql,
      [
        deliveryId,
        patientId,
        organizationId,
      ]
    );

  return result.rows.length >
    0;
}

/**
 * ============================================================
 * FIND
 * ============================================================
 */

export async function findNewbornById(
  organizationId: string,
  newbornId: string
): Promise<NewbornRow | null> {
  const sql = `
    SELECT
      n.*
    FROM hms.newborn_records n
    JOIN hms.patients p
      ON p.id = n.mother_patient_id
    WHERE n.id = $1::uuid
      AND p.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query<NewbornRow>(
      sql,
      [
        newbornId,
        organizationId,
      ]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * NUMBER
 * ============================================================
 */

export async function findNewbornByNumber(
  newbornNumber: string
): Promise<NewbornRow | null> {
  const sql = `
    SELECT *
    FROM hms.newborn_records
    WHERE newborn_number = $1::text
    LIMIT 1;
  `;

  const result =
    await query<NewbornRow>(
      sql,
      [newbornNumber]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createNewborn(
  organizationId: string,
  data: CreateNewbornInput
): Promise<NewbornRow> {
  const sql = `
    INSERT INTO hms.newborn_records (
      mother_patient_id,
      newborn_patient_id,
      encounter_id,
      delivery_id,
      labor_id,
      newborn_number,
      birth_order,
      sex_at_birth,
      birth_at,
      gestational_age_weeks,
      gestational_age_days,
      birth_weight_g,
      birth_length_cm,
      head_circumference_cm,
      apgar_1_minute,
      apgar_5_minute,
      apgar_10_minute,
      presentation,
      delivery_mode,
      resuscitation_required,
      resuscitation_summary,
      respiratory_status,
      cardiovascular_status,
      neurological_status,
      temperature,
      heart_rate,
      respiratory_rate,
      oxygen_saturation,
      feeding_method,
      feeding_status,
      glucose_mmol_l,
      vitamin_k_given,
      eye_prophylaxis_given,
      immunizations_given,
      congenital_anomalies,
      birth_injuries,
      infection_risk,
      maternal_complications,
      newborn_condition,
      nicu_required,
      nicu_reason,
      newborn_location_id,
      attending_staff_id,
      pediatric_staff_id,
      discharge_at,
      discharge_destination,
      discharge_instructions,
      status,
      notes,
      metadata
    )
    SELECT
      p.id,
      $3::uuid,
      $4::uuid,
      $5::uuid,
      $6::uuid,
      $7::text,
      $8::integer,
      $9::text,
      $10::timestamptz,
      $11::numeric,
      $12::integer,
      $13::numeric,
      $14::numeric,
      $15::numeric,
      $16::integer,
      $17::integer,
      $18::integer,
      $19::text,
      $20::text,
      COALESCE($21::boolean, false),
      $22::text,
      $23::text,
      $24::text,
      $25::text,
      $26::numeric,
      $27::integer,
      $28::integer,
      $29::numeric,
      $30::text,
      $31::text,
      $32::numeric,
      $33::boolean,
      $34::boolean,
      $35::text,
      $36::text,
      $37::text,
      $38::text,
      $39::text,
      $40::text,
      COALESCE($41::boolean, false),
      $42::text,
      $43::uuid,
      $44::uuid,
      $45::uuid,
      $46::timestamptz,
      $47::text,
      $48::text,
      COALESCE($49::text, 'active'),
      $50::text,
      $51::jsonb
    FROM hms.patients p
    WHERE p.id = $1::uuid
      AND p.organization_id = $2::uuid
    RETURNING *;
  `;

  const result =
    await query<NewbornRow>(
      sql,
      [
        data.motherPatientId,
        organizationId,

        data.newbornPatientId ??
          null,

        data.encounterId ??
          null,

        data.deliveryId ??
          null,

        data.laborId ??
          null,

        data.newbornNumber,

        data.birthOrder ??
          null,

        data.sexAtBirth ??
          null,

        data.birthAt,

        data.gestationalAgeWeeks ??
          null,

        data.gestationalAgeDays ??
          null,

        data.birthWeightG ??
          null,

        data.birthLengthCm ??
          null,

        data.headCircumferenceCm ??
          null,

        data.apgar1Minute ??
          null,

        data.apgar5Minute ??
          null,

        data.apgar10Minute ??
          null,

        data.presentation ??
          null,

        data.deliveryMode ??
          null,

        data.resuscitationRequired ??
          false,

        data.resuscitationSummary ??
          null,

        data.respiratoryStatus ??
          null,

        data.cardiovascularStatus ??
          null,

        data.neurologicalStatus ??
          null,

        data.temperature ??
          null,

        data.heartRate ??
          null,

        data.respiratoryRate ??
          null,

        data.oxygenSaturation ??
          null,

        data.feedingMethod ??
          null,

        data.feedingStatus ??
          null,

        data.glucoseMmolL ??
          null,

        data.vitaminKGiven ??
          null,

        data.eyeProphylaxisGiven ??
          null,

        data.immunizationsGiven ??
          null,

        data.congenitalAnomalies ??
          null,

        data.birthInjuries ??
          null,

        data.infectionRisk ??
          null,

        data.maternalComplications ??
          null,

        data.newbornCondition ??
          null,

        data.nicuRequired ??
          false,

        data.nicuReason ??
          null,

        data.newbornLocationId ??
          null,

        data.attendingStaffId ??
          null,

        data.pediatricStaffId ??
          null,

        data.dischargeAt ??
          null,

        data.dischargeDestination ??
          null,

        data.dischargeInstructions ??
          null,

        data.status ??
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
      'MOTHER_PATIENT_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateNewborn(
  organizationId: string,
  newbornId: string,
  data: UpdateNewbornInput
): Promise<NewbornRow | null> {
  const sql = `
    UPDATE hms.newborn_records n
    SET
      mother_patient_id =
        COALESCE(
          $3::uuid,
          n.mother_patient_id
        ),

      newborn_patient_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE n.newborn_patient_id
        END,

      encounter_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE n.encounter_id
        END,

      delivery_id =
        CASE
          WHEN $8::boolean
            THEN $9::uuid
          ELSE n.delivery_id
        END,

      labor_id =
        CASE
          WHEN $10::boolean
            THEN $11::uuid
          ELSE n.labor_id
        END,

      newborn_number =
        COALESCE(
          $12::text,
          n.newborn_number
        ),

      birth_order =
        CASE
          WHEN $13::boolean
            THEN $14::integer
          ELSE n.birth_order
        END,

      sex_at_birth =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE n.sex_at_birth
        END,

      birth_at =
        COALESCE(
          $17::timestamptz,
          n.birth_at
        ),

      gestational_age_weeks =
        CASE
          WHEN $18::boolean
            THEN $19::numeric
          ELSE n.gestational_age_weeks
        END,

      gestational_age_days =
        CASE
          WHEN $20::boolean
            THEN $21::integer
          ELSE n.gestational_age_days
        END,

      birth_weight_g =
        CASE
          WHEN $22::boolean
            THEN $23::numeric
          ELSE n.birth_weight_g
        END,

      birth_length_cm =
        CASE
          WHEN $24::boolean
            THEN $25::numeric
          ELSE n.birth_length_cm
        END,

      head_circumference_cm =
        CASE
          WHEN $26::boolean
            THEN $27::numeric
          ELSE n.head_circumference_cm
        END,

      apgar_1_minute =
        CASE
          WHEN $28::boolean
            THEN $29::integer
          ELSE n.apgar_1_minute
        END,

      apgar_5_minute =
        CASE
          WHEN $30::boolean
            THEN $31::integer
          ELSE n.apgar_5_minute
        END,

      apgar_10_minute =
        CASE
          WHEN $32::boolean
            THEN $33::integer
          ELSE n.apgar_10_minute
        END,

      presentation =
        CASE
          WHEN $34::boolean
            THEN $35::text
          ELSE n.presentation
        END,

      delivery_mode =
        CASE
          WHEN $36::boolean
            THEN $37::text
          ELSE n.delivery_mode
        END,

      resuscitation_required =
        COALESCE(
          $38::boolean,
          n.resuscitation_required
        ),

      resuscitation_summary =
        CASE
          WHEN $39::boolean
            THEN $40::text
          ELSE n.resuscitation_summary
        END,

      respiratory_status =
        CASE
          WHEN $41::boolean
            THEN $42::text
          ELSE n.respiratory_status
        END,

      cardiovascular_status =
        CASE
          WHEN $43::boolean
            THEN $44::text
          ELSE n.cardiovascular_status
        END,

      neurological_status =
        CASE
          WHEN $45::boolean
            THEN $46::text
          ELSE n.neurological_status
        END,

      temperature =
        CASE
          WHEN $47::boolean
            THEN $48::numeric
          ELSE n.temperature
        END,

      heart_rate =
        CASE
          WHEN $49::boolean
            THEN $50::integer
          ELSE n.heart_rate
        END,

      respiratory_rate =
        CASE
          WHEN $51::boolean
            THEN $52::integer
          ELSE n.respiratory_rate
        END,

      oxygen_saturation =
        CASE
          WHEN $53::boolean
            THEN $54::numeric
          ELSE n.oxygen_saturation
        END,

      feeding_method =
        CASE
          WHEN $55::boolean
            THEN $56::text
          ELSE n.feeding_method
        END,

      feeding_status =
        CASE
          WHEN $57::boolean
            THEN $58::text
          ELSE n.feeding_status
        END,

      glucose_mmol_l =
        CASE
          WHEN $59::boolean
            THEN $60::numeric
          ELSE n.glucose_mmol_l
        END,

      vitamin_k_given =
        CASE
          WHEN $61::boolean
            THEN $62::boolean
          ELSE n.vitamin_k_given
        END,

      eye_prophylaxis_given =
        CASE
          WHEN $63::boolean
            THEN $64::boolean
          ELSE n.eye_prophylaxis_given
        END,

      immunizations_given =
        CASE
          WHEN $65::boolean
            THEN $66::text
          ELSE n.immunizations_given
        END,

      congenital_anomalies =
        CASE
          WHEN $67::boolean
            THEN $68::text
          ELSE n.congenital_anomalies
        END,

      birth_injuries =
        CASE
          WHEN $69::boolean
            THEN $70::text
          ELSE n.birth_injuries
        END,

      infection_risk =
        CASE
          WHEN $71::boolean
            THEN $72::text
          ELSE n.infection_risk
        END,

      maternal_complications =
        CASE
          WHEN $73::boolean
            THEN $74::text
          ELSE n.maternal_complications
        END,

      newborn_condition =
        CASE
          WHEN $75::boolean
            THEN $76::text
          ELSE n.newborn_condition
        END,

      nicu_required =
        COALESCE(
          $77::boolean,
          n.nicu_required
        ),

      nicu_reason =
        CASE
          WHEN $78::boolean
            THEN $79::text
          ELSE n.nicu_reason
        END,

      newborn_location_id =
        CASE
          WHEN $80::boolean
            THEN $81::uuid
          ELSE n.newborn_location_id
        END,

      attending_staff_id =
        CASE
          WHEN $82::boolean
            THEN $83::uuid
          ELSE n.attending_staff_id
        END,

      pediatric_staff_id =
        CASE
          WHEN $84::boolean
            THEN $85::uuid
          ELSE n.pediatric_staff_id
        END,

      discharge_at =
        CASE
          WHEN $86::boolean
            THEN $87::timestamptz
          ELSE n.discharge_at
        END,

      discharge_destination =
        CASE
          WHEN $88::boolean
            THEN $89::text
          ELSE n.discharge_destination
        END,

      discharge_instructions =
        CASE
          WHEN $90::boolean
            THEN $91::text
          ELSE n.discharge_instructions
        END,

      status =
        COALESCE(
          $92::text,
          n.status
        ),

      notes =
        CASE
          WHEN $93::boolean
            THEN $94::text
          ELSE n.notes
        END,

      metadata =
        CASE
          WHEN $95::boolean
            THEN n.metadata ||
              $96::jsonb
          ELSE n.metadata
        END,

      updated_at = NOW()

    FROM hms.patients p

    WHERE n.id = $1::uuid
      AND p.id = n.mother_patient_id
      AND p.organization_id = $2::uuid

    RETURNING n.*;
  `;

  const result =
    await query<NewbornRow>(
      sql,
      [
        newbornId,
        organizationId,

        data.motherPatientId ??
          null,

        data.newbornPatientId !==
          undefined,
        data.newbornPatientId ??
          null,

        data.encounterId !==
          undefined,
        data.encounterId ??
          null,

        data.deliveryId !==
          undefined,
        data.deliveryId ??
          null,

        data.laborId !==
          undefined,
        data.laborId ??
          null,

        data.newbornNumber ??
          null,

        data.birthOrder !==
          undefined,
        data.birthOrder ??
          null,

        data.sexAtBirth !==
          undefined,
        data.sexAtBirth ??
          null,

        data.birthAt ??
          null,

        data.gestationalAgeWeeks !==
          undefined,
        data.gestationalAgeWeeks ??
          null,

        data.gestationalAgeDays !==
          undefined,
        data.gestationalAgeDays ??
          null,

        data.birthWeightG !==
          undefined,
        data.birthWeightG ??
          null,

        data.birthLengthCm !==
          undefined,
        data.birthLengthCm ??
          null,

        data.headCircumferenceCm !==
          undefined,
        data.headCircumferenceCm ??
          null,

        data.apgar1Minute !==
          undefined,
        data.apgar1Minute ??
          null,

        data.apgar5Minute !==
          undefined,
        data.apgar5Minute ??
          null,

        data.apgar10Minute !==
          undefined,
        data.apgar10Minute ??
          null,

        data.presentation !==
          undefined,
        data.presentation ??
          null,

        data.deliveryMode !==
          undefined,
        data.deliveryMode ??
          null,

        data.resuscitationRequired ??
          null,

        data.resuscitationSummary !==
          undefined,
        data.resuscitationSummary ??
          null,

        data.respiratoryStatus !==
          undefined,
        data.respiratoryStatus ??
          null,

        data.cardiovascularStatus !==
          undefined,
        data.cardiovascularStatus ??
          null,

        data.neurologicalStatus !==
          undefined,
        data.neurologicalStatus ??
          null,

        data.temperature !==
          undefined,
        data.temperature ??
          null,

        data.heartRate !==
          undefined,
        data.heartRate ??
          null,

        data.respiratoryRate !==
          undefined,
        data.respiratoryRate ??
          null,

        data.oxygenSaturation !==
          undefined,
        data.oxygenSaturation ??
          null,

        data.feedingMethod !==
          undefined,
        data.feedingMethod ??
          null,

        data.feedingStatus !==
          undefined,
        data.feedingStatus ??
          null,

        data.glucoseMmolL !==
          undefined,
        data.glucoseMmolL ??
          null,

        data.vitaminKGiven !==
          undefined,
        data.vitaminKGiven ??
          null,

        data.eyeProphylaxisGiven !==
          undefined,
        data.eyeProphylaxisGiven ??
          null,

        data.immunizationsGiven !==
          undefined,
        data.immunizationsGiven ??
          null,

        data.congenitalAnomalies !==
          undefined,
        data.congenitalAnomalies ??
          null,

        data.birthInjuries !==
          undefined,
        data.birthInjuries ??
          null,

        data.infectionRisk !==
          undefined,
        data.infectionRisk ??
          null,

        data.maternalComplications !==
          undefined,
        data.maternalComplications ??
          null,

        data.newbornCondition !==
          undefined,
        data.newbornCondition ??
          null,

        data.nicuRequired ??
          null,

        data.nicuReason !==
          undefined,
        data.nicuReason ??
          null,

        data.newbornLocationId !==
          undefined,
        data.newbornLocationId ??
          null,

        data.attendingStaffId !==
          undefined,
        data.attendingStaffId ??
          null,

        data.pediatricStaffId !==
          undefined,
        data.pediatricStaffId ??
          null,

        data.dischargeAt !==
          undefined,
        data.dischargeAt ??
          null,

        data.dischargeDestination !==
          undefined,
        data.dischargeDestination ??
          null,

        data.dischargeInstructions !==
          undefined,
        data.dischargeInstructions ??
          null,

        data.status ??
          null,

        data.notes !==
          undefined,
        data.notes ??
          null,

        Object.keys(
          data.metadata ?? {}
        ).length > 0,

        JSON.stringify(
          data.metadata ??
            {}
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

export async function searchNewborns(
  organizationId: string,
  input: SearchNewbornInput
): Promise<{
  items: NewbornRow[];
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

  if (input.motherPatientId) {
    where.push(
      `n.mother_patient_id = $${index}::uuid`
    );

    params.push(
      input.motherPatientId
    );

    index++;
  }

  if (input.newbornPatientId) {
    where.push(
      `n.newborn_patient_id = $${index}::uuid`
    );

    params.push(
      input.newbornPatientId
    );

    index++;
  }

  if (input.encounterId) {
    where.push(
      `n.encounter_id = $${index}::uuid`
    );

    params.push(
      input.encounterId
    );

    index++;
  }

  if (input.deliveryId) {
    where.push(
      `n.delivery_id = $${index}::uuid`
    );

    params.push(
      input.deliveryId
    );

    index++;
  }

  if (input.laborId) {
    where.push(
      `n.labor_id = $${index}::uuid`
    );

    params.push(
      input.laborId
    );

    index++;
  }

  if (input.newbornNumber) {
    where.push(
      `n.newborn_number ILIKE $${index}`
    );

    params.push(
      `%${input.newbornNumber}%`
    );

    index++;
  }

  if (input.status) {
    where.push(
      `n.status = $${index}`
    );

    params.push(
      input.status
    );

    index++;
  }

  if (input.sexAtBirth) {
    where.push(
      `n.sex_at_birth = $${index}`
    );

    params.push(
      input.sexAtBirth
    );

    index++;
  }

  if (
    input.nicuRequired !==
    undefined
  ) {
    where.push(
      `n.nicu_required = $${index}::boolean`
    );

    params.push(
      input.nicuRequired
    );

    index++;
  }

  if (
    input.attendingStaffId
  ) {
    where.push(
      `n.attending_staff_id = $${index}::uuid`
    );

    params.push(
      input.attendingStaffId
    );

    index++;
  }

  if (
    input.pediatricStaffId
  ) {
    where.push(
      `n.pediatric_staff_id = $${index}::uuid`
    );

    params.push(
      input.pediatricStaffId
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
    FROM hms.newborn_records n
    JOIN hms.patients p
      ON p.id = n.mother_patient_id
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
      n.*
    FROM hms.newborn_records n
    JOIN hms.patients p
      ON p.id = n.mother_patient_id
    WHERE ${whereClause}
    ORDER BY
      n.birth_at DESC,
      n.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<NewbornRow>(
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