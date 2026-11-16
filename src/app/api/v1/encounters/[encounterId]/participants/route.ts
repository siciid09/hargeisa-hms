import { NextRequest } from 'next/server';

import {
  createEncounterParticipantHandler,
  searchEncounterParticipantsHandler,
} from '@/modules/encounter-participants/encounter-participant.controller';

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

  return searchEncounterParticipantsHandler(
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

  return createEncounterParticipantHandler(
    req,
    {
      encounterId,
    }
  );
}