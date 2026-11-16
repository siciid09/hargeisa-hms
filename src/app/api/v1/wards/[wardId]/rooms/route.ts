import { NextRequest } from 'next/server';

import {
  createRoomHandler,
  searchRoomsHandler,
} from '@/modules/rooms/room.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      wardId: string;
    }>;
  }
) {
  const {
    wardId,
  } = await params;

  return searchRoomsHandler(
    req,
    wardId
  );
}

export async function POST(
  req: NextRequest
) {
  return createRoomHandler(
    req
  );
}