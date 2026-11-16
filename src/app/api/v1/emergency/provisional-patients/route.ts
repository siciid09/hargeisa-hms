import { NextRequest } from 'next/server';
import { createProvisionalPatientHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function POST(req: NextRequest) {
  return createProvisionalPatientHandler(req);
}
