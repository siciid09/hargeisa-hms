import { NextRequest } from 'next/server';
import { reconcileProvisionalPatientHandler } from '@/modules/emergency-events/emergency-event.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ patientId: string }> }) {
  return reconcileProvisionalPatientHandler(req, (await params).patientId);
}
