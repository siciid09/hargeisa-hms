import type {
  ProviderSchedule,
} from './provider-schedule.types';

export interface ProviderScheduleRow {
  id: string;
  staff_id: string;
  department_id: string | null;
  location_id: string | null;
  weekday: number | null;
  starts_time: string | null;
  ends_time: string | null;
  effective_from: string | Date | null;
  effective_to: string | Date | null;
  slot_minutes: number | null;
  active: boolean;
  metadata: Record<string, unknown> | null;
}

function mapDateValue(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value
      .toISOString()
      .slice(0, 10);
  }

  return value;
}

export function mapProviderScheduleRowToDomain(
  row: ProviderScheduleRow
): ProviderSchedule {
  return {
    id: row.id,
    staffId: row.staff_id,
    departmentId:
      row.department_id,
    locationId:
      row.location_id,
    weekday:
      row.weekday,
    startsTime:
      row.starts_time,
    endsTime:
      row.ends_time,
    effectiveFrom:
      mapDateValue(
        row.effective_from
      ),
    effectiveTo:
      mapDateValue(
        row.effective_to
      ),
    slotMinutes:
      row.slot_minutes,
    active:
      row.active,
    metadata:
      row.metadata ?? {},
  };
}

export const mapProviderScheduleRowToProviderSchedule =
  mapProviderScheduleRowToDomain;