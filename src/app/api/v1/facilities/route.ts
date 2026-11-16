import { NextRequest } from 'next/server';

import {
  createFacilityHandler,
  searchFacilitiesHandler,
} from '@/modules/facilities/facility.controller';

export async function GET(
  req: NextRequest
) {
  return searchFacilitiesHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createFacilityHandler(
    req
  );
}