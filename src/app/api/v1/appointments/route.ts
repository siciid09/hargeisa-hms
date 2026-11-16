import { NextRequest } from 'next/server';

import {
  createAppointmentHandler,
  searchAppointmentsHandler,
} from '@/modules/appointments/appointment.controller';

export async function GET(
  req: NextRequest
) {
  return searchAppointmentsHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createAppointmentHandler(
    req
  );
}