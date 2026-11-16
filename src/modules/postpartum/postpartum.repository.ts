import { query } from '@/lib/database';

import type {
  PostpartumRow,
} from './postpartum.types';

import type {
  CreatePostpartumInput,
  SearchPostpartumInput,
  UpdatePostpartumInput,
} from './postpartum.validation';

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

export async function findPostpartumById(
  organizationId: string,
  postpartumId: string
): Promise<PostpartumRow | null> {
  const sql = `
    SELECT
      pp.*
    FROM hms.postpartum_records pp
    JOIN hms.patients p
      ON p.id = pp.patient_id
    WHERE pp.id = $1::uuid
      AND p.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query<PostpartumRow>(
      sql,
      [
        postpartumId,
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

export async function findPostpartumByNumber(
  postpartumNumber: string
): Promise<PostpartumRow | null> {
  const sql = `
    SELECT *
    FROM hms.postpartum_records
    WHERE postpartum_number = $1::text
    LIMIT 1;
  `;

  const result =
    await query<PostpartumRow>(
      sql,
      [postpartumNumber]
    );

  return result.rows[0] ??
    null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createPostpartum(
  organizationId: string,
  data: CreatePostpartumInput
): Promise<PostpartumRow> {
  const sql = `
    INSERT INTO hms.postpartum_records (
      patient_id,
      encounter_id,
      antenatal_id,
      labor_id,
      delivery_id,
      postpartum_number,
      assessed_at,
      postpartum_day,
      assessed_by_staff_id,
      maternal_condition,
      blood_pressure_systolic,
      blood_pressure_diastolic,
      pulse,
      temperature,
      respiratory_rate,
      pain_score,
      bleeding_status,
      lochia_status,
      uterine_involution,
      perineal_status,
      cesarean_wound_status,
      breast_status,
      breastfeeding_status,
      bladder_status,
      bowel_status,
      mobility_status,
      emotional_status,
      depression_screening,
      contraception_counseling,
      discharge_medications,
      discharge_instructions,
      danger_signs_education,
      newborn_care_education,
      follow_up_plan,
      discharge_criteria,
      discharge_at,
      status,
      complications,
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
      $8::timestamptz,
      $9::integer,
      $10::uuid,
      $11::text,
      $12::numeric,
      $13::numeric,
      $14::numeric,
      $15::numeric,
      $16::numeric,
      $17::numeric,
      $18::text,
      $19::text,
      $20::text,
      $21::text,
      $22::text,
      $23::text,
      $24::text,
      $25::text,
      $26::text,
      $27::text,
      $28::text,
      $29::text,
      $30::text,
      $31::text,
      $32::text,
      $33::text,
      $34::text,
      $35::text,
      $36::text,
      $37::timestamptz,
      COALESCE($38::text, 'active'),
      $39::text,
      $40::text,
      $41::jsonb
    FROM hms.patients p
    WHERE p.id = $1::uuid
      AND p.organization_id = $2::uuid
    RETURNING *;
  `;

  const result =
    await query<PostpartumRow>(
      sql,
      [
        data.patientId,
        organizationId,

        data.encounterId ??
          null,

        data.antenatalId ??
          null,

        data.laborId ??
          null,

        data.deliveryId ??
          null,

        data.postpartumNumber,

        data.assessedAt,

        data.postpartumDay ??
          null,

        data.assessedByStaffId ??
          null,

        data.maternalCondition ??
          null,

        data.bloodPressureSystolic ??
          null,

        data.bloodPressureDiastolic ??
          null,

        data.pulse ??
          null,

        data.temperature ??
          null,

        data.respiratoryRate ??
          null,

        data.painScore ??
          null,

        data.bleedingStatus ??
          null,

        data.lochiaStatus ??
          null,

        data.uterineInvolution ??
          null,

        data.perinealStatus ??
          null,

        data.cesareanWoundStatus ??
          null,

        data.breastStatus ??
          null,

        data.breastfeedingStatus ??
          null,

        data.bladderStatus ??
          null,

        data.bowelStatus ??
          null,

        data.mobilityStatus ??
          null,

        data.emotionalStatus ??
          null,

        data.depressionScreening ??
          null,

        data.contraceptionCounseling ??
          null,

        data.dischargeMedications ??
          null,

        data.dischargeInstructions ??
          null,

        data.dangerSignsEducation ??
          null,

        data.newbornCareEducation ??
          null,

        data.followUpPlan ??
          null,

        data.dischargeCriteria ??
          null,

        data.dischargeAt ??
          null,

        data.status ??
          null,

        data.complications ??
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

export async function updatePostpartum(
  organizationId: string,
  postpartumId: string,
  data: UpdatePostpartumInput
): Promise<PostpartumRow | null> {
  const sql = `
    UPDATE hms.postpartum_records pp
    SET
      patient_id =
        COALESCE(
          $3::uuid,
          pp.patient_id
        ),

      encounter_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE pp.encounter_id
        END,

      antenatal_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE pp.antenatal_id
        END,

      labor_id =
        CASE
          WHEN $8::boolean
            THEN $9::uuid
          ELSE pp.labor_id
        END,

      delivery_id =
        CASE
          WHEN $10::boolean
            THEN $11::uuid
          ELSE pp.delivery_id
        END,

      postpartum_number =
        COALESCE(
          $12::text,
          pp.postpartum_number
        ),

      assessed_at =
        COALESCE(
          $13::timestamptz,
          pp.assessed_at
        ),

      postpartum_day =
        CASE
          WHEN $14::boolean
            THEN $15::integer
          ELSE pp.postpartum_day
        END,

      assessed_by_staff_id =
        CASE
          WHEN $16::boolean
            THEN $17::uuid
          ELSE pp.assessed_by_staff_id
        END,

      maternal_condition =
        CASE
          WHEN $18::boolean
            THEN $19::text
          ELSE pp.maternal_condition
        END,

      blood_pressure_systolic =
        CASE
          WHEN $20::boolean
            THEN $21::numeric
          ELSE pp.blood_pressure_systolic
        END,

      blood_pressure_diastolic =
        CASE
          WHEN $22::boolean
            THEN $23::numeric
          ELSE pp.blood_pressure_diastolic
        END,

      pulse =
        CASE
          WHEN $24::boolean
            THEN $25::numeric
          ELSE pp.pulse
        END,

      temperature =
        CASE
          WHEN $26::boolean
            THEN $27::numeric
          ELSE pp.temperature
        END,

      respiratory_rate =
        CASE
          WHEN $28::boolean
            THEN $29::numeric
          ELSE pp.respiratory_rate
        END,

      pain_score =
        CASE
          WHEN $30::boolean
            THEN $31::numeric
          ELSE pp.pain_score
        END,

      bleeding_status =
        CASE
          WHEN $32::boolean
            THEN $33::text
          ELSE pp.bleeding_status
        END,

      lochia_status =
        CASE
          WHEN $34::boolean
            THEN $35::text
          ELSE pp.lochia_status
        END,

      uterine_involution =
        CASE
          WHEN $36::boolean
            THEN $37::text
          ELSE pp.uterine_involution
        END,

      perineal_status =
        CASE
          WHEN $38::boolean
            THEN $39::text
          ELSE pp.perineal_status
        END,

      cesarean_wound_status =
        CASE
          WHEN $40::boolean
            THEN $41::text
          ELSE pp.cesarean_wound_status
        END,

      breast_status =
        CASE
          WHEN $42::boolean
            THEN $43::text
          ELSE pp.breast_status
        END,

      breastfeeding_status =
        CASE
          WHEN $44::boolean
            THEN $45::text
          ELSE pp.breastfeeding_status
        END,

      bladder_status =
        CASE
          WHEN $46::boolean
            THEN $47::text
          ELSE pp.bladder_status
        END,

      bowel_status =
        CASE
          WHEN $48::boolean
            THEN $49::text
          ELSE pp.bowel_status
        END,

      mobility_status =
        CASE
          WHEN $50::boolean
            THEN $51::text
          ELSE pp.mobility_status
        END,

      emotional_status =
        CASE
          WHEN $52::boolean
            THEN $53::text
          ELSE pp.emotional_status
        END,

      depression_screening =
        CASE
          WHEN $54::boolean
            THEN $55::text
          ELSE pp.depression_screening
        END,

      contraception_counseling =
        CASE
          WHEN $56::boolean
            THEN $57::text
          ELSE pp.contraception_counseling
        END,

      discharge_medications =
        CASE
          WHEN $58::boolean
            THEN $59::text
          ELSE pp.discharge_medications
        END,

      discharge_instructions =
        CASE
          WHEN $60::boolean
            THEN $61::text
          ELSE pp.discharge_instructions
        END,

      danger_signs_education =
        CASE
          WHEN $62::boolean
            THEN $63::text
          ELSE pp.danger_signs_education
        END,

      newborn_care_education =
        CASE
          WHEN $64::boolean
            THEN $65::text
          ELSE pp.newborn_care_education
        END,

      follow_up_plan =
        CASE
          WHEN $66::boolean
            THEN $67::text
          ELSE pp.follow_up_plan
        END,

      discharge_criteria =
        CASE
          WHEN $68::boolean
            THEN $69::text
          ELSE pp.discharge_criteria
        END,

      discharge_at =
        CASE
          WHEN $70::boolean
            THEN $71::timestamptz
          ELSE pp.discharge_at
        END,

      status =
        COALESCE(
          $72::text,
          pp.status
        ),

      complications =
        CASE
          WHEN $73::boolean
            THEN $74::text
          ELSE pp.complications
        END,

      notes =
        CASE
          WHEN $75::boolean
            THEN $76::text
          ELSE pp.notes
        END,

      metadata =
        CASE
          WHEN $77::boolean
            THEN pp.metadata ||
              $78::jsonb
          ELSE pp.metadata
        END,

      updated_at = NOW()

    FROM hms.patients p

    WHERE pp.id = $1::uuid
      AND p.id = pp.patient_id
      AND p.organization_id = $2::uuid

    RETURNING pp.*;
  `;

  const result =
    await query<PostpartumRow>(
      sql,
      [
        postpartumId,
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

        data.laborId !==
          undefined,
        data.laborId ??
          null,

        data.deliveryId !==
          undefined,
        data.deliveryId ??
          null,

        data.postpartumNumber ??
          null,

        data.assessedAt ??
          null,

        data.postpartumDay !==
          undefined,
        data.postpartumDay ??
          null,

        data.assessedByStaffId !==
          undefined,
        data.assessedByStaffId ??
          null,

        data.maternalCondition !==
          undefined,
        data.maternalCondition ??
          null,

        data.bloodPressureSystolic !==
          undefined,
        data.bloodPressureSystolic ??
          null,

        data.bloodPressureDiastolic !==
          undefined,
        data.bloodPressureDiastolic ??
          null,

        data.pulse !==
          undefined,
        data.pulse ??
          null,

        data.temperature !==
          undefined,
        data.temperature ??
          null,

        data.respiratoryRate !==
          undefined,
        data.respiratoryRate ??
          null,

        data.painScore !==
          undefined,
        data.painScore ??
          null,

        data.bleedingStatus !==
          undefined,
        data.bleedingStatus ??
          null,

        data.lochiaStatus !==
          undefined,
        data.lochiaStatus ??
          null,

        data.uterineInvolution !==
          undefined,
        data.uterineInvolution ??
          null,

        data.perinealStatus !==
          undefined,
        data.perinealStatus ??
          null,

        data.cesareanWoundStatus !==
          undefined,
        data.cesareanWoundStatus ??
          null,

        data.breastStatus !==
          undefined,
        data.breastStatus ??
          null,

        data.breastfeedingStatus !==
          undefined,
        data.breastfeedingStatus ??
          null,

        data.bladderStatus !==
          undefined,
        data.bladderStatus ??
          null,

        data.bowelStatus !==
          undefined,
        data.bowelStatus ??
          null,

        data.mobilityStatus !==
          undefined,
        data.mobilityStatus ??
          null,

        data.emotionalStatus !==
          undefined,
        data.emotionalStatus ??
          null,

        data.depressionScreening !==
          undefined,
        data.depressionScreening ??
          null,

        data.contraceptionCounseling !==
          undefined,
        data.contraceptionCounseling ??
          null,

        data.dischargeMedications !==
          undefined,
        data.dischargeMedications ??
          null,

        data.dischargeInstructions !==
          undefined,
        data.dischargeInstructions ??
          null,

        data.dangerSignsEducation !==
          undefined,
        data.dangerSignsEducation ??
          null,

        data.newbornCareEducation !==
          undefined,
        data.newbornCareEducation ??
          null,

        data.followUpPlan !==
          undefined,
        data.followUpPlan ??
          null,

        data.dischargeCriteria !==
          undefined,
        data.dischargeCriteria ??
          null,

        data.dischargeAt !==
          undefined,
        data.dischargeAt ??
          null,

        data.status ??
          null,

        data.complications !==
          undefined,
        data.complications ??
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

export async function searchPostpartum(
  organizationId: string,
  input: SearchPostpartumInput
): Promise<{
  items: PostpartumRow[];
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
      `pp.patient_id = $${index}::uuid`
    );

    params.push(
      input.patientId
    );

    index++;
  }

  if (input.encounterId) {
    where.push(
      `pp.encounter_id = $${index}::uuid`
    );

    params.push(
      input.encounterId
    );

    index++;
  }

  if (input.antenatalId) {
    where.push(
      `pp.antenatal_id = $${index}::uuid`
    );

    params.push(
      input.antenatalId
    );

    index++;
  }

  if (input.laborId) {
    where.push(
      `pp.labor_id = $${index}::uuid`
    );

    params.push(
      input.laborId
    );

    index++;
  }

  if (input.deliveryId) {
    where.push(
      `pp.delivery_id = $${index}::uuid`
    );

    params.push(
      input.deliveryId
    );

    index++;
  }

  if (input.postpartumNumber) {
    where.push(
      `pp.postpartum_number ILIKE $${index}`
    );

    params.push(
      `%${input.postpartumNumber}%`
    );

    index++;
  }

  if (input.status) {
    where.push(
      `pp.status = $${index}`
    );

    params.push(
      input.status
    );

    index++;
  }

  if (
    input.postpartumDay !==
    undefined
  ) {
    where.push(
      `pp.postpartum_day = $${index}::integer`
    );

    params.push(
      input.postpartumDay
    );

    index++;
  }

  if (
    input.assessedByStaffId
  ) {
    where.push(
      `pp.assessed_by_staff_id = $${index}::uuid`
    );

    params.push(
      input.assessedByStaffId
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
    FROM hms.postpartum_records pp
    JOIN hms.patients p
      ON p.id = pp.patient_id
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
      pp.*
    FROM hms.postpartum_records pp
    JOIN hms.patients p
      ON p.id = pp.patient_id
    WHERE ${whereClause}
    ORDER BY
      pp.assessed_at DESC,
      pp.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<PostpartumRow>(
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