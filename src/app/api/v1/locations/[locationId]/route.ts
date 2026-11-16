import { NextRequest } from 'next/server';

import {
  getLocationHandler,
  updateLocationHandler,
} from '@/modules/locations/location.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      locationId: string;
    }>;
  }
) {
  const {
    locationId,
  } = await params;

  return getLocationHandler(
    req,
    {
      locationId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      locationId: string;
    }>;
  }
) {
  const {
    locationId,
  } = await params;

  return updateLocationHandler(
    req,
    {
      locationId,
    }
  );
}