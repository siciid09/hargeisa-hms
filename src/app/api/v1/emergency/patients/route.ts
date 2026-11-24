import { NextRequest } from 'next/server';
import { registerEmergencyPatientHandler } from '@/modules/emergency-events/emergency-event.controller';

/** Emergency staff register a new (named) patient without reception. */
export async function POST(req: NextRequest) {
  return registerEmergencyPatientHandler(req);
}
