import {
  query,
  transaction,
} from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreateLabTestCatalogDto,
  LabTestCatalogListResult,
  SearchLabTestCatalogDto,
  UpdateLabTestCatalogDto,
} from './lab-test-catalog.types';

import type {
  LabTestCatalogRow,
} from './lab-test-catalog.mapper';

export async function findLabTestCatalogById(
  organizationId: string,
  labTestId: string
): Promise<LabTestCatalogRow | null> {
  const result =
    await query<LabTestCatalogRow>(
      `
        SELECT
          id,
          organization_id,
          code,
          name,
          category,
          specimen_type,
          unit,
          reference_range_text,
          turnaround_minutes,
          price,
          active,
          metadata
        FROM hms.lab_test_catalog
        WHERE id = $1
          AND organization_id = $2
        LIMIT 1
      `,
      [
        labTestId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function findLabTestCatalogByCode(
  organizationId: string,
  code: string
): Promise<LabTestCatalogRow | null> {
  const result =
    await query<LabTestCatalogRow>(
      `
        SELECT
          id,
          organization_id,
          code,
          name,
          category,
          specimen_type,
          unit,
          reference_range_text,
          turnaround_minutes,
          price,
          active,
          metadata
        FROM hms.lab_test_catalog
        WHERE organization_id = $1
          AND code = $2
        LIMIT 1
      `,
      [
        organizationId,
        code,
      ]
    );

  return result.rows[0] ?? null;
}

export async function createLabTestCatalog(
  organizationId: string,
  authUserId: string,
  data: CreateLabTestCatalogDto
): Promise<LabTestCatalogRow> {
  return transaction(async (client) => {
    const result = await client.query<LabTestCatalogRow>(
      `
        INSERT INTO hms.lab_test_catalog (
          organization_id,
          code,
          name,
          category,
          specimen_type,
          unit,
          reference_range_text,
          turnaround_minutes,
          price,
          active,
          metadata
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
          COALESCE($10, true),
          COALESCE($11, '{}'::jsonb)
        )
        RETURNING
          id,
          organization_id,
          code,
          name,
          category,
          specimen_type,
          unit,
          reference_range_text,
          turnaround_minutes,
          price,
          active,
          metadata
      `,
      [
        organizationId,
        data.code,
        data.name,
        data.category ?? null,
        data.specimenType ?? null,
        data.unit ?? null,
        data.referenceRangeText ?? null,
        data.turnaroundMinutes ?? null,
        data.price ?? null,
        data.active ?? null,
        data.metadata ?? {},
      ]
    );
    const row = result.rows[0];
    await writeAuditEvent(client, {
      organizationId, authUserId, action: 'lab_test_catalog.created',
      entityType: 'lab_test_catalog', entityId: row.id, newValues: row,
    });
    return row;
  });
}

export async function searchLabTestCatalog(
  organizationId: string,
  filters: SearchLabTestCatalogDto
): Promise<LabTestCatalogListResult> {
  const conditions: string[] = [
    'organization_id = $1',
  ];

  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  if (filters.code) {
    conditions.push(
      `code ILIKE $${index}`
    );

    values.push(
      `%${filters.code}%`
    );

    index += 1;
  }

  if (filters.name) {
    conditions.push(
      `name ILIKE $${index}`
    );

    values.push(
      `%${filters.name}%`
    );

    index += 1;
  }

  if (filters.category) {
    conditions.push(
      `category ILIKE $${index}`
    );

    values.push(
      `%${filters.category}%`
    );

    index += 1;
  }

  if (filters.specimenType) {
    conditions.push(
      `specimen_type ILIKE $${index}`
    );

    values.push(
      `%${filters.specimenType}%`
    );

    index += 1;
  }

  if (
    filters.active !== undefined
  ) {
    conditions.push(
      `active = $${index}`
    );

    values.push(
      filters.active
    );

    index += 1;
  }

  const whereClause =
    conditions.join(' AND ');

  const countResult =
    await query<{ count: string }>(
      `
        SELECT COUNT(*)::text AS count
        FROM hms.lab_test_catalog
        WHERE ${whereClause}
      `,
      values
    );

  const limitIndex = index;
  const offsetIndex = index + 1;

  const result =
    await query<LabTestCatalogRow>(
      `
        SELECT
          id,
          organization_id,
          code,
          name,
          category,
          specimen_type,
          unit,
          reference_range_text,
          turnaround_minutes,
          price,
          active,
          metadata
        FROM hms.lab_test_catalog
        WHERE ${whereClause}
        ORDER BY
          name ASC,
          code ASC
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
      (row) => ({
        id: row.id,
        organizationId:
          row.organization_id,
        code: row.code,
        name: row.name,
        category:
          row.category,
        specimenType:
          row.specimen_type,
        unit:
          row.unit,
        referenceRangeText:
          row.reference_range_text,
        turnaroundMinutes:
          row.turnaround_minutes,
        price:
          row.price === null
            ? null
            : Number(row.price),
        active:
          row.active,
        metadata:
          row.metadata ?? {},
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

export async function updateLabTestCatalog(
  organizationId: string,
  authUserId: string,
  labTestId: string,
  data: UpdateLabTestCatalogDto
): Promise<LabTestCatalogRow | null> {
  const entries =
    Object.entries(data).filter(
      ([, value]) =>
        value !== undefined
    );

  if (entries.length === 0) {
    return findLabTestCatalogById(organizationId, labTestId);
  }

  const columnMap: Record<
    string,
    string
  > = {
    code: 'code',
    name: 'name',
    category: 'category',
    specimenType: 'specimen_type',
    unit: 'unit',
    referenceRangeText:
      'reference_range_text',
    turnaroundMinutes:
      'turnaround_minutes',
    price: 'price',
    active: 'active',
    metadata: 'metadata',
  };

  const assignments: string[] = [];
  const values: unknown[] = [
    labTestId,
    organizationId,
  ];

  let index = 3;

  for (
    const [key, value] of entries
  ) {
    const column =
      columnMap[key];

    if (!column) {
      continue;
    }

    assignments.push(
      `${column} = $${index}`
    );

    values.push(value);

    index += 1;
  }

  if (assignments.length === 0) {
    return findLabTestCatalogById(organizationId, labTestId);
  }

  return transaction(async (client) => {
    const current = await client.query<LabTestCatalogRow>(
      `SELECT id,organization_id,code,name,category,specimen_type,unit,reference_range_text,
        turnaround_minutes,price,active,metadata FROM hms.lab_test_catalog
       WHERE id=$1 AND organization_id=$2 FOR UPDATE`,
      [labTestId, organizationId]
    );
    const oldRow = current.rows[0];
    if (!oldRow) return null;
    const result = await client.query<LabTestCatalogRow>(
      `
        UPDATE hms.lab_test_catalog
        SET ${assignments.join(', ')}
        WHERE id = $1
          AND organization_id = $2
        RETURNING
          id,
          organization_id,
          code,
          name,
          category,
          specimen_type,
          unit,
          reference_range_text,
          turnaround_minutes,
          price,
          active,
          metadata
      `,
      values
    );
    const row = result.rows[0] ?? null;
    if (!row) return null;
    await writeAuditEvent(client, {
      organizationId, authUserId, action: 'lab_test_catalog.updated',
      entityType: 'lab_test_catalog', entityId: row.id, oldValues: oldRow, newValues: row,
    });
    return row;
  });
}

export async function deleteLabTestCatalog(
  organizationId: string,
  authUserId: string,
  labTestId: string
): Promise<boolean> {
  return transaction(async (client) => {
    const current = await client.query<LabTestCatalogRow>(`
      SELECT id,organization_id,code,name,category,specimen_type,unit,reference_range_text,
        turnaround_minutes,price,active,metadata FROM hms.lab_test_catalog
      WHERE id=$1 AND organization_id=$2 FOR UPDATE
    `, [labTestId, organizationId]);
    const oldRow = current.rows[0];
    if (!oldRow) return false;
    const result = await client.query(`
      DELETE FROM hms.lab_test_catalog WHERE id=$1 AND organization_id=$2
    `, [labTestId, organizationId]);
    if ((result.rowCount ?? 0) === 0) return false;
    await writeAuditEvent(client, {
      organizationId, authUserId, action: 'lab_test_catalog.deleted',
      entityType: 'lab_test_catalog', entityId: labTestId, oldValues: oldRow,
    });
    return true;
  });
}
