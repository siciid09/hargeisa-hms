import { NextRequest } from 'next/server';

import {
  getBedHandler,
  updateBedHandler,
  deleteBedHandler,
} from '@/modules/beds/bed.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      bedId: string;
    }>;
  }
) {
  const {
    bedId,
  } = await params;

  return getBedHandler(
    req,
    {
      bedId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      bedId: string;
    }>;
  }
) {
  const {
    bedId,
  } = await params;

  return updateBedHandler(
    req,
    {
      bedId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      bedId: string;
    }>;
  }
) {
  const {
    bedId,
  } = await params;

  return deleteBedHandler(
    req,
    {
      bedId,
    }
  );
}