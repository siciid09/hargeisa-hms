import type { NextRequest } from 'next/server';

import { procedureQueueHandler } from '@/modules/procedures/procedure-queue';

// Organization-wide procedure work list (status=open for scheduled + in progress).
// Record new procedures through POST /api/v1/patients/{patientId}/procedures.
export async function GET(req: NextRequest) {
  return procedureQueueHandler(req);
}
