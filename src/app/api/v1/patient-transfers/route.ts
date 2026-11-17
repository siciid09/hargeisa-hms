import type { NextRequest } from 'next/server';

import { transferQueueHandler } from '@/modules/patient-transfers/patient-transfer-queue';

// Organization-wide transfer work queue (status=open for requested..arrived).
// Request transfers from the admission; advance them with PATCH /api/v1/patient-transfers/{id}.
export async function GET(req: NextRequest) {
  return transferQueueHandler(req);
}
