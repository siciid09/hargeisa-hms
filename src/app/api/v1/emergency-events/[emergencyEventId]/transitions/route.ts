import { NextRequest } from 'next/server';
import { transitionEmergencyEventHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ emergencyEventId: string }> }) {
  return transitionEmergencyEventHandler(req, (await params).emergencyEventId);
}
