import { NextRequest } from 'next/server';

import {
  getEncounterLocationHandler,
  updateEncounterLocationHandler,
  deleteEncounterLocationHandler,
} from '@/modules/encounter-locations/encounter-location.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      encounterLocationId: string;
    }>;
  }
) {
  const {
    encounterLocationId,
  } = await params;

  return getEncounterLocationHandler(
    req,
    {
      encounterLocationId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      encounterLocationId: string;
    }>;
  }
) {
  const {
    encounterLocationId,
  } = await params;

  return updateEncounterLocationHandler(
    req,
    {
      encounterLocationId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ encounterLocationId: string }> }
) {
  const { encounterLocationId } = await params;
  return deleteEncounterLocationHandler(req, { encounterLocationId });
}
