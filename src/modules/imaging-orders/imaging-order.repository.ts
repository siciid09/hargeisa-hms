import { query } from '@/lib/database';

import type {
  CreateImagingOrderInput,
  SearchImagingOrdersInput,
  UpdateImagingOrderInput,
} from './imaging-order.validation';

import type {
  ImagingOrderRow,
} from './imaging-order.types';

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
      [patientId, organizationId]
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
      [encounterId, organizationId]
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
      [encounterId, patientId]
    );

  return result.rows.length > 0;
}

export async function validateServiceRequest(
  organizationId: string,
  serviceRequestId: string,
  patientId: string,
  encounterId: string | null
): Promise<boolean> {
  const sql = `
    SELECT 1
    FROM hms.service_requests sr
    JOIN hms.facilities f
      ON f.id = sr.facility_id
    WHERE sr.id = $1
      AND f.organization_id = $2
      AND sr.patient_id = $3
      AND sr.request_type = 'imaging'
      AND (
        $4::uuid IS NULL
        OR sr.encounter_id = $4
      )
    LIMIT 1;
  `;

  const result =
    await query<{ exists: number }>(
      sql,
      [
        serviceRequestId,
        organizationId,
        patientId,
        encounterId,
      ]
    );

  return result.rows.length > 0;
}

export async function findImagingOrderById(
  organizationId: string,
  imagingOrderId: string
): Promise<ImagingOrderRow | null> {
  const sql = `
    SELECT
      io.*
    FROM hms.imaging_orders io
    JOIN hms.patients p
      ON p.id = io.patient_id
    WHERE io.id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<ImagingOrderRow>(
      sql,
      [
        imagingOrderId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findImagingOrderByServiceRequestId(
  organizationId: string,
  serviceRequestId: string
): Promise<ImagingOrderRow | null> {
  const sql = `
    SELECT
      io.*
    FROM hms.imaging_orders io
    JOIN hms.patients p
      ON p.id = io.patient_id
    WHERE io.service_request_id = $1
      AND p.organization_id = $2
    LIMIT 1;
  `;

  const result =
    await query<ImagingOrderRow>(
      sql,
      [
        serviceRequestId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createImagingOrder(
  organizationId: string,
  data: CreateImagingOrderInput
): Promise<ImagingOrderRow> {
  const sql = `
    INSERT INTO hms.imaging_orders (
      service_request_id,
      patient_id,
      encounter_id,
      modality,
      body_site,
      status,
      scheduled_at,
      performed_at
    )
    SELECT
      $1,
      p.id,
      $3,
      $4,
      $5,
      COALESCE($6, 'ordered'),
      $7,
      $8
    FROM hms.patients p
    WHERE p.id = $2
      AND p.organization_id = $9
    RETURNING *;
  `;

  const result =
    await query<ImagingOrderRow>(
      sql,
      [
        data.serviceRequestId,
        data.patientId,
        data.encounterId ?? null,
        data.modality ?? null,
        data.bodySite ?? null,
        data.status ?? null,
        data.scheduledAt ?? null,
        data.performedAt ?? null,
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

export async function updateImagingOrder(
  organizationId: string,
  imagingOrderId: string,
  data: UpdateImagingOrderInput
): Promise<ImagingOrderRow | null> {
  const sql = `
    UPDATE hms.imaging_orders io
    SET
      service_request_id =
        COALESCE($3, io.service_request_id),

      patient_id =
        COALESCE($4, io.patient_id),

      encounter_id =
        CASE
          WHEN $5::boolean
            THEN $6::uuid
          ELSE io.encounter_id
        END,

      modality =
        CASE
          WHEN $7::boolean
            THEN $8::text
          ELSE io.modality
        END,

      body_site =
        CASE
          WHEN $9::boolean
            THEN $10::text
          ELSE io.body_site
        END,

      status =
        COALESCE($11, io.status),

      scheduled_at =
        CASE
          WHEN $12::boolean
            THEN $13::timestamptz
          ELSE io.scheduled_at
        END,

      performed_at =
        CASE
          WHEN $14::boolean
            THEN $15::timestamptz
          ELSE io.performed_at
        END

    FROM hms.patients p

    WHERE io.id = $1
      AND io.patient_id = p.id
      AND p.organization_id = $2

    RETURNING io.*;
  `;

  const result =
    await query<ImagingOrderRow>(
      sql,
      [
        imagingOrderId,
        organizationId,

        data.serviceRequestId ?? null,
        data.patientId ?? null,

        data.encounterId !==
          undefined,
        data.encounterId ?? null,

        data.modality !==
          undefined,
        data.modality ?? null,

        data.bodySite !==
          undefined,
        data.bodySite ?? null,

        data.status ?? null,

        data.scheduledAt !==
          undefined,
        data.scheduledAt ?? null,

        data.performedAt !==
          undefined,
        data.performedAt ?? null,
      ]
    );

  return result.rows[0] ?? null;
}

export async function cancelImagingOrder(
  organizationId: string,
  imagingOrderId: string
): Promise<ImagingOrderRow | null> {
  const sql = `
    UPDATE hms.imaging_orders io
    SET status = 'cancelled'
    FROM hms.patients p
    WHERE io.id = $1
      AND io.patient_id = p.id
      AND p.organization_id = $2
    RETURNING io.*;
  `;

  const result =
    await query<ImagingOrderRow>(
      sql,
      [
        imagingOrderId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchImagingOrders(
  organizationId: string,
  input: SearchImagingOrdersInput
): Promise<{
  items: ImagingOrderRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const where: string[] = [
    'p.organization_id = $1',
  ];

  const params: Array<
    string | number | null
  > = [organizationId];

  let index = 2;

  if (input.serviceRequestId) {
    where.push(
      `io.service_request_id = $${index}`
    );

    params.push(
      input.serviceRequestId
    );

    index += 1;
  }

  if (input.patientId) {
    where.push(
      `io.patient_id = $${index}`
    );

    params.push(
      input.patientId
    );

    index += 1;
  }

  if (input.encounterId) {
    where.push(
      `io.encounter_id = $${index}`
    );

    params.push(
      input.encounterId
    );

    index += 1;
  }

  if (input.modality) {
    where.push(
      `io.modality ILIKE $${index}`
    );

    params.push(
      `%${input.modality}%`
    );

    index += 1;
  }

  if (input.status) {
    where.push(
      `io.status = $${index}`
    );

    params.push(
      input.status
    );

    index += 1;
  }

  if (input.scheduledFrom) {
    where.push(
      `io.scheduled_at >= $${index}`
    );

    params.push(
      input.scheduledFrom
    );

    index += 1;
  }

  if (input.scheduledTo) {
    where.push(
      `io.scheduled_at <= $${index}`
    );

    params.push(
      input.scheduledTo
    );

    index += 1;
  }

  const whereClause =
    where.join('\n      AND ');

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM hms.imaging_orders io
    JOIN hms.patients p
      ON p.id = io.patient_id
    WHERE ${whereClause};
  `;

  const countResult =
    await query<{ total: number }>(
      countSql,
      params
    );

  const total =
    countResult.rows[0]?.total ?? 0;

  const dataParams = [
    ...params,
    input.limit,
    input.offset,
  ];

  const dataSql = `
    SELECT
      io.*
    FROM hms.imaging_orders io
    JOIN hms.patients p
      ON p.id = io.patient_id
    WHERE ${whereClause}
    ORDER BY
      io.scheduled_at DESC NULLS LAST,
      io.id DESC
    LIMIT $${index}
    OFFSET $${index + 1};
  `;

  const result =
    await query<ImagingOrderRow>(
      dataSql,
      dataParams
    );

  return {
    items: result.rows,
    total,
    limit: input.limit,
    offset: input.offset,
  };
}