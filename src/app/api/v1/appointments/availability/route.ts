import { NextRequest } from 'next/server';
import { getAvailabilityHandler } from '@/modules/appointments/appointment.controller';

export async function GET(req: NextRequest) {
  return getAvailabilityHandler(req);
}
