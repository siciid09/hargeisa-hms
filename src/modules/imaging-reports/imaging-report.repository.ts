import { query } from '@/lib/database';

import type {
  ImagingReportRow,
} from './imaging-report.types';

import type {
  CreateImagingReportInput,
  SearchImagingReportsInput,
  UpdateImagingReportInput,
} from './imaging-report.validation';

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

  const result =
    await query<{ exists: number }>(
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
    FROM hms.encounters
    WHERE id = $1
      AND patient_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        encounterId,
        patientId,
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

export async function imagingOrderBelongsToEncounter(
  imagingOrderId: string,
  encounterId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.imaging_orders
    WHERE id = $1
      AND encounter_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        imagingOrderId,
        encounterId,
      ]
    );

  return result.rows.length > 0;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.staff
    WHERE id = $1
      AND organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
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
 * FIND
 * ============================================================
 */

export async function findImagingReportById(
  organizationId: string,
  imagingReportId: string
): Promise<ImagingReportRow | null> {
  const sql = `
    SELECT ir.*
    FROM hms.imaging_reports ir
    JOIN hms.patients p
      ON p.id = ir.patient_id
    WHERE ir.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<ImagingReportRow>(
      sql,
      [
        imagingReportId,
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

export async function createImagingReport(
  organizationId: string,
  data: CreateImagingReportInput
): Promise<ImagingReportRow> {
  const sql = `
    INSERT INTO hms.imaging_reports (
      imaging_order_id,
      patient_id,
      encounter_id,
      radiologist_staff_id,
      findings,
      impression,
      status,
      issued_at,
      verified_at,
      metadata
    )
    SELECT
      $1,
      p.id,
      $3,
      $4,
      $5,
      $6,
      COALESCE($7, 'preliminary'),
      $8,
      $9,
      COALESCE($10::jsonb, '{}'::jsonb)
    FROM hms.patients p
    WHERE p.id = $2
      AND p.organization_id = $11
    RETURNING *;
  `;

  const result =
    await query<ImagingReportRow>(
      sql,
      [
        data.imagingOrderId,
        data.patientId,
        data.encounterId ?? null,
        data.radiologistStaffId ?? null,
        data.findings ?? null,
        data.impression ?? null,
        data.status ?? null,
        data.issuedAt ?? null,
        data.verifiedAt ?? null,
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

export async function updateImagingReport(
  organizationId: string,
  imagingReportId: string,
  data: UpdateImagingReportInput
): Promise<ImagingReportRow | null> {
  const sql = `
    UPDATE hms.imaging_reports ir
    SET
      imaging_order_id =
        COALESCE(
          $3,
          ir.imaging_order_id
        ),

      patient_id =
        COALESCE(
          $4,
          ir.patient_id
        ),

      encounter_id =
        CASE
          WHEN $5::boolean
            THEN $6::uuid
          ELSE ir.encounter_id
        END,

      radiologist_staff_id =
        CASE
          WHEN $7::boolean
            THEN $8::uuid
          ELSE ir.radiologist_staff_id
        END,

      findings =
        CASE
          WHEN $9::boolean
            THEN $10::text
          ELSE ir.findings
        END,

      impression =
        CASE
          WHEN $11::boolean
            THEN $12::text
          ELSE ir.impression
        END,

      status =
        COALESCE(
          $13,
          ir.status
        ),

      issued_at =
        CASE
          WHEN $14::boolean
            THEN $15::timestamptz
          ELSE ir.issued_at
        END,

      verified_at =
        CASE
          WHEN $16::boolean
            THEN $17::timestamptz
          ELSE ir.verified_at
        END,

      metadata =
        CASE
          WHEN $18::boolean
            THEN COALESCE(
              $19::jsonb,
              '{}'::jsonb
            )
          ELSE ir.metadata
        END

    FROM hms.patients p

    WHERE ir.id = $1
      AND ir.patient_id = p.id
      AND p.organization_id = $2

    RETURNING ir.*;
  `;

  const result =
    await query<ImagingReportRow>(
      sql,
      [
        imagingReportId,
        organizationId,

        data.imagingOrderId ?? null,

        data.patientId ?? null,

        data.encounterId !==
          undefined,
        data.encounterId ?? null,

        data.radiologistStaffId !==
          undefined,
        data.radiologistStaffId ??
          null,

        data.findings !==
          undefined,
        data.findings ?? null,

        data.impression !==
          undefined,
        data.impression ?? null,

        data.status ?? null,

        data.issuedAt !==
          undefined,
        data.issuedAt ?? null,

        data.verifiedAt !==
          undefined,
        data.verifiedAt ?? null,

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

export async function searchImagingReports(
  organizationId: string,
  input: SearchImagingReportsInput
): Promise<{
  items: ImagingReportRow[];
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
      `ir.imaging_order_id = $${index}`
    );

    params.push(
      input.imagingOrderId
    );

    index += 1;
  }

  if (input.patientId) {
    where.push(
      `ir.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `ir.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (input.radiologistStaffId) {
    where.push(
      `ir.radiologist_staff_id = $${index}`
    );

    params.push(
      input.radiologistStaffId
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `ir.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  const whereClause =
    where.join(
      '\n      AND '
    );

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM hms.imaging_reports ir
    JOIN hms.patients p
      ON p.id = ir.patient_id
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
    SELECT ir.*
    FROM hms.imaging_reports ir
    JOIN hms.patients p
      ON p.id = ir.patient_id
    WHERE ${whereClause}
    ORDER BY
      ir.issued_at DESC NULLS LAST,
      ir.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<ImagingReportRow>(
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