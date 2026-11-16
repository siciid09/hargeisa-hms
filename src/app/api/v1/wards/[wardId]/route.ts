import { NextRequest } from 'next/server';

import {
  getWardHandler,
  updateWardHandler,
  deleteWardHandler,
} from '@/modules/wards/ward.controller';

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

  return getWardHandler(
    req,
    {
      wardId,
    }
  );
}

export async function PATCH(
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

  return updateWardHandler(
    req,
    {
      wardId,
    }
  );
}

export async function DELETE(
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

  return deleteWardHandler(
    req,
    {
      wardId,
    }
  );
}