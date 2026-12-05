import type { NextRequest } from 'next/server';
import { cancelMyAppointmentHandler } from '@/modules/patient-portal/patient-portal';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ appointmentId: string }> }) {
  const { appointmentId } = await context.params;
  return cancelMyAppointmentHandler(req, appointmentId);
}
