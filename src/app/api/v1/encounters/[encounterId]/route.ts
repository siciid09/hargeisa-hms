import { NextRequest } from 'next/server';

import {
  getEncounterHandler,
  updateEncounterHandler,
} from '@/modules/encounters/encounter.controller';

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

  return getEncounterHandler(
    req,
    {
      encounterId,
    }
  );
}

export async function PATCH(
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

  return updateEncounterHandler(
    req,
    {
      encounterId,
    }
  );
}