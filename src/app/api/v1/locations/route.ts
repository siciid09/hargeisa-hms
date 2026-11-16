import { NextRequest } from 'next/server';

import {
  createLocationHandler,
  searchLocationsHandler,
} from '@/modules/locations/location.controller';

export async function GET(
  req: NextRequest
) {
  return searchLocationsHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createLocationHandler(
    req
  );
}