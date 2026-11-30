import {
  query,
  transaction,
} from '@/lib/database';
import { assertSpecimenBelongsToOrder, resolveLabOrderItemId } from '@/modules/laboratory-workflow/transitions';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreateLabResultDto,
  LabResultListResult,
  SearchLabResultsDto,
  UpdateLabResultDto,
} from './lab-result.types';

import type {
  LabResultRow,
} from './lab-result.mapper';

export async function findLabResultById(
  organizationId: string,
  labResultId: string
): Promise<LabResultRow | null> {
  const result =
    await query<LabResultRow>(
      `
        SELECT
          lr.id,
          CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patient_name,
          p.medical_record_number,
          (SELECT string_agg(DISTINCT oi.test_name_snapshot, ', ' ORDER BY oi.test_name_snapshot)
             FROM hms.lab_order_items oi WHERE oi.lab_order_id=lr.lab_order_id) AS test_names,
          COALESCE(oi.test_name_snapshot, c.name) AS ordered_test_name,
          oi.test_code_snapshot AS ordered_test_code,
          oi.test_id AS test_catalog_id,
          lr.lab_order_id,
          lr.lab_order_item_id,
          lr.specimen_id,
          lr.patient_id,
          lr.encounter_id,
          lr.result_status,
          lr.version_number,
          lr.result_text,
          lr.conclusion,
          lr.performed_by_staff_id,
          lr.verified_by_staff_id,
          lr.resulted_at,
          lr.verified_at,
          lr.critical_result,
          lr.critical_notified_at,
          lr.critical_notified_to_staff_id,
          lr.metadata,
          lr.created_at,
          lr.updated_at
        FROM hms.lab_results lr
        INNER JOIN hms.patients p
          ON p.id = lr.patient_id
        LEFT JOIN hms.lab_order_items oi
          ON oi.id=lr.lab_order_item_id AND oi.lab_order_id=lr.lab_order_id
        LEFT JOIN hms.lab_test_catalog c
          ON c.id=oi.test_id
        WHERE lr.id = $1
          AND p.organization_id = $2
        LIMIT 1
      `,
      [
        labResultId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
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

export async function labOrderBelongsToOrganization(
  labOrderId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.lab_orders lo
          INNER JOIN hms.patients p
            ON p.id = lo.patient_id
          WHERE lo.id = $1
            AND p.organization_id = $2
        ) AS exists
      `,
      [
        labOrderId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function labOrderBelongsToPatient(
  labOrderId: string,
  patientId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.lab_orders
          WHERE id = $1
            AND patient_id = $2
        ) AS exists
      `,
      [
        labOrderId,
        patientId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function specimenBelongsToOrganization(
  specimenId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.specimens s
          INNER JOIN hms.patients p
            ON p.id = s.patient_id
          WHERE s.id = $1
            AND p.organization_id = $2
        ) AS exists
      `,
      [
        specimenId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function specimenBelongsToPatient(
  specimenId: string,
  patientId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.specimens
          WHERE id = $1
            AND patient_id = $2
        ) AS exists
      `,
      [
        specimenId,
        patientId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.staff
          WHERE id = $1
            AND organization_id = $2
        ) AS exists
      `,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows[0]?.exists ?? false;
}

export async function createLabResult(
  organizationId: string,
  authUserId: string,
  data: CreateLabResultDto
): Promise<LabResultRow> {
  return transaction(async (client) => {
    const order = await client.query<{ patient_id: string }>(`
      SELECT lo.patient_id FROM hms.lab_orders lo
      JOIN hms.patients p ON p.id=lo.patient_id
      WHERE lo.id=$1 AND p.organization_id=$2 FOR UPDATE
    `, [data.labOrderId, organizationId]);
    if (!order.rows[0]) throw new Error('LAB_ORDER_NOT_FOUND');
    if (order.rows[0].patient_id !== data.patientId) throw new Error('LAB_ORDER_PATIENT_MISMATCH');

    const orderItems = await client.query<{ id: string }>(`
      SELECT id FROM hms.lab_order_items WHERE lab_order_id=$1
        AND ($2::uuid IS NULL OR id=$2::uuid) ORDER BY created_at,id
    `, [data.labOrderId, data.labOrderItemId ?? null]);
    const labOrderItemId = resolveLabOrderItemId(orderItems.rows.map((item) => item.id), data.labOrderItemId);

    if (data.specimenId) {
      const specimen = await client.query<{ patient_id: string; lab_order_id: string | null }>(`
        SELECT s.patient_id,s.lab_order_id FROM hms.specimens s
        JOIN hms.patients p ON p.id=s.patient_id
        WHERE s.id=$1 AND p.organization_id=$2
      `, [data.specimenId, organizationId]);
      if (!specimen.rows[0]) throw new Error('SPECIMEN_NOT_FOUND');
      if (specimen.rows[0].patient_id !== data.patientId) throw new Error('SPECIMEN_PATIENT_MISMATCH');
      try { assertSpecimenBelongsToOrder(specimen.rows[0].lab_order_id, data.labOrderId); }
      catch { throw new Error('SPECIMEN_ORDER_MISMATCH'); }
    }

    const result = await client.query<LabResultRow>(
      `
        INSERT INTO hms.lab_results (
          lab_order_id,
          lab_order_item_id,
          specimen_id,
          patient_id,
          encounter_id,
          result_status,
          result_text,
          conclusion,
          performed_by_staff_id,
          verified_by_staff_id,
          resulted_at,
          verified_at,
          critical_result,
          critical_notified_at,
          critical_notified_to_staff_id,
          metadata
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5,
          COALESCE($6, 'draft'),
          $7,
          $8,
          $9,
          $10,
          $11,
          $12,
          COALESCE($13, false),
          $14,
          $15,
          COALESCE($16, '{}'::jsonb)
        )
        RETURNING
          id,
          lab_order_id,
          lab_order_item_id,
          specimen_id,
          patient_id,
          encounter_id,
          result_status,
          version_number,
          result_text,
          conclusion,
          performed_by_staff_id,
          verified_by_staff_id,
          resulted_at,
          verified_at,
          critical_result,
          critical_notified_at,
          critical_notified_to_staff_id,
          metadata,
          created_at,
          updated_at
      `,
      [
        data.labOrderId,
        labOrderItemId,
        data.specimenId ?? null,
        data.patientId,
        data.encounterId ?? null,
        data.resultStatus ?? null,
        data.resultText ?? null,
        data.conclusion ?? null,
        data.performedByStaffId ?? null,
        data.verifiedByStaffId ?? null,
        data.resultedAt ?? null,
        data.verifiedAt ?? null,
        data.criticalResult ?? null,
        data.criticalNotifiedAt ?? null,
        data.criticalNotifiedToStaffId ?? null,
        data.metadata ?? {},
      ]
    );
    const created = result.rows[0];
    await writeAuditEvent(client, { organizationId, authUserId, patientId: data.patientId,
      encounterId: data.encounterId ?? undefined, action: 'lab_result.created', entityType: 'lab_result',
      entityId: created.id, newValues: { labOrderId: data.labOrderId, labOrderItemId, specimenId: data.specimenId ?? null, resultStatus: created.result_status } });
    return created;
  });
}

export async function searchLabResults(
  organizationId: string,
  filters: SearchLabResultsDto
): Promise<LabResultListResult> {
  const conditions: string[] = [
    'p.organization_id = $1',
  ];

  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  if (filters.labOrderId) {
    conditions.push(
      `lr.lab_order_id = $${index}`
    );

    values.push(
      filters.labOrderId
    );

    index += 1;
  }

  if (filters.specimenId) {
    conditions.push(
      `lr.specimen_id = $${index}`
    );

    values.push(
      filters.specimenId
    );

    index += 1;
  }

  if (filters.patientId) {
    conditions.push(
      `lr.patient_id = $${index}`
    );

    values.push(
      filters.patientId
    );

    index += 1;
  }

  if (filters.encounterId) {
    conditions.push(
      `lr.encounter_id = $${index}`
    );

    values.push(
      filters.encounterId
    );

    index += 1;
  }

  if (filters.resultStatus) {
    conditions.push(
      `lr.result_status = $${index}`
    );

    values.push(
      filters.resultStatus
    );

    index += 1;
  }

  if (filters.performedByStaffId) {
    conditions.push(
      `lr.performed_by_staff_id = $${index}`
    );

    values.push(
      filters.performedByStaffId
    );

    index += 1;
  }

  if (filters.verifiedByStaffId) {
    conditions.push(
      `lr.verified_by_staff_id = $${index}`
    );

    values.push(
      filters.verifiedByStaffId
    );

    index += 1;
  }

  if (
    filters.criticalResult !==
    undefined
  ) {
    conditions.push(
      `lr.critical_result = $${index}`
    );

    values.push(
      filters.criticalResult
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
        FROM hms.lab_results lr
        INNER JOIN hms.patients p
          ON p.id = lr.patient_id
        WHERE ${whereClause}
      `,
      values
    );

  const limitIndex = index;
  const offsetIndex = index + 1;

  const result =
    await query<LabResultRow>(
      `
        SELECT
          lr.id,
          CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patient_name,
          p.medical_record_number,
          (SELECT string_agg(DISTINCT oi.test_name_snapshot, ', ' ORDER BY oi.test_name_snapshot)
             FROM hms.lab_order_items oi WHERE oi.lab_order_id=lr.lab_order_id) AS test_names,
          COALESCE(oi.test_name_snapshot, c.name) AS ordered_test_name,
          oi.test_code_snapshot AS ordered_test_code,
          oi.test_id AS test_catalog_id,
          lr.lab_order_id,
          lr.lab_order_item_id,
          lr.specimen_id,
          lr.patient_id,
          lr.encounter_id,
          lr.result_status,
          lr.version_number,
          lr.result_text,
          lr.conclusion,
          lr.performed_by_staff_id,
          lr.verified_by_staff_id,
          lr.resulted_at,
          lr.verified_at,
          lr.critical_result,
          lr.critical_notified_at,
          lr.critical_notified_to_staff_id,
          lr.metadata,
          (SELECT string_agg(concat_ws(' ', CASE WHEN ri.analyte_name IS DISTINCT FROM oi.test_name_snapshot THEN ri.analyte_name || ':' END, COALESCE(ri.value_numeric::text, ri.value_text), ri.unit, CASE WHEN ri.abnormal_flag IN ('low', 'high') THEN '(' || ri.abnormal_flag || ')' END), '; ' ORDER BY ri.sort_order, ri.id)
             FROM hms.lab_result_items ri WHERE ri.lab_result_id = lr.id) AS values_summary,
          lr.created_at,
          lr.updated_at
        FROM hms.lab_results lr
        INNER JOIN hms.patients p
          ON p.id = lr.patient_id
        LEFT JOIN hms.lab_order_items oi
          ON oi.id=lr.lab_order_item_id AND oi.lab_order_id=lr.lab_order_id
        LEFT JOIN hms.lab_test_catalog c
          ON c.id=oi.test_id
        WHERE ${whereClause}
        ORDER BY lr.created_at DESC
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
      (row) => row
    ).map(
      (row) => ({
        id: row.id,
        patientName: row.patient_name,
        mrn: row.medical_record_number,
        testNames: row.test_names,
        valuesSummary: row.values_summary ?? null,
        orderedTestName: row.ordered_test_name,
        orderedTestCode: row.ordered_test_code,
        testCatalogId: row.test_catalog_id,
        labOrderId:
          row.lab_order_id,
        labOrderItemId:
          row.lab_order_item_id,
        specimenId:
          row.specimen_id,
        patientId:
          row.patient_id,
        encounterId:
          row.encounter_id,
        resultStatus:
          row.result_status,
        versionNumber:
          row.version_number,
        resultText:
          row.result_text,
        conclusion:
          row.conclusion,
        performedByStaffId:
          row.performed_by_staff_id,
        verifiedByStaffId:
          row.verified_by_staff_id,
        resultedAt:
          row.resulted_at instanceof Date
            ? row.resulted_at.toISOString()
            : row.resulted_at,
        verifiedAt:
          row.verified_at instanceof Date
            ? row.verified_at.toISOString()
            : row.verified_at,
        criticalResult:
          row.critical_result,
        criticalNotifiedAt:
          row.critical_notified_at instanceof Date
            ? row.critical_notified_at.toISOString()
            : row.critical_notified_at,
        criticalNotifiedToStaffId:
          row.critical_notified_to_staff_id,
        metadata:
          row.metadata ?? {},
        createdAt:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : row.created_at,
        updatedAt:
          row.updated_at instanceof Date
            ? row.updated_at.toISOString()
            : row.updated_at,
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

export async function updateLabResult(
  organizationId: string,
  authUserId: string,
  labResultId: string,
  data: UpdateLabResultDto
): Promise<LabResultRow | null> {
  return transaction(async (client) => {
    const locked = await client.query<LabResultRow>(`
      SELECT lr.* FROM hms.lab_results lr JOIN hms.patients p ON p.id=lr.patient_id
      WHERE lr.id=$1 AND p.organization_id=$2 FOR UPDATE OF lr
    `, [labResultId, organizationId]);
    const current = locked.rows[0];
    if (!current) return null;
    if (!['draft','preliminary'].includes(current.result_status)) throw new Error('FINALIZED_RESULT_PROTECTED');
    if (data.resultStatus !== undefined) throw new Error('RESULT_STATUS_WORKFLOW_ONLY');

  const labOrderId =
    data.labOrderId ??
    current.lab_order_id;

  const specimenId =
    data.specimenId !== undefined
      ? data.specimenId
      : current.specimen_id;

  const patientId =
    data.patientId ??
    current.patient_id;

  const encounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : current.encounter_id;

  const resultText =
    data.resultText !== undefined
      ? data.resultText
      : current.result_text;

  const conclusion =
    data.conclusion !== undefined
      ? data.conclusion
      : current.conclusion;

  const performedByStaffId =
    data.performedByStaffId !== undefined
      ? data.performedByStaffId
      : current.performed_by_staff_id;

  const verifiedByStaffId =
    data.verifiedByStaffId !== undefined
      ? data.verifiedByStaffId
      : current.verified_by_staff_id;

  const resultedAt =
    data.resultedAt !== undefined
      ? data.resultedAt
      : current.resulted_at;

  const verifiedAt =
    data.verifiedAt !== undefined
      ? data.verifiedAt
      : current.verified_at;

  const criticalResult =
    data.criticalResult !== undefined
      ? data.criticalResult
      : current.critical_result;

  const criticalNotifiedAt =
    data.criticalNotifiedAt !== undefined
      ? data.criticalNotifiedAt
      : current.critical_notified_at;

  const criticalNotifiedToStaffId =
    data.criticalNotifiedToStaffId !== undefined
      ? data.criticalNotifiedToStaffId
      : current.critical_notified_to_staff_id;

  const metadata =
    data.metadata !== undefined
      ? data.metadata
      : current.metadata ?? {};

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

  const labOrderValid =
    await labOrderBelongsToOrganization(
      labOrderId,
      organizationId
    );

  if (!labOrderValid) {
    throw new Error(
      'LAB_ORDER_NOT_FOUND'
    );
  }

  const labOrderPatientValid =
    await labOrderBelongsToPatient(
      labOrderId,
      patientId
    );

  if (!labOrderPatientValid) {
    throw new Error(
      'LAB_ORDER_PATIENT_MISMATCH'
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

  if (specimenId) {
    const specimenValid =
      await specimenBelongsToOrganization(
        specimenId,
        organizationId
      );

    if (!specimenValid) {
      throw new Error(
        'SPECIMEN_NOT_FOUND'
      );
    }

    const specimenPatientValid =
      await specimenBelongsToPatient(
        specimenId,
        patientId
      );

    if (!specimenPatientValid) {
      throw new Error(
        'SPECIMEN_PATIENT_MISMATCH'
      );
    }
  }

  if (performedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        performedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new Error(
        'PERFORMED_BY_STAFF_NOT_FOUND'
      );
    }
  }

  if (verifiedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        verifiedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new Error(
        'VERIFIED_BY_STAFF_NOT_FOUND'
      );
    }
  }

  if (
    criticalNotifiedToStaffId
  ) {
    const valid =
      await staffBelongsToOrganization(
        criticalNotifiedToStaffId,
        organizationId
      );

    if (!valid) {
      throw new Error(
        'CRITICAL_NOTIFICATION_STAFF_NOT_FOUND'
      );
    }
  }

  const result =
    await client.query<LabResultRow>(
      `
        UPDATE hms.lab_results
        SET
          lab_order_id = $1,
          specimen_id = $2,
          patient_id = $3,
          encounter_id = $4,
          result_text = $5,
          conclusion = $6,
          performed_by_staff_id = $7,
          verified_by_staff_id = $8,
          resulted_at = $9,
          verified_at = $10,
          critical_result = $11,
          critical_notified_at = $12,
          critical_notified_to_staff_id = $13,
          metadata = $14,
          updated_at = now()
        WHERE id = $15
        RETURNING
          id,
          lab_order_id,
          lab_order_item_id,
          specimen_id,
          patient_id,
          encounter_id,
          result_status,
          version_number,
          result_text,
          conclusion,
          performed_by_staff_id,
          verified_by_staff_id,
          resulted_at,
          verified_at,
          critical_result,
          critical_notified_at,
          critical_notified_to_staff_id,
          metadata,
          created_at,
          updated_at
      `,
      [
        labOrderId,
        specimenId ?? null,
        patientId,
        encounterId ?? null,
        resultText ?? null,
        conclusion ?? null,
        performedByStaffId ?? null,
        verifiedByStaffId ?? null,
        resultedAt ?? null,
        verifiedAt ?? null,
        criticalResult,
        criticalNotifiedAt ?? null,
        criticalNotifiedToStaffId ?? null,
        metadata,
        labResultId,
      ]
    );

    const updated = result.rows[0] ?? null;
    if (updated) {
      await writeAuditEvent(client, { organizationId, authUserId, patientId: current.patient_id,
        encounterId: current.encounter_id ?? undefined, action: 'lab_result.updated', entityType: 'lab_result',
        entityId: labResultId, oldValues: { resultText: current.result_text, conclusion: current.conclusion },
        newValues: { resultText: updated.result_text, conclusion: updated.conclusion } });
    }
    return updated;
  });
}
