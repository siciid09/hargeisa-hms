import { query } from '@/lib/database';

import type {
  ImagingStudyRow,
} from './imaging-study.types';

import type {
  CreateImagingStudyInput,
  SearchImagingStudiesInput,
  UpdateImagingStudyInput,
} from './imaging-study.validation';

/**
 * ============================================================
 * ORGANIZATION / RELATIONSHIP VALIDATION
 * ============================================================
 */

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.patients
    WHERE id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function imagingOrderBelongsToOrganization(
  imagingOrderId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.imaging_orders io
    JOIN hms.patients p
      ON p.id = io.patient_id
    WHERE io.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        imagingOrderId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function imagingOrderBelongsToPatient(
  imagingOrderId: string,
  patientId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.imaging_orders
    WHERE id = $1
      AND patient_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        imagingOrderId,
        patientId,
      ]
    );

  return result.rows.length > 0;
}

/**
 * ============================================================
 * FIND
 * ============================================================
 */

export async function findImagingStudyById(
  organizationId: string,
  imagingStudyId: string
): Promise<ImagingStudyRow | null> {
  const sql = `
    SELECT ims.*
    FROM hms.imaging_studies ims
    JOIN hms.patients p
      ON p.id = ims.patient_id
    WHERE ims.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<ImagingStudyRow>(
      sql,
      [
        imagingStudyId,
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

export async function createImagingStudy(
  organizationId: string,
  data: CreateImagingStudyInput
): Promise<ImagingStudyRow> {
  const sql = `
    INSERT INTO hms.imaging_studies (
      imaging_order_id,
      patient_id,
      accession_number,
      study_instance_uid,
      modality,
      study_date,
      external_pacs_url,
      storage_reference,
      metadata
    )
    SELECT
      $1,
      p.id,
      $3,
      $4,
      $5,
      $6,
      $7,
      $8,
      COALESCE($9::jsonb, '{}'::jsonb)
    FROM hms.patients p
    WHERE p.id = $2
      AND p.organization_id = $10
    RETURNING *;
  `;

  const result =
    await query<ImagingStudyRow>(
      sql,
      [
        data.imagingOrderId,
        data.patientId,
        data.accessionNumber ?? null,
        data.studyInstanceUid ?? null,
        data.modality ?? null,
        data.studyDate ?? null,
        data.externalPacsUrl ?? null,
        data.storageReference ?? null,
        data.metadata
          ? JSON.stringify(data.metadata)
          : null,
        organizationId,
      ]
    );

  if (result.rows.length === 0) {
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

export async function updateImagingStudy(
  organizationId: string,
  imagingStudyId: string,
  data: UpdateImagingStudyInput
): Promise<ImagingStudyRow | null> {
  const sql = `
    UPDATE hms.imaging_studies ims
    SET
      imaging_order_id =
        COALESCE(
          $3,
          ims.imaging_order_id
        ),

      patient_id =
        COALESCE(
          $4,
          ims.patient_id
        ),

      accession_number =
        CASE
          WHEN $5::boolean
            THEN $6::text
          ELSE ims.accession_number
        END,

      study_instance_uid =
        CASE
          WHEN $7::boolean
            THEN $8::text
          ELSE ims.study_instance_uid
        END,

      modality =
        CASE
          WHEN $9::boolean
            THEN $10::text
          ELSE ims.modality
        END,

      study_date =
        CASE
          WHEN $11::boolean
            THEN $12::timestamptz
          ELSE ims.study_date
        END,

      external_pacs_url =
        CASE
          WHEN $13::boolean
            THEN $14::text
          ELSE ims.external_pacs_url
        END,

      storage_reference =
        CASE
          WHEN $15::boolean
            THEN $16::text
          ELSE ims.storage_reference
        END,

      metadata =
        CASE
          WHEN $17::boolean
            THEN COALESCE(
              $18::jsonb,
              '{}'::jsonb
            )
          ELSE ims.metadata
        END

    FROM hms.patients p

    WHERE ims.id = $1
      AND ims.patient_id = p.id
      AND p.organization_id = $2

    RETURNING ims.*;
  `;

  const result =
    await query<ImagingStudyRow>(
      sql,
      [
        imagingStudyId,
        organizationId,

        data.imagingOrderId ?? null,

        data.patientId ?? null,

        data.accessionNumber !==
          undefined,
        data.accessionNumber ?? null,

        data.studyInstanceUid !==
          undefined,
        data.studyInstanceUid ?? null,

        data.modality !==
          undefined,
        data.modality ?? null,

        data.studyDate !==
          undefined,
        data.studyDate ?? null,

        data.externalPacsUrl !==
          undefined,
        data.externalPacsUrl ?? null,

        data.storageReference !==
          undefined,
        data.storageReference ?? null,

        data.metadata !==
          undefined,
        data.metadata
          ? JSON.stringify(
              data.metadata
            )
          : null,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchImagingStudies(
  organizationId: string,
  input: SearchImagingStudiesInput
): Promise<{
  items: ImagingStudyRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1',
  ];

  const params: Array<
    string | number
  > = [
    organizationId,
  ];

  let index = 2;

  if (input.imagingOrderId) {
    where.push(
      `ims.imaging_order_id = $${index}`
    );

    params.push(
      input.imagingOrderId
    );

    index += 1;
  }

  if (input.patientId) {
    where.push(
      `ims.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.accessionNumber) {
    where.push(
      `ims.accession_number ILIKE $${index}`
    );

    params.push(
      `%${input.accessionNumber}%`
    );

    index += 1;
  }

  if (input.studyInstanceUid) {
    where.push(
      `ims.study_instance_uid = $${index}`
    );

    params.push(
      input.studyInstanceUid
    );

    index += 1;
  }

  if (input.modality) {
    where.push(
      `ims.modality ILIKE $${index}`
    );

    params.push(
      `%${input.modality}%`
    );

    index += 1;
  }

  const whereClause =
    where.join(
      '\n      AND '
    );

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM hms.imaging_studies ims
    JOIN hms.patients p
      ON p.id = ims.patient_id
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
    SELECT ims.*
    FROM hms.imaging_studies ims
    JOIN hms.patients p
      ON p.id = ims.patient_id
    WHERE ${whereClause}
    ORDER BY
      ims.study_date DESC NULLS LAST,
      ims.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<ImagingStudyRow>(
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