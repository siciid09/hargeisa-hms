import { NextRequest } from 'next/server';

import {
  getAppointmentHandler,
  updateAppointmentHandler,
} from '@/modules/appointments/appointment.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      appointmentId: string;
    }>;
  }
) {
  const {
    appointmentId,
  } = await params;

  return getAppointmentHandler(
    req,
    {
      appointmentId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      appointmentId: string;
    }>;
  }
) {
  const {
    appointmentId,
  } = await params;

  return updateAppointmentHandler(
    req,
    {
      appointmentId,
    }
  );
}