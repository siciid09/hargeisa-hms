import type { NextRequest } from 'next/server';
import { myAppointmentsHandler } from '@/modules/patient-portal/patient-portal';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return myAppointmentsHandler(req);
}
