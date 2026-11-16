import type {
  Room,
} from './room.types';

export interface RoomRow {
  id: string;
  ward_id: string;
  location_id: string | null;
  room_number: string;
  room_type: string | null;
  active: boolean;
}

export function mapRoomRowToRoom(
  row: RoomRow
): Room {
  return {
    id:
      row.id,

    wardId:
      row.ward_id,

    locationId:
      row.location_id,

    roomNumber:
      row.room_number,

    roomType:
      row.room_type,

    active:
      row.active,
  };
}