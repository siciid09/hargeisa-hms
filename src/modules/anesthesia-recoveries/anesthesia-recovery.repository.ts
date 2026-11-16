import { query } from '@/lib/database';

import type {
  AnesthesiaRecoveryMetadata,
  AnesthesiaRecoveryRow,
} from './anesthesia-recovery.types';

import type {
  CreateAnesthesiaRecoveryInput,
  SearchAnesthesiaRecoveriesInput,
  UpdateAnesthesiaRecoveryInput,
} from './anesthesia-recovery.validation';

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
 * 22B — ANESTHESIA RECORD
 * ============================================================
 */

export async function anesthesiaRecordBelongsToPatientAndOrganization(
  anesthesiaRecordId: string,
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
      AND cn.note_type = 'anesthesia_record'
      AND p.organization_id = $3
    LIMIT 1;
  `;

  const result = await query(
    sql,
    [
      anesthesiaRecordId,
      patientId,
      organizationId,
    ]
  );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * 21D — PROCEDURE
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

export async function findAnesthesiaRecoveryById(
  organizationId: string,
  recoveryId: string
): Promise<AnesthesiaRecoveryRow | null> {
  const sql = `
    SELECT
      cn.*
    FROM hms.clinical_notes cn
    JOIN hms.patients p
      ON p.id = cn.patient_id
    WHERE cn.id = $1
      AND cn.note_type = 'anesthesia_recovery'
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<AnesthesiaRecoveryRow>(
      sql,
      [
        recoveryId,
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

export async function createAnesthesiaRecovery(
  organizationId: string,
  data: CreateAnesthesiaRecoveryInput
): Promise<AnesthesiaRecoveryRow> {
  const metadata: AnesthesiaRecoveryMetadata = {
    ...(data.metadata ?? {}),

    anesthesiaRecordId:
      data.anesthesiaRecordId ?? null,

    procedureId:
      data.procedureId ?? null,

    recoveryStatus:
      data.recoveryStatus ?? null,

    recoveryPhase:
      data.recoveryPhase ?? null,

    recoveryStart:
      data.recoveryStart ?? null,

    recoveryEnd:
      data.recoveryEnd ?? null,

    recoveryLocation:
      data.recoveryLocation ?? null,

    airwayStatus:
      data.airwayStatus ?? null,

    breathingStatus:
      data.breathingStatus ?? null,

    circulationStatus:
      data.circulationStatus ?? null,

    consciousnessStatus:
      data.consciousnessStatus ?? null,

    oxygenTherapy:
      data.oxygenTherapy ?? null,

    oxygenSaturation:
      data.oxygenSaturation ?? null,

    oxygenSaturationUnit:
      data.oxygenSaturationUnit ?? null,

    respiratoryRate:
      data.respiratoryRate ?? null,

    respiratoryRateUnit:
      data.respiratoryRateUnit ?? null,

    heartRate:
      data.heartRate ?? null,

    heartRateUnit:
      data.heartRateUnit ?? null,

    systolicBloodPressure:
      data.systolicBloodPressure ?? null,

    diastolicBloodPressure:
      data.diastolicBloodPressure ?? null,

    bloodPressureUnit:
      data.bloodPressureUnit ?? null,

    temperature:
      data.temperature ?? null,

    temperatureUnit:
      data.temperatureUnit ?? null,

    painScore:
      data.painScore ?? null,

    sedationScore:
      data.sedationScore ?? null,

    nauseaScore:
      data.nauseaScore ?? null,

    neurologicalStatus:
      data.neurologicalStatus ?? null,

    woundStatus:
      data.woundStatus ?? null,

    bleedingStatus:
      data.bleedingStatus ?? null,

    urineOutputMl:
      data.urineOutputMl ?? null,

    fluidBalanceSummary:
      data.fluidBalanceSummary ?? null,

    complications:
      data.complications ?? null,

    interventions:
      data.interventions ?? null,

    responseToInterventions:
      data.responseToInterventions ?? null,

    recoveryCriteria:
      data.recoveryCriteria ?? null,

    dischargeReadiness:
      data.dischargeReadiness ?? null,

    disposition:
      data.disposition ?? null,

    handoverSummary:
      data.handoverSummary ?? null,

    followUpPlan:
      data.followUpPlan ?? null,

    specialInstructions:
      data.specialInstructions ?? null,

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
      'anesthesia_recovery',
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
    await query<AnesthesiaRecoveryRow>(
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

        JSON.stringify(
          metadata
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

export async function updateAnesthesiaRecovery(
  organizationId: string,
  recoveryId: string,
  data: UpdateAnesthesiaRecoveryInput
): Promise<AnesthesiaRecoveryRow | null> {
  const metadataPatch: Record<
    string,
    unknown
  > = {};

  const metadataKeys = [
    'anesthesiaRecordId',
    'procedureId',
    'recoveryStatus',
    'recoveryPhase',
    'recoveryStart',
    'recoveryEnd',
    'recoveryLocation',
    'airwayStatus',
    'breathingStatus',
    'circulationStatus',
    'consciousnessStatus',
    'oxygenTherapy',
    'oxygenSaturation',
    'oxygenSaturationUnit',
    'respiratoryRate',
    'respiratoryRateUnit',
    'heartRate',
    'heartRateUnit',
    'systolicBloodPressure',
    'diastolicBloodPressure',
    'bloodPressureUnit',
    'temperature',
    'temperatureUnit',
    'painScore',
    'sedationScore',
    'nauseaScore',
    'neurologicalStatus',
    'woundStatus',
    'bleedingStatus',
    'urineOutputMl',
    'fluidBalanceSummary',
    'complications',
    'interventions',
    'responseToInterventions',
    'recoveryCriteria',
    'dischargeReadiness',
    'disposition',
    'handoverSummary',
    'followUpPlan',
    'specialInstructions',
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
        'anesthesia_recovery'
      AND p.id = cn.patient_id
      AND p.organization_id =
        $2::uuid

    RETURNING cn.*;
  `;

  const result =
    await query<AnesthesiaRecoveryRow>(
      sql,
      [
        recoveryId,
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

export async function searchAnesthesiaRecoveries(
  organizationId: string,
  input: SearchAnesthesiaRecoveriesInput
): Promise<{
  items: AnesthesiaRecoveryRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    `cn.note_type = 'anesthesia_recovery'`,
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

  if (
    input.anesthesiaRecordId
  ) {
    where.push(
      `cn.metadata->>'anesthesiaRecordId' = $${index}`
    );

    params.push(
      input.anesthesiaRecordId
    );

    index += 1;
  }

  if (
    input.procedureId
  ) {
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

  if (
    input.authorStaffId
  ) {
    where.push(
      `cn.author_staff_id = $${index}::uuid`
    );

    params.push(
      input.authorStaffId
    );

    index += 1;
  }

  if (
    input.recoveryStatus
  ) {
    where.push(
      `cn.metadata->>'recoveryStatus' = $${index}`
    );

    params.push(
      input.recoveryStatus
    );

    index += 1;
  }

  if (
    input.recoveryPhase
  ) {
    where.push(
      `cn.metadata->>'recoveryPhase' = $${index}`
    );

    params.push(
      input.recoveryPhase
    );

    index += 1;
  }

  if (
    input.recoveryLocation
  ) {
    where.push(
      `cn.metadata->>'recoveryLocation' = $${index}`
    );

    params.push(
      input.recoveryLocation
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
    await query<AnesthesiaRecoveryRow>(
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