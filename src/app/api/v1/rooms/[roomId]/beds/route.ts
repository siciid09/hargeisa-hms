import { NextRequest } from 'next/server';

import {
  createBedHandler,
  searchBedsHandler,
} from '@/modules/beds/bed.controller';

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

  return searchBedsHandler(
    req,
    roomId
  );
}

export async function POST(
  req: NextRequest
) {
  return createBedHandler(
    req
  );
}