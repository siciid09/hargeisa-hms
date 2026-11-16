import { query } from '@/lib/database';

import type {
  AnesthesiaAssessmentMetadata,
  AnesthesiaAssessmentRow,
} from './anesthesia-assessment.types';

import type {
  CreateAnesthesiaAssessmentInput,
  SearchAnesthesiaAssessmentsInput,
  UpdateAnesthesiaAssessmentInput,
} from './anesthesia-assessment.validation';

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
    WHERE p.id = $1
      AND p.organization_id = $2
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
    WHERE e.id = $1
      AND f.organization_id = $2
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
    WHERE e.id = $1
      AND e.patient_id = $2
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
    WHERE s.id = $1
      AND s.organization_id = $2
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
 * ============================================================
 * PROCEDURE
 *
 * 21D uses hms.procedures.
 * ============================================================
 */

export async function procedureBelongsToPatientAndOrganization(
  procedureId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.procedures p
    JOIN hms.patients pt
      ON pt.id = p.patient_id
    WHERE p.id = $1
      AND p.patient_id = $2
      AND pt.organization_id = $3
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      procedureId,
      patientId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * NOTE / AMENDMENT
 * ============================================================
 */

export async function noteBelongsToOrganization(
  noteId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.clinical_notes cn
    JOIN hms.patients p
      ON p.id = cn.patient_id
    WHERE cn.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      noteId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * FIND ONE
 * ============================================================
 */

export async function findAnesthesiaAssessmentById(
  organizationId: string,
  assessmentId: string
): Promise<AnesthesiaAssessmentRow | null> {
  const sql = `
    SELECT
      cn.*
    FROM hms.clinical_notes cn
    JOIN hms.patients p
      ON p.id = cn.patient_id
    WHERE cn.id = $1
      AND cn.note_type = 'anesthesia_assessment'
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<AnesthesiaAssessmentRow>(
      sql,
      [
        assessmentId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAnesthesiaAssessment(
  organizationId: string,
  data: CreateAnesthesiaAssessmentInput
): Promise<AnesthesiaAssessmentRow> {
  const metadata: AnesthesiaAssessmentMetadata = {
    ...(data.metadata ?? {}),

    procedureId:
      data.procedureId ?? null,

    assessmentStatus:
      data.assessmentStatus ?? null,

    anesthesiaType:
      data.anesthesiaType ?? null,

    airwayAssessment:
      data.airwayAssessment ?? null,

    airwayRisk:
      data.airwayRisk ?? null,

    asaClass:
      data.asaClass ?? null,

    allergiesReviewed:
      data.allergiesReviewed ?? null,

    medicationReviewCompleted:
      data.medicationReviewCompleted ??
      null,

    previousAnesthesiaIssues:
      data.previousAnesthesiaIssues ??
      null,

    relevantMedicalHistory:
      data.relevantMedicalHistory ??
      null,

    cardiacAssessment:
      data.cardiacAssessment ?? null,

    pulmonaryAssessment:
      data.pulmonaryAssessment ?? null,

    neurologicalAssessment:
      data.neurologicalAssessment ??
      null,

    renalAssessment:
      data.renalAssessment ?? null,

    hepaticAssessment:
      data.hepaticAssessment ?? null,

    bleedingRisk:
      data.bleedingRisk ?? null,

    fastingStatus:
      data.fastingStatus ?? null,

    aspirationRisk:
      data.aspirationRisk ?? null,

    infectionRisk:
      data.infectionRisk ?? null,

    pregnancyStatus:
      data.pregnancyStatus ?? null,

    airwayPlan:
      data.airwayPlan ?? null,

    monitoringPlan:
      data.monitoringPlan ?? null,

    postoperativePlan:
      data.postoperativePlan ?? null,

    anesthesiaConsentStatus:
      data.anesthesiaConsentStatus ??
      null,

    anesthesiaPlan:
      data.anesthesiaPlan ?? null,

    specialConsiderations:
      data.specialConsiderations ??
      null,

    module:
      'anesthesia',
  };

  const sql = `
    INSERT INTO hms.clinical_notes (
      patient_id,
      encounter_id,
      author_staff_id,
      note_type,
      title,
      body,
      status,
      signed_at,
      signed_by,
      amended_from_note_id,
      confidential,
      metadata
    )
    SELECT
      p.id,
      $3,
      $4,
      'anesthesia_assessment',
      $5,
      $6,
      COALESCE(
        $7,
        'draft'
      ),
      $8,
      $9,
      $10,
      COALESCE(
        $11,
        false
      ),
      $12::jsonb
    FROM hms.patients p
    WHERE p.id = $1
      AND p.organization_id = $2
    RETURNING *;
  `;

  const result =
    await query<AnesthesiaAssessmentRow>(
      sql,
      [
        data.patientId,
        organizationId,
        data.encounterId ?? null,
        data.authorStaffId ?? null,
        data.title ?? null,
        data.body,
        data.status ?? null,
        data.signedAt ?? null,
        data.signedBy ?? null,
        data.amendedFromNoteId ??
          null,
        data.confidential ??
          false,
        JSON.stringify(metadata),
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
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateAnesthesiaAssessment(
  organizationId: string,
  assessmentId: string,
  data: UpdateAnesthesiaAssessmentInput
): Promise<AnesthesiaAssessmentRow | null> {
  const metadataPatch: Record<
    string,
    unknown
  > = {};

  const metadataKeys = [
    'procedureId',
    'assessmentStatus',
    'anesthesiaType',
    'airwayAssessment',
    'airwayRisk',
    'asaClass',
    'allergiesReviewed',
    'medicationReviewCompleted',
    'previousAnesthesiaIssues',
    'relevantMedicalHistory',
    'cardiacAssessment',
    'pulmonaryAssessment',
    'neurologicalAssessment',
    'renalAssessment',
    'hepaticAssessment',
    'bleedingRisk',
    'fastingStatus',
    'aspirationRisk',
    'infectionRisk',
    'pregnancyStatus',
    'airwayPlan',
    'monitoringPlan',
    'postoperativePlan',
    'anesthesiaConsentStatus',
    'anesthesiaPlan',
    'specialConsiderations',
  ] as const;

  for (
    const key of metadataKeys
  ) {
    if (
      data[key] !==
      undefined
    ) {
      metadataPatch[key] =
        data[key];
    }
  }

  if (
    data.metadata !==
    undefined
  ) {
    Object.assign(
      metadataPatch,
      data.metadata
    );
  }

  const sql = `
    UPDATE hms.clinical_notes cn
    SET
      patient_id =
        COALESCE(
          $3,
          cn.patient_id
        ),

      encounter_id =
        CASE
          WHEN $4::boolean
            THEN $5::uuid
          ELSE cn.encounter_id
        END,

      author_staff_id =
        CASE
          WHEN $6::boolean
            THEN $7::uuid
          ELSE cn.author_staff_id
        END,

      title =
        CASE
          WHEN $8::boolean
            THEN $9::text
          ELSE cn.title
        END,

      body =
        COALESCE(
          $10,
          cn.body
        ),

      status =
        COALESCE(
          $11,
          cn.status
        ),

      signed_at =
        CASE
          WHEN $12::boolean
            THEN $13::timestamptz
          ELSE cn.signed_at
        END,

      signed_by =
        CASE
          WHEN $14::boolean
            THEN $15::uuid
          ELSE cn.signed_by
        END,

      amended_from_note_id =
        CASE
          WHEN $16::boolean
            THEN $17::uuid
          ELSE cn.amended_from_note_id
        END,

      confidential =
        COALESCE(
          $18,
          cn.confidential
        ),

      metadata =
        CASE
          WHEN $19::boolean
            THEN cn.metadata ||
              $20::jsonb
          ELSE cn.metadata
        END

    FROM hms.patients p

    WHERE cn.id = $1
      AND cn.note_type =
        'anesthesia_assessment'
      AND p.id = cn.patient_id
      AND p.organization_id = $2

    RETURNING cn.*;
  `;

  const result =
    await query<AnesthesiaAssessmentRow>(
      sql,
      [
        assessmentId,
        organizationId,

        data.patientId ??
          null,

        data.encounterId !==
          undefined,
        data.encounterId ??
          null,

        data.authorStaffId !==
          undefined,
        data.authorStaffId ??
          null,

        data.title !==
          undefined,
        data.title ??
          null,

        data.body ??
          null,

        data.status ??
          null,

        data.signedAt !==
          undefined,
        data.signedAt ??
          null,

        data.signedBy !==
          undefined,
        data.signedBy ??
          null,

        data.amendedFromNoteId !==
          undefined,
        data.amendedFromNoteId ??
          null,

        data.confidential ??
          null,

        Object.keys(
          metadataPatch
        ).length > 0,

        JSON.stringify(
          metadataPatch
        ),
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchAnesthesiaAssessments(
  organizationId: string,
  input: SearchAnesthesiaAssessmentsInput
): Promise<{
  items: AnesthesiaAssessmentRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    `cn.note_type = 'anesthesia_assessment'`,
    'p.organization_id = $1',
  ];

  const params: string[] = [
    organizationId,
  ];

  let index = 2;

  if (input.patientId) {
    where.push(
      `cn.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `cn.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (input.procedureId) {
    where.push(
      `cn.metadata->>'procedureId' = $${index}`
    );

    params.push(
      input.procedureId
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `cn.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (input.authorStaffId) {
    where.push(
      `cn.author_staff_id = $${index}`
    );

    params.push(
      input.authorStaffId
    );

    index += 1;
  }

  if (
    input.assessmentStatus
  ) {
    where.push(
      `cn.metadata->>'assessmentStatus' = $${index}`
    );

    params.push(
      input.assessmentStatus
    );

    index += 1;
  }

  if (
    input.anesthesiaType
  ) {
    where.push(
      `cn.metadata->>'anesthesiaType' = $${index}`
    );

    params.push(
      input.anesthesiaType
    );

    index += 1;
  }

  if (input.asaClass) {
    where.push(
      `cn.metadata->>'asaClass' = $${index}`
    );

    params.push(
      input.asaClass
    );

    index += 1;
  }

  const whereClause =
    where.join(
      '\n      AND '
    );

  const countSql = `
    SELECT
      COUNT(*)::int AS total
    FROM hms.clinical_notes cn
    JOIN hms.patients p
      ON p.id = cn.patient_id
    WHERE ${whereClause};
  `;

  const countResult =
    await query<{ total: number }>(
      countSql,
      params
    );

  const total =
    countResult.rows[0]?.total ??
    0;

  const dataSql = `
    SELECT
      cn.*
    FROM hms.clinical_notes cn
    JOIN hms.patients p
      ON p.id = cn.patient_id
    WHERE ${whereClause}
    ORDER BY
      cn.created_at DESC,
      cn.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<AnesthesiaAssessmentRow>(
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