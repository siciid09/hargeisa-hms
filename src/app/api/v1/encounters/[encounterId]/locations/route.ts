import { NextRequest } from 'next/server';

import {
  createEncounterLocationHandler,
  searchEncounterLocationsHandler,
} from '@/modules/encounter-locations/encounter-location.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      encounterId: string;
    }>;
  }
) {
  const {
    encounterId,
  } = await params;

  return searchEncounterLocationsHandler(
    req,
    {
      encounterId,
    }
  );
}

export async function POST(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      encounterId: string;
    }>;
  }
) {
  const {
    encounterId,
  } = await params;

  return createEncounterLocationHandler(
    req,
    {
      encounterId,
    }
  );
}