export interface Room {
  id: string;
  wardId: string;
  locationId: string | null;
  roomNumber: string;
  roomType: string | null;
  active: boolean;
}

export interface CreateRoomDTO {
  wardId: string;
  locationId?: string | null;
  roomNumber: string;
  roomType?: string | null;
  active?: boolean;
}

export interface UpdateRoomDTO {
  wardId?: string;
  locationId?: string | null;
  roomNumber?: string;
  roomType?: string | null;
  active?: boolean;
}

export interface RoomSearchDTO {
  wardId?: string;
  locationId?: string;
  roomNumber?: string;
  roomType?: string;
  active?: boolean;
  q?: string;
  page: number;
  limit: number;
}

export interface RoomListResult {
  data: Room[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}