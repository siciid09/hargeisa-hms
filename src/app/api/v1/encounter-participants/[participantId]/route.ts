import { NextRequest } from 'next/server';

import {
  getEncounterParticipantHandler,
  updateEncounterParticipantHandler,
  deleteEncounterParticipantHandler,
} from '@/modules/encounter-participants/encounter-participant.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      participantId: string;
    }>;
  }
) {
  const {
    participantId,
  } = await params;

  return getEncounterParticipantHandler(
    req,
    {
      participantId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      participantId: string;
    }>;
  }
) {
  const {
    participantId,
  } = await params;

  return updateEncounterParticipantHandler(
    req,
    {
      participantId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ participantId: string }> }
) {
  const { participantId } = await params;
  return deleteEncounterParticipantHandler(req, { participantId });
}
