import { query } from '@/lib/database';

import type {
  AntenatalRow,
} from './antenatal.types';

import type {
  CreateAntenatalInput,
  SearchAntenatalInput,
  UpdateAntenatalInput,
} from './antenatal.validation';

/**
 * ------------------------------------------------------------
 * Patient
 * ------------------------------------------------------------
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

  const result = await query(
    sql,
    [
      patientId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ------------------------------------------------------------
 * Encounter
 * ------------------------------------------------------------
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

  const result = await query(
    sql,
    [
      encounterId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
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

  const result = await query(
    sql,
    [
      encounterId,
      patientId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ------------------------------------------------------------
 * Staff
 * ------------------------------------------------------------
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

  const result = await query(
    sql,
    [
      staffId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ------------------------------------------------------------
 * Find
 * ------------------------------------------------------------
 */

export async function findAntenatalById(
  organizationId: string,
  antenatalId: string
): Promise<AntenatalRow | null> {
  const sql = `
    SELECT
      a.*
    FROM hms.antenatal_records a
    JOIN hms.patients p
      ON p.id = a.patient_id
    WHERE a.id = $1::uuid
      AND p.organization_id = $2::uuid
    LIMIT 1;
  `;

  const result =
    await query<AntenatalRow>(
      sql,
      [
        antenatalId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ------------------------------------------------------------
 * Duplicate number
 * ------------------------------------------------------------
 */

export async function findAntenatalByNumber(
  antenatalNumber: string
): Promise<AntenatalRow | null> {
  const sql = `
    SELECT *
    FROM hms.antenatal_records
    WHERE antenatal_number = $1::text
    LIMIT 1;
  `;

  const result =
    await query<AntenatalRow>(
      sql,
      [antenatalNumber]
    );

  return result.rows[0] ?? null;
}

/**
 * ------------------------------------------------------------
 * Create
 * ------------------------------------------------------------
 */

export async function createAntenatal(
  organizationId: string,
  data: CreateAntenatalInput
): Promise<AntenatalRow> {
  const sql = `
    INSERT INTO hms.antenatal_records (
      patient_id,
      encounter_id,
      antenatal_number,
      gravida,
      para,
      living_children,
      abortions,
      lmp_date,
      edd_date,
      gestational_age_weeks,
      gestational_age_days,
      pregnancy_type,
      high_risk,
      high_risk_reasons,
      blood_group,
      rhesus_factor,
      prenatal_risk_notes,
      past_obstetric_history,
      medical_history,
      surgical_history,
      medication_history,
      allergy_summary,
      family_history,
      social_history,
      antenatal_exam_summary,
      fundal_height_cm,
      fetal_heart_rate,
      fetal_movement_status,
      fetal_presentation,
      fetal_position,
      blood_pressure_systolic,
      blood_pressure_diastolic,
      weight_kg,
      hemoglobin_g_dl,
      urine_summary,
      ultrasound_summary,
      laboratory_summary,
      supplements,
      immunizations,
      antenatal_plan,
      danger_signs_education,
      next_visit_at,
      status,
      attending_staff_id,
      notes,
      metadata
    )
    SELECT
      p.id,
      $3::uuid,
      $4::text,
      $5::integer,
      $6::integer,
      $7::integer,
      $8::integer,
      $9::date,
      $10::date,
      $11::numeric,
      $12::integer,
      $13::text,
      COALESCE($14::boolean, false),
      $15::text,
      $16::text,
      $17::text,
      $18::text,
      $19::text,
      $20::text,
      $21::text,
      $22::text,
      $23::text,
      $24::text,
      $25::text,
      $26::text,
      $27::numeric,
      $28::integer,
      $29::text,
      $30::text,
      $31::text,
      $32::numeric,
      $33::numeric,
      $34::numeric,
      $35::numeric,
      $36::text,
      $37::text,
      $38::text,
      $39::text,
      $40::text,
      $41::text,
      $42::text,
      $43::timestamptz,
      COALESCE($44::text, 'active'),
      $45::uuid,
      $46::text,
      $47::jsonb
    FROM hms.patients p
    WHERE p.id = $1::uuid
      AND p.organization_id = $2::uuid
    RETURNING *;
  `;

  const result =
    await query<AntenatalRow>(
      sql,
      [
        data.patientId,
        organizationId,

        data.encounterId ?? null,

        data.antenatalNumber,

        data.gravida ?? null,
        data.para ?? null,
        data.livingChildren ?? null,
        data.abortions ?? null,

        data.lmpDate ?? null,
        data.eddDate ?? null,

        data.gestationalAgeWeeks ?? null,
        data.gestationalAgeDays ?? null,

        data.pregnancyType ?? null,
        data.highRisk ?? false,
        data.highRiskReasons ?? null,

        data.bloodGroup ?? null,
        data.rhesusFactor ?? null,

        data.prenatalRiskNotes ?? null,
        data.pastObstetricHistory ?? null,
        data.medicalHistory ?? null,
        data.surgicalHistory ?? null,
        data.medicationHistory ?? null,
        data.allergySummary ?? null,
        data.familyHistory ?? null,
        data.socialHistory ?? null,

        data.antenatalExamSummary ?? null,

        data.fundalHeightCm ?? null,
        data.fetalHeartRate ?? null,

        data.fetalMovementStatus ?? null,
        data.fetalPresentation ?? null,
        data.fetalPosition ?? null,

        data.bloodPressureSystolic ?? null,
        data.bloodPressureDiastolic ?? null,

        data.weightKg ?? null,
        data.hemoglobinGdl ?? null,

        data.urineSummary ?? null,
        data.ultrasoundSummary ?? null,
        data.laboratorySummary ?? null,

        data.supplements ?? null,
        data.immunizations ?? null,
        data.antenatalPlan ?? null,
        data.dangerSignsEducation ?? null,

        data.nextVisitAt ?? null,

        data.status ?? null,

        data.attendingStaffId ?? null,

        data.notes ?? null,

        JSON.stringify(
          data.metadata ?? {}
        ),
      ]
    );

  if (
    result.rows.length === 0
  ) {
    throw new Error(
      'PATIENT_NOT_FOUND'
    );
  }

  return result.rows[0];
}

/**
 * ------------------------------------------------------------
 * Update
 * ------------------------------------------------------------
 */

export async function updateAntenatal(
  organizationId: string,
  antenatalId: string,
  data: UpdateAntenatalInput
): Promise<AntenatalRow | null> {
  const sql = `
    UPDATE hms.antenatal_records a
    SET
      patient_id =
        COALESCE(
          $3::uuid,
          a.patient_id
        ),

      encounter_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE a.encounter_id
        END,

      antenatal_number =
        COALESCE(
          $6::text,
          a.antenatal_number
        ),

      gravida =
        CASE
          WHEN $7::boolean
            THEN $8::integer
          ELSE a.gravida
        END,

      para =
        CASE
          WHEN $9::boolean
            THEN $10::integer
          ELSE a.para
        END,

      living_children =
        CASE
          WHEN $11::boolean
            THEN $12::integer
          ELSE a.living_children
        END,

      abortions =
        CASE
          WHEN $13::boolean
            THEN $14::integer
          ELSE a.abortions
        END,

      lmp_date =
        CASE
          WHEN $15::boolean
            THEN $16::date
          ELSE a.lmp_date
        END,

      edd_date =
        CASE
          WHEN $17::boolean
            THEN $18::date
          ELSE a.edd_date
        END,

      gestational_age_weeks =
        CASE
          WHEN $19::boolean
            THEN $20::numeric
          ELSE a.gestational_age_weeks
        END,

      gestational_age_days =
        CASE
          WHEN $21::boolean
            THEN $22::integer
          ELSE a.gestational_age_days
        END,

      pregnancy_type =
        CASE
          WHEN $23::boolean
            THEN $24::text
          ELSE a.pregnancy_type
        END,

      high_risk =
        COALESCE(
          $25::boolean,
          a.high_risk
        ),

      high_risk_reasons =
        CASE
          WHEN $26::boolean
            THEN $27::text
          ELSE a.high_risk_reasons
        END,

      blood_group =
        CASE
          WHEN $28::boolean
            THEN $29::text
          ELSE a.blood_group
        END,

      rhesus_factor =
        CASE
          WHEN $30::boolean
            THEN $31::text
          ELSE a.rhesus_factor
        END,

      prenatal_risk_notes =
        CASE
          WHEN $32::boolean
            THEN $33::text
          ELSE a.prenatal_risk_notes
        END,

      past_obstetric_history =
        CASE
          WHEN $34::boolean
            THEN $35::text
          ELSE a.past_obstetric_history
        END,

      medical_history =
        CASE
          WHEN $36::boolean
            THEN $37::text
          ELSE a.medical_history
        END,

      surgical_history =
        CASE
          WHEN $38::boolean
            THEN $39::text
          ELSE a.surgical_history
        END,

      medication_history =
        CASE
          WHEN $40::boolean
            THEN $41::text
          ELSE a.medication_history
        END,

      allergy_summary =
        CASE
          WHEN $42::boolean
            THEN $43::text
          ELSE a.allergy_summary
        END,

      family_history =
        CASE
          WHEN $44::boolean
            THEN $45::text
          ELSE a.family_history
        END,

      social_history =
        CASE
          WHEN $46::boolean
            THEN $47::text
          ELSE a.social_history
        END,

      antenatal_exam_summary =
        CASE
          WHEN $48::boolean
            THEN $49::text
          ELSE a.antenatal_exam_summary
        END,

      fundal_height_cm =
        CASE
          WHEN $50::boolean
            THEN $51::numeric
          ELSE a.fundal_height_cm
        END,

      fetal_heart_rate =
        CASE
          WHEN $52::boolean
            THEN $53::integer
          ELSE a.fetal_heart_rate
        END,

      fetal_movement_status =
        CASE
          WHEN $54::boolean
            THEN $55::text
          ELSE a.fetal_movement_status
        END,

      fetal_presentation =
        CASE
          WHEN $56::boolean
            THEN $57::text
          ELSE a.fetal_presentation
        END,

      fetal_position =
        CASE
          WHEN $58::boolean
            THEN $59::text
          ELSE a.fetal_position
        END,

      blood_pressure_systolic =
        CASE
          WHEN $60::boolean
            THEN $61::numeric
          ELSE a.blood_pressure_systolic
        END,

      blood_pressure_diastolic =
        CASE
          WHEN $62::boolean
            THEN $63::numeric
          ELSE a.blood_pressure_diastolic
        END,

      weight_kg =
        CASE
          WHEN $64::boolean
            THEN $65::numeric
          ELSE a.weight_kg
        END,

      hemoglobin_g_dl =
        CASE
          WHEN $66::boolean
            THEN $67::numeric
          ELSE a.hemoglobin_g_dl
        END,

      urine_summary =
        CASE
          WHEN $68::boolean
            THEN $69::text
          ELSE a.urine_summary
        END,

      ultrasound_summary =
        CASE
          WHEN $70::boolean
            THEN $71::text
          ELSE a.ultrasound_summary
        END,

      laboratory_summary =
        CASE
          WHEN $72::boolean
            THEN $73::text
          ELSE a.laboratory_summary
        END,

      supplements =
        CASE
          WHEN $74::boolean
            THEN $75::text
          ELSE a.supplements
        END,

      immunizations =
        CASE
          WHEN $76::boolean
            THEN $77::text
          ELSE a.immunizations
        END,

      antenatal_plan =
        CASE
          WHEN $78::boolean
            THEN $79::text
          ELSE a.antenatal_plan
        END,

      danger_signs_education =
        CASE
          WHEN $80::boolean
            THEN $81::text
          ELSE a.danger_signs_education
        END,

      next_visit_at =
        CASE
          WHEN $82::boolean
            THEN $83::timestamptz
          ELSE a.next_visit_at
        END,

      status =
        COALESCE(
          $84::text,
          a.status
        ),

      completed_at =
        CASE
          WHEN $85::boolean
            THEN $86::timestamptz
          ELSE a.completed_at
        END,

      attending_staff_id =
        CASE
          WHEN $87::boolean
            THEN $88::uuid
          ELSE a.attending_staff_id
        END,

      notes =
        CASE
          WHEN $89::boolean
            THEN $90::text
          ELSE a.notes
        END,

      metadata =
        CASE
          WHEN $91::boolean
            THEN a.metadata ||
              $92::jsonb
          ELSE a.metadata
        END,

      updated_at = NOW()

    FROM hms.patients p

    WHERE a.id = $1::uuid
      AND p.id = a.patient_id
      AND p.organization_id = $2::uuid

    RETURNING a.*;
  `;

  const result =
    await query<AntenatalRow>(
      sql,
      [
        antenatalId,
        organizationId,

        data.patientId ?? null,

        data.encounterId !== undefined,
        data.encounterId ?? null,

        data.antenatalNumber ?? null,

        data.gravida !== undefined,
        data.gravida ?? null,

        data.para !== undefined,
        data.para ?? null,

        data.livingChildren !== undefined,
        data.livingChildren ?? null,

        data.abortions !== undefined,
        data.abortions ?? null,

        data.lmpDate !== undefined,
        data.lmpDate ?? null,

        data.eddDate !== undefined,
        data.eddDate ?? null,

        data.gestationalAgeWeeks !== undefined,
        data.gestationalAgeWeeks ?? null,

        data.gestationalAgeDays !== undefined,
        data.gestationalAgeDays ?? null,

        data.pregnancyType !== undefined,
        data.pregnancyType ?? null,

        data.highRisk ?? null,

        data.highRiskReasons !== undefined,
        data.highRiskReasons ?? null,

        data.bloodGroup !== undefined,
        data.bloodGroup ?? null,

        data.rhesusFactor !== undefined,
        data.rhesusFactor ?? null,

        data.prenatalRiskNotes !== undefined,
        data.prenatalRiskNotes ?? null,

        data.pastObstetricHistory !== undefined,
        data.pastObstetricHistory ?? null,

        data.medicalHistory !== undefined,
        data.medicalHistory ?? null,

        data.surgicalHistory !== undefined,
        data.surgicalHistory ?? null,

        data.medicationHistory !== undefined,
        data.medicationHistory ?? null,

        data.allergySummary !== undefined,
        data.allergySummary ?? null,

        data.familyHistory !== undefined,
        data.familyHistory ?? null,

        data.socialHistory !== undefined,
        data.socialHistory ?? null,

        data.antenatalExamSummary !== undefined,
        data.antenatalExamSummary ?? null,

        data.fundalHeightCm !== undefined,
        data.fundalHeightCm ?? null,

        data.fetalHeartRate !== undefined,
        data.fetalHeartRate ?? null,

        data.fetalMovementStatus !== undefined,
        data.fetalMovementStatus ?? null,

        data.fetalPresentation !== undefined,
        data.fetalPresentation ?? null,

        data.fetalPosition !== undefined,
        data.fetalPosition ?? null,

        data.bloodPressureSystolic !== undefined,
        data.bloodPressureSystolic ?? null,

        data.bloodPressureDiastolic !== undefined,
        data.bloodPressureDiastolic ?? null,

        data.weightKg !== undefined,
        data.weightKg ?? null,

        data.hemoglobinGdl !== undefined,
        data.hemoglobinGdl ?? null,

        data.urineSummary !== undefined,
        data.urineSummary ?? null,

        data.ultrasoundSummary !== undefined,
        data.ultrasoundSummary ?? null,

        data.laboratorySummary !== undefined,
        data.laboratorySummary ?? null,

        data.supplements !== undefined,
        data.supplements ?? null,

        data.immunizations !== undefined,
        data.immunizations ?? null,

        data.antenatalPlan !== undefined,
        data.antenatalPlan ?? null,

        data.dangerSignsEducation !== undefined,
        data.dangerSignsEducation ?? null,

        data.nextVisitAt !== undefined,
        data.nextVisitAt ?? null,

        data.status ?? null,

        data.completedAt !== undefined,
        data.completedAt ?? null,

        data.attendingStaffId !== undefined,
        data.attendingStaffId ?? null,

        data.notes !== undefined,
        data.notes ?? null,

        Object.keys(
          data.metadata ?? {}
        ).length > 0,

        JSON.stringify(
          data.metadata ?? {}
        ),
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ------------------------------------------------------------
 * Search
 * ------------------------------------------------------------
 */

export async function searchAntenatal(
  organizationId: string,
  input: SearchAntenatalInput
): Promise<{
  items: AntenatalRow[];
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
      `a.patient_id = $${index}::uuid`
    );
    params.push(input.patientId);
    index++;
  }

  if (input.encounterId) {
    where.push(
      `a.encounter_id = $${index}::uuid`
    );
    params.push(input.encounterId);
    index++;
  }

  if (input.antenatalNumber) {
    where.push(
      `a.antenatal_number ILIKE $${index}`
    );
    params.push(
      `%${input.antenatalNumber}%`
    );
    index++;
  }

  if (input.status) {
    where.push(
      `a.status = $${index}`
    );
    params.push(input.status);
    index++;
  }

  if (
    input.highRisk !== undefined
  ) {
    where.push(
      `a.high_risk = $${index}::boolean`
    );
    params.push(
      input.highRisk
    );
    index++;
  }

  if (input.pregnancyType) {
    where.push(
      `a.pregnancy_type = $${index}`
    );
    params.push(
      input.pregnancyType
    );
    index++;
  }

  if (input.attendingStaffId) {
    where.push(
      `a.attending_staff_id = $${index}::uuid`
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
    SELECT COUNT(*)::int AS total
    FROM hms.antenatal_records a
    JOIN hms.patients p
      ON p.id = a.patient_id
    WHERE ${whereClause};
  `;

  const countResult =
    await query<{ total: number }>(
      countSql,
      params
    );

  const total =
    countResult.rows[0]?.total ?? 0;

  const dataSql = `
    SELECT a.*
    FROM hms.antenatal_records a
    JOIN hms.patients p
      ON p.id = a.patient_id
    WHERE ${whereClause}
    ORDER BY
      a.created_at DESC,
      a.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<AntenatalRow>(
      dataSql,
      [
        ...params,
        input.limit,
        input.offset,
      ]
    );

  return {
    items: result.rows,
    total,
    limit: input.limit,
    offset: input.offset,
  };
}