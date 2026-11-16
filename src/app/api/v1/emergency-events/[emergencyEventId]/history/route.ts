import { NextRequest } from 'next/server';
import { emergencyEventHistoryHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function GET(req: NextRequest, { params }: { params: Promise<{ emergencyEventId: string }> }) {
  return emergencyEventHistoryHandler(req, (await params).emergencyEventId);
}
