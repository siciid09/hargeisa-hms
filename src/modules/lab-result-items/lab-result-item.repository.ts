import {
  query,
  transaction,
} from '@/lib/database';
import { ConflictError, NotFoundError } from '@/lib/errors';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import {
  mapLabResultItemRowToDomain,
} from './lab-result-item.mapper';
import type {
  CreateLabResultItemDto,
  LabResultItemListResult,
  SearchLabResultItemsDto,
} from './lab-result-item.types';

import type {
  LabResultItemRow,
} from './lab-result-item.mapper';

export async function labResultBelongsToOrganization(
  labResultId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{
      exists: boolean;
    }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM hms.lab_results lr
          INNER JOIN hms.patients p
            ON p.id = lr.patient_id
          WHERE lr.id = $1
            AND p.organization_id = $2
        ) AS exists
      `,
      [
        labResultId,
        organizationId,
      ]
    );

  return (
    result.rows[0]?.exists ??
    false
  );
}

export async function findLabResultItemById(
  organizationId: string,
  labResultItemId: string
): Promise<LabResultItemRow | null> {
  const result =
    await query<LabResultItemRow>(
      `
        SELECT
          lri.id,
          lri.lab_result_id,
          lri.analyte_code,
          lri.analyte_name,
          lri.value_numeric,
          lri.value_text,
          lri.unit,
          lri.reference_low,
          lri.reference_high,
          lri.reference_text,
          lri.interpretation,
          lri.abnormal_flag,
          lri.sort_order
        FROM hms.lab_result_items lri
        INNER JOIN hms.lab_results lr
          ON lr.id = lri.lab_result_id
        INNER JOIN hms.patients p
          ON p.id = lr.patient_id
        WHERE lri.id = $1
          AND p.organization_id = $2
        LIMIT 1
      `,
      [
        labResultItemId,
        organizationId,
      ]
    );

  return (
    result.rows[0] ??
    null
  );
}

export async function createLabResultItem(
  organizationId: string,
  authUserId: string,
  data: CreateLabResultItemDto
): Promise<LabResultItemRow> {
  return transaction(async (client) => {
    const parent = await client.query<{ patient_id: string; encounter_id: string | null; result_status: string }>(`
      SELECT lr.patient_id,lr.encounter_id,lr.result_status
      FROM hms.lab_results lr JOIN hms.patients p ON p.id=lr.patient_id
      WHERE lr.id=$1 AND p.organization_id=$2 FOR UPDATE OF lr
    `, [data.labResultId, organizationId]);
    const resultParent = parent.rows[0];
    if (!resultParent) throw new NotFoundError('Laboratory result not found.');
    if (!['draft','preliminary'].includes(resultParent.result_status)) {
      throw new ConflictError('Result items cannot be added or changed after result finalization or cancellation.');
    }
    const result = await client.query<LabResultItemRow>(
      `
        INSERT INTO hms.lab_result_items (
          lab_result_id,
          analyte_code,
          analyte_name,
          value_numeric,
          value_text,
          unit,
          reference_low,
          reference_high,
          reference_text,
          interpretation,
          abnormal_flag,
          sort_order
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5,
          $6,
          $7,
          $8,
          $9,
          $10,
          $11,
          COALESCE($12, 0)
        )
        RETURNING
          id,
          lab_result_id,
          analyte_code,
          analyte_name,
          value_numeric,
          value_text,
          unit,
          reference_low,
          reference_high,
          reference_text,
          interpretation,
          abnormal_flag,
          sort_order
      `,
      [
        data.labResultId,
        data.analyteCode ?? null,
        data.analyteName,
        data.valueNumeric ?? null,
        data.valueText ?? null,
        data.unit ?? null,
        data.referenceLow ?? null,
        data.referenceHigh ?? null,
        data.referenceText ?? null,
        data.interpretation ?? null,
        data.abnormalFlag ?? null,
        data.sortOrder ?? null,
      ]
    );
    const item = result.rows[0];
    await writeAuditEvent(client, { organizationId, authUserId, patientId: resultParent.patient_id,
      encounterId: resultParent.encounter_id ?? undefined, action: 'lab_result_item.created',
      entityType: 'lab_result_item', entityId: item.id, newValues: item });
    return item;
  });
}

export async function searchLabResultItems(
  organizationId: string,
  filters: SearchLabResultItemsDto
): Promise<LabResultItemListResult> {
  const conditions: string[] = [
    'p.organization_id = $1',
  ];

  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  if (filters.labResultId) {
    conditions.push(
      `lri.lab_result_id = $${index}`
    );

    values.push(
      filters.labResultId
    );

    index += 1;
  }

  if (filters.analyteCode) {
    conditions.push(
      `lri.analyte_code ILIKE $${index}`
    );

    values.push(
      `%${filters.analyteCode}%`
    );

    index += 1;
  }

  if (filters.analyteName) {
    conditions.push(
      `lri.analyte_name ILIKE $${index}`
    );

    values.push(
      `%${filters.analyteName}%`
    );

    index += 1;
  }

  if (filters.abnormalFlag) {
    conditions.push(
      `lri.abnormal_flag = $${index}`
    );

    values.push(
      filters.abnormalFlag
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
        FROM hms.lab_result_items lri
        INNER JOIN hms.lab_results lr
          ON lr.id = lri.lab_result_id
        INNER JOIN hms.patients p
          ON p.id = lr.patient_id
        WHERE ${whereClause}
      `,
      values
    );

  const limitIndex = index;
  const offsetIndex = index + 1;

  const result =
    await query<LabResultItemRow>(
      `
        SELECT
          lri.id,
          lri.lab_result_id,
          lri.analyte_code,
          lri.analyte_name,
          lri.value_numeric,
          lri.value_text,
          lri.unit,
          lri.reference_low,
          lri.reference_high,
          lri.reference_text,
          lri.interpretation,
          lri.abnormal_flag,
          lri.sort_order
        FROM hms.lab_result_items lri
        INNER JOIN hms.lab_results lr
          ON lr.id = lri.lab_result_id
        INNER JOIN hms.patients p
          ON p.id = lr.patient_id
        WHERE ${whereClause}
        ORDER BY
          lri.sort_order ASC,
          lri.id ASC
        LIMIT $${limitIndex}
        OFFSET $${offsetIndex}
      `,
      [
        ...values,
        filters.limit ?? 100,
        filters.offset ?? 0,
      ]
    );

  return {
    items: result.rows.map(
      mapLabResultItemRowToDomain
    ),

    total: Number(
      countResult.rows[0]?.count ?? 0
    ),

    limit:
      filters.limit ?? 100,

    offset:
      filters.offset ?? 0,
  };
}
