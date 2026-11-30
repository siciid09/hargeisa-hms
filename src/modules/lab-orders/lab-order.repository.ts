import {
  query,
  transaction,
} from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreateLabOrderDto,
  LabOrderListResult,
  SearchLabOrdersDto,
  UpdateLabOrderDto,
} from './lab-order.types';

import type {
  LabOrderRow,
} from './lab-order.mapper';

export async function findLabOrderById(
  organizationId: string,
  labOrderId: string
): Promise<LabOrderRow | null> {
  const result =
    await query<LabOrderRow>(
      `
        SELECT
          lo.id,
          lo.service_request_id,
          lo.patient_id,
          CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patient_name,
          p.medical_record_number,
          (SELECT string_agg(oi.test_name_snapshot, ', ' ORDER BY oi.created_at, oi.id)
             FROM hms.lab_order_items oi WHERE oi.lab_order_id=lo.id) AS test_names,
          (SELECT sr.request_number FROM hms.service_requests sr WHERE sr.id = lo.service_request_id) AS request_number,
          (SELECT e.encounter_number FROM hms.encounters e WHERE e.id = COALESCE(lo.encounter_id, (SELECT sr.encounter_id FROM hms.service_requests sr WHERE sr.id = lo.service_request_id))) AS encounter_number,
          -- The requester; orders made before the requester was saved fall back to who created the order.
          COALESCE(
            (SELECT COALESCE(NULLIF(BTRIM(s.display_name), ''), CONCAT_WS(' ', s.first_name, s.last_name)) FROM hms.service_requests sr JOIN hms.staff s ON s.id = sr.requested_by_staff_id WHERE sr.id = lo.service_request_id),
            (SELECT COALESCE(NULLIF(BTRIM(s.display_name), ''), CONCAT_WS(' ', s.first_name, s.last_name)) FROM hms.audit_logs a JOIN hms.staff s ON s.user_id = a.user_id AND s.organization_id = $2
              WHERE a.organization_id = $2 AND a.action = 'lab_order.created' AND a.entity_type = 'lab_order' AND a.entity_id::text = lo.id::text ORDER BY a.occurred_at LIMIT 1)
          ) AS requested_by_name,
          lo.encounter_id,
          lo.test_id,
          lo.status,
          lo.ordered_at,
          lo.submitted_at,
          lo.completed_at,
          lo.cancelled_at,
          lo.specimen_required,
          lo.instructions
        FROM hms.lab_orders lo
        INNER JOIN hms.patients p
          ON p.id = lo.patient_id
        WHERE lo.id = $1
          AND p.organization_id = $2
        LIMIT 1
      `,
      [
        labOrderId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findLabOrderByServiceRequestId(
  organizationId: string,
  serviceRequestId: string
): Promise<LabOrderRow | null> {
  const result =
    await query<LabOrderRow>(
      `
        SELECT
          lo.id,
          lo.service_request_id,
          lo.patient_id,
          CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patient_name,
          p.medical_record_number,
          (SELECT string_agg(oi.test_name_snapshot, ', ' ORDER BY oi.created_at, oi.id)
             FROM hms.lab_order_items oi WHERE oi.lab_order_id=lo.id) AS test_names,
          lo.encounter_id,
          lo.test_id,
          lo.status,
          lo.ordered_at,
          lo.specimen_required,
          lo.instructions
        FROM hms.lab_orders lo
        INNER JOIN hms.patients p
          ON p.id = lo.patient_id
        WHERE lo.service_request_id = $1
          AND p.organization_id = $2
        LIMIT 1
      `,
      [
        serviceRequestId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

/**
 * Validates that the service request:
 * - belongs to the organization
 * - is a laboratory request
 * - belongs to the same patient
 * - matches the encounter when an encounter is supplied
 */
export async function validateServiceRequest(
  organizationId: string,
  serviceRequestId: string,
  patientId: string,
  encounterId: string | null
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.service_requests sr
          INNER JOIN hms.facilities f
            ON f.id = sr.facility_id
          WHERE sr.id = $1
            AND f.organization_id = $2
            AND sr.request_type = 'laboratory'
            AND sr.patient_id = $3
            AND (
              $4::uuid IS NULL
              OR sr.encounter_id = $4::uuid
            )
        ) AS exists
      `,
      [
        serviceRequestId,
        organizationId,
        patientId,
        encounterId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function patientBelongsToOrganization(
  patientId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.patients
          WHERE id = $1
            AND organization_id = $2
        ) AS exists
      `,
      [
        patientId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function encounterBelongsToOrganization(
  encounterId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.encounters e
          INNER JOIN hms.facilities f
            ON f.id = e.facility_id
          WHERE e.id = $1
            AND f.organization_id = $2
        ) AS exists
      `,
      [
        encounterId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function encounterBelongsToPatient(
  encounterId: string,
  patientId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.encounters
          WHERE id = $1
            AND patient_id = $2
        ) AS exists
      `,
      [
        encounterId,
        patientId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function labTestBelongsToOrganization(
  testId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.lab_test_catalog
          WHERE id = $1
            AND organization_id = $2
        ) AS exists
      `,
      [
        testId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function createLabOrder(
  organizationId: string,
  authUserId: string,
  data: CreateLabOrderDto
): Promise<LabOrderRow> {
  return transaction(async (client) => {
    const result = await client.query<LabOrderRow>(
      `
        INSERT INTO hms.lab_orders (
          service_request_id,
          patient_id,
          encounter_id,
          test_id,
          status,
          ordered_at,
          specimen_required,
          instructions
        )
        VALUES (
          $1,
          $2,
          -- The visit of the request when the order does not name one (hand test note 22).
          COALESCE($3::uuid, (SELECT sr.encounter_id FROM hms.service_requests sr WHERE sr.id = $1)),
          $4,
          COALESCE($5, 'draft'),
          COALESCE($6, now()),
          COALESCE($7, true),
          $8
        )
        RETURNING
          id,
          service_request_id,
          patient_id,
          encounter_id,
          test_id,
          status,
          ordered_at,
          specimen_required,
          instructions
      `,
      [
        data.serviceRequestId,
        data.patientId,
        data.encounterId ?? null,
          data.testId ?? data.testIds?.[0] ?? null,
        data.status ?? null,
        data.orderedAt ?? null,
        data.specimenRequired ?? null,
        data.instructions ?? null,
      ]
    );
    const order = result.rows[0];
    const testIds = [...new Set([data.testId, ...(data.testIds ?? [])].filter((id): id is string => Boolean(id)))];
    let insertedCount = 0;
    for (const testId of testIds) {
      const item = await client.query(`
        INSERT INTO hms.lab_order_items(lab_order_id,test_id,test_code_snapshot,test_name_snapshot,specimen_type_snapshot,reference_range_snapshot,unit_snapshot,status)
        SELECT $1,id,code,name,specimen_type,reference_range_text,unit,'draft'
        FROM hms.lab_test_catalog WHERE id=$2 AND organization_id=$3 AND active=true
        ON CONFLICT DO NOTHING RETURNING id
      `, [order.id, testId, organizationId]);
      insertedCount += item.rowCount ?? 0;
    }
    if (insertedCount !== testIds.length) throw new Error('LAB_TEST_NOT_ACTIVE_OR_DUPLICATED');
    await writeAuditEvent(client, { organizationId, authUserId, patientId: order.patient_id,
      encounterId: order.encounter_id ?? undefined, action: 'lab_order.created', entityType: 'lab_order', entityId: order.id,
      newValues: { serviceRequestId: order.service_request_id, testIds, status: order.status } });
    return order;
  });
}

export async function searchLabOrders(
  organizationId: string,
  filters: SearchLabOrdersDto
): Promise<LabOrderListResult> {
  const conditions: string[] = [
    'p.organization_id = $1',
  ];

  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  if (filters.serviceRequestId) {
    conditions.push(
      `lo.service_request_id = $${index}`
    );

    values.push(
      filters.serviceRequestId
    );

    index += 1;
  }

  if (filters.patientId) {
    conditions.push(
      `lo.patient_id = $${index}`
    );

    values.push(
      filters.patientId
    );

    index += 1;
  }

  if (filters.encounterId) {
    conditions.push(
      `lo.encounter_id = $${index}`
    );

    values.push(
      filters.encounterId
    );

    index += 1;
  }

  if (filters.testId) {
    conditions.push(
      `lo.test_id = $${index}`
    );

    values.push(
      filters.testId
    );

    index += 1;
  }

  if (filters.status) {
    conditions.push(
      `lo.status = $${index}`
    );

    values.push(
      filters.status
    );

    index += 1;
  }

  if (
    filters.specimenRequired !==
    undefined
  ) {
    conditions.push(
      `lo.specimen_required = $${index}`
    );

    values.push(
      filters.specimenRequired
    );

    index += 1;
  }

  const whereClause =
    conditions.join(' AND ');

  const countResult =
    await query<{
      count: string;
    }>(
      `
        SELECT COUNT(*)::text AS count
        FROM hms.lab_orders lo
        INNER JOIN hms.patients p
          ON p.id = lo.patient_id
        WHERE ${whereClause}
      `,
      values
    );

  const limitIndex = index;
  const offsetIndex = index + 1;

  const result =
    await query<LabOrderRow>(
      `
        SELECT
          lo.id,
          lo.service_request_id,
          lo.patient_id,
          lo.encounter_id,
          lo.test_id,
          lo.status,
          lo.ordered_at,
          lo.specimen_required,
          lo.instructions,
          -- Readable context for the list (people never read record IDs).
          NULLIF(BTRIM(CONCAT_WS(' ', COALESCE(NULLIF(BTRIM(p.preferred_name), ''), p.first_name), p.last_name)), '') AS patient_name,
          p.medical_record_number,
          (SELECT string_agg(COALESCE(t.name, li.test_name_snapshot), ', ' ORDER BY COALESCE(t.name, li.test_name_snapshot))
             FROM hms.lab_order_items li LEFT JOIN hms.lab_test_catalog t ON t.id = li.test_id
            WHERE li.lab_order_id = lo.id AND li.status <> 'cancelled') AS test_names,
          (SELECT sr.request_number FROM hms.service_requests sr WHERE sr.id = lo.service_request_id) AS request_number,
          (SELECT e.encounter_number FROM hms.encounters e WHERE e.id = lo.encounter_id) AS encounter_number,
          (SELECT string_agg(COALESCE(sp.accession_number, '—'), ', ' ORDER BY sp.created_at)
             FROM hms.specimens sp WHERE sp.lab_order_id = lo.id AND sp.status <> 'rejected') AS specimen_codes
        FROM hms.lab_orders lo
        INNER JOIN hms.patients p
          ON p.id = lo.patient_id
        WHERE ${whereClause}
        ORDER BY lo.ordered_at DESC
        LIMIT $${limitIndex}
        OFFSET $${offsetIndex}
      `,
      [
        ...values,
        filters.limit ?? 50,
        filters.offset ?? 0,
      ]
    );

  return {
    items: result.rows.map(
      (
        row
      ) => ({
        id: row.id,
        serviceRequestId:
          row.service_request_id,
        patientId:
          row.patient_id,
        patientName:
          row.patient_name,
        mrn:
          row.medical_record_number,
        testNames:
          row.test_names,
        encounterId:
          row.encounter_id,
        testId:
          row.test_id,
        status:
          row.status,
        orderedAt:
          row.ordered_at instanceof Date
            ? row.ordered_at.toISOString()
            : row.ordered_at,
        specimenRequired:
          row.specimen_required,
        instructions:
          row.instructions,
        requestNumber: row.request_number ?? null,
        encounterNumber: row.encounter_number ?? null,
        specimenCodes: row.specimen_codes ?? null,
      })
    ),

    total: Number(
      countResult.rows[0]?.count ?? 0
    ),

    limit:
      filters.limit ?? 50,

    offset:
      filters.offset ?? 0,
  };
}

export async function updateLabOrder(
  organizationId: string,
  labOrderId: string,
  data: UpdateLabOrderDto
): Promise<LabOrderRow | null> {
  const existing =
    await findLabOrderById(
      organizationId,
      labOrderId
    );

  if (!existing) {
    return null;
  }

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  const serviceRequestId =
    data.serviceRequestId ??
    existing.service_request_id;

  const orderedAt =
    data.orderedAt ??
    (
      existing.ordered_at instanceof Date
        ? existing.ordered_at.toISOString()
        : existing.ordered_at
    );

  const specimenRequired =
    data.specimenRequired !== undefined
      ? data.specimenRequired
      : existing.specimen_required;

  const instructions =
    data.instructions !== undefined
      ? data.instructions
      : existing.instructions;

  const patientValid =
    await patientBelongsToOrganization(
      patientId,
      organizationId
    );

  if (!patientValid) {
    throw new Error(
      'PATIENT_NOT_FOUND'
    );
  }

  if (encounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new Error(
        'ENCOUNTER_NOT_FOUND'
      );
    }

    const encounterPatientValid =
      await encounterBelongsToPatient(
        encounterId,
        patientId
      );

    if (!encounterPatientValid) {
      throw new Error(
        'ENCOUNTER_PATIENT_MISMATCH'
      );
    }
  }

  const serviceRequestValid =
    await validateServiceRequest(
      organizationId,
      serviceRequestId,
      patientId,
      encounterId
    );

  if (!serviceRequestValid) {
    throw new Error(
      'SERVICE_REQUEST_INVALID'
    );
  }

  const result =
    await query<LabOrderRow>(
      `
        UPDATE hms.lab_orders
        SET
          service_request_id = $1,
          patient_id = $2,
          encounter_id = $3,
          ordered_at = $4,
          specimen_required = $5,
          instructions = $6
        WHERE id = $7 AND status = 'draft'
        RETURNING
          id,
          service_request_id,
          patient_id,
          encounter_id,
          test_id,
          status,
          ordered_at,
          specimen_required,
          instructions
      `,
      [
        serviceRequestId,
        patientId,
        encounterId ?? null,
        orderedAt,
        specimenRequired,
        instructions ?? null,
        labOrderId,
      ]
    );

  return result.rows[0] ?? null;
}

