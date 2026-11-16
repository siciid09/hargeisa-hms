import { NextRequest } from 'next/server';

import {
  getRoomHandler,
  updateRoomHandler,
  deleteRoomHandler,
} from '@/modules/rooms/room.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      roomId: string;
    }>;
  }
) {
  const {
    roomId,
  } = await params;

  return getRoomHandler(
    req,
    {
      roomId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      roomId: string;
    }>;
  }
) {
  const {
    roomId,
  } = await params;

  return updateRoomHandler(
    req,
    {
      roomId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      roomId: string;
    }>;
  }
) {
  const {
    roomId,
  } = await params;

  return deleteRoomHandler(
    req,
    {
      roomId,
    }
  );
}