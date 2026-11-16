import type {
  TransferHandover,
} from './transfer-handover.types';

export interface TransferHandoverRow {
  id: string;
  transfer_id: string;
  handed_over_by_staff_id: string | null;
  received_by_staff_id: string | null;
  handover_at:
    | string
    | Date
    | null;
  situation: string | null;
  background: string | null;
  assessment: string | null;
  recommendation: string | null;
  pending_tasks: string | null;
  medications_summary: string | null;
  equipment_summary: string | null;
  note: string | null;
  created_at:
    | string
    | Date;
}

function mapDateTime(
  value:
    | string
    | Date
    | null
): string | null {
  if (value == null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapTransferHandoverRowToDomain(
  row: TransferHandoverRow
): TransferHandover {
  return {
    id:
      row.id,

    transferId:
      row.transfer_id,

    handedOverByStaffId:
      row.handed_over_by_staff_id,

    receivedByStaffId:
      row.received_by_staff_id,

    handoverAt:
      mapDateTime(
        row.handover_at
      ),

    situation:
      row.situation,

    background:
      row.background,

    assessment:
      row.assessment,

    recommendation:
      row.recommendation,

    pendingTasks:
      row.pending_tasks,

    medicationsSummary:
      row.medications_summary,

    equipmentSummary:
      row.equipment_summary,

    note:
      row.note,

    createdAt:
      mapDateTime(
        row.created_at
      )!,
  };
}