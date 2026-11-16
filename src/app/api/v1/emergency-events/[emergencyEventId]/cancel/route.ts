import { NextRequest } from 'next/server';
import { cancelEmergencyEventHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ emergencyEventId: string }> }) {
  return cancelEmergencyEventHandler(req, (await params).emergencyEventId);
}
