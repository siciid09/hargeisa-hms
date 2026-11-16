import { NextRequest } from 'next/server';

import {
  getFacilityHandler,
  updateFacilityHandler,
} from '@/modules/facilities/facility.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      facilityId: string;
    }>;
  }
) {
  const {
    facilityId,
  } = await params;

  return getFacilityHandler(
    req,
    {
      facilityId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      facilityId: string;
    }>;
  }
) {
  const {
    facilityId,
  } = await params;

  return updateFacilityHandler(
    req,
    {
      facilityId,
    }
  );
}