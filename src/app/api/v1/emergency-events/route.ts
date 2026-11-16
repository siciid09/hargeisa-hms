import { NextRequest } from 'next/server';
import { searchEmergencyEventsHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function GET(req: NextRequest) {
  return searchEmergencyEventsHandler(req);
}
