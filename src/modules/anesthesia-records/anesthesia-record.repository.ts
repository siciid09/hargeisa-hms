import { query } from '@/lib/database';

import type {
  AnesthesiaRecordMetadata,
  AnesthesiaRecordRow,
} from './anesthesia-record.types';

import type {
  CreateAnesthesiaRecordInput,
  SearchAnesthesiaRecordsInput,
  UpdateAnesthesiaRecordInput,
} from './anesthesia-record.validation';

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
 * PREVIOUS ANESTHESIA ASSESSMENT
 * ============================================================
 */

export async function anesthesiaAssessmentBelongsToPatientAndOrganization(
  assessmentId: string,
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.clinical_notes cn
    JOIN hms.patients p
      ON p.id = cn.patient_id
    WHERE cn.id = $1
      AND cn.patient_id = $2
      AND cn.note_type = 'anesthesia_assessment'
      AND p.organization_id = $3
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      assessmentId,
      patientId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * AMENDMENT NOTE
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

export async function findAnesthesiaRecordById(
  organizationId: string,
  anesthesiaRecordId: string
): Promise<AnesthesiaRecordRow | null> {
  const sql = `
    SELECT
      cn.*
    FROM hms.clinical_notes cn
    JOIN hms.patients p
      ON p.id = cn.patient_id
    WHERE cn.id = $1
      AND cn.note_type = 'anesthesia_record'
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<AnesthesiaRecordRow>(
      sql,
      [
        anesthesiaRecordId,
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

export async function createAnesthesiaRecord(
  organizationId: string,
  data: CreateAnesthesiaRecordInput
): Promise<AnesthesiaRecordRow> {
  const metadata: AnesthesiaRecordMetadata = {
    ...(data.metadata ?? {}),

    procedureId:
      data.procedureId ?? null,

    assessmentId:
      data.assessmentId ?? null,

    recordStatus:
      data.recordStatus ?? null,

    anesthesiaType:
      data.anesthesiaType ?? null,

    anesthesiaStart:
      data.anesthesiaStart ?? null,

    anesthesiaEnd:
      data.anesthesiaEnd ?? null,

    inductionTime:
      data.inductionTime ?? null,

    airwayManagement:
      data.airwayManagement ?? null,

    airwayDevice:
      data.airwayDevice ?? null,

    airwayNotes:
      data.airwayNotes ?? null,

    ventilationMethod:
      data.ventilationMethod ?? null,

    oxygenMethod:
      data.oxygenMethod ?? null,

    monitoringSummary:
      data.monitoringSummary ?? null,

    hemodynamicSummary:
      data.hemodynamicSummary ?? null,

    fluidSummary:
      data.fluidSummary ?? null,

    bloodProductSummary:
      data.bloodProductSummary ?? null,

    estimatedBloodLossMl:
      data.estimatedBloodLossMl ?? null,

    urineOutputMl:
      data.urineOutputMl ?? null,

    medicationsSummary:
      data.medicationsSummary ?? null,

    anestheticAgents:
      data.anestheticAgents ?? null,

    analgesiaSummary:
      data.analgesiaSummary ?? null,

    muscleRelaxantUsed:
      data.muscleRelaxantUsed ?? null,

    reversalAgent:
      data.reversalAgent ?? null,

    regionalBlock:
      data.regionalBlock ?? null,

    complications:
      data.complications ?? null,

    intraoperativeEvents:
      data.intraoperativeEvents ?? null,

    patientConditionAtEnd:
      data.patientConditionAtEnd ??
      null,

    disposition:
      data.disposition ?? null,

    recoveryPlan:
      data.recoveryPlan ?? null,

    postoperativeDestination:
      data.postoperativeDestination ??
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
      $3::uuid,
      $4::uuid,
      'anesthesia_record',
      $5::text,
      $6::text,
      COALESCE(
        $7::text,
        'draft'
      ),
      $8::timestamptz,
      $9::uuid,
      $10::uuid,
      COALESCE(
        $11::boolean,
        false
      ),
      $12::jsonb
    FROM hms.patients p
    WHERE p.id = $1::uuid
      AND p.organization_id = $2::uuid
    RETURNING *;
  `;

  const result =
    await query<AnesthesiaRecordRow>(
      sql,
      [
        data.patientId,
        organizationId,

        data.encounterId ??
          null,

        data.authorStaffId ??
          null,

        data.title ??
          null,

        data.body,

        data.status ??
          null,

        data.signedAt ??
          null,

        data.signedBy ??
          null,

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

export async function updateAnesthesiaRecord(
  organizationId: string,
  anesthesiaRecordId: string,
  data: UpdateAnesthesiaRecordInput
): Promise<AnesthesiaRecordRow | null> {
  const metadataPatch: Record<
    string,
    unknown
  > = {};

  const metadataKeys = [
    'procedureId',
    'assessmentId',
    'recordStatus',
    'anesthesiaType',
    'anesthesiaStart',
    'anesthesiaEnd',
    'inductionTime',
    'airwayManagement',
    'airwayDevice',
    'airwayNotes',
    'ventilationMethod',
    'oxygenMethod',
    'monitoringSummary',
    'hemodynamicSummary',
    'fluidSummary',
    'bloodProductSummary',
    'estimatedBloodLossMl',
    'urineOutputMl',
    'medicationsSummary',
    'anestheticAgents',
    'analgesiaSummary',
    'muscleRelaxantUsed',
    'reversalAgent',
    'regionalBlock',
    'complications',
    'intraoperativeEvents',
    'patientConditionAtEnd',
    'disposition',
    'recoveryPlan',
    'postoperativeDestination',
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
          $3::uuid,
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
          $10::text,
          cn.body
        ),

      status =
        COALESCE(
          $11::text,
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
          $18::boolean,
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

    WHERE cn.id = $1::uuid
      AND cn.note_type =
        'anesthesia_record'
      AND p.id = cn.patient_id
      AND p.organization_id =
        $2::uuid

    RETURNING cn.*;
  `;

  const result =
    await query<AnesthesiaRecordRow>(
      sql,
      [
        anesthesiaRecordId,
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

export async function searchAnesthesiaRecords(
  organizationId: string,
  input: SearchAnesthesiaRecordsInput
): Promise<{
  items: AnesthesiaRecordRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    `cn.note_type = 'anesthesia_record'`,
    'p.organization_id = $1::uuid',
  ];

  const params: string[] = [
    organizationId,
  ];

  let index = 2;

  if (input.patientId) {
    where.push(
      `cn.patient_id = $${index}::uuid`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `cn.encounter_id = $${index}::uuid`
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

  if (input.assessmentId) {
    where.push(
      `cn.metadata->>'assessmentId' = $${index}`
    );

    params.push(
      input.assessmentId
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
      `cn.author_staff_id = $${index}::uuid`
    );

    params.push(
      input.authorStaffId
    );

    index += 1;
  }

  if (input.recordStatus) {
    where.push(
      `cn.metadata->>'recordStatus' = $${index}`
    );

    params.push(
      input.recordStatus
    );

    index += 1;
  }

  if (input.anesthesiaType) {
    where.push(
      `cn.metadata->>'anesthesiaType' = $${index}`
    );

    params.push(
      input.anesthesiaType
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
    await query<AnesthesiaRecordRow>(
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