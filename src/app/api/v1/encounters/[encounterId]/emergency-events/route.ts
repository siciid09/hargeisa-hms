import { NextRequest } from 'next/server';

import {
  createEmergencyEventHandler,
  searchEmergencyEventsHandler,
} from '@/modules/emergency-events/emergency-event.controller';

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

  return searchEmergencyEventsHandler(
    req,
    encounterId
  );
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ encounterId: string }> }
) {
  const { encounterId } = await params;
  return createEmergencyEventHandler(
    req,
    encounterId
  );
}
