import { NextRequest } from 'next/server';

import {
  getObservationHandler,
  updateObservationHandler,
  deleteObservationHandler,
} from '@/modules/observations/observation.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      observationId: string;
    }>;
  }
) {
  const {
    observationId,
  } = await params;

  return getObservationHandler(
    req,
    {
      observationId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      observationId: string;
    }>;
  }
) {
  const {
    observationId,
  } = await params;

  return updateObservationHandler(
    req,
    {
      observationId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      observationId: string;
    }>;
  }
) {
  const {
    observationId,
  } = await params;

  return deleteObservationHandler(
    req,
    {
      observationId,
    }
  );
}