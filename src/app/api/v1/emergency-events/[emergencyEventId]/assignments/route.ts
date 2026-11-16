import { NextRequest } from 'next/server';
import { assignEmergencyEventHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ emergencyEventId: string }> }) {
  return assignEmergencyEventHandler(req, (await params).emergencyEventId);
}
