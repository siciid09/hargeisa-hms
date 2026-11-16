import { query, transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';

import type {
  CreateTransferHandoverDTO,
  UpdateTransferHandoverDTO,
} from './transfer-handover.types';

import type {
  TransferHandoverRow,
} from './transfer-handover.mapper';

export interface TransferHandoverSearchResult {
  rows: Array<
    TransferHandoverRow & {
      total_count:
        | string
        | number;
    }
  >;
  total: number;
}

export interface TransferScope {
  id: string;
  facility_id: string;
  patient_id: string;
  encounter_id: string;
  admission_id: string | null;
}

export async function findTransferScope(
  transferId: string,
  organizationId: string
): Promise<TransferScope | null> {
  const result =
    await query<TransferScope>(
      `
        SELECT
          pt.id,
          pt.facility_id,
          pt.patient_id,
          pt.encounter_id,
          pt.admission_id
        FROM hms.patient_transfers pt
        INNER JOIN hms.facilities f
          ON f.id = pt.facility_id
        WHERE
          pt.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        transferId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function staffBelongsToOrganization(
  staffId: string,
  organizationId: string
): Promise<boolean> {
  const result =
    await query<{ id: string }>(
      `
        SELECT id
        FROM hms.staff
        WHERE
          id = $1
          AND organization_id = $2
        LIMIT 1;
      `,
      [
        staffId,
        organizationId,
      ]
    );

  return result.rows.length > 0;
}

export async function createTransferHandover(
  organizationId: string,
  authUserId: string,
  data: CreateTransferHandoverDTO
): Promise<TransferHandoverRow> {
  return transaction(async (client) => {
    const result = await client.query<TransferHandoverRow>(
      `
        INSERT INTO hms.transfer_handovers (
          transfer_id,
          handed_over_by_staff_id,
          received_by_staff_id,
          handover_at,
          situation,
          background,
          assessment,
          recommendation,
          pending_tasks,
          medications_summary,
          equipment_summary,
          note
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
          $12
        )
        RETURNING
          id,
          transfer_id,
          handed_over_by_staff_id,
          received_by_staff_id,
          handover_at,
          situation,
          background,
          assessment,
          recommendation,
          pending_tasks,
          medications_summary,
          equipment_summary,
          note,
          created_at;
      `,
      [
        data.transferId,
        data.handedOverByStaffId ?? null,
        data.receivedByStaffId ?? null,
        data.handoverAt ?? null,
        data.situation ?? null,
        data.background ?? null,
        data.assessment ?? null,
        data.recommendation ?? null,
        data.pendingTasks ?? null,
        data.medicationsSummary ?? null,
        data.equipmentSummary ?? null,
        data.note ?? null,
      ]
    );
    const handover = result.rows[0];
    const transfer = await client.query<{ patient_id: string; encounter_id: string }>(`
      SELECT pt.patient_id, pt.encounter_id FROM hms.patient_transfers pt
      INNER JOIN hms.facilities f ON f.id = pt.facility_id
      WHERE pt.id = $1 AND f.organization_id = $2;
    `, [handover.transfer_id, organizationId]);
    const scope = transfer.rows[0];
    if (!scope) throw new Error('The transfer is no longer available in this organization.');
    await writeAuditEvent(client, {
      organizationId, authUserId, action: 'transfer_handover.created', entityType: 'transfer_handover',
      entityId: handover.id, patientId: scope.patient_id, encounterId: scope.encounter_id,
      newValues: { transferId: handover.transfer_id, handoverAt: handover.handover_at },
    });
    return handover;
  });
}

export async function findTransferHandoverById(
  organizationId: string,
  handoverId: string
): Promise<TransferHandoverRow | null> {
  const result =
    await query<TransferHandoverRow>(
      `
        SELECT
          th.id,
          th.transfer_id,
          th.handed_over_by_staff_id,
          th.received_by_staff_id,
          th.handover_at,
          th.situation,
          th.background,
          th.assessment,
          th.recommendation,
          th.pending_tasks,
          th.medications_summary,
          th.equipment_summary,
          th.note,
          th.created_at
        FROM hms.transfer_handovers th
        INNER JOIN hms.patient_transfers pt
          ON pt.id = th.transfer_id
        INNER JOIN hms.facilities f
          ON f.id = pt.facility_id
        WHERE
          th.id = $1
          AND f.organization_id = $2
        LIMIT 1;
      `,
      [
        handoverId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}

export async function searchTransferHandovers(
  organizationId: string,
  options: {
    transferId?: string;
    handedOverByStaffId?: string;
    receivedByStaffId?: string;
    handoverFrom?: string;
    handoverTo?: string;
    q?: string;
    limit: number;
    offset: number;
  }
): Promise<TransferHandoverSearchResult> {
  const values: unknown[] = [
    organizationId,
  ];

  let index = 2;

  let where = `
    WHERE
      f.organization_id = $1
  `;

  const addCondition = (
    sql: string,
    value: unknown
  ) => {
    where += `
      AND ${sql.replace(
        '$INDEX',
        `$${index}`
      )}
    `;

    values.push(value);
    index++;
  };

  if (
    options.transferId
  ) {
    addCondition(
      `th.transfer_id = $INDEX`,
      options.transferId
    );
  }

  if (
    options.handedOverByStaffId
  ) {
    addCondition(
      `th.handed_over_by_staff_id = $INDEX`,
      options.handedOverByStaffId
    );
  }

  if (
    options.receivedByStaffId
  ) {
    addCondition(
      `th.received_by_staff_id = $INDEX`,
      options.receivedByStaffId
    );
  }

  if (
    options.handoverFrom
  ) {
    addCondition(
      `th.handover_at >= $INDEX`,
      options.handoverFrom
    );
  }

  if (
    options.handoverTo
  ) {
    addCondition(
      `th.handover_at <= $INDEX`,
      options.handoverTo
    );
  }

  if (options.q) {
    where += `
      AND (
        th.situation ILIKE $${index}
        OR th.background ILIKE $${index}
        OR th.assessment ILIKE $${index}
        OR th.recommendation ILIKE $${index}
        OR th.pending_tasks ILIKE $${index}
        OR th.medications_summary ILIKE $${index}
        OR th.equipment_summary ILIKE $${index}
        OR th.note ILIKE $${index}
      )
    `;

    values.push(
      `%${options.q}%`
    );

    index++;
  }

  const limitIndex =
    index;

  const offsetIndex =
    index + 1;

  values.push(
    options.limit,
    options.offset
  );

  const result =
    await query<
      TransferHandoverRow & {
        total_count:
          | string
          | number;
      }
    >(
      `
        SELECT
          th.id,
          th.transfer_id,
          th.handed_over_by_staff_id,
          th.received_by_staff_id,
          th.handover_at,
          th.situation,
          th.background,
          th.assessment,
          th.recommendation,
          th.pending_tasks,
          th.medications_summary,
          th.equipment_summary,
          th.note,
          th.created_at,
          COUNT(*) OVER() AS total_count
        FROM hms.transfer_handovers th
        INNER JOIN hms.patient_transfers pt
          ON pt.id = th.transfer_id
        INNER JOIN hms.facilities f
          ON f.id = pt.facility_id
        ${where}
        ORDER BY
          th.handover_at DESC NULLS LAST,
          th.created_at DESC,
          th.id DESC
        LIMIT $${limitIndex}
        OFFSET $${offsetIndex};
      `,
      values
    );

  const total =
    result.rows.length > 0
      ? Number(
          result.rows[0].total_count
        )
      : 0;

  return {
    rows: result.rows,
    total,
  };
}

export async function updateTransferHandover(
  organizationId: string,
  handoverId: string,
  data: UpdateTransferHandoverDTO
): Promise<TransferHandoverRow | null> {
  const fieldMap: Record<
    string,
    string
  > = {
    transferId:
      'transfer_id',

    handedOverByStaffId:
      'handed_over_by_staff_id',

    receivedByStaffId:
      'received_by_staff_id',

    handoverAt:
      'handover_at',

    situation:
      'situation',

    background:
      'background',

    assessment:
      'assessment',

    recommendation:
      'recommendation',

    pendingTasks:
      'pending_tasks',

    medicationsSummary:
      'medications_summary',

    equipmentSummary:
      'equipment_summary',

    note:
      'note',
  };

  const setClauses: string[] = [];

  const values: unknown[] = [];

  let index = 1;

  for (
    const [key, value]
    of Object.entries(data)
  ) {
    if (
      value === undefined
    ) {
      continue;
    }

    const column =
      fieldMap[key];

    if (!column) {
      continue;
    }

    setClauses.push(
      `${column} = $${index}`
    );

    values.push(value);

    index++;
  }

  if (
    setClauses.length === 0
  ) {
    return findTransferHandoverById(
      organizationId,
      handoverId
    );
  }

  const handoverIndex =
    index;

  const organizationIndex =
    index + 1;

  values.push(
    handoverId,
    organizationId
  );

  const result =
    await query<TransferHandoverRow>(
      `
        UPDATE hms.transfer_handovers th

        SET
          ${setClauses.join(', ')}

        FROM hms.patient_transfers pt
        INNER JOIN hms.facilities f
          ON f.id = pt.facility_id

        WHERE
          th.id = $${handoverIndex}
          AND th.transfer_id = pt.id
          AND f.organization_id = $${organizationIndex}

        RETURNING
          th.id,
          th.transfer_id,
          th.handed_over_by_staff_id,
          th.received_by_staff_id,
          th.handover_at,
          th.situation,
          th.background,
          th.assessment,
          th.recommendation,
          th.pending_tasks,
          th.medications_summary,
          th.equipment_summary,
          th.note,
          th.created_at;
      `,
      values
    );

  return result.rows[0] ?? null;
}

export async function deleteTransferHandover(
  organizationId: string,
  handoverId: string
): Promise<TransferHandoverRow | null> {
  const result =
    await query<TransferHandoverRow>(
      `
        DELETE FROM hms.transfer_handovers th

        USING hms.patient_transfers pt
        INNER JOIN hms.facilities f
          ON f.id = pt.facility_id

        WHERE
          th.id = $1
          AND th.transfer_id = pt.id
          AND f.organization_id = $2

        RETURNING
          th.id,
          th.transfer_id,
          th.handed_over_by_staff_id,
          th.received_by_staff_id,
          th.handover_at,
          th.situation,
          th.background,
          th.assessment,
          th.recommendation,
          th.pending_tasks,
          th.medications_summary,
          th.equipment_summary,
          th.note,
          th.created_at;
      `,
      [
        handoverId,
        organizationId,
      ]
    );

  return result.rows[0] ?? null;
}
