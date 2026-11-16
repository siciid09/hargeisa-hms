import { NextRequest } from 'next/server';

import {
  getEmergencyEventHandler,
  updateEmergencyEventHandler,
} from '@/modules/emergency-events/emergency-event.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      emergencyEventId: string;
    }>;
  }
) {
  const {
    emergencyEventId,
  } = await params;

  return getEmergencyEventHandler(
    req,
    {
      emergencyEventId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      emergencyEventId: string;
    }>;
  }
) {
  const {
    emergencyEventId,
  } = await params;

  return updateEmergencyEventHandler(
    req,
    {
      emergencyEventId,
    }
  );
}

