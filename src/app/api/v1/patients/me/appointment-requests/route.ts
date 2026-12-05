import type { NextRequest } from 'next/server';
import { requestAppointmentHandler } from '@/modules/patient-portal/patient-portal';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return requestAppointmentHandler(req);
}
