import { NextRequest } from 'next/server';
import { getAppointmentFiltersHandler } from '@/modules/appointments/appointment.controller';

export async function GET(req: NextRequest) {
  return getAppointmentFiltersHandler(req);
}
