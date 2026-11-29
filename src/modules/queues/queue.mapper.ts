import type {
  Queue,
} from './queue.types';

export interface QueueRow {
  id: string;
  facility_id: string;
  department_id: string | null;
  location_id: string | null;
  name: string;
  active: boolean;
  service_point?: string | null;
  facility_name?: string | null;
  department_name?: string | null;
  location_name?: string | null;
}

export function mapQueueRowToDomain(
  row: QueueRow
): Queue {
  return {
    id:
      row.id,

    facilityId:
      row.facility_id,

    departmentId:
      row.department_id,

    locationId:
      row.location_id,

    name:
      row.name,

    active:
      row.active,

    servicePoint:
      row.service_point ?? null,

    // Names for the screen, so no record id is shown (2026-11-29).
    facilityName: row.facility_name ?? null,
    departmentName: row.department_name ?? null,
    locationName: row.location_name ?? null,
  };
}

export const mapQueueRowToQueue =
  mapQueueRowToDomain;