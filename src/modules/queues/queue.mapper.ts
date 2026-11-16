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
  };
}

export const mapQueueRowToQueue =
  mapQueueRowToDomain;