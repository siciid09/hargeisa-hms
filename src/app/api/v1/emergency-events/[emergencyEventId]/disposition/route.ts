import { NextRequest } from 'next/server';
import { requestEmergencyDispositionHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ emergencyEventId: string }> }) {
  return requestEmergencyDispositionHandler(req, (await params).emergencyEventId);
}
