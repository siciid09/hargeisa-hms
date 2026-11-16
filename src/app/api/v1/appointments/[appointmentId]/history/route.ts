import { NextRequest } from 'next/server';
import { getAppointmentHistoryHandler } from '@/modules/appointments/appointment.controller';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ appointmentId: string }> }
) {
  const { appointmentId } = await params;
  return getAppointmentHistoryHandler(req, { appointmentId });
}
