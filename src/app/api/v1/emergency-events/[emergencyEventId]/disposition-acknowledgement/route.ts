import { NextRequest } from 'next/server';
import { acknowledgeEmergencyDispositionHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ emergencyEventId: string }> }) {
  return acknowledgeEmergencyDispositionHandler(req, (await params).emergencyEventId);
}
